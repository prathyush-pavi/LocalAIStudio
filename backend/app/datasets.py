from __future__ import annotations

import hashlib
import io
import re
import shutil
import uuid
import zipfile
from pathlib import Path
from typing import Any

from .config import get_datasets_dir
from .storage import IMAGE_EXTENSIONS, _connect, _db_lock, upsert_character, utc_now_iso

MAX_IMAGE_BYTES = 20 * 1024 * 1024
MAX_ZIP_BYTES = 500 * 1024 * 1024
MAX_ZIP_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024
MAX_ZIP_FILES = 300
MAX_COMPRESSION_RATIO = 25

IMAGE_SIGNATURES = {
    ".png": (b"\x89PNG\r\n\x1a\n",),
    ".jpg": (b"\xff\xd8\xff",),
    ".jpeg": (b"\xff\xd8\xff",),
    ".webp": (b"RIFF",),
}


def validate_image_bytes(data: bytes, extension: str) -> bool:
    ext = extension.lower()
    if ext == ".webp":
        return len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP"
    sigs = IMAGE_SIGNATURES.get(ext, ())
    return any(data.startswith(sig) for sig in sigs)


def init_datasets_table() -> None:
    with _db_lock:
        conn = _connect()
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS datasets (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    trigger_word TEXT NOT NULL DEFAULT '',
                    repeats INTEGER NOT NULL DEFAULT 10,
                    source TEXT NOT NULL DEFAULT 'upload',
                    source_ref TEXT,
                    thumbnail_path TEXT,
                    image_count INTEGER NOT NULL DEFAULT 0,
                    caption_count INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.commit()
        finally:
            conn.close()


def _find_subset_dir(dataset_dir: Path, preferred_repeats: int | None = None) -> tuple[Path | None, int]:
    if not dataset_dir.is_dir():
        return None, preferred_repeats or 10
    if preferred_repeats is not None:
        candidate = dataset_dir / f"{preferred_repeats}_{dataset_dir.name}"
        if candidate.is_dir():
            return candidate, preferred_repeats
    for child in sorted(dataset_dir.iterdir()):
        if child.is_dir():
            m = re.match(r"^(\d+)_(.+)$", child.name)
            if m:
                return child, int(m.group(1))
    return None, preferred_repeats or 10


def validate_dataset_dir(dataset_dir: Path, repeats: int | None = None) -> dict[str, Any]:
    """Inspect a Kohya dataset directory for images, captions, missing captions, duplicates, and corrupt files."""
    subset_dir, detected_repeats = _find_subset_dir(dataset_dir, repeats)
    if subset_dir is None:
        return {
            "ready": False,
            "subset_dir": None,
            "repeats": detected_repeats,
            "image_count": 0,
            "caption_count": 0,
            "missing_captions": [],
            "duplicate_groups": [],
            "invalid_files": [],
            "images": [],
            "warnings": ["No Kohya subset folder (<repeats>_<id>) found."],
        }

    hashes: dict[str, list[str]] = {}
    images_info: list[dict[str, Any]] = []
    missing_captions: list[str] = []
    invalid_files: list[str] = []
    caption_count = 0

    for entry in sorted(subset_dir.iterdir()):
        if not entry.is_file():
            continue
        ext = entry.suffix.lower()
        if ext == ".txt":
            continue
        if ext not in IMAGE_EXTENSIONS:
            invalid_files.append(entry.name)
            continue

        raw = entry.read_bytes()
        valid_img = validate_image_bytes(raw, ext)
        if not valid_img:
            invalid_files.append(entry.name)

        h = hashlib.sha256(raw).hexdigest()
        hashes.setdefault(h, []).append(entry.name)

        cap_path = entry.with_suffix(".txt")
        caption_text = ""
        has_caption = False
        if cap_path.is_file():
            caption_text = cap_path.read_text(encoding="utf-8", errors="replace").strip()
            has_caption = bool(caption_text)
        if has_caption:
            caption_count += 1
        else:
            missing_captions.append(entry.name)

        images_info.append({
            "filename": entry.name,
            "size_bytes": len(raw),
            "sha256_short": h[:10],
            "valid": valid_img,
            "has_caption": has_caption,
            "caption": caption_text,
        })

    duplicate_groups = [names for names in hashes.values() if len(names) > 1]
    warnings: list[str] = []
    if len(images_info) < 2:
        warnings.append("At least 2 valid images are required for LoRA training.")
    elif len(images_info) < 8:
        warnings.append("Tip: 10–25 varied images typically produce stronger character likeness.")
    if missing_captions:
        warnings.append(f"{len(missing_captions)} image(s) are missing captions. Use Auto-caption before training.")
    if duplicate_groups:
        warnings.append(f"{len(duplicate_groups)} duplicate image group(s) detected.")
    if invalid_files:
        warnings.append(f"{len(invalid_files)} invalid or unsupported file(s) found.")

    ready = (
        len(images_info) >= 2
        and len(missing_captions) == 0
        and all(img["valid"] for img in images_info)
    )

    return {
        "ready": ready,
        "subset_dir": subset_dir.name,
        "repeats": detected_repeats,
        "image_count": len(images_info),
        "caption_count": caption_count,
        "missing_captions": missing_captions,
        "duplicate_groups": duplicate_groups,
        "invalid_files": invalid_files,
        "images": images_info,
        "warnings": warnings,
    }


def create_dataset_record(
    *,
    dataset_id: str,
    name: str,
    trigger_word: str,
    repeats: int,
    source: str,
    source_ref: str | None,
    thumbnail_path: str | None,
    validation: dict[str, Any],
) -> dict[str, Any]:
    init_datasets_table()
    now = utc_now_iso()
    with _db_lock:
        conn = _connect()
        try:
            conn.execute(
                """
                INSERT INTO datasets (
                    id, name, trigger_word, repeats, source, source_ref,
                    thumbnail_path, image_count, caption_count, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    trigger_word = excluded.trigger_word,
                    repeats = excluded.repeats,
                    thumbnail_path = COALESCE(excluded.thumbnail_path, datasets.thumbnail_path),
                    image_count = excluded.image_count,
                    caption_count = excluded.caption_count
                """,
                (
                    dataset_id,
                    name,
                    trigger_word,
                    int(repeats),
                    source,
                    source_ref,
                    thumbnail_path,
                    int(validation["image_count"]),
                    int(validation["caption_count"]),
                    now,
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
            return _format_dataset(dict(row), validation)
        finally:
            conn.close()


def _format_dataset(row: dict[str, Any], validation: dict[str, Any] | None = None) -> dict[str, Any]:
    ds_id = row["id"]
    datasets_dir = get_datasets_dir()
    ds_dir = datasets_dir / ds_id
    if validation is None:
        validation = validate_dataset_dir(ds_dir, repeats=row.get("repeats"))

    thumb_url = None
    if validation["images"]:
        thumb_url = f"/api/datasets/{ds_id}/file/{validation['images'][0]['filename']}"

    return {
        "id": ds_id,
        "name": row["name"],
        "trigger_word": row.get("trigger_word") or "",
        "repeats": validation["repeats"] or row.get("repeats") or 10,
        "source": row.get("source") or "upload",
        "source_ref": row.get("source_ref"),
        "thumbnail_url": thumb_url,
        "image_count": validation["image_count"],
        "caption_count": validation["caption_count"],
        "missing_caption_count": len(validation["missing_captions"]),
        "duplicate_group_count": len(validation["duplicate_groups"]),
        "invalid_file_count": len(validation["invalid_files"]),
        "ready": validation["ready"],
        "warnings": validation["warnings"],
        "created_at": row.get("created_at"),
    }


def sync_existing_datasets() -> None:
    """Auto-register pre-existing training_data/ folders (e.g. Dr Doom, max) without altering files."""
    init_datasets_table()
    datasets_dir = get_datasets_dir()
    if not datasets_dir.is_dir():
        return

    with _db_lock:
        conn = _connect()
        try:
            existing_ids = {r[0] for r in conn.execute("SELECT id FROM datasets").fetchall()}
            char_map = {
                r["id"]: dict(r)
                for r in conn.execute("SELECT id, name, trigger_word, created_at FROM characters").fetchall()
            }
        finally:
            conn.close()

    for child in sorted(datasets_dir.iterdir()):
        if not child.is_dir() or child.name in existing_ids:
            continue
        subset_dir, repeats = _find_subset_dir(child)
        if subset_dir is None:
            continue
        validation = validate_dataset_dir(child, repeats=repeats)
        ch = char_map.get(child.name)
        name = ch["name"] if ch else child.name
        trigger = ch["trigger_word"] if ch else ""
        if not trigger and validation["images"]:
            first_cap = validation["images"][0].get("caption") or ""
            if "," in first_cap:
                trigger = first_cap.split(",", 1)[0].strip()
        thumb = str(subset_dir / validation["images"][0]["filename"]) if validation["images"] else None
        create_dataset_record(
            dataset_id=child.name,
            name=name,
            trigger_word=trigger,
            repeats=repeats,
            source="existing",
            source_ref=None,
            thumbnail_path=thumb,
            validation=validation,
        )


def list_datasets() -> list[dict[str, Any]]:
    sync_existing_datasets()
    with _db_lock:
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM datasets ORDER BY created_at DESC").fetchall()
            return [_format_dataset(dict(r)) for r in rows]
        finally:
            conn.close()


def get_dataset_detail(dataset_id: str) -> dict[str, Any] | None:
    sync_existing_datasets()
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
            if row is None:
                return None
            raw = dict(row)
        finally:
            conn.close()

    ds_dir = get_datasets_dir() / dataset_id
    validation = validate_dataset_dir(ds_dir, repeats=raw.get("repeats"))
    summary = _format_dataset(raw, validation)
    images_with_urls = [
        {
            **img,
            "image_url": f"/api/datasets/{dataset_id}/file/{img['filename']}",
        }
        for img in validation["images"]
    ]
    return {
        **summary,
        "validation": {
            **validation,
            "images": images_with_urls,
        },
    }


def get_dataset_image_path(dataset_id: str, filename: str) -> Path | None:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", dataset_id):
        return None
    if Path(filename).name != filename or "/" in filename or "\\" in filename:
        return None
    ds_dir = get_datasets_dir() / dataset_id
    subset_dir, _ = _find_subset_dir(ds_dir)
    if subset_dir is None:
        return None
    target = (subset_dir / filename).resolve()
    if not target.is_file() or target.parent != subset_dir.resolve():
        return None
    if target.suffix.lower() not in IMAGE_EXTENSIONS:
        return None
    return target


def update_dataset_caption(dataset_id: str, filename: str, caption: str) -> dict[str, Any]:
    img_path = get_dataset_image_path(dataset_id, filename)
    if img_path is None:
        raise FileNotFoundError("Dataset image not found.")
    cap_path = img_path.with_suffix(".txt")
    cap_path.write_text(caption.strip(), encoding="utf-8")
    detail = get_dataset_detail(dataset_id)
    if detail is None:
        raise FileNotFoundError("Dataset not found.")
    return detail


def auto_caption_missing(dataset_id: str, trigger_word: str | None = None) -> dict[str, Any]:
    detail = get_dataset_detail(dataset_id)
    if detail is None:
        raise FileNotFoundError("Dataset not found.")
    ds_dir = get_datasets_dir() / dataset_id
    subset_dir, _ = _find_subset_dir(ds_dir, preferred_repeats=detail["repeats"])
    if subset_dir is None:
        raise FileNotFoundError("Dataset subset folder is missing.")

    tw = (trigger_word or detail["trigger_word"] or "").strip()
    if not tw:
        raise ValueError("Set a trigger word before auto-captioning.")

    filled = 0
    for img in detail["validation"]["images"]:
        if not img["has_caption"]:
            cap_path = (subset_dir / img["filename"]).with_suffix(".txt")
            cap_path.write_text(f"{tw}, {detail['name']}", encoding="utf-8")
            filled += 1

    with _db_lock:
        conn = _connect()
        try:
            conn.execute("UPDATE datasets SET trigger_word = ? WHERE id = ?", (tw, dataset_id))
            conn.commit()
        finally:
            conn.close()

    updated = get_dataset_detail(dataset_id)
    return {"filled": filled, "dataset": updated}


def import_zip_dataset(
    *,
    zip_bytes: bytes,
    name: str,
    trigger_word: str,
    repeats: int = 10,
) -> dict[str, Any]:
    """Safely extract images and paired .txt captions from a ZIP archive into a Kohya dataset."""
    if len(zip_bytes) > MAX_ZIP_BYTES:
        raise ValueError("ZIP archive exceeds the 500 MB limit.")
    if not zipfile.is_zipfile(io.BytesIO(zip_bytes)):
        raise ValueError("Uploaded file is not a valid ZIP archive.")

    datasets_dir = get_datasets_dir()
    free_bytes = shutil.disk_usage(str(datasets_dir)).free
    if free_bytes < 512 * 1024 * 1024:
        raise RuntimeError("Insufficient disk space (< 512 MB free).")

    clean_name = name.strip()
    clean_trigger = trigger_word.strip()
    if not clean_name:
        raise ValueError("Dataset name is required.")
    if clean_trigger and not re.fullmatch(r"[A-Za-z0-9_]{2,100}", clean_trigger):
        raise ValueError("Trigger word must use only letters, numbers, and underscores (min 2 chars).")

    dataset_id = uuid.uuid4().hex[:12]
    dataset_dir = datasets_dir / dataset_id
    subset_dir = dataset_dir / f"{repeats}_{dataset_id}"

    # Inspect entries first with strict Zip Slip and bomb guards
    images_by_key: dict[str, tuple[str, bytes]] = {}
    captions_by_key: dict[str, str] = {}
    skipped_files: list[str] = []
    total_uncompressed = 0

    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        infos = zf.infolist()
        if len(infos) > MAX_ZIP_FILES:
            raise ValueError(f"ZIP contains too many entries ({len(infos)} > {MAX_ZIP_FILES}).")

        for info in infos:
            if info.is_dir():
                continue
            raw_name = info.filename.replace("\\", "/")
            # Reject absolute paths, drive letters, and path traversal
            if raw_name.startswith("/") or ".." in raw_name.split("/") or re.match(r"^[A-Za-z]:", raw_name):
                raise ValueError(f"Unsafe path detected inside ZIP archive: {info.filename}")
            # Reject POSIX symlinks (external_attr >> 16 top nibble 0xA)
            if ((info.external_attr >> 16) & 0xF000) == 0xA000:
                skipped_files.append(info.filename)
                continue

            base_name = Path(raw_name).name
            if not base_name or base_name.startswith(".") or "__MACOSX" in raw_name:
                continue

            # Decompression bomb guard
            if info.compress_size > 0 and (info.file_size / info.compress_size) > MAX_COMPRESSION_RATIO:
                raise ValueError(f"Suspicious compression ratio in archive entry: {base_name}")
            total_uncompressed += info.file_size
            if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                raise ValueError("Uncompressed archive exceeds the 1 GB safety limit.")

            ext = Path(base_name).suffix.lower()
            stem_key = str(Path(raw_name).with_suffix("")).replace("\\", "/").lower()
            if ext in IMAGE_EXTENSIONS:
                if info.file_size > MAX_IMAGE_BYTES:
                    skipped_files.append(base_name)
                    continue
                data = zf.read(info)
                if not validate_image_bytes(data, ext):
                    skipped_files.append(base_name)
                    continue
                images_by_key[stem_key] = (ext, data)
            elif ext == ".txt":
                if info.file_size > 64 * 1024:
                    skipped_files.append(base_name)
                    continue
                raw_txt = zf.read(info).decode("utf-8", errors="replace").strip()
                if raw_txt:
                    captions_by_key[stem_key] = raw_txt
            else:
                skipped_files.append(base_name)

    if len(images_by_key) < 2:
        raise ValueError("ZIP archive must contain at least 2 valid PNG, JPG, JPEG, or WEBP images.")

    try:
        subset_dir.mkdir(parents=True, exist_ok=False)
        first_thumb: str | None = None
        captions_preserved = 0
        for idx, (stem_key, (ext, img_data)) in enumerate(sorted(images_by_key.items()), start=1):
            out_name = f"image_{idx:03d}{ext}"
            out_path = subset_dir / out_name
            out_path.write_bytes(img_data)
            if first_thumb is None:
                first_thumb = str(out_path)
            if stem_key in captions_by_key:
                captions_preserved += 1
                out_path.with_suffix(".txt").write_text(captions_by_key[stem_key], encoding="utf-8")
    except Exception:
        if dataset_dir.exists():
            shutil.rmtree(dataset_dir, ignore_errors=True)
        raise

    validation = validate_dataset_dir(dataset_dir, repeats=repeats)
    record = create_dataset_record(
        dataset_id=dataset_id,
        name=clean_name,
        trigger_word=clean_trigger,
        repeats=repeats,
        source="zip",
        source_ref=None,
        thumbnail_path=first_thumb,
        validation=validation,
    )
    upsert_character({
        "id": dataset_id,
        "name": clean_name,
        "trigger_word": clean_trigger,
        "status": "uploaded",
        "thumbnail_path": first_thumb,
        "repeats": repeats,
        "image_count": validation["image_count"],
        "created_at": utc_now_iso(),
    })

    return {
        "dataset": record,
        "validation": validation,
        "captions_preserved": captions_preserved,
        "skipped_files": skipped_files,
    }


def delete_dataset(dataset_id: str) -> bool:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", dataset_id):
        raise ValueError("Invalid dataset ID.")
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute("SELECT id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
            if row is None:
                return False
            # Also verify no character with a trained LoRA is accidentally wiped
            ch = conn.execute("SELECT lora_name FROM characters WHERE id = ?", (dataset_id,)).fetchone()
            conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
            if ch and not ch["lora_name"]:
                conn.execute("DELETE FROM characters WHERE id = ?", (dataset_id,))
            conn.commit()
        finally:
            conn.close()

    ds_dir = (get_datasets_dir() / dataset_id).resolve()
    if ds_dir.is_dir() and ds_dir.parent == get_datasets_dir().resolve():
        shutil.rmtree(ds_dir, ignore_errors=True)
    return True
