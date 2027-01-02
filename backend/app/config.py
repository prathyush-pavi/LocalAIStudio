from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
APP_CONFIG_PATH = BACKEND_DIR / "app_config.json"
SECRETS_PATH = BACKEND_DIR / "secrets.json"
LOGS_DIR = BACKEND_DIR / "logs"

_config_lock = threading.Lock()


class Settings(BaseSettings):
    comfyui_url: str = "http://127.0.0.1:8188"
    app_host: str = "127.0.0.1"
    app_port: int = 8000
    comfyui_dir: str = ""
    comfyui_python: str = ""
    models_dir: str = ""
    gallery_dir: str = ""
    datasets_dir: str = ""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()


def _discover_comfyui_dir() -> Path | None:
    """Locate an existing ComfyUI installation without requiring hardcoded paths."""
    candidates: list[Path] = []

    if settings.comfyui_dir:
        candidates.append(Path(settings.comfyui_dir))

    env_dir = os.environ.get("LOCALAI_COMFYUI_DIR")
    if env_dir:
        candidates.append(Path(env_dir))

    # Relative sibling discovery (works when moved or bundled near ComfyUI)
    parent = PROJECT_ROOT.parent
    grandparent = parent.parent
    for base in (PROJECT_ROOT, parent, grandparent):
        candidates.extend([
            base / "ComfyUI",
            base / "ComfyUI-master",
            base / "ComfyUI-master" / "ComfyUI-master",
            base / "ComfyUI_windows_portable" / "ComfyUI",
        ])

    for candidate in candidates:
        if (candidate / "main.py").is_file() and (candidate / "models").is_dir():
            return candidate.resolve()

    return None


def _discover_comfyui_python(comfy_dir: Path | None) -> Path | None:
    if settings.comfyui_python:
        p = Path(settings.comfyui_python)
        if p.is_file():
            return p.resolve()

    if comfy_dir is None:
        return None

    candidates = [
        comfy_dir / ".venv" / "Scripts" / "python.exe",
        comfy_dir / "venv" / "Scripts" / "python.exe",
        comfy_dir.parent / "python_embeded" / "python.exe",
        comfy_dir / ".venv" / "bin" / "python",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return candidate.resolve()
    return None


def _read_app_config() -> dict[str, Any]:
    if not APP_CONFIG_PATH.is_file():
        return {}
    try:
        return json.loads(APP_CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def get_app_config() -> dict[str, Any]:
    with _config_lock:
        saved = _read_app_config()

    comfy_dir = Path(saved["comfyui_dir"]) if saved.get("comfyui_dir") else _discover_comfyui_dir()
    comfy_python = (
        Path(saved["comfyui_python"])
        if saved.get("comfyui_python")
        else _discover_comfyui_python(comfy_dir)
    )
    models_dir = (
        Path(saved["models_dir"])
        if saved.get("models_dir")
        else (
            Path(settings.models_dir)
            if settings.models_dir
            else (comfy_dir / "models" if comfy_dir else BACKEND_DIR / "models")
        )
    )
    gallery_dir = (
        Path(saved["gallery_dir"])
        if saved.get("gallery_dir")
        else (Path(settings.gallery_dir) if settings.gallery_dir else BACKEND_DIR / "gallery_images")
    )
    datasets_dir = (
        Path(saved["datasets_dir"])
        if saved.get("datasets_dir")
        else (Path(settings.datasets_dir) if settings.datasets_dir else BACKEND_DIR / "training_data")
    )

    return {
        "comfyui_dir": str(comfy_dir) if comfy_dir else "",
        "comfyui_python": str(comfy_python) if comfy_python else "",
        "comfyui_url": saved.get("comfyui_url") or settings.comfyui_url,
        "models_dir": str(models_dir),
        "checkpoints_dir": str(models_dir / "checkpoints"),
        "diffusion_models_dir": str(models_dir / "diffusion_models"),
        "unet_dir": str(models_dir / "unet"),
        "loras_dir": str(models_dir / "loras"),
        "vae_dir": str(models_dir / "vae"),
        "text_encoders_dir": str(models_dir / "text_encoders"),
        "clip_dir": str(models_dir / "clip"),
        "controlnet_dir": str(models_dir / "controlnet"),
        "clip_vision_dir": str(models_dir / "clip_vision"),
        "upscale_models_dir": str(models_dir / "upscale_models"),
        "embeddings_dir": str(models_dir / "embeddings"),
        "gallery_dir": str(gallery_dir),
        "datasets_dir": str(datasets_dir),
        "outputs_dir": str(saved.get("outputs_dir") or (BACKEND_DIR / "training_outputs")),
        "data_dir": str(saved.get("data_dir") or BACKEND_DIR),
        "low_vram": bool(saved.get("low_vram", True)),
        "auto_start_comfyui": bool(saved.get("auto_start_comfyui", True)),
        "setup_completed": bool(saved.get("setup_completed", False)),
        "active_checkpoint": str(saved.get("active_checkpoint") or ""),
    }


def save_app_config(updates: dict[str, Any]) -> dict[str, Any]:
    allowed = {
        "comfyui_dir",
        "comfyui_python",
        "comfyui_url",
        "models_dir",
        "gallery_dir",
        "datasets_dir",
        "outputs_dir",
        "data_dir",
        "low_vram",
        "auto_start_comfyui",
        "setup_completed",
        "active_checkpoint",
    }
    with _config_lock:
        current = _read_app_config()
        for key, value in updates.items():
            if key in allowed and value is not None:
                current[key] = value
        APP_CONFIG_PATH.write_text(json.dumps(current, indent=2), encoding="utf-8")
    return get_app_config()


def get_checkpoints_dir() -> Path:
    path = Path(get_app_config()["checkpoints_dir"])
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_loras_dir() -> Path:
    path = Path(get_app_config()["loras_dir"])
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_model_type_dir(model_type: str) -> Path:
    """Resolve the ComfyUI directory for a given model component type."""
    cfg = get_app_config()
    mapping = {
        "checkpoint": "checkpoints_dir",
        "diffusion_model": "diffusion_models_dir",
        "unet": "unet_dir",
        "lora": "loras_dir",
        "vae": "vae_dir",
        "text_encoder": "text_encoders_dir",
        "clip": "clip_dir",
        "controlnet": "controlnet_dir",
        "ipadapter": "clip_vision_dir",
        "upscaler": "upscale_models_dir",
        "embedding": "embeddings_dir",
    }
    key = mapping.get(model_type, "checkpoints_dir")
    path = Path(cfg[key])
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_all_model_dirs() -> dict[str, Path]:
    """Return all approved ComfyUI model directories mapped by model_type."""
    cfg = get_app_config()
    return {
        "checkpoint": Path(cfg["checkpoints_dir"]),
        "diffusion_model": Path(cfg["diffusion_models_dir"]),
        "unet": Path(cfg["unet_dir"]),
        "lora": Path(cfg["loras_dir"]),
        "vae": Path(cfg["vae_dir"]),
        "text_encoder": Path(cfg["text_encoders_dir"]),
        "clip": Path(cfg["clip_dir"]),
        "controlnet": Path(cfg["controlnet_dir"]),
        "ipadapter": Path(cfg["clip_vision_dir"]),
        "upscaler": Path(cfg["upscale_models_dir"]),
        "embedding": Path(cfg["embeddings_dir"]),
    }


def get_gallery_dir() -> Path:
    path = Path(get_app_config()["gallery_dir"])
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_datasets_dir() -> Path:
    path = Path(get_app_config()["datasets_dir"])
    path.mkdir(parents=True, exist_ok=True)
    return path


# ---------------------------------------------------------
# SECURE LOCAL TOKEN STORAGE (never returned verbatim)
# ---------------------------------------------------------

def _read_secrets() -> dict[str, Any]:
    if not SECRETS_PATH.is_file():
        return {}
    try:
        return json.loads(SECRETS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def get_civitai_token() -> str:
    env_tok = os.environ.get("CIVITAI_API_TOKEN", "").strip()
    if env_tok:
        return env_tok
    with _config_lock:
        return str(_read_secrets().get("civitai_api_token") or "").strip()


def set_civitai_token(token: str) -> dict[str, Any]:
    cleaned = token.strip()
    with _config_lock:
        data = _read_secrets()
        if cleaned:
            data["civitai_api_token"] = cleaned
        else:
            data.pop("civitai_api_token", None)
        SECRETS_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return get_civitai_token_status()


def get_civitai_token_status() -> dict[str, Any]:
    token = get_civitai_token()
    if not token:
        return {"configured": False, "hint": ""}
    hint = f"••••{token[-4:]}" if len(token) >= 4 else "••••"
    return {"configured": True, "hint": hint}


def get_hf_token() -> str:
    for env_key in ("HF_TOKEN", "HUGGINGFACE_TOKEN", "HUGGING_FACE_HUB_TOKEN"):
        env_tok = os.environ.get(env_key, "").strip()
        if env_tok:
            return env_tok
    with _config_lock:
        return str(_read_secrets().get("hf_token") or "").strip()


def set_hf_token(token: str) -> dict[str, Any]:
    cleaned = token.strip()
    with _config_lock:
        data = _read_secrets()
        if cleaned:
            data["hf_token"] = cleaned
        else:
            data.pop("hf_token", None)
        SECRETS_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return get_hf_token_status()


def get_hf_token_status() -> dict[str, Any]:
    token = get_hf_token()
    if not token:
        return {"configured": False, "hint": ""}
    hint = f"••••{token[-4:]}" if len(token) >= 4 else "••••"
    return {"configured": True, "hint": hint}
