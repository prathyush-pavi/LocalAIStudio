from __future__ import annotations

import hashlib
import re
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from .config import get_civitai_token, get_hf_token, get_model_type_dir
from .model_registry import register_model_record
from .models_engine import MODEL_TYPES, read_gguf_header, read_safetensors_header


CIVITAI_API_BASE = "https://civitai.com/api/v1"


def parse_civitai_url(url_or_id: str) -> tuple[str, int]:
    """Return ('model', model_id) or ('version', version_id) from a Civitai URL or ID."""
    text = url_or_id.strip()
    if not text:
        raise ValueError("Enter a Civitai model URL or ID.")

    if re.fullmatch(r"\d+", text):
        return ("model", int(text))

    ver_match = re.search(r"modelVersionId=(\d+)", text)
    if ver_match:
        return ("version", int(ver_match.group(1)))

    ver_path = re.search(r"civitai\.com/api/v1/model-versions/(\d+)", text, re.IGNORECASE)
    if ver_path:
        return ("version", int(ver_path.group(1)))

    model_match = re.search(r"civitai\.com/models/(\d+)", text, re.IGNORECASE)
    if model_match:
        return ("model", int(model_match.group(1)))

    raise ValueError("Could not recognize a Civitai model URL (expected https://civitai.com/models/<id>).")


def _auth_headers() -> dict[str, str]:
    token = get_civitai_token()
    headers = {"User-Agent": "LocalAIStudio/0.6"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _normalize_family(base_model: str | None) -> str:
    bm = (base_model or "").lower()
    if "anima" in bm:
        return "anima"
    if "illustrious" in bm:
        return "illustrious"
    if "pony" in bm:
        return "pony"
    if "flux" in bm:
        if "schnell" in bm:
            return "flux_schnell"
        if "dev" in bm:
            return "flux_dev"
        return "flux"
    if "sdxl" in bm:
        return "sdxl"
    if "sd 1.5" in bm or "sd 1.4" in bm or "sd15" in bm:
        return "sd15"
    return "unknown"


def _normalize_model_payload(model_data: dict[str, Any], target_version_id: int | None = None) -> dict[str, Any]:
    raw_type = str(model_data.get("type") or "")
    install_type = "checkpoint" if raw_type.lower() == "checkpoint" else (
        "lora" if raw_type.lower() in {"lora", "locon", "dora"} else raw_type.lower()
    )

    versions = []
    for ver in model_data.get("modelVersions", []):
        images = [
            img.get("url")
            for img in ver.get("images", [])
            if isinstance(img, dict) and img.get("url") and str(img.get("type", "image")).lower() != "video"
        ][:4]
        files = []
        for f in ver.get("files", []):
            fname = str(f.get("name") or "")
            fmt = str(f.get("metadata", {}).get("format") or Path(fname).suffix.lstrip(".")).lower()
            is_safetensors = fname.lower().endswith(".safetensors") or "safetensor" in fmt
            hashes = f.get("hashes") or {}
            files.append({
                "id": f.get("id"),
                "name": fname,
                "size_kb": f.get("sizeKB"),
                "size_bytes": int(float(f.get("sizeKB") or 0) * 1024),
                "format": "safetensors" if is_safetensors else fmt,
                "is_safetensors": is_safetensors,
                "primary": bool(f.get("primary")),
                "sha256": hashes.get("SHA256"),
                "download_url": f.get("downloadUrl"),
            })
        files.sort(key=lambda x: (not x["is_safetensors"], not x["primary"], x["name"]))

        base_model = ver.get("baseModel") or ""
        versions.append({
            "id": ver.get("id"),
            "name": ver.get("name") or "Version",
            "base_model": base_model,
            "family": _normalize_family(base_model),
            "trained_words": ver.get("trainedWords") or [],
            "published_at": ver.get("publishedAt"),
            "previews": images,
            "files": files,
            "is_target": target_version_id is not None and ver.get("id") == target_version_id,
        })

    stats = model_data.get("stats") or {}
    return {
        "id": model_data.get("id"),
        "name": model_data.get("name") or "Civitai Model",
        "type": raw_type,
        "install_type": install_type,
        "supported_type": install_type in MODEL_TYPES,
        "creator": (model_data.get("creator") or {}).get("username"),
        "nsfw": bool(model_data.get("nsfw")),
        "download_count": int(stats.get("downloadCount") or 0),
        "rating": float(stats.get("rating") or 0.0),
        "versions": versions,
    }


async def search_civitai_models(
    query: str,
    *,
    model_type: str = "",
    base_model: str = "",
    limit: int = 12,
) -> list[dict[str, Any]]:
    """Search Civitai models via official v1 REST API."""
    params: dict[str, Any] = {
        "query": query.strip(),
        "limit": max(1, min(20, limit)),
        "nsfw": "false",
    }
    if model_type:
        params["types"] = model_type
    if base_model:
        params["baseModels"] = base_model
    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        resp = await client.get(f"{CIVITAI_API_BASE}/models", params=params, headers=_auth_headers())
        resp.raise_for_status()
        payload = resp.json()
    items = payload.get("items") or []
    return [_normalize_model_payload(item) for item in items]


async def fetch_civitai_model(url_or_id: str) -> dict[str, Any]:
    kind, item_id = parse_civitai_url(url_or_id)
    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        if kind == "version":
            v_resp = await client.get(
                f"{CIVITAI_API_BASE}/model-versions/{item_id}",
                headers=_auth_headers(),
            )
            if v_resp.status_code == 401:
                raise PermissionError("Civitai requires an API token for this model. Configure it in Settings.")
            v_resp.raise_for_status()
            ver_data = v_resp.json()
            model_id = ver_data.get("modelId")
            m_resp = await client.get(
                f"{CIVITAI_API_BASE}/models/{model_id}",
                headers=_auth_headers(),
            )
            m_resp.raise_for_status()
            return _normalize_model_payload(m_resp.json(), target_version_id=item_id)

        m_resp = await client.get(
            f"{CIVITAI_API_BASE}/models/{item_id}",
            headers=_auth_headers(),
        )
        if m_resp.status_code == 401:
            raise PermissionError("Civitai requires an API token for this model. Configure it in Settings.")
        if m_resp.status_code == 404:
            raise FileNotFoundError(f"Civitai model {item_id} was not found.")
        m_resp.raise_for_status()
        return _normalize_model_payload(m_resp.json())


def _safe_filename(name: str) -> str:
    cleaned = Path(name).name.strip()
    cleaned = re.sub(r'[<>:"/\\|?*]', "_", cleaned)
    if not cleaned:
        raise ValueError("Invalid filename.")
    return cleaned


class DownloadManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._downloads: dict[str, dict[str, Any]] = {}
        self._cancels: dict[str, threading.Event] = {}
        self._pauses: dict[str, threading.Event] = {}

    def list_downloads(self) -> list[dict[str, Any]]:
        with self._lock:
            items = [dict(v) for v in self._downloads.values()]
        items.sort(key=lambda d: d.get("created_at") or "", reverse=True)
        return items

    def get_download(self, download_id: str) -> dict[str, Any] | None:
        with self._lock:
            item = self._downloads.get(download_id)
            return dict(item) if item else None

    def cancel_download(self, download_id: str) -> bool:
        with self._lock:
            ev = self._cancels.get(download_id)
            item = self._downloads.get(download_id)
            if item is None:
                return False
            if ev:
                ev.set()
            if item["status"] in ("queued", "downloading", "verifying", "paused"):
                item["status"] = "cancelled"
                item["error"] = "Cancelled by user."
                dest = Path(item["destination"])
                part_path = dest.with_suffix(dest.suffix + ".part")
                if part_path.exists():
                    try:
                        part_path.unlink()
                    except OSError:
                        pass
            return True

    def pause_download(self, download_id: str) -> bool:
        with self._lock:
            ev = self._pauses.get(download_id)
            item = self._downloads.get(download_id)
            if item is None or item["status"] not in ("queued", "downloading"):
                return False
            if ev:
                ev.set()
            item["status"] = "paused"
            return True

    def resume_download(self, download_id: str, on_complete=None) -> dict[str, Any]:
        item = self.get_download(download_id)
        if item is None:
            raise FileNotFoundError("Download task not found.")
        if item["status"] != "paused":
            raise ValueError("Only paused downloads can be resumed.")
        cancel_event = threading.Event()
        pause_event = threading.Event()
        with self._lock:
            self._cancels[download_id] = cancel_event
            self._pauses[download_id] = pause_event
            self._downloads[download_id]["status"] = "queued"
            self._downloads[download_id]["error"] = None
        thread = threading.Thread(
            target=self._run_download,
            args=(download_id, cancel_event, pause_event, on_complete, True),
            daemon=True,
        )
        thread.start()
        return self.get_download(download_id) or item

    def start_download(
        self,
        *,
        download_url: str,
        filename: str,
        install_type: str,
        expected_sha256: str | None = None,
        expected_size_bytes: int = 0,
        model_name: str = "",
        version_name: str = "",
        family: str = "unknown",
        trained_words: list[str] | None = None,
        source: str = "civitai",
        overwrite: bool = False,
        on_complete=None,
    ) -> dict[str, Any]:
        if install_type not in MODEL_TYPES and install_type != "unet":
            raise ValueError(f"Unsupported model type '{install_type}'.")

        safe_name = _safe_filename(filename)
        if not safe_name.lower().endswith((".safetensors", ".gguf", ".ckpt", ".pt", ".pth", ".bin")):
            raise ValueError("Unsupported model file format. SafeTensors (.safetensors) or GGUF (.gguf) is preferred.")

        target_dir = get_model_type_dir(install_type)
        target_dir.mkdir(parents=True, exist_ok=True)
        destination = target_dir / safe_name

        # Duplicate detection: active download or already installed file
        with self._lock:
            for existing in self._downloads.values():
                if (
                    existing["filename"].lower() == safe_name.lower()
                    and existing["install_type"] == install_type
                    and existing["status"] in ("queued", "downloading", "verifying", "paused")
                ):
                    raise ValueError(f"'{safe_name}' is already in the download queue.")

        if destination.is_file() and not overwrite:
            raise ValueError(f"'{safe_name}' is already installed in {install_type}s.")

        # Disk space pre-check (keep >= 1 GB free buffer)
        free_bytes = shutil.disk_usage(str(target_dir)).free
        needed_bytes = max(int(expected_size_bytes or 0), 0) + (1024**3)
        if free_bytes < needed_bytes:
            free_gb = free_bytes / (1024**3)
            need_gb = max(expected_size_bytes, 0) / (1024**3)
            raise RuntimeError(
                f"Insufficient disk space: {free_gb:.1f} GB free, need ~{need_gb:.1f} GB plus 1 GB safety buffer."
            )

        download_id = uuid.uuid4().hex[:12]
        cancel_event = threading.Event()
        pause_event = threading.Event()
        record: dict[str, Any] = {
            "id": download_id,
            "source": source,
            "filename": safe_name,
            "model_name": model_name or safe_name,
            "version_name": version_name,
            "install_type": install_type,
            "family": family,
            "trained_words": trained_words or [],
            "destination": str(destination),
            "download_url": download_url,
            "expected_sha256": expected_sha256.upper() if expected_sha256 else None,
            "actual_sha256": None,
            "hash_verified": None,
            "status": "queued",
            "resumable": False,
            "downloaded_bytes": 0,
            "total_bytes": int(expected_size_bytes or 0),
            "progress_percent": 0.0,
            "speed_bps": 0,
            "eta_seconds": None,
            "error": None,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "finished_at": None,
        }

        with self._lock:
            self._downloads[download_id] = record
            self._cancels[download_id] = cancel_event
            self._pauses[download_id] = pause_event

        thread = threading.Thread(
            target=self._run_download,
            args=(download_id, cancel_event, pause_event, on_complete, False),
            daemon=True,
        )
        thread.start()
        return dict(record)

    def retry_download(self, download_id: str, on_complete=None) -> dict[str, Any]:
        old = self.get_download(download_id)
        if old is None:
            raise FileNotFoundError("Download task not found.")
        return self.start_download(
            download_url=old["download_url"],
            filename=old["filename"],
            install_type=old["install_type"],
            expected_sha256=old.get("expected_sha256"),
            expected_size_bytes=old.get("total_bytes") or 0,
            model_name=old.get("model_name", ""),
            version_name=old.get("version_name", ""),
            family=old.get("family", "unknown"),
            trained_words=old.get("trained_words") or [],
            source=old.get("source") or "civitai",
            on_complete=on_complete,
        )

    def _run_download(
        self,
        download_id: str,
        cancel_event: threading.Event,
        pause_event: threading.Event,
        on_complete,
        is_resume: bool = False,
    ) -> None:
        item = self.get_download(download_id)
        if item is None:
            return

        destination = Path(item["destination"])
        part_path = destination.with_suffix(destination.suffix + ".part")
        url = item["download_url"]
        civitai_token = get_civitai_token()
        hf_token = get_hf_token()
        headers = {"User-Agent": "LocalAIStudio/0.8"}

        if civitai_token and "token=" not in url and "civitai.com" in url:
            sep = "&" if "?" in url else "?"
            url = f"{url}{sep}token={civitai_token}"
        elif hf_token and "huggingface.co" in url:
            headers["Authorization"] = f"Bearer {hf_token}"

        existing_bytes = part_path.stat().st_size if (is_resume and part_path.is_file()) else 0
        if existing_bytes > 0 and item.get("resumable"):
            headers["Range"] = f"bytes={existing_bytes}-"
        else:
            existing_bytes = 0

        try:
            with self._lock:
                self._downloads[download_id]["status"] = "downloading"

            downloaded = existing_bytes
            session_bytes = 0
            t_start = time.time()

            with httpx.stream("GET", url, headers=headers, timeout=60.0, follow_redirects=True) as resp:
                if resp.status_code == 401:
                    raise PermissionError("Authentication required. Add your API token in Settings.")
                if resp.status_code == 403:
                    raise PermissionError("Access denied. Check your API token and accept any model license.")
                resp.raise_for_status()

                accept_ranges = str(resp.headers.get("Accept-Ranges") or "").lower()
                is_partial = resp.status_code == 206
                resumable = is_partial or ("bytes" in accept_ranges)

                if not is_partial and existing_bytes > 0:
                    # Server ignored Range header; restart cleanly from 0
                    existing_bytes = 0
                    downloaded = 0

                content_len = int(resp.headers.get("Content-Length") or 0)
                total = (existing_bytes + content_len) if is_partial and content_len > 0 else (
                    content_len if content_len > 0 else int(item.get("total_bytes") or 0)
                )

                with self._lock:
                    self._downloads[download_id]["resumable"] = resumable
                    if total > 0:
                        self._downloads[download_id]["total_bytes"] = total

                if total > 0:
                    free_now = shutil.disk_usage(str(destination.parent)).free
                    remaining = max(0, total - existing_bytes)
                    if free_now < remaining + (512 * 1024 * 1024):
                        raise RuntimeError(
                            f"Insufficient disk space ({free_now / (1024**3):.1f} GB free for remaining {remaining / (1024**3):.1f} GB)."
                        )

                mode = "ab" if is_partial and existing_bytes > 0 else "wb"
                with open(part_path, mode) as out:
                    for chunk in resp.iter_bytes(chunk_size=1024 * 512):
                        if cancel_event.is_set():
                            raise InterruptedError("Cancelled by user.")
                        if pause_event.is_set():
                            raise RuntimeError("__PAUSED__")
                        out.write(chunk)
                        downloaded += len(chunk)
                        session_bytes += len(chunk)
                        elapsed = max(0.05, time.time() - t_start)
                        speed = int(session_bytes / elapsed)
                        pct = (downloaded / total * 100.0) if total > 0 else 0.0
                        eta = int((total - downloaded) / speed) if (total > 0 and speed > 0) else None
                        with self._lock:
                            d = self._downloads[download_id]
                            d["downloaded_bytes"] = downloaded
                            d["progress_percent"] = round(min(pct, 99.9), 1)
                            d["speed_bps"] = speed
                            d["eta_seconds"] = eta

            with self._lock:
                self._downloads[download_id]["status"] = "verifying"

            # Verify SafeTensors or GGUF header before installing
            if destination.suffix.lower() == ".safetensors":
                _, _, st_err = read_safetensors_header(part_path)
                if st_err:
                    raise ValueError(f"Downloaded file is not a valid SafeTensors model ({st_err}).")
            elif destination.suffix.lower() == ".gguf":
                _, gg_err = read_gguf_header(part_path)
                if gg_err:
                    raise ValueError(f"Downloaded file is not a valid GGUF model ({gg_err}).")

            # Compute SHA256 streaming
            sha = hashlib.sha256()
            with open(part_path, "rb") as f:
                while True:
                    buf = f.read(1024 * 1024)
                    if not buf:
                        break
                    sha.update(buf)
            actual_hash = sha.hexdigest().upper()

            expected_hash = item.get("expected_sha256")
            hash_verified: bool | None = None
            if expected_hash:
                hash_verified = actual_hash == expected_hash
                if not hash_verified:
                    raise ValueError(
                        f"SHA256 mismatch! Expected {expected_hash[:12]}..., got {actual_hash[:12]}...."
                    )

            if destination.exists():
                destination.unlink()
            part_path.replace(destination)

            # Register in SQLite model_registry
            try:
                register_model_record(
                    file_path=destination,
                    model_type="diffusion_model" if item["install_type"] == "unet" else item["install_type"],
                    display_name=item.get("model_name") or destination.stem,
                    source=item.get("source") or "download",
                    source_url=item.get("download_url") or "",
                    architecture=item.get("family") or "unknown",
                    version=item.get("version_name") or "",
                    sha256=actual_hash,
                    origin="downloaded",
                )
            except Exception:
                pass

            with self._lock:
                d = self._downloads[download_id]
                d["status"] = "completed"
                d["actual_sha256"] = actual_hash
                d["hash_verified"] = hash_verified
                d["progress_percent"] = 100.0
                d["eta_seconds"] = 0
                d["finished_at"] = datetime.now(timezone.utc).isoformat()

            if callable(on_complete):
                try:
                    on_complete(self.get_download(download_id))
                except Exception:
                    pass

        except InterruptedError:
            if part_path.exists():
                try:
                    part_path.unlink()
                except OSError:
                    pass
            with self._lock:
                d = self._downloads[download_id]
                d["status"] = "cancelled"
                d["error"] = "Cancelled by user."
                d["finished_at"] = datetime.now(timezone.utc).isoformat()

        except Exception as exc:
            if str(exc) == "__PAUSED__":
                with self._lock:
                    d = self._downloads[download_id]
                    d["status"] = "paused"
                    d["speed_bps"] = 0
                    d["eta_seconds"] = None
                return

            if part_path.exists():
                try:
                    part_path.unlink()
                except OSError:
                    pass
            msg = str(exc)
            for secret in (civitai_token, hf_token):
                if secret:
                    msg = msg.replace(secret, "[REDACTED]")
            with self._lock:
                d = self._downloads[download_id]
                d["status"] = "failed"
                d["error"] = msg
                d["speed_bps"] = 0
                d["eta_seconds"] = None
                d["finished_at"] = datetime.now(timezone.utc).isoformat()


download_manager = DownloadManager()
