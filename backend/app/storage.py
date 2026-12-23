from __future__ import annotations

import hashlib
import json
import re
import shutil
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


BACKEND_DIR = Path(__file__).resolve().parents[1]
DB_PATH = BACKEND_DIR / "localai_studio.db"
GALLERY_DIR = BACKEND_DIR / "gallery_images"
DATASETS_DIR = BACKEND_DIR / "training_data"
OUTPUT_DIR = BACKEND_DIR / "training_outputs"

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}

DEFAULT_SETTINGS: dict[str, Any] = {
    "default_workflow": "localai_sd15_api",
    "default_negative_prompt": "blurry, low quality, distorted, watermark, text, artifacts",
    "default_width": 512,
    "default_height": 512,
    "default_steps": 20,
    "default_cfg": 7.0,
    "default_lora_strength": 0.75,
    "default_denoise": 0.65,
}

_db_lock = threading.Lock()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    return conn


def init_db() -> None:
    GALLERY_DIR.mkdir(parents=True, exist_ok=True)
    DATASETS_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    with _db_lock:
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS characters (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    trigger_word TEXT NOT NULL DEFAULT '',
                    lora_name TEXT UNIQUE,
                    status TEXT NOT NULL DEFAULT 'uploaded',
                    thumbnail_path TEXT,
                    training_job_id TEXT,
                    epochs INTEGER,
                    network_dim INTEGER,
                    network_alpha INTEGER,
                    repeats INTEGER,
                    image_count INTEGER,
                    total_steps INTEGER,
                    final_loss REAL,
                    error TEXT,
                    created_at TEXT NOT NULL,
                    trained_at TEXT
                );

                CREATE TABLE IF NOT EXISTS training_jobs (
                    job_id TEXT PRIMARY KEY,
                    character_id TEXT,
                    character_name TEXT NOT NULL,
                    trigger_word TEXT NOT NULL DEFAULT '',
                    repeats INTEGER,
                    epochs INTEGER,
                    network_dim INTEGER,
                    network_alpha INTEGER,
                    output_name TEXT,
                    status TEXT NOT NULL,
                    stage TEXT NOT NULL DEFAULT 'preparing_dataset',
                    progress_percent REAL NOT NULL DEFAULT 0,
                    current_step INTEGER NOT NULL DEFAULT 0,
                    total_steps INTEGER NOT NULL DEFAULT 0,
                    current_epoch INTEGER NOT NULL DEFAULT 0,
                    total_epochs INTEGER NOT NULL DEFAULT 0,
                    eta TEXT,
                    speed TEXT,
                    avg_loss REAL,
                    started_at TEXT,
                    finished_at TEXT,
                    log_path TEXT,
                    output_dir TEXT,
                    lora_path TEXT,
                    lora_name TEXT,
                    error TEXT
                );

                CREATE TABLE IF NOT EXISTS gallery_images (
                    id TEXT PRIMARY KEY,
                    prompt_id TEXT UNIQUE,
                    filename TEXT NOT NULL,
                    original_filename TEXT,
                    prompt TEXT NOT NULL,
                    negative_prompt TEXT NOT NULL DEFAULT '',
                    workflow_name TEXT,
                    lora_name TEXT,
                    character_id TEXT,
                    character_name TEXT,
                    lora_strength REAL,
                    mode TEXT NOT NULL DEFAULT 'generate',
                    source_image_id TEXT,
                    denoise REAL,
                    width INTEGER,
                    height INTEGER,
                    steps INTEGER,
                    cfg REAL,
                    seed INTEGER,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS model_overrides (
                    key TEXT PRIMARY KEY,
                    model_type TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    family TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS lora_presets (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    loras_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            # Safe additive migrations for gallery_images (preserves all existing records)
            existing_cols = {
                r[1] for r in conn.execute("PRAGMA table_info(gallery_images)").fetchall()
            }
            for col_name, col_type in (
                ("checkpoint_name", "TEXT"),
                ("loras_json", "TEXT"),
                ("sampler_name", "TEXT"),
                ("scheduler", "TEXT"),
                ("highres_refine", "INTEGER DEFAULT 0"),
            ):
                if col_name not in existing_cols:
                    conn.execute(f"ALTER TABLE gallery_images ADD COLUMN {col_name} {col_type}")

            for key, value in DEFAULT_SETTINGS.items():
                conn.execute(
                    "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)",
                    (key, json.dumps(value)),
                )
            conn.commit()
        finally:
            conn.close()


def _friendly_name_from_lora(lora_name: str) -> str:
    stem = Path(lora_name).stem
    # Strip trailing 8-hex job suffix added by training_manager
    cleaned = re.sub(r"_[0-9a-fA-F]{8}$", "", stem)
    cleaned = cleaned.replace("_", " ").replace("-", " ").strip()
    return cleaned.title() if cleaned else stem


def _stable_id_from_lora(lora_name: str) -> str:
    return "lora_" + hashlib.sha1(lora_name.encode("utf-8")).hexdigest()[:12]


def _unwrap_wrapped_path(raw: str) -> str:
    """Kohya rich-logger wraps long paths across lines; collapse whitespace."""
    return re.sub(r"\s+", "", raw)


def _find_dataset_dir_in_log(log_text: str) -> Path | None:
    # Prefer the quoted image_dir inside [Subset 0 of Dataset 0]
    match = re.search(r'image_dir:\s*"([^"]+)"', log_text)
    if match:
        candidate = Path(_unwrap_wrapped_path(match.group(1)))
        if candidate.is_dir():
            return candidate
    # Fallback: match path under training_data
    match2 = re.search(r'([A-Za-z]:\\[^\r\n]*training_data[^\r\n"]*?\d+_[A-Za-z0-9_-]+)', log_text)
    if match2:
        candidate = Path(match2.group(1).strip())
        if candidate.is_dir():
            return candidate
    return None


def parse_training_log(log_text: str, status: str) -> dict[str, Any]:
    """Parse Kohya sd-scripts training log into structured progress data."""
    current_step = 0
    total_steps = 0
    percent = 0.0
    eta: str | None = None
    speed: str | None = None
    avg_loss: float | None = None
    current_epoch = 0
    total_epochs = 0
    image_count: int | None = None
    repeats: int | None = None
    started_at: str | None = None
    finished_at: str | None = None

    # First & last timestamp in log (e.g. 2026-12-22 09:11:49)
    timestamps = re.findall(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})", log_text)
    if timestamps:
        try:
            started_at = datetime.strptime(timestamps[0], "%Y-%m-%d %H:%M:%S").replace(
                tzinfo=timezone.utc
            ).isoformat()
            finished_at = datetime.strptime(timestamps[-1], "%Y-%m-%d %H:%M:%S").replace(
                tzinfo=timezone.utc
            ).isoformat()
        except ValueError:
            pass

    img_match = re.search(r"image_count:\s*(\d+)", log_text)
    if img_match:
        image_count = int(img_match.group(1))
    rep_match = re.search(r"num_repeats:\s*(\d+)", log_text)
    if rep_match:
        repeats = int(rep_match.group(1))

    step_matches = re.findall(
        r"steps:\s*(\d+)%\|[^|]*\|\s*(\d+)/(\d+)\s*\[[^<]*<([^,\]]+),\s*([^,\]]+)(?:,\s*avr_loss=([0-9.eE+-]+))?\]",
        log_text,
    )
    if step_matches:
        pct_s, cur_s, tot_s, eta_s, spd_s, loss_s = step_matches[-1]
        percent = float(pct_s)
        current_step = int(cur_s)
        total_steps = int(tot_s)
        eta = eta_s.strip()
        speed = spd_s.strip()
        if loss_s:
            try:
                avg_loss = float(loss_s)
            except ValueError:
                pass

    epoch_matches = re.findall(r"epoch\s+(\d+)/(\d+)", log_text)
    if epoch_matches:
        cur_e, tot_e = epoch_matches[-1]
        current_epoch = int(cur_e)
        total_epochs = int(tot_e)

    # Determine stage
    if status == "completed":
        stage = "completed"
        percent = 100.0
        if total_steps and current_step < total_steps:
            current_step = total_steps
    elif status == "failed":
        stage = "failed"
    else:
        if "saving checkpoint:" in log_text or "model saved." in log_text:
            if total_steps and current_step >= total_steps:
                stage = "saving_lora"
            else:
                stage = "training"
        elif step_matches:
            stage = "training"
        else:
            stage = "preparing_dataset"

    return {
        "stage": stage,
        "progress_percent": round(min(max(percent, 0.0), 100.0), 1),
        "current_step": current_step,
        "total_steps": total_steps,
        "current_epoch": current_epoch,
        "total_epochs": total_epochs,
        "eta": eta,
        "speed": speed,
        "avg_loss": avg_loss,
        "image_count": image_count,
        "repeats": repeats,
        "started_at": started_at,
        "finished_at": finished_at,
    }


def stage_label(stage: str) -> str:
    return {
        "uploaded": "Dataset Ready",
        "preparing_dataset": "Preparing dataset",
        "training": "Training",
        "saving_lora": "Saving LoRA",
        "completed": "Completed",
        "failed": "Failed",
    }.get(stage, stage.replace("_", " ").title())


def _extract_caption_metadata(subset_dir: Path) -> tuple[str | None, str | None, str | None, int]:
    """Return (trigger_word, character_name, first_image_path, image_count)."""
    images = sorted(
        p for p in subset_dir.iterdir()
        if p.is_file() and p.suffix.lower() in IMAGE_EXTENSIONS
    )
    thumb_path = str(images[0]) if images else None
    trigger_word = None
    character_name = None
    for img in images:
        cap_path = img.with_suffix(".txt")
        if cap_path.is_file():
            raw = cap_path.read_text(encoding="utf-8", errors="replace").strip()
            if raw:
                parts = [part.strip() for part in raw.split(",", 1)]
                trigger_word = parts[0] if parts else None
                if len(parts) > 1 and parts[1]:
                    character_name = parts[1]
                break
    return trigger_word, character_name, thumb_path, len(images)


# ---------------------------------------------------------
# CHARACTER CRUD
# ---------------------------------------------------------

def upsert_character(data: dict[str, Any]) -> dict[str, Any]:
    now = utc_now_iso()
    with _db_lock:
        conn = _connect()
        try:
            existing = None
            if data.get("id"):
                existing = conn.execute(
                    "SELECT * FROM characters WHERE id = ?", (data["id"],)
                ).fetchone()
            if existing is None and data.get("lora_name"):
                existing = conn.execute(
                    "SELECT * FROM characters WHERE lora_name = ?", (data["lora_name"],)
                ).fetchone()

            if existing:
                char_id = existing["id"]
                merged = dict(existing)
                for key, value in data.items():
                    if key == "id":
                        continue
                    if value is not None:
                        merged[key] = value
                conn.execute(
                    """
                    UPDATE characters SET
                        name = ?, trigger_word = ?, lora_name = ?, status = ?,
                        thumbnail_path = ?, training_job_id = ?, epochs = ?,
                        network_dim = ?, network_alpha = ?, repeats = ?,
                        image_count = ?, total_steps = ?, final_loss = ?,
                        error = ?, trained_at = ?
                    WHERE id = ?
                    """,
                    (
                        merged["name"],
                        merged["trigger_word"],
                        merged["lora_name"],
                        merged["status"],
                        merged["thumbnail_path"],
                        merged["training_job_id"],
                        merged["epochs"],
                        merged["network_dim"],
                        merged["network_alpha"],
                        merged["repeats"],
                        merged["image_count"],
                        merged["total_steps"],
                        merged["final_loss"],
                        merged["error"],
                        merged["trained_at"],
                        char_id,
                    ),
                )
            else:
                char_id = data.get("id") or uuid.uuid4().hex[:12]
                conn.execute(
                    """
                    INSERT INTO characters (
                        id, name, trigger_word, lora_name, status, thumbnail_path,
                        training_job_id, epochs, network_dim, network_alpha, repeats,
                        image_count, total_steps, final_loss, error, created_at, trained_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        char_id,
                        data.get("name") or "Unnamed Character",
                        data.get("trigger_word") or "",
                        data.get("lora_name"),
                        data.get("status") or "uploaded",
                        data.get("thumbnail_path"),
                        data.get("training_job_id"),
                        data.get("epochs"),
                        data.get("network_dim"),
                        data.get("network_alpha"),
                        data.get("repeats"),
                        data.get("image_count"),
                        data.get("total_steps"),
                        data.get("final_loss"),
                        data.get("error"),
                        data.get("created_at") or now,
                        data.get("trained_at"),
                    ),
                )
            conn.commit()
            row = conn.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone()
            return dict(row)
        finally:
            conn.close()


def format_character(row: dict[str, Any], comfy_loras_dir: Path) -> dict[str, Any]:
    lora_name = row.get("lora_name")
    lora_available = bool(lora_name and (comfy_loras_dir / lora_name).is_file())
    thumb_path = row.get("thumbnail_path")
    has_thumb = bool(thumb_path and Path(thumb_path).is_file())
    return {
        "id": row["id"],
        "name": row["name"],
        "trigger_word": row.get("trigger_word") or "",
        "lora_name": lora_name,
        "lora_available": lora_available,
        "status": row.get("status") or "uploaded",
        "thumbnail_url": f"/api/characters/{row['id']}/thumbnail" if has_thumb else None,
        "training_job_id": row.get("training_job_id"),
        "epochs": row.get("epochs"),
        "network_dim": row.get("network_dim"),
        "network_alpha": row.get("network_alpha"),
        "repeats": row.get("repeats"),
        "image_count": row.get("image_count"),
        "total_steps": row.get("total_steps"),
        "final_loss": row.get("final_loss"),
        "error": row.get("error"),
        "created_at": row.get("created_at"),
        "trained_at": row.get("trained_at"),
    }


def list_characters(comfy_loras_dir: Path) -> list[dict[str, Any]]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM characters ORDER BY COALESCE(trained_at, created_at) DESC"
            ).fetchall()
            return [format_character(dict(r), comfy_loras_dir) for r in rows]
        finally:
            conn.close()


def get_character_raw(character_id: str) -> dict[str, Any] | None:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM characters WHERE id = ?", (character_id,)
            ).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


def get_character_by_lora(lora_name: str) -> dict[str, Any] | None:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM characters WHERE lora_name = ?", (lora_name,)
            ).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


def delete_character(character_id: str, comfy_loras_dir: Path, delete_lora_file: bool = True) -> dict[str, Any] | None:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM characters WHERE id = ?", (character_id,)
            ).fetchone()
            if row is None:
                return None
            record = dict(row)
            conn.execute("DELETE FROM characters WHERE id = ?", (character_id,))
            conn.commit()
        finally:
            conn.close()

    # Delete dataset directory if it lives directly under DATASETS_DIR
    dataset_dir = (DATASETS_DIR / character_id).resolve()
    if dataset_dir.is_dir() and dataset_dir.parent == DATASETS_DIR.resolve():
        shutil.rmtree(dataset_dir, ignore_errors=True)

    # Optionally delete the LoRA file from ComfyUI's loras folder
    removed_lora = False
    lora_name = record.get("lora_name")
    if delete_lora_file and lora_name:
        lora_path = (comfy_loras_dir / lora_name).resolve()
        if lora_path.is_file() and lora_path.parent == comfy_loras_dir.resolve():
            try:
                lora_path.unlink()
                removed_lora = True
            except OSError:
                pass

    return {"deleted": True, "id": character_id, "removed_lora": removed_lora}


# ---------------------------------------------------------
# TRAINING JOB PERSISTENCE
# ---------------------------------------------------------

def upsert_training_job(job: dict[str, Any]) -> None:
    with _db_lock:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO training_jobs (
                    job_id, character_id, character_name, trigger_word, repeats,
                    epochs, network_dim, network_alpha, output_name, status, stage,
                    progress_percent, current_step, total_steps, current_epoch,
                    total_epochs, eta, speed, avg_loss, started_at, finished_at,
                    log_path, output_dir, lora_path, lora_name, error
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                )
                ON CONFLICT(job_id) DO UPDATE SET
                    character_id = excluded.character_id,
                    character_name = excluded.character_name,
                    trigger_word = excluded.trigger_word,
                    repeats = excluded.repeats,
                    epochs = excluded.epochs,
                    network_dim = excluded.network_dim,
                    network_alpha = excluded.network_alpha,
                    output_name = excluded.output_name,
                    status = excluded.status,
                    stage = excluded.stage,
                    progress_percent = excluded.progress_percent,
                    current_step = excluded.current_step,
                    total_steps = excluded.total_steps,
                    current_epoch = excluded.current_epoch,
                    total_epochs = excluded.total_epochs,
                    eta = excluded.eta,
                    speed = excluded.speed,
                    avg_loss = excluded.avg_loss,
                    started_at = excluded.started_at,
                    finished_at = excluded.finished_at,
                    log_path = excluded.log_path,
                    output_dir = excluded.output_dir,
                    lora_path = excluded.lora_path,
                    lora_name = excluded.lora_name,
                    error = excluded.error
                """,
                (
                    job["job_id"],
                    job.get("character_id"),
                    job.get("character_name") or "Character",
                    job.get("trigger_word") or "",
                    job.get("repeats"),
                    job.get("epochs"),
                    job.get("network_dim"),
                    job.get("network_alpha"),
                    job.get("output_name"),
                    job.get("status") or "running",
                    job.get("stage") or "preparing_dataset",
                    float(job.get("progress_percent") or 0.0),
                    int(job.get("current_step") or 0),
                    int(job.get("total_steps") or 0),
                    int(job.get("current_epoch") or 0),
                    int(job.get("total_epochs") or 0),
                    job.get("eta"),
                    job.get("speed"),
                    job.get("avg_loss"),
                    job.get("started_at"),
                    job.get("finished_at"),
                    job.get("log_path"),
                    job.get("output_dir"),
                    job.get("lora_path"),
                    job.get("lora_name"),
                    job.get("error"),
                ),
            )
            conn.commit()
        finally:
            conn.close()


def get_training_job_raw(job_id: str) -> dict[str, Any] | None:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM training_jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


def list_training_jobs_raw() -> list[dict[str, Any]]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM training_jobs ORDER BY COALESCE(started_at, finished_at, '') DESC"
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def sync_existing_loras_and_jobs(comfy_loras_dir: Path) -> None:
    """Auto-discover existing LoRAs and training outputs without hardcoded IDs."""
    comfy_loras_dir.mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    lora_files = sorted(
        p for p in comfy_loras_dir.iterdir()
        if p.is_file() and p.suffix.lower() == ".safetensors"
    )

    # Index training_outputs folders by lora filename they contain
    output_index: dict[str, Path] = {}
    if OUTPUT_DIR.is_dir():
        for job_dir in OUTPUT_DIR.iterdir():
            if not job_dir.is_dir():
                continue
            for safetensor in job_dir.glob("*.safetensors"):
                output_index[safetensor.name] = job_dir

    for lora_path in lora_files:
        lora_name = lora_path.name
        existing_char = get_character_by_lora(lora_name)
        if existing_char is not None:
            continue

        mtime_iso = datetime.fromtimestamp(
            lora_path.stat().st_mtime, tz=timezone.utc
        ).isoformat()

        char_id = _stable_id_from_lora(lora_name)
        name = _friendly_name_from_lora(lora_name)
        trigger_word = ""
        thumb_path: str | None = None
        job_id: str | None = None
        epochs: int | None = None
        repeats: int | None = None
        image_count: int | None = None
        total_steps: int | None = None
        final_loss: float | None = None
        trained_at = mtime_iso
        created_at = mtime_iso

        job_dir = output_index.get(lora_name)
        if job_dir is not None:
            job_id = job_dir.name
            log_path = job_dir / "training.log"
            if log_path.is_file():
                log_text = log_path.read_text(encoding="utf-8", errors="replace")
                parsed = parse_training_log(log_text, status="completed")
                epochs = parsed["total_epochs"] or None
                repeats = parsed["repeats"]
                image_count = parsed["image_count"]
                total_steps = parsed["total_steps"] or None
                final_loss = parsed["avg_loss"]
                if parsed["started_at"]:
                    created_at = parsed["started_at"]
                if parsed["finished_at"]:
                    trained_at = parsed["finished_at"]

                subset_dir = _find_dataset_dir_in_log(log_text)
                if subset_dir is not None:
                    cap_trigger, cap_name, first_img, img_cnt = _extract_caption_metadata(subset_dir)
                    if cap_trigger:
                        trigger_word = cap_trigger
                    if cap_name:
                        name = cap_name.title() if cap_name.islower() else cap_name
                    if first_img:
                        thumb_path = first_img
                    if image_count is None and img_cnt:
                        image_count = img_cnt
                    # Use the dataset character directory ID if it exists and is unused
                    parent_id = subset_dir.parent.name
                    if parent_id and get_character_raw(parent_id) is None:
                        char_id = parent_id

                upsert_training_job(
                    {
                        "job_id": job_id,
                        "character_id": char_id,
                        "character_name": name,
                        "trigger_word": trigger_word,
                        "repeats": repeats,
                        "epochs": epochs,
                        "network_dim": None,
                        "network_alpha": None,
                        "output_name": Path(lora_name).stem,
                        "status": "completed",
                        "stage": "completed",
                        "progress_percent": 100.0,
                        "current_step": total_steps or 0,
                        "total_steps": total_steps or 0,
                        "current_epoch": epochs or 0,
                        "total_epochs": epochs or 0,
                        "eta": None,
                        "speed": parsed["speed"],
                        "avg_loss": final_loss,
                        "started_at": created_at,
                        "finished_at": trained_at,
                        "log_path": str(log_path),
                        "output_dir": str(job_dir),
                        "lora_path": str(lora_path),
                        "lora_name": lora_name,
                        "error": None,
                    }
                )

        upsert_character(
            {
                "id": char_id,
                "name": name,
                "trigger_word": trigger_word,
                "lora_name": lora_name,
                "status": "completed",
                "thumbnail_path": thumb_path,
                "training_job_id": job_id,
                "epochs": epochs,
                "repeats": repeats,
                "image_count": image_count,
                "total_steps": total_steps,
                "final_loss": final_loss,
                "created_at": created_at,
                "trained_at": trained_at,
            }
        )


# ---------------------------------------------------------
# GALLERY CRUD
# ---------------------------------------------------------

def save_gallery_image(
    *,
    prompt_id: str,
    image_bytes: bytes,
    original_filename: str,
    meta: dict[str, Any],
) -> dict[str, Any]:
    with _db_lock:
        conn = _connect()
        try:
            existing = conn.execute(
                "SELECT * FROM gallery_images WHERE prompt_id = ?", (prompt_id,)
            ).fetchone()
            if existing is not None:
                return format_gallery_item(dict(existing))
        finally:
            conn.close()

    GALLERY_DIR.mkdir(parents=True, exist_ok=True)
    image_id = uuid.uuid4().hex[:12]
    ext = Path(original_filename).suffix.lower()
    if ext not in IMAGE_EXTENSIONS:
        ext = ".png"
    saved_filename = f"{image_id}{ext}"
    (GALLERY_DIR / saved_filename).write_bytes(image_bytes)

    now = utc_now_iso()
    record = {
        "id": image_id,
        "prompt_id": prompt_id,
        "filename": saved_filename,
        "original_filename": original_filename,
        "prompt": meta.get("prompt") or "",
        "negative_prompt": meta.get("negative_prompt") or "",
        "workflow_name": meta.get("workflow_name"),
        "lora_name": meta.get("lora_name"),
        "character_id": meta.get("character_id"),
        "character_name": meta.get("character_name"),
        "lora_strength": meta.get("lora_strength"),
        "mode": meta.get("mode") or "generate",
        "source_image_id": meta.get("source_image_id"),
        "denoise": meta.get("denoise"),
        "width": meta.get("width"),
        "height": meta.get("height"),
        "steps": meta.get("steps"),
        "cfg": meta.get("cfg"),
        "seed": meta.get("seed"),
        "checkpoint_name": meta.get("checkpoint_name"),
        "loras_json": json.dumps(meta.get("loras") or []),
        "sampler_name": meta.get("sampler_name"),
        "scheduler": meta.get("scheduler"),
        "highres_refine": 1 if meta.get("highres_refine") else 0,
        "created_at": now,
    }

    with _db_lock:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO gallery_images (
                    id, prompt_id, filename, original_filename, prompt, negative_prompt,
                    workflow_name, lora_name, character_id, character_name, lora_strength,
                    mode, source_image_id, denoise, width, height, steps, cfg, seed,
                    checkpoint_name, loras_json, sampler_name, scheduler, highres_refine, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                tuple(record[k] for k in (
                    "id", "prompt_id", "filename", "original_filename", "prompt",
                    "negative_prompt", "workflow_name", "lora_name", "character_id",
                    "character_name", "lora_strength", "mode", "source_image_id",
                    "denoise", "width", "height", "steps", "cfg", "seed",
                    "checkpoint_name", "loras_json", "sampler_name", "scheduler",
                    "highres_refine", "created_at",
                )),
            )
            conn.commit()
        finally:
            conn.close()

    return format_gallery_item(record)


def format_gallery_item(row: dict[str, Any]) -> dict[str, Any]:
    loras_list: list[dict[str, Any]] = []
    raw_loras = row.get("loras_json")
    if raw_loras:
        try:
            parsed = json.loads(raw_loras)
            if isinstance(parsed, list):
                loras_list = parsed
        except (ValueError, TypeError):
            loras_list = []
    if not loras_list and row.get("lora_name"):
        loras_list = [
            {
                "lora_name": row["lora_name"],
                "character_name": row.get("character_name"),
                "strength_model": row.get("lora_strength") if row.get("lora_strength") is not None else 0.75,
                "strength_clip": row.get("lora_strength") if row.get("lora_strength") is not None else 0.75,
                "enabled": True,
            }
        ]
    return {
        "id": row["id"],
        "filename": row["filename"],
        "original_filename": row.get("original_filename") or row["filename"],
        "image_url": f"/api/gallery/{row['id']}/image",
        "prompt": row.get("prompt") or "",
        "negative_prompt": row.get("negative_prompt") or "",
        "workflow_name": row.get("workflow_name"),
        "checkpoint_name": row.get("checkpoint_name"),
        "lora_name": row.get("lora_name"),
        "character_id": row.get("character_id"),
        "character_name": row.get("character_name"),
        "lora_strength": row.get("lora_strength"),
        "loras": loras_list,
        "mode": row.get("mode") or "generate",
        "source_image_id": row.get("source_image_id"),
        "denoise": row.get("denoise"),
        "width": row.get("width"),
        "height": row.get("height"),
        "steps": row.get("steps"),
        "cfg": row.get("cfg"),
        "sampler_name": row.get("sampler_name"),
        "scheduler": row.get("scheduler"),
        "highres_refine": bool(row.get("highres_refine")),
        "seed": row.get("seed"),
        "created_at": row.get("created_at"),
    }


def list_gallery_images(limit: int = 200) -> list[dict[str, Any]]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM gallery_images ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [format_gallery_item(dict(r)) for r in rows]
        finally:
            conn.close()


def get_gallery_image_raw(image_id: str) -> dict[str, Any] | None:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM gallery_images WHERE id = ?", (image_id,)
            ).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


def get_gallery_image_by_prompt(prompt_id: str) -> dict[str, Any] | None:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM gallery_images WHERE prompt_id = ?", (prompt_id,)
            ).fetchone()
            return format_gallery_item(dict(row)) if row else None
        finally:
            conn.close()


def delete_gallery_image(image_id: str) -> bool:
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT filename FROM gallery_images WHERE id = ?", (image_id,)
            ).fetchone()
            if row is None:
                return False
            filename = row["filename"]
            conn.execute("DELETE FROM gallery_images WHERE id = ?", (image_id,))
            conn.commit()
        finally:
            conn.close()

    file_path = (GALLERY_DIR / filename).resolve()
    if file_path.is_file() and file_path.parent == GALLERY_DIR.resolve():
        try:
            file_path.unlink()
        except OSError:
            pass
    return True


# ---------------------------------------------------------
# SETTINGS CRUD
# ---------------------------------------------------------

def get_settings() -> dict[str, Any]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
            result = dict(DEFAULT_SETTINGS)
            for r in rows:
                try:
                    result[r["key"]] = json.loads(r["value"])
                except (ValueError, TypeError):
                    result[r["key"]] = r["value"]
            return result
        finally:
            conn.close()


def update_settings(updates: dict[str, Any]) -> dict[str, Any]:
    allowed = set(DEFAULT_SETTINGS.keys())
    with _db_lock:
        conn = _connect()
        try:
            for key, value in updates.items():
                if key in allowed and value is not None:
                    conn.execute(
                        """
                        INSERT INTO app_settings (key, value) VALUES (?, ?)
                        ON CONFLICT(key) DO UPDATE SET value = excluded.value
                        """,
                        (key, json.dumps(value)),
                    )
            conn.commit()
        finally:
            conn.close()
    return get_settings()


# ---------------------------------------------------------
# MODEL FAMILY OVERRIDES
# ---------------------------------------------------------

def get_model_overrides() -> dict[str, str]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute("SELECT key, family FROM model_overrides").fetchall()
            return {r["key"]: r["family"] for r in rows}
        finally:
            conn.close()


def set_model_override(model_type: str, filename: str, family: str | None) -> None:
    key = f"{model_type}:{filename}"
    with _db_lock:
        conn = _connect()
        try:
            if not family or family == "auto":
                conn.execute("DELETE FROM model_overrides WHERE key = ?", (key,))
            else:
                conn.execute(
                    """
                    INSERT INTO model_overrides (key, model_type, filename, family, updated_at)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET family = excluded.family, updated_at = excluded.updated_at
                    """,
                    (key, model_type, filename, family, utc_now_iso()),
                )
            conn.commit()
        finally:
            conn.close()


# ---------------------------------------------------------
# SAVED LORA COMBINATION PRESETS
# ---------------------------------------------------------

def list_lora_presets() -> list[dict[str, Any]]:
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT id, name, loras_json, created_at FROM lora_presets ORDER BY created_at DESC"
            ).fetchall()
            out = []
            for r in rows:
                try:
                    loras = json.loads(r["loras_json"])
                except (ValueError, TypeError):
                    loras = []
                out.append({
                    "id": r["id"],
                    "name": r["name"],
                    "loras": loras,
                    "created_at": r["created_at"],
                })
            return out
        finally:
            conn.close()


def save_lora_preset(name: str, loras: list[dict[str, Any]]) -> dict[str, Any]:
    preset_id = uuid.uuid4().hex[:12]
    now = utc_now_iso()
    with _db_lock:
        conn = _connect()
        try:
            conn.execute(
                "INSERT INTO lora_presets (id, name, loras_json, created_at) VALUES (?, ?, ?, ?)",
                (preset_id, name.strip(), json.dumps(loras), now),
            )
            conn.commit()
        finally:
            conn.close()
    return {"id": preset_id, "name": name.strip(), "loras": loras, "created_at": now}


def delete_lora_preset(preset_id: str) -> bool:
    with _db_lock:
        conn = _connect()
        try:
            cur = conn.execute("DELETE FROM lora_presets WHERE id = ?", (preset_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()
