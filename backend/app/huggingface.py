from __future__ import annotations

import hashlib
import json
import re
import shutil
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse

import httpx

from .config import get_datasets_dir, get_hf_token
from .storage import IMAGE_EXTENSIONS, upsert_character, utc_now_iso


HF_API_BASE = "https://huggingface.co/api"
HF_WEB_BASE = "https://huggingface.co"
MODEL_EXTS = {".safetensors", ".gguf", ".ckpt", ".pt", ".pth"}


def _hf_headers() -> dict[str, str]:
    headers = {"User-Agent": "LocalAIStudio/0.7"}
    token = get_hf_token()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def parse_hf_model_url(url_or_repo: str) -> tuple[str, str | None, str]:
    """Parse HF model repo/URL into (repo_id, filename_or_none, revision)."""
    text = url_or_repo.strip()
    if not text:
        raise ValueError("Enter a Hugging Face model URL or repo ID (e.g. owner/repo).")

    # Plain repo ID: owner/repo
    if re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", text):
        return text, None, "main"

    parsed = urlparse(text)
    if "huggingface.co" not in (parsed.netloc or "").lower():
        raise ValueError("Expected a huggingface.co URL or owner/repo ID.")

    parts = [p for p in parsed.path.split("/") if p]
    if len(parts) < 2:
        raise ValueError("Invalid Hugging Face model URL.")
    if parts[0].lower() == "datasets":
        raise ValueError("That is a dataset URL. Use the Dataset Manager to import datasets.")

    repo_id = f"{parts[0]}/{parts[1]}"
    if len(parts) >= 5 and parts[2] in ("resolve", "blob", "raw"):
        revision = parts[3]
        filename = "/".join(parts[4:])
        return repo_id, filename, revision

    return repo_id, None, "main"


def parse_hf_dataset_url(url_or_repo: str) -> tuple[str, str]:
    """Parse HF dataset URL or repo ID into (repo_id, revision)."""
    text = url_or_repo.strip()
    if not text:
        raise ValueError("Enter a Hugging Face dataset URL or repo ID.")

    if re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", text):
        return text, "main"

    parsed = urlparse(text)
    if "huggingface.co" not in (parsed.netloc or "").lower():
        raise ValueError("Expected a https://huggingface.co/datasets/<owner>/<repo> URL or owner/repo ID.")

    parts = [p for p in parsed.path.split("/") if p]
    if parts and parts[0].lower() == "datasets":
        parts = parts[1:]
    if len(parts) < 2:
        raise ValueError("Invalid Hugging Face dataset URL.")

    repo_id = f"{parts[0]}/{parts[1]}"
    revision = "main"
    if len(parts) >= 4 and parts[2] == "tree":
        revision = parts[3]
    return repo_id, revision


def _classify_family_hint(text: str) -> str:
    t = text.lower()
    if "anima" in t or "qwen_3" in t or "qwen3" in t:
        return "anima"
    if "illustrious" in t:
        return "illustrious"
    if "pony" in t or "pdxl" in t:
        return "pony"
    if "flux" in t:
        if "schnell" in t:
            return "flux_schnell"
        if "dev" in t:
            return "flux_dev"
        return "flux"
    if "sdxl" in t or "xl" in t.split("-"):
        return "sdxl"
    if any(tok in t for tok in ("sd15", "sd-1.5", "sd_1.5", "v1-5", "v1_5", "stable-diffusion-v1")):
        return "sd15"
    return "unknown"


async def search_hf_models(query: str, limit: int = 12) -> list[dict[str, Any]]:
    """Search Hugging Face Hub models by keyword."""
    q = query.strip()
    if not q:
        return []
    params = {"search": q, "sort": "downloads", "direction": "-1", "limit": max(1, min(25, limit))}
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
        resp = await client.get(f"{HF_API_BASE}/models", params=params, headers=_hf_headers())
        resp.raise_for_status()
        items = resp.json()
    results: list[dict[str, Any]] = []
    for item in items if isinstance(items, list) else []:
        repo_id = str(item.get("id") or "")
        if not repo_id:
            continue
        tags = [str(t).lower() for t in (item.get("tags") or [])]
        results.append({
            "source": "huggingface",
            "repo_id": repo_id,
            "name": repo_id.split("/")[-1],
            "author": repo_id.split("/")[0] if "/" in repo_id else "",
            "downloads": int(item.get("downloads") or 0),
            "likes": int(item.get("likes") or 0),
            "gated": bool(item.get("gated")),
            "private": bool(item.get("private")),
            "family": _classify_family_hint(f"{repo_id} {' '.join(tags)}"),
            "url": f"{HF_WEB_BASE}/{repo_id}",
        })
    return results


def _human_size(size_bytes: int) -> str:
    if size_bytes >= 1024**3:
        return f"{size_bytes / 1024**3:.2f} GB"
    return f"{size_bytes / 1024**2:.1f} MB"


async def fetch_hf_model(url_or_repo: str) -> dict[str, Any]:
    """Query Hugging Face Hub API for downloadable model weight files."""
    repo_id, target_file, revision = parse_hf_model_url(url_or_repo)
    api_url = f"{HF_API_BASE}/models/{repo_id}?blobs=true"

    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        resp = await client.get(api_url, headers=_hf_headers())
        if resp.status_code == 401:
            raise PermissionError(
                "This Hugging Face repository requires authentication. Add your HF token in Settings."
            )
        if resp.status_code == 403:
            raise PermissionError(
                "Access denied by Hugging Face. Accept the model license on huggingface.co and add your token in Settings."
            )
        if resp.status_code == 404:
            raise FileNotFoundError(f"Hugging Face model '{repo_id}' was not found.")
        resp.raise_for_status()
        data = resp.json()

    siblings = data.get("siblings") or []
    files: list[dict[str, Any]] = []
    for entry in siblings:
        rfilename = str(entry.get("rfilename") or "")
        ext = Path(rfilename).suffix.lower()
        if ext not in MODEL_EXTS:
            continue
        lfs = entry.get("lfs") or {}
        size_bytes = int(entry.get("size") or lfs.get("size") or 0)
        sha256 = lfs.get("sha256") or lfs.get("oid")
        encoded_file = "/".join(quote(seg) for seg in rfilename.split("/"))
        download_url = f"{HF_WEB_BASE}/{repo_id}/resolve/{revision}/{encoded_file}?download=true"
        files.append({
            "name": Path(rfilename).name,
            "rfilename": rfilename,
            "size_bytes": size_bytes,
            "size_label": _human_size(size_bytes) if size_bytes else "Unknown",
            "format": ext.lstrip("."),
            "is_safetensors": ext == ".safetensors",
            "sha256": str(sha256).upper() if sha256 else None,
            "download_url": download_url,
            "is_target": bool(target_file and rfilename == target_file),
        })

    files.sort(key=lambda f: (not f["is_target"], not f["is_safetensors"], f["name"].lower()))
    tags = [str(t).lower() for t in (data.get("tags") or [])]
    guess_type = "lora" if any("lora" in t for t in tags) or "lora" in repo_id.lower() else "checkpoint"
    family = _classify_family_hint(f"{repo_id} {' '.join(tags)}")

    return {
        "source": "huggingface",
        "repo_id": repo_id,
        "name": repo_id.split("/")[-1],
        "revision": revision,
        "gated": bool(data.get("gated")),
        "private": bool(data.get("private")),
        "install_type": guess_type,
        "family": family,
        "downloads": data.get("downloads"),
        "likes": data.get("likes"),
        "tags": tags[:12],
        "files": files,
    }


async def fetch_hf_dataset_info(url_or_repo: str) -> dict[str, Any]:
    """Inspect a Hugging Face dataset repo without downloading weights/data."""
    repo_id, revision = parse_hf_dataset_url(url_or_repo)
    api_url = f"{HF_API_BASE}/datasets/{repo_id}?blobs=true"

    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        resp = await client.get(api_url, headers=_hf_headers())
        if resp.status_code == 401:
            raise PermissionError(
                "This Hugging Face dataset requires authentication. Add your HF token in Settings."
            )
        if resp.status_code == 403:
            raise PermissionError(
                "Access denied by Hugging Face. Accept the dataset terms and configure your HF token in Settings."
            )
        if resp.status_code == 404:
            raise FileNotFoundError(f"Hugging Face dataset '{repo_id}' was not found.")
        resp.raise_for_status()
        data = resp.json()

    siblings = data.get("siblings") or []
    image_files: list[dict[str, Any]] = []
    caption_files: list[str] = []
    has_metadata_jsonl = False
    parquet_count = 0
    arrow_count = 0
    tar_count = 0
    folders: set[str] = set()

    for entry in siblings:
        rf = str(entry.get("rfilename") or "")
        ext = Path(rf).suffix.lower()
        name = Path(rf).name.lower()
        parent = str(Path(rf).parent).replace("\\", "/")
        if ext in IMAGE_EXTENSIONS:
            lfs = entry.get("lfs") or {}
            sz = int(entry.get("size") or lfs.get("size") or 0)
            image_files.append({"rfilename": rf, "size_bytes": sz})
            if parent and parent != ".":
                folders.add(parent)
        elif ext == ".txt" and name not in {"readme.txt", "license.txt"}:
            caption_files.append(rf)
        elif name == "metadata.jsonl":
            has_metadata_jsonl = True
        elif ext == ".parquet":
            parquet_count += 1
        elif ext == ".arrow":
            arrow_count += 1
        elif ext in {".tar", ".gz"}:
            tar_count += 1

    direct_import_supported = len(image_files) > 0
    conversion_notice: str | None = None
    if not direct_import_supported:
        formats = []
        if parquet_count:
            formats.append(f"{parquet_count} Parquet file(s)")
        if arrow_count:
            formats.append(f"{arrow_count} Arrow file(s)")
        if tar_count:
            formats.append(f"{tar_count} archive(s)")
        if formats:
            conversion_notice = (
                f"This dataset stores images inside {', '.join(formats)} instead of standalone image files. "
                "LocalAI Studio only directly imports standalone PNG/JPG/WEBP images (to avoid downloading huge repos unnecessarily). "
                "Export/extract the subset locally to images (+ optional .txt captions) and upload as a ZIP archive."
            )
        else:
            conversion_notice = "No PNG, JPG, JPEG, or WEBP image files were found in this dataset repository."

    return {
        "repo_id": repo_id,
        "revision": revision,
        "gated": bool(data.get("gated")),
        "private": bool(data.get("private")),
        "image_count": len(image_files),
        "caption_count": len(caption_files),
        "has_metadata_jsonl": has_metadata_jsonl,
        "parquet_count": parquet_count,
        "arrow_count": arrow_count,
        "folders": sorted(folders)[:40],
        "direct_import_supported": direct_import_supported,
        "conversion_notice": conversion_notice,
    }


async def import_hf_dataset_subset(
    *,
    url_or_repo: str,
    dataset_name: str,
    trigger_word: str,
    repeats: int = 10,
    max_images: int = 30,
    subfolder: str = "",
) -> dict[str, Any]:
    """Download a bounded subset of standalone images + captions from Hugging Face."""
    from .datasets import create_dataset_record, validate_dataset_dir

    repo_id, revision = parse_hf_dataset_url(url_or_repo)
    max_images = max(2, min(100, int(max_images)))
    repeats = max(1, min(100, int(repeats)))

    api_url = f"{HF_API_BASE}/datasets/{repo_id}?blobs=true"
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
        resp = await client.get(api_url, headers=_hf_headers())
        if resp.status_code in (401, 403):
            raise PermissionError(
                "Hugging Face denied access. Configure your HF token in Settings and accept the dataset license."
            )
        resp.raise_for_status()
        data = resp.json()

        siblings = data.get("siblings") or []
        norm_sub = subfolder.strip().strip("/").replace("\\", "/")

        all_images: list[str] = []
        txt_map: dict[str, str] = {}
        metadata_jsonl_files: list[str] = []

        for entry in siblings:
            rf = str(entry.get("rfilename") or "")
            if norm_sub and not (rf == norm_sub or rf.startswith(norm_sub + "/")):
                continue
            ext = Path(rf).suffix.lower()
            name_low = Path(rf).name.lower()
            if ext in IMAGE_EXTENSIONS:
                all_images.append(rf)
            elif ext == ".txt" and name_low not in {"readme.txt", "license.txt"}:
                key = str(Path(rf).with_suffix("")).replace("\\", "/")
                txt_map[key] = rf
            elif name_low == "metadata.jsonl":
                metadata_jsonl_files.append(rf)

        if len(all_images) < 2:
            raise ValueError(
                "Fewer than 2 standalone image files were found in the selected dataset folder. "
                "If images are stored in Parquet/Arrow format, convert and import them as a ZIP archive."
            )

        selected_images = sorted(all_images)[:max_images]

        # Check disk space (require >= 1 GB free before importing)
        datasets_dir = get_datasets_dir()
        free_bytes = shutil.disk_usage(str(datasets_dir)).free
        if free_bytes < 1024**3:
            raise RuntimeError("Insufficient disk space (< 1 GB free). Free space before importing.")

        # Optional metadata.jsonl caption mapping
        meta_captions: dict[str, str] = {}
        if metadata_jsonl_files:
            mj = metadata_jsonl_files[0]
            enc_mj = "/".join(quote(s) for s in mj.split("/"))
            try:
                mj_resp = await client.get(
                    f"{HF_WEB_BASE}/datasets/{repo_id}/resolve/{revision}/{enc_mj}",
                    headers=_hf_headers(),
                )
                if mj_resp.status_code == 200 and len(mj_resp.content) < 5 * 1024 * 1024:
                    for line in mj_resp.text.splitlines():
                        if not line.strip():
                            continue
                        obj = json.loads(line)
                        fn = obj.get("file_name") or obj.get("image") or ""
                        cap = obj.get("text") or obj.get("caption") or obj.get("prompt") or ""
                        if fn and cap:
                            meta_captions[Path(str(fn)).name] = str(cap).strip()
            except Exception:
                pass

        dataset_id = uuid.uuid4().hex[:12]
        dataset_dir = datasets_dir / dataset_id
        subset_dir = dataset_dir / f"{repeats}_{dataset_id}"
        subset_dir.mkdir(parents=True, exist_ok=False)

        saved_count = 0
        captions_imported = 0
        first_thumb: str | None = None
        seen_hashes: set[str] = set()
        skipped_dupes = 0

        try:
            for rf in selected_images:
                enc = "/".join(quote(s) for s in rf.split("/"))
                img_url = f"{HF_WEB_BASE}/datasets/{repo_id}/resolve/{revision}/{enc}"
                img_resp = await client.get(img_url, headers=_hf_headers())
                if img_resp.status_code != 200:
                    continue
                img_bytes = img_resp.content
                if len(img_bytes) > 20 * 1024 * 1024 or len(img_bytes) < 32:
                    continue
                h = hashlib.sha256(img_bytes).hexdigest()
                if h in seen_hashes:
                    skipped_dupes += 1
                    continue
                seen_hashes.add(h)

                saved_count += 1
                ext = Path(rf).suffix.lower() or ".png"
                out_name = f"image_{saved_count:03d}{ext}"
                out_path = subset_dir / out_name
                out_path.write_bytes(img_bytes)
                if first_thumb is None:
                    first_thumb = str(out_path)

                # Prefer paired .txt caption, then metadata.jsonl, then fallback trigger caption
                caption_text = ""
                stem_key = str(Path(rf).with_suffix("")).replace("\\", "/")
                if stem_key in txt_map:
                    enc_txt = "/".join(quote(s) for s in txt_map[stem_key].split("/"))
                    txt_resp = await client.get(
                        f"{HF_WEB_BASE}/datasets/{repo_id}/resolve/{revision}/{enc_txt}",
                        headers=_hf_headers(),
                    )
                    if txt_resp.status_code == 200:
                        caption_text = txt_resp.text.strip()
                if not caption_text and Path(rf).name in meta_captions:
                    caption_text = meta_captions[Path(rf).name]

                if caption_text:
                    captions_imported += 1
                    # Prefix trigger word if missing so Kohya learns it reliably
                    if trigger_word and trigger_word.lower() not in caption_text.lower():
                        caption_text = f"{trigger_word}, {caption_text}"
                    out_path.with_suffix(".txt").write_text(caption_text, encoding="utf-8")
                elif trigger_word:
                    out_path.with_suffix(".txt").write_text(
                        f"{trigger_word}, {dataset_name}",
                        encoding="utf-8",
                    )

            if saved_count < 2:
                raise ValueError("Could not download at least 2 valid images from the Hugging Face dataset.")

        except Exception:
            if dataset_dir.exists():
                shutil.rmtree(dataset_dir, ignore_errors=True)
            raise

    validation = validate_dataset_dir(dataset_dir, repeats=repeats)
    record = create_dataset_record(
        dataset_id=dataset_id,
        name=dataset_name.strip() or repo_id.split("/")[-1],
        trigger_word=trigger_word.strip(),
        repeats=repeats,
        source="huggingface",
        source_ref=repo_id,
        thumbnail_path=first_thumb,
        validation=validation,
    )
    upsert_character({
        "id": dataset_id,
        "name": record["name"],
        "trigger_word": record["trigger_word"],
        "status": "uploaded",
        "thumbnail_path": first_thumb,
        "repeats": repeats,
        "image_count": validation["image_count"],
        "created_at": utc_now_iso(),
    })

    return {
        "dataset": record,
        "validation": validation,
        "captions_imported": captions_imported,
        "skipped_duplicates": skipped_dupes,
        "total_available_in_repo": len(all_images),
    }
