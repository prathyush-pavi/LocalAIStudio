from __future__ import annotations

import json
import shutil
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from .config import get_all_model_dirs, get_datasets_dir, get_gallery_dir
from .models_engine import (
    ARCHITECTURE_BLUEPRINTS,
    FAMILY_LABELS,
    MODEL_TYPE_LABELS,
    inspect_model_file,
)
from .storage import (
    _connect,
    _db_lock,
    get_model_overrides,
    list_characters,
    utc_now_iso,
)

MODEL_FILE_EXTS = {".safetensors", ".gguf", ".ckpt", ".pt", ".pth", ".bin"}
PROTECTED_USER_LORAS = {"dr_doom_64f7e474.safetensors", "max_4b924649.safetensors"}


def init_model_registry_table() -> None:
    with _db_lock:
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS model_registry (
                    id TEXT PRIMARY KEY,
                    display_name TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'local',
                    source_url TEXT NOT NULL DEFAULT '',
                    architecture TEXT NOT NULL DEFAULT 'unknown',
                    model_type TEXT NOT NULL DEFAULT 'checkpoint',
                    version TEXT NOT NULL DEFAULT '',
                    install_path TEXT NOT NULL UNIQUE,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    sha256 TEXT,
                    status TEXT NOT NULL DEFAULT 'installed',
                    confidence TEXT NOT NULL DEFAULT 'low',
                    evidence TEXT NOT NULL DEFAULT '',
                    compatibility_json TEXT NOT NULL DEFAULT '{}',
                    dependencies_json TEXT NOT NULL DEFAULT '[]',
                    associated_files_json TEXT NOT NULL DEFAULT '[]',
                    origin TEXT NOT NULL DEFAULT 'local_discovered',
                    protected INTEGER NOT NULL DEFAULT 0,
                    installed_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )
            conn.commit()
        finally:
            conn.close()


def _is_within_approved_dirs(target: Path) -> bool:
    try:
        resolved = target.resolve()
    except OSError:
        return False
    for d in get_all_model_dirs().values():
        try:
            base = d.resolve()
            if resolved == base or base in resolved.parents:
                return True
        except OSError:
            continue
    return False


def _dir_size_bytes(path: Path) -> int:
    if not path.exists():
        return 0
    total = 0
    for p in path.rglob("*"):
        if p.is_file():
            try:
                total += p.stat().st_size
            except OSError:
                pass
    return total


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    for json_col, default in (
        ("compatibility_json", {}),
        ("dependencies_json", []),
        ("associated_files_json", []),
    ):
        raw = d.pop(json_col, None)
        key = json_col.replace("_json", "")
        try:
            d[key] = json.loads(raw) if raw else default
        except ValueError:
            d[key] = default
    d["protected"] = bool(d.get("protected"))
    d["architecture_label"] = FAMILY_LABELS.get(d.get("architecture", "unknown"), d.get("architecture", "unknown"))
    d["model_type_label"] = MODEL_TYPE_LABELS.get(d.get("model_type", "other"), d.get("model_type", "other"))
    return d


def sync_model_registry() -> list[dict[str, Any]]:
    """Synchronize SQLite model_registry with actual files on disk across all ComfyUI model dirs."""
    init_model_registry_table()
    model_dirs = get_all_model_dirs()
    overrides = get_model_overrides()
    chars = list_characters(model_dirs["lora"])
    char_by_lora = {c["lora_name"]: c for c in chars if c.get("lora_name")}
    now = utc_now_iso()

    seen_paths: set[str] = set()

    with _db_lock:
        conn = _connect()
        try:
            existing_rows = conn.execute("SELECT * FROM model_registry").fetchall()
            by_path = {r["install_path"]: dict(r) for r in existing_rows}

            for mtype, directory in model_dirs.items():
                if not directory.is_dir():
                    continue
                for file_path in sorted(directory.iterdir()):
                    if not file_path.is_file():
                        continue
                    if file_path.suffix.lower() not in MODEL_FILE_EXTS:
                        continue

                    resolved_str = str(file_path.resolve())
                    seen_paths.add(resolved_str)
                    existing = by_path.get(resolved_str)

                    # Skip records explicitly removed from library unless rediscovered via explicit scan?
                    # Keep removed status if user clicked "Remove from library" until re-registered.
                    override_key = f"{'checkpoint' if mtype in ('checkpoint', 'diffusion_model', 'unet') else mtype}:{file_path.name}"
                    manual_family = overrides.get(override_key)

                    inspected = inspect_model_file(file_path, mtype, manual_family=manual_family)
                    effective_type = mtype if mtype != "unet" else "diffusion_model"
                    if effective_type == "clip":
                        effective_type = "text_encoder"

                    is_char_lora = file_path.name in char_by_lora or file_path.name in PROTECTED_USER_LORAS
                    origin = "user_trained" if is_char_lora else (
                        existing["origin"] if existing else "local_discovered"
                    )
                    protected = 1 if (is_char_lora or (existing and existing.get("protected"))) else 0

                    if existing:
                        new_status = "removed" if existing["status"] == "removed" else (
                            "installed" if inspected["valid"] else "incomplete"
                        )
                        conn.execute(
                            """
                            UPDATE model_registry
                            SET architecture = ?, model_type = ?, size_bytes = ?, status = ?,
                                confidence = ?, evidence = ?, origin = ?, protected = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (
                                inspected["family"],
                                effective_type,
                                inspected["size_bytes"],
                                new_status,
                                inspected["confidence"],
                                inspected["evidence"],
                                origin,
                                protected,
                                now,
                                existing["id"],
                            ),
                        )
                    else:
                        char_info = char_by_lora.get(file_path.name)
                        display_name = (
                            char_info["name"]
                            if char_info
                            else file_path.stem.replace("_", " ")
                        )
                        model_id = f"mdl_{uuid.uuid4().hex[:12]}"
                        conn.execute(
                            """
                            INSERT INTO model_registry (
                                id, display_name, filename, source, source_url, architecture,
                                model_type, version, install_path, size_bytes, sha256, status,
                                confidence, evidence, compatibility_json, dependencies_json,
                                associated_files_json, origin, protected, installed_at, updated_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                model_id,
                                display_name,
                                file_path.name,
                                "local",
                                "",
                                inspected["family"],
                                effective_type,
                                "",
                                resolved_str,
                                inspected["size_bytes"],
                                None,
                                "installed" if inspected["valid"] else "incomplete",
                                inspected["confidence"],
                                inspected["evidence"],
                                json.dumps({"workflow_supported": inspected["workflow_supported"]}),
                                json.dumps([]),
                                json.dumps([]),
                                origin,
                                protected,
                                now,
                                now,
                            ),
                        )

            # Mark missing files (never show missing files as installed)
            for path_str, row in by_path.items():
                if path_str not in seen_paths and row["status"] != "removed":
                    conn.execute(
                        "UPDATE model_registry SET status = 'missing', updated_at = ? WHERE id = ?",
                        (now, row["id"]),
                    )

            conn.commit()
            rows = conn.execute(
                "SELECT * FROM model_registry ORDER BY model_type ASC, display_name COLLATE NOCASE ASC"
            ).fetchall()
            return [_row_to_dict(r) for r in rows]
        finally:
            conn.close()


def register_model_record(
    *,
    file_path: Path,
    model_type: str,
    display_name: str = "",
    source: str = "download",
    source_url: str = "",
    architecture: str = "unknown",
    version: str = "",
    sha256: str | None = None,
    dependencies: list[str] | None = None,
    origin: str = "downloaded",
) -> dict[str, Any]:
    init_model_registry_table()
    resolved_str = str(file_path.resolve())
    inspected = inspect_model_file(file_path, model_type, manual_family=architecture if architecture != "unknown" else None)
    now = utc_now_iso()
    protected = 1 if file_path.name in PROTECTED_USER_LORAS else 0

    with _db_lock:
        conn = _connect()
        try:
            existing = conn.execute(
                "SELECT id FROM model_registry WHERE install_path = ?", (resolved_str,)
            ).fetchone()
            if existing:
                conn.execute(
                    """
                    UPDATE model_registry
                    SET display_name = ?, source = ?, source_url = ?, architecture = ?,
                        model_type = ?, version = ?, size_bytes = ?, sha256 = COALESCE(?, sha256),
                        status = 'installed', confidence = ?, evidence = ?,
                        dependencies_json = ?, origin = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        display_name or file_path.stem,
                        source,
                        source_url,
                        inspected["family"],
                        model_type,
                        version,
                        inspected["size_bytes"],
                        sha256,
                        inspected["confidence"],
                        inspected["evidence"],
                        json.dumps(dependencies or []),
                        origin,
                        now,
                        existing["id"],
                    ),
                )
                model_id = existing["id"]
            else:
                model_id = f"mdl_{uuid.uuid4().hex[:12]}"
                conn.execute(
                    """
                    INSERT INTO model_registry (
                        id, display_name, filename, source, source_url, architecture,
                        model_type, version, install_path, size_bytes, sha256, status,
                        confidence, evidence, compatibility_json, dependencies_json,
                        associated_files_json, origin, protected, installed_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'installed', ?, ?, ?, ?, '[]', ?, ?, ?, ?)
                    """,
                    (
                        model_id,
                        display_name or file_path.stem,
                        file_path.name,
                        source,
                        source_url,
                        inspected["family"],
                        model_type,
                        version,
                        resolved_str,
                        inspected["size_bytes"],
                        sha256,
                        inspected["confidence"],
                        inspected["evidence"],
                        json.dumps({"workflow_supported": inspected["workflow_supported"]}),
                        json.dumps(dependencies or []),
                        origin,
                        protected,
                        now,
                        now,
                    ),
                )
            conn.commit()
            row = conn.execute("SELECT * FROM model_registry WHERE id = ?", (model_id,)).fetchone()
            return _row_to_dict(row)
        finally:
            conn.close()


def list_registry_models(include_removed: bool = False) -> list[dict[str, Any]]:
    init_model_registry_table()
    with _db_lock:
        conn = _connect()
        try:
            sql = (
                "SELECT * FROM model_registry ORDER BY model_type ASC, display_name COLLATE NOCASE ASC"
                if include_removed
                else "SELECT * FROM model_registry WHERE status != 'removed' ORDER BY model_type ASC, display_name COLLATE NOCASE ASC"
            )
            return [_row_to_dict(r) for r in conn.execute(sql).fetchall()]
        finally:
            conn.close()


def get_registry_model(model_id: str) -> dict[str, Any] | None:
    init_model_registry_table()
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM model_registry WHERE id = ?", (model_id,)).fetchone()
            return _row_to_dict(row) if row else None
        finally:
            conn.close()


def remove_from_library(model_id: str) -> dict[str, Any]:
    """Remove model from LocalAI Studio library without deleting the physical file."""
    with _db_lock:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM model_registry WHERE id = ?", (model_id,)).fetchone()
            if not row:
                raise FileNotFoundError("Model not found in registry.")
            conn.execute(
                "UPDATE model_registry SET status = 'removed', updated_at = ? WHERE id = ?",
                (utc_now_iso(), model_id),
            )
            conn.commit()
            return {"removed": True, "id": model_id, "filename": row["filename"], "file_preserved": True}
        finally:
            conn.close()


def _find_dependents(filename: str, model_type: str) -> list[str]:
    """Find architectures or models that depend on a supporting component (VAE / text encoder)."""
    if model_type not in ("vae", "text_encoder", "clip"):
        return []
    dependents: list[str] = []
    low = filename.lower()
    for arch_id, bp in ARCHITECTURE_BLUEPRINTS.items():
        for comp in bp.get("components", []):
            if comp.get("model_type") in ("vae", "text_encoder", "clip"):
                if comp["default_filename"].lower() == low or any(p in low for p in comp.get("accepted_patterns", [])):
                    dependents.append(bp["name"])
    return sorted(set(dependents))


def preview_uninstall(
    model_id: str,
    *,
    active_checkpoint: str = "",
    active_generation: bool = False,
    active_training: bool = False,
) -> dict[str, Any]:
    model = get_registry_model(model_id)
    if not model:
        raise FileNotFoundError("Model not found in registry.")

    path = Path(model["install_path"])
    exists = path.is_file()
    size_bytes = path.stat().st_size if exists else 0
    is_active = bool(active_checkpoint and model["filename"] == active_checkpoint)
    dependents = _find_dependents(model["filename"], model["model_type"])
    is_protected = bool(model["protected"] or model["filename"] in PROTECTED_USER_LORAS)

    warnings: list[str] = []
    blocked_reasons: list[str] = []

    if is_active:
        warnings.append("This model is currently set as the active checkpoint.")
    if active_generation:
        blocked_reasons.append("An image generation job is currently running.")
    if active_training:
        blocked_reasons.append("A LoRA training job is currently running.")
    if is_protected:
        warnings.append(
            "This is a protected user-trained LoRA. Uninstalling will remove only the weight file; character records, datasets, captions, and gallery images will be preserved."
        )
    if dependents:
        warnings.append(
            f"Shared component used by: {', '.join(dependents)}. Removing it may break those architectures."
        )
    if not _is_within_approved_dirs(path):
        blocked_reasons.append("File path is outside approved ComfyUI model directories.")

    return {
        "id": model_id,
        "display_name": model["display_name"],
        "filename": model["filename"],
        "model_type": model["model_type"],
        "architecture": model["architecture"],
        "protected": is_protected,
        "is_active": is_active,
        "shared_dependents": dependents,
        "files_to_delete": [str(path)] if exists else [],
        "recoverable_bytes": size_bytes,
        "warnings": warnings,
        "blocked_reasons": blocked_reasons,
        "can_uninstall": len(blocked_reasons) == 0,
    }


def uninstall_model(
    model_id: str,
    *,
    confirm_protected: bool = False,
    confirm_shared: bool = False,
    active_checkpoint: str = "",
    active_generation: bool = False,
    active_training: bool = False,
) -> dict[str, Any]:
    preview = preview_uninstall(
        model_id,
        active_checkpoint=active_checkpoint,
        active_generation=active_generation,
        active_training=active_training,
    )
    if not preview["can_uninstall"]:
        raise ValueError(" ".join(preview["blocked_reasons"]))
    if preview["protected"] and not confirm_protected:
        raise ValueError("Explicit confirmation required to uninstall a protected user-trained LoRA.")
    if preview["shared_dependents"] and not confirm_shared:
        raise ValueError(
            f"Explicit confirmation required to uninstall shared component used by {', '.join(preview['shared_dependents'])}."
        )

    model = get_registry_model(model_id)
    if not model:
        raise FileNotFoundError("Model not found.")

    path = Path(model["install_path"])
    if not _is_within_approved_dirs(path):
        raise PermissionError("Refusing to delete file outside approved ComfyUI model directories.")

    deleted_bytes = 0
    if path.is_file():
        deleted_bytes = path.stat().st_size
        path.unlink()

    with _db_lock:
        conn = _connect()
        try:
            conn.execute("DELETE FROM model_registry WHERE id = ?", (model_id,))
            conn.commit()
        finally:
            conn.close()

    return {
        "uninstalled": True,
        "id": model_id,
        "filename": model["filename"],
        "recovered_bytes": deleted_bytes,
    }


def get_storage_report() -> dict[str, Any]:
    """Compute disk usage across models, datasets, gallery, and detect issues."""
    models = sync_model_registry()
    model_dirs = get_all_model_dirs()
    anchor = model_dirs["checkpoint"]
    anchor.mkdir(parents=True, exist_ok=True)
    usage = shutil.disk_usage(str(anchor))

    by_category: dict[str, int] = {
        "checkpoints": _dir_size_bytes(model_dirs["checkpoint"]),
        "diffusion_models": _dir_size_bytes(model_dirs["diffusion_model"]) + _dir_size_bytes(model_dirs["unet"]),
        "loras": _dir_size_bytes(model_dirs["lora"]),
        "text_encoders": _dir_size_bytes(model_dirs["text_encoder"]) + _dir_size_bytes(model_dirs["clip"]),
        "vae": _dir_size_bytes(model_dirs["vae"]),
        "other_models": (
            _dir_size_bytes(model_dirs["controlnet"])
            + _dir_size_bytes(model_dirs["ipadapter"])
            + _dir_size_bytes(model_dirs["upscaler"])
            + _dir_size_bytes(model_dirs["embedding"])
        ),
        "datasets": _dir_size_bytes(get_datasets_dir()),
        "gallery": _dir_size_bytes(get_gallery_dir()),
    }

    large_files = [
        {
            "id": m["id"],
            "filename": m["filename"],
            "model_type": m["model_type"],
            "architecture": m["architecture"],
            "size_bytes": m["size_bytes"],
            "install_path": m["install_path"],
        }
        for m in models
        if m["status"] == "installed" and m["size_bytes"] >= 1500 * 1024 * 1024
    ]
    large_files.sort(key=lambda x: x["size_bytes"], reverse=True)

    missing_files = [m for m in models if m["status"] == "missing"]
    incomplete_parts: list[dict[str, Any]] = []
    for mtype, d in model_dirs.items():
        if not d.is_dir():
            continue
        for p in d.glob("*.part"):
            if p.is_file():
                incomplete_parts.append({
                    "filename": p.name,
                    "path": str(p),
                    "model_type": mtype,
                    "size_bytes": p.stat().st_size,
                })

    # Duplicate filenames across directories
    seen_names: dict[str, list[dict[str, Any]]] = {}
    for m in models:
        if m["status"] == "installed":
            seen_names.setdefault(m["filename"].lower(), []).append(m)
    duplicates = [
        {"filename": name, "count": len(items), "items": items}
        for name, items in seen_names.items()
        if len(items) > 1
    ]

    return {
        "disk_total_bytes": usage.total,
        "disk_free_bytes": usage.free,
        "disk_used_bytes": usage.used,
        "categories": by_category,
        "total_models": len([m for m in models if m["status"] == "installed"]),
        "large_files": large_files,
        "missing_files": missing_files,
        "incomplete_downloads": incomplete_parts,
        "duplicates": duplicates,
    }


def cleanup_incomplete_downloads() -> dict[str, Any]:
    """Remove only .part temporary files inside approved ComfyUI model directories."""
    model_dirs = get_all_model_dirs()
    removed: list[str] = []
    recovered = 0
    for d in model_dirs.values():
        if not d.is_dir():
            continue
        for p in d.glob("*.part"):
            if p.is_file() and _is_within_approved_dirs(p):
                size = p.stat().st_size
                p.unlink()
                removed.append(p.name)
                recovered += size
    return {"removed_files": removed, "recovered_bytes": recovered}
