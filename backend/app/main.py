from contextlib import asynccontextmanager
from pathlib import Path
import json
import mimetypes
import re
import shutil
import uuid
from typing import Any

from fastapi import (
    FastAPI,
    HTTPException,
    Query,
    UploadFile,
    File,
    Form,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .civitai import download_manager, fetch_civitai_model, search_civitai_models
from .comfy import ComfyUIClient
from .config import (
    get_all_model_dirs,
    get_app_config,
    get_checkpoints_dir,
    get_civitai_token_status,
    get_datasets_dir,
    get_gallery_dir,
    get_hf_token_status,
    get_loras_dir,
    get_model_type_dir,
    save_app_config,
    set_civitai_token,
    set_hf_token,
    settings,
)
from .datasets import (
    auto_caption_missing,
    create_dataset_record,
    delete_dataset as db_delete_dataset,
    get_dataset_detail,
    get_dataset_image_path,
    import_zip_dataset,
    init_datasets_table,
    list_datasets as db_list_datasets,
    sync_existing_datasets,
    update_dataset_caption,
    validate_dataset_dir,
)
from .huggingface import (
    fetch_hf_dataset_info,
    fetch_hf_model,
    import_hf_dataset_subset,
    search_hf_models,
)
from .model_registry import (
    cleanup_incomplete_downloads,
    get_registry_model,
    get_storage_report,
    init_model_registry_table,
    list_registry_models,
    preview_uninstall,
    register_model_record,
    remove_from_library,
    sync_model_registry,
    uninstall_model,
)
from .models_engine import (
    ARCHITECTURE_BLUEPRINTS,
    CURATED_CHECKPOINTS,
    FAMILY_LABELS,
    GENERATION_PRESETS,
    MODEL_TYPE_LABELS,
    MODEL_TYPES,
    SUPPORTED_FAMILIES,
    build_anima_workflow,
    build_edit_workflow,
    build_flux_workflow,
    build_generation_workflow,
    check_architecture_dependencies,
    check_compatibility,
    get_architecture_blueprints,
    inspect_model_file,
    read_safetensors_header,
)
from .services import (
    get_hardware_info,
    get_logger,
    get_setup_report,
    read_diagnostic_logs,
    service_manager,
)
from .storage import (
    BACKEND_DIR,
    delete_character as db_delete_character,
    delete_gallery_image as db_delete_gallery_image,
    delete_lora_preset as db_delete_lora_preset,
    format_character,
    get_character_by_lora,
    get_character_raw,
    get_gallery_image_by_prompt,
    get_gallery_image_raw,
    get_model_overrides,
    get_settings as db_get_settings,
    init_db,
    list_characters as db_list_characters,
    list_gallery_images as db_list_gallery_images,
    list_lora_presets as db_list_lora_presets,
    save_gallery_image,
    save_lora_preset as db_save_lora_preset,
    set_model_override as db_set_model_override,
    sync_existing_loras_and_jobs,
    update_settings as db_update_settings,
    upsert_character,
)
from .training import training_manager


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    init_datasets_table()
    init_model_registry_table()
    loras_dir = get_loras_dir()
    sync_existing_loras_and_jobs(loras_dir)
    sync_existing_datasets()
    sync_model_registry()
    get_logger().info("LocalAI Studio API started (version 0.8.0)")
    yield
    # Safe shutdown: stop only ComfyUI processes we started directly
    if service_manager.get_comfy_status().get("managed"):
        service_manager.stop_comfyui()


app = FastAPI(title="LocalAI Studio API", version="0.8.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

comfy = ComfyUIClient()

WORKFLOWS_DIR = BACKEND_DIR / "workflows"
MAX_IMAGE_SIZE = 20 * 1024 * 1024
ALLOWED_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
MODEL_EXTENSIONS = {".safetensors", ".gguf", ".ckpt", ".pt", ".pth"}

IMAGE_SIGNATURES = {
    ".png": (b"\x89PNG\r\n\x1a\n",),
    ".jpg": (b"\xff\xd8\xff",),
    ".jpeg": (b"\xff\xd8\xff",),
    ".webp": (b"RIFF",),
}

_pending_generations: dict[str, dict[str, Any]] = {}


# ---------------------------------------------------------
# REQUEST MODELS
# ---------------------------------------------------------

class LoraSpec(BaseModel):
    lora_name: str = Field(min_length=1, max_length=255)
    strength_model: float = Field(default=0.75, ge=-2.0, le=2.0)
    strength_clip: float = Field(default=0.75, ge=-2.0, le=2.0)
    enabled: bool = True
    character_id: str | None = None
    character_name: str | None = None


class GenerateRequest(BaseModel):
    workflow_name: str = Field(min_length=1, max_length=100)
    prompt: str = Field(min_length=1, max_length=10000)
    negative_prompt: str = Field(default="", max_length=10000)
    checkpoint_name: str | None = None
    lora_name: str | None = None
    lora_strength: float = Field(default=0.75, ge=-2.0, le=2.0)
    loras: list[LoraSpec] | None = None
    character_id: str | None = None
    width: int | None = Field(default=None, ge=256, le=2048)
    height: int | None = Field(default=None, ge=256, le=2048)
    steps: int | None = Field(default=None, ge=1, le=100)
    cfg: float | None = Field(default=None, ge=1.0, le=30.0)
    sampler_name: str | None = None
    scheduler: str | None = None
    batch_size: int = Field(default=1, ge=1, le=4)
    seed: int | None = Field(default=None, ge=0)
    highres_refine: bool = False
    refine_scale: float = Field(default=1.5, ge=1.1, le=2.0)
    refine_denoise: float = Field(default=0.45, ge=0.2, le=0.65)
    refine_steps: int = Field(default=14, ge=8, le=30)


class TrainingStartRequest(BaseModel):
    character_id: str = Field(min_length=1, max_length=64)
    character_name: str = Field(min_length=1, max_length=100)
    trigger_word: str = Field(min_length=2, max_length=100)
    epochs: int = Field(default=10, ge=1, le=100)
    network_dim: int = Field(default=16)
    network_alpha: int = Field(default=16)
    repeats: int = Field(default=10, ge=1, le=100)


class SettingsUpdateRequest(BaseModel):
    default_workflow: str | None = None
    default_negative_prompt: str | None = None
    default_width: int | None = Field(default=None, ge=256, le=2048)
    default_height: int | None = Field(default=None, ge=256, le=2048)
    default_steps: int | None = Field(default=None, ge=1, le=100)
    default_cfg: float | None = Field(default=None, ge=1.0, le=30.0)
    default_lora_strength: float | None = Field(default=None, ge=0.0, le=2.0)
    default_denoise: float | None = Field(default=None, ge=0.05, le=1.0)


class ActiveCheckpointRequest(BaseModel):
    checkpoint_name: str = Field(min_length=1, max_length=255)


class ModelOverrideRequest(BaseModel):
    model_type: str = Field(pattern="^(checkpoint|lora)$")
    filename: str = Field(min_length=1, max_length=255)
    family: str = Field(min_length=1, max_length=40)


class CompatibilityRequest(BaseModel):
    checkpoint_name: str = Field(min_length=1, max_length=255)
    lora_names: list[str] = Field(default_factory=list)


class LoraPresetCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    loras: list[LoraSpec] = Field(min_length=1)


class CivitaiFetchRequest(BaseModel):
    url: str = Field(min_length=1, max_length=1000)


class CivitaiDownloadRequest(BaseModel):
    download_url: str = Field(min_length=1, max_length=2000)
    filename: str = Field(min_length=1, max_length=255)
    install_type: str = Field(min_length=1, max_length=40)
    expected_sha256: str | None = None
    expected_size_bytes: int = 0
    model_name: str = ""
    version_name: str = ""
    family: str = "unknown"
    trained_words: list[str] = Field(default_factory=list)
    source: str = "civitai"
    overwrite: bool = False


class CivitaiTokenRequest(BaseModel):
    token: str = Field(default="", max_length=500)


class HFModelFetchRequest(BaseModel):
    url: str = Field(min_length=1, max_length=1000)


class HFDatasetImportRequest(BaseModel):
    url: str = Field(min_length=1, max_length=1000)
    dataset_name: str = Field(min_length=1, max_length=100)
    trigger_word: str = Field(default="", max_length=100)
    repeats: int = Field(default=10, ge=1, le=100)
    max_images: int = Field(default=30, ge=2, le=100)
    subfolder: str = Field(default="", max_length=300)


class DirectDownloadRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2000)
    filename: str = Field(min_length=1, max_length=255)
    install_type: str = Field(min_length=1, max_length=40)
    family: str = "unknown"
    model_name: str = ""
    overwrite: bool = False


class BlueprintInstallRequest(BaseModel):
    architecture: str = Field(min_length=1, max_length=40)


class DetectModelRequest(BaseModel):
    filename: str = Field(default="", max_length=255)
    source: str = Field(default="url", max_length=40)
    model_type: str = Field(default="checkpoint", max_length=40)
    family_hint: str = Field(default="unknown", max_length=40)
    size_bytes: int = 0


class UninstallModelRequest(BaseModel):
    confirm_protected: bool = False
    confirm_shared: bool = False


class DatasetCaptionUpdateRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    caption: str = Field(default="", max_length=2000)


class DatasetAutoCaptionRequest(BaseModel):
    trigger_word: str | None = Field(default=None, max_length=100)


class AppConfigUpdateRequest(BaseModel):
    comfyui_dir: str | None = None
    comfyui_python: str | None = None
    comfyui_url: str | None = None
    models_dir: str | None = None
    gallery_dir: str | None = None
    datasets_dir: str | None = None
    outputs_dir: str | None = None
    low_vram: bool | None = None
    auto_start_comfyui: bool | None = None
    setup_completed: bool | None = None


# ---------------------------------------------------------
# HELPERS
# ---------------------------------------------------------

def validate_image_bytes(data: bytes, extension: str) -> bool:
    signatures = IMAGE_SIGNATURES.get(extension, ())
    if extension == ".webp":
        return (
            len(data) >= 12
            and data.startswith(b"RIFF")
            and data[8:12] == b"WEBP"
        )
    return any(data.startswith(signature) for signature in signatures)


def _validate_safe_model_filename(name: str, allowed_exts: set[str] = MODEL_EXTENSIONS) -> str:
    cleaned = name.strip()
    if (
        not cleaned
        or Path(cleaned).name != cleaned
        or "/" in cleaned
        or "\\" in cleaned
        or Path(cleaned).suffix.lower() not in allowed_exts
    ):
        raise HTTPException(
            status_code=400,
            detail=f"Invalid model filename '{name}'.",
        )
    return cleaned


def _scan_models(model_type: str) -> list[dict[str, Any]]:
    model_dirs = get_all_model_dirs()
    scan_dirs = (
        [model_dirs["checkpoint"], model_dirs["diffusion_model"], model_dirs["unet"]]
        if model_type == "checkpoint"
        else [get_loras_dir()]
    )
    overrides = get_model_overrides()
    chars_by_lora = (
        {c["lora_name"]: c for c in db_list_characters(get_loras_dir()) if c.get("lora_name")}
        if model_type == "lora"
        else {}
    )
    items: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    for directory in scan_dirs:
        if not directory.is_dir():
            continue
        for p in sorted(directory.iterdir(), key=lambda x: x.name.lower()):
            if not p.is_file() or p.suffix.lower() not in MODEL_EXTENSIONS:
                continue
            if p.name in seen_names:
                continue
            seen_names.add(p.name)
            manual = overrides.get(f"{model_type}:{p.name}")
            info = inspect_model_file(p, model_type, manual_family=manual)
            if model_type == "lora":
                ch = chars_by_lora.get(p.name)
                info["character_id"] = ch["id"] if ch else None
                info["character_name"] = ch["name"] if ch else None
                info["trigger_word"] = ch["trigger_word"] if ch else ""
                info["thumbnail_url"] = ch["thumbnail_url"] if ch else None
            items.append(info)
    return items


def _resolve_active_checkpoint(requested: str | None) -> dict[str, Any]:
    checkpoints = _scan_models("checkpoint")
    if not checkpoints:
        raise HTTPException(
            status_code=404,
            detail="No checkpoints are installed. Import or add a checkpoint in Model Manager.",
        )

    cfg = get_app_config()
    target_name = (requested or "").strip() or cfg.get("active_checkpoint") or ""

    if target_name:
        target_name = _validate_safe_model_filename(target_name)
        match = next((c for c in checkpoints if c["filename"] == target_name), None)
        if match is None:
            # Never silently substitute another checkpoint!
            raise HTTPException(
                status_code=404,
                detail=f"Selected checkpoint '{target_name}' was not found in the checkpoints folder.",
            )
        return match

    # Only pick first installed checkpoint if the user has never selected one.
    return checkpoints[0]


def _normalize_enabled_loras(
    loras_field: list[LoraSpec] | None,
    single_lora_name: str | None,
    single_strength: float,
    single_character_id: str | None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return (enabled_lora_specs, inspected_lora_infos)."""
    raw_specs: list[LoraSpec] = []
    if loras_field is not None:
        raw_specs = [s for s in loras_field if s.enabled and s.lora_name.strip()]
    elif single_lora_name and single_lora_name.strip():
        raw_specs = [
            LoraSpec(
                lora_name=single_lora_name.strip(),
                strength_model=single_strength,
                strength_clip=single_strength,
                enabled=True,
                character_id=single_character_id,
            )
        ]

    loras_dir = get_loras_dir()
    overrides = get_model_overrides()
    resolved_specs: list[dict[str, Any]] = []
    inspected: list[dict[str, Any]] = []

    for spec in raw_specs:
        fname = _validate_safe_model_filename(spec.lora_name)
        lora_path = loras_dir / fname
        if not lora_path.is_file():
            raise HTTPException(
                status_code=404,
                detail=f"LoRA file '{fname}' was not found in ComfyUI's LoRA folder.",
            )
        manual = overrides.get(f"lora:{fname}")
        info = inspect_model_file(lora_path, "lora", manual_family=manual)
        inspected.append(info)

        char_row = (
            get_character_raw(spec.character_id)
            if spec.character_id
            else get_character_by_lora(fname)
        )
        resolved_specs.append({
            "lora_name": fname,
            "strength_model": float(spec.strength_model),
            "strength_clip": float(spec.strength_clip),
            "enabled": True,
            "character_id": char_row["id"] if char_row else spec.character_id,
            "character_name": char_row["name"] if char_row else spec.character_name,
            "family": info["family"],
        })

    return resolved_specs, inspected


def _load_workflow(workflow_name: str) -> dict[str, Any]:
    path = WORKFLOWS_DIR / f"{workflow_name}.json"
    if not path.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Workflow '{workflow_name}' not found.",
        )
    workflow: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    for node_id in ("73", "74"):
        if node_id not in workflow or "inputs" not in workflow[node_id]:
            raise ValueError(f"Required workflow node {node_id} is missing or malformed.")
    return workflow


def _extract_comfy_error_message(job: dict[str, Any]) -> str:
    job_status = job.get("status", {})
    messages = job_status.get("messages", [])
    for entry in messages:
        if isinstance(entry, list) and len(entry) >= 2 and entry[0] == "execution_error":
            detail = entry[1]
            if isinstance(detail, dict):
                node_type = detail.get("node_type", "")
                exc_msg = detail.get("exception_message", "")
                if exc_msg:
                    if "out of memory" in exc_msg.lower():
                        return (
                            f"GPU ran out of VRAM during {node_type}. "
                            "Try lowering resolution, disabling High-Res Refine, or using Free VRAM in Settings."
                        )
                    return f"ComfyUI error in {node_type}: {exc_msg}".strip()
    return "ComfyUI reported a generation error."


# ---------------------------------------------------------
# HEALTH & COMFY STATUS
# ---------------------------------------------------------

@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "service": "localai-studio",
        "version": "0.8.0",
    }


@app.get("/api/comfy/status")
async def comfy_status():
    url = get_app_config()["comfyui_url"]
    try:
        stats = await comfy.health()
        return {
            "connected": True,
            "url": url,
            "stats": stats,
        }
    except Exception as exc:
        return {
            "connected": False,
            "url": url,
            "error": str(exc),
        }


@app.get("/api/comfy/models")
async def comfy_models():
    try:
        info = await comfy.object_info()
        return {
            "connected": True,
            "node_types": list(info.keys()),
        }
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Could not read ComfyUI node info: {exc}",
        )


# ---------------------------------------------------------
# MULTI-CHECKPOINT, MULTI-LORA & COMPATIBILITY
# ---------------------------------------------------------

@app.get("/api/models/info")
async def models_info():
    """Backwards-compatible model info endpoint enriched with family detection."""
    loras_dir = get_loras_dir()
    sync_existing_loras_and_jobs(loras_dir)
    checkpoints = _scan_models("checkpoint")
    loras = _scan_models("lora")

    samplers: list[str] = []
    schedulers: list[str] = []
    comfy_connected = False
    comfy_error: str | None = None
    try:
        ks_info = await comfy.object_info_node("KSampler")
        ks_req = ks_info.get("KSampler", {}).get("input", {}).get("required", {})
        if isinstance(ks_req.get("sampler_name", [None])[0], list):
            samplers = ks_req["sampler_name"][0]
        if isinstance(ks_req.get("scheduler", [None])[0], list):
            schedulers = ks_req["scheduler"][0]
        comfy_connected = True
    except Exception as exc:
        comfy_error = str(exc)

    cfg = get_app_config()
    return {
        "comfy_connected": comfy_connected,
        "comfy_error": comfy_error,
        "checkpoints": [c["filename"] for c in checkpoints],
        "checkpoint_details": checkpoints,
        "active_checkpoint": cfg.get("active_checkpoint") or (checkpoints[0]["filename"] if checkpoints else ""),
        "loras": loras,
        "samplers": samplers,
        "schedulers": schedulers,
        "loras_dir": str(loras_dir),
        "checkpoints_dir": str(get_checkpoints_dir()),
        "supported_families": [
            {"id": fid, "label": FAMILY_LABELS[fid]}
            for fid in SUPPORTED_FAMILIES
        ],
    }


@app.post("/api/models/active-checkpoint")
async def set_active_checkpoint(request: ActiveCheckpointRequest):
    ckpt = _resolve_active_checkpoint(request.checkpoint_name)
    save_app_config({"active_checkpoint": ckpt["filename"]})
    get_logger().info("Active checkpoint switched to %s (%s)", ckpt["filename"], ckpt["family"])
    return {"active_checkpoint": ckpt["filename"], "checkpoint": ckpt}


@app.put("/api/models/override")
async def set_model_family_override(request: ModelOverrideRequest):
    if request.family != "auto" and request.family not in SUPPORTED_FAMILIES:
        raise HTTPException(status_code=400, detail=f"Unsupported model family: {request.family}")
    fname = _validate_safe_model_filename(request.filename)
    db_set_model_override(request.model_type, fname, request.family)
    return {"updated": True, "model_type": request.model_type, "filename": fname, "family": request.family}


@app.delete("/api/models/{model_type}/{filename}")
async def delete_model_file(model_type: str, filename: str):
    if model_type not in ("checkpoint", "lora"):
        raise HTTPException(status_code=400, detail="model_type must be checkpoint or lora.")
    fname = _validate_safe_model_filename(filename)
    directory = get_checkpoints_dir() if model_type == "checkpoint" else get_loras_dir()
    target = (directory / fname).resolve()
    if not target.is_file() or target.parent != directory.resolve():
        raise HTTPException(status_code=404, detail=f"{model_type.title()} '{fname}' not found.")
    target.unlink()
    db_set_model_override(model_type, fname, None)
    if model_type == "lora":
        # Remove only auto-registered lora_* entries, never user-trained characters
        ch = get_character_by_lora(fname)
        if ch and str(ch["id"]).startswith("lora_"):
            db_delete_character(ch["id"], directory, delete_lora_file=False)
    if model_type == "checkpoint" and get_app_config().get("active_checkpoint") == fname:
        save_app_config({"active_checkpoint": ""})
    get_logger().info("Deleted %s file: %s", model_type, fname)
    return {"deleted": True, "model_type": model_type, "filename": fname}


@app.post("/api/models/compatibility")
async def validate_model_compatibility(request: CompatibilityRequest):
    ckpt = _resolve_active_checkpoint(request.checkpoint_name)
    loras_dir = get_loras_dir()
    overrides = get_model_overrides()
    lora_infos = []
    for name in request.lora_names:
        fname = _validate_safe_model_filename(name)
        p = loras_dir / fname
        if p.is_file():
            lora_infos.append(inspect_model_file(p, "lora", manual_family=overrides.get(f"lora:{fname}")))
    return {
        "checkpoint": {
            "filename": ckpt["filename"],
            "family": ckpt["family"],
            "family_label": ckpt["family_label"],
            "workflow_supported": ckpt["workflow_supported"],
        },
        **check_compatibility(ckpt, lora_infos),
    }


@app.get("/api/presets/generation")
async def list_generation_presets():
    return {"presets": GENERATION_PRESETS}


@app.get("/api/lora-presets")
async def get_lora_presets():
    return {"presets": db_list_lora_presets()}


@app.post("/api/lora-presets")
async def create_lora_preset(request: LoraPresetCreateRequest):
    payload = [l.model_dump() for l in request.loras]
    return db_save_lora_preset(request.name, payload)


@app.delete("/api/lora-presets/{preset_id}")
async def remove_lora_preset(preset_id: str):
    if not db_delete_lora_preset(preset_id):
        raise HTTPException(status_code=404, detail="LoRA combination preset not found.")
    return {"deleted": True, "id": preset_id}


@app.get("/api/workflows")
async def list_workflows():
    WORKFLOWS_DIR.mkdir(parents=True, exist_ok=True)
    return {
        "workflows": [path.stem for path in sorted(WORKFLOWS_DIR.glob("*.json"))]
    }


@app.get("/api/loras")
async def list_loras():
    """Return LoRA filenames available to ComfyUI (backwards compatible)."""
    loras_dir = get_loras_dir()
    return {
        "loras": sorted(
            path.name
            for path in loras_dir.iterdir()
            if path.is_file() and path.suffix.lower() == ".safetensors"
        )
    }


# ---------------------------------------------------------
# IMAGE GENERATION (MULTI-CHECKPOINT + MULTI-LORA)
# ---------------------------------------------------------

@app.post("/api/generate")
async def generate(request: GenerateRequest):
    try:
        workflow_base = _load_workflow(request.workflow_name)
        ckpt_info = _resolve_active_checkpoint(request.checkpoint_name)
        enabled_loras, inspected_loras = _normalize_enabled_loras(
            request.loras,
            request.lora_name,
            request.lora_strength,
            request.character_id,
        )

        compat = check_compatibility(ckpt_info, inspected_loras)
        if not compat["compatible"]:
            raise HTTPException(
                status_code=400,
                detail=" ".join(compat["errors"]),
            )

        ckpt_family = ckpt_info.get("family", "sd15")
        if ckpt_family == "anima":
            model_dirs = get_all_model_dirs()
            try:
                available_nodes = set((await comfy.object_info()).keys())
            except Exception:
                available_nodes = None
            deps = check_architecture_dependencies("anima", model_dirs, available_nodes)
            if not deps["ready"]:
                missing_names = [c["default_filename"] for c in deps["missing_components"]]
                missing_nodes = deps["missing_nodes"]
                parts = []
                if missing_names:
                    parts.append(f"Missing Anima components: {', '.join(missing_names)}.")
                if missing_nodes:
                    parts.append(f"Missing ComfyUI nodes: {', '.join(missing_nodes)}.")
                raise HTTPException(status_code=400, detail=" ".join(parts))

            resolved = deps["resolved"]
            workflow, meta = build_anima_workflow(
                unet_name=ckpt_info["filename"],
                clip_name=resolved["text_encoder"],
                vae_name=resolved["vae"],
                prompt=request.prompt,
                negative_prompt=request.negative_prompt,
                enabled_loras=enabled_loras,
                width=request.width or 1024,
                height=request.height or 1024,
                steps=request.steps or 30,
                cfg=request.cfg if request.cfg is not None else 4.5,
                sampler_name=request.sampler_name or "er_sde",
                scheduler=request.scheduler or "simple",
                seed=request.seed,
                batch_size=request.batch_size,
            )
        elif ckpt_family in ("flux", "flux_schnell", "flux_dev"):
            model_dirs = get_all_model_dirs()
            arch_key = "flux_schnell" if ckpt_family == "flux_schnell" else "flux_dev"
            try:
                available_nodes = set((await comfy.object_info()).keys())
            except Exception:
                available_nodes = None
            deps = check_architecture_dependencies(arch_key, model_dirs, available_nodes)
            is_gguf = ckpt_info["filename"].lower().endswith(".gguf")
            if is_gguf and available_nodes is not None and "UnetLoaderGGUF" not in available_nodes:
                deps["missing_nodes"].append("UnetLoaderGGUF (install ComfyUI-GGUF)")
                deps["ready"] = False
            if not deps["ready"]:
                missing_names = [c["default_filename"] for c in deps["missing_components"]]
                missing_nodes = deps["missing_nodes"]
                parts = []
                if missing_names:
                    parts.append(f"Missing FLUX components: {', '.join(missing_names)}.")
                if missing_nodes:
                    parts.append(f"Missing ComfyUI nodes: {', '.join(missing_nodes)}.")
                raise HTTPException(status_code=400, detail=" ".join(parts))

            resolved = deps["resolved"]
            workflow, meta = build_flux_workflow(
                unet_name=ckpt_info["filename"],
                clip_l_name=resolved["text_encoder_1"],
                t5_name=resolved["text_encoder_2"],
                vae_name=resolved["vae"],
                prompt=request.prompt,
                negative_prompt=request.negative_prompt,
                enabled_loras=enabled_loras,
                is_schnell=(ckpt_family == "flux_schnell"),
                width=request.width or 1024,
                height=request.height or 1024,
                steps=request.steps,
                guidance=None,
                sampler_name=request.sampler_name or "euler",
                scheduler=request.scheduler or "simple",
                seed=request.seed,
                batch_size=request.batch_size,
            )
        else:
            workflow, meta = build_generation_workflow(
                workflow_base,
                checkpoint_name=ckpt_info["filename"],
                prompt=request.prompt,
                negative_prompt=request.negative_prompt,
                enabled_loras=enabled_loras,
                width=request.width,
                height=request.height,
                steps=request.steps,
                cfg=request.cfg,
                sampler_name=request.sampler_name,
                scheduler=request.scheduler,
                seed=request.seed,
                batch_size=request.batch_size,
                highres_refine=request.highres_refine,
                refine_scale=request.refine_scale,
                refine_denoise=request.refine_denoise,
                refine_steps=request.refine_steps,
            )

        result = await comfy.queue_prompt(workflow)
        prompt_id = result.get("prompt_id")
        if not prompt_id:
            raise ValueError("ComfyUI did not return a prompt ID.")

        primary_lora = enabled_loras[0] if enabled_loras else None
        _pending_generations[prompt_id] = {
            "prompt": request.prompt,
            "negative_prompt": request.negative_prompt,
            "workflow_name": request.workflow_name,
            "checkpoint_name": ckpt_info["filename"],
            "lora_name": primary_lora["lora_name"] if primary_lora else None,
            "character_id": primary_lora["character_id"] if primary_lora else None,
            "character_name": primary_lora["character_name"] if primary_lora else None,
            "lora_strength": primary_lora["strength_model"] if primary_lora else None,
            "loras": enabled_loras,
            "mode": "generate",
            "source_image_id": None,
            "denoise": 1.0,
            "width": meta["width"],
            "height": meta["height"],
            "steps": meta["steps"],
            "cfg": meta["cfg"],
            "sampler_name": meta["sampler_name"],
            "scheduler": meta["scheduler"],
            "highres_refine": meta["highres_refine"],
            "seed": meta["seed"],
        }

        return {
            "submitted": True,
            "prompt_id": prompt_id,
            "checkpoint_name": ckpt_info["filename"],
            "lora_name": primary_lora["lora_name"] if primary_lora else None,
            "lora_strength": primary_lora["strength_model"] if primary_lora else None,
            "loras": enabled_loras,
            "warnings": compat["warnings"],
            "seed": meta["seed"],
            "message": "Image generation submitted successfully.",
        }

    except HTTPException:
        raise
    except Exception as exc:
        get_logger().exception("Generation submission failed")
        raise HTTPException(status_code=502, detail=f"Generation submission failed: {exc}")


@app.post("/api/generate/cancel")
async def cancel_generation():
    try:
        return await comfy.interrupt()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not cancel generation: {exc}")


@app.post("/api/system/free-memory")
async def free_comfy_memory():
    try:
        return await comfy.free_memory(unload_models=True, free_memory=True)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not request VRAM cleanup: {exc}")


# ---------------------------------------------------------
# IMAGE EDITING (REAL COMFYUI IMG2IMG + MULTI-LORA)
# ---------------------------------------------------------

@app.post("/api/edit")
async def edit_image(
    prompt: str = Form(..., min_length=1, max_length=10000),
    negative_prompt: str = Form(default="", max_length=10000),
    workflow_name: str = Form(default="localai_sd15_api"),
    checkpoint_name: str = Form(default=""),
    lora_name: str = Form(default=""),
    lora_strength: float = Form(default=0.75, ge=-2.0, le=2.0),
    loras_json: str = Form(default=""),
    character_id: str = Form(default=""),
    denoise: float = Form(default=0.65, ge=0.05, le=1.0),
    steps: int = Form(default=20, ge=1, le=100),
    cfg: float = Form(default=7.0, ge=1.0, le=30.0),
    sampler_name: str = Form(default=""),
    scheduler: str = Form(default=""),
    seed: int = Form(default=0, ge=0),
    source_gallery_id: str = Form(default=""),
    file: UploadFile | None = File(default=None),
):
    try:
        gallery_dir = get_gallery_dir()
        image_bytes: bytes | None = None
        original_name = "edit_source.png"
        ext = ".png"
        source_id_clean = source_gallery_id.strip() or None

        if file is not None and file.filename:
            original_name = file.filename
            ext = Path(original_name).suffix.lower()
            if ext not in ALLOWED_EXTENSIONS:
                raise HTTPException(status_code=400, detail=f"Unsupported image format: {original_name}")
            image_bytes = await file.read(MAX_IMAGE_SIZE + 1)
            if len(image_bytes) > MAX_IMAGE_SIZE:
                raise HTTPException(status_code=413, detail="Source image exceeds the 20 MB limit.")
            if not validate_image_bytes(image_bytes, ext):
                raise HTTPException(status_code=400, detail="Invalid or corrupted image file.")
            source_id_clean = None
        elif source_id_clean:
            gallery_row = get_gallery_image_raw(source_id_clean)
            if gallery_row is None:
                raise HTTPException(status_code=404, detail="Selected gallery image was not found.")
            src_path = (gallery_dir / gallery_row["filename"]).resolve()
            if not src_path.is_file() or src_path.parent != gallery_dir.resolve():
                raise HTTPException(status_code=404, detail="Source image file is missing on disk.")
            image_bytes = src_path.read_bytes()
            original_name = gallery_row["filename"]
            ext = src_path.suffix.lower() or ".png"
        else:
            raise HTTPException(
                status_code=400,
                detail="Upload a source image or select an image from the Gallery.",
            )

        ckpt_info = _resolve_active_checkpoint(checkpoint_name or None)
        loras_field: list[LoraSpec] | None = None
        if loras_json.strip():
            parsed = json.loads(loras_json)
            if isinstance(parsed, list):
                loras_field = [LoraSpec(**entry) for entry in parsed]

        enabled_loras, inspected_loras = _normalize_enabled_loras(
            loras_field,
            lora_name or None,
            lora_strength,
            character_id.strip() or None,
        )
        compat = check_compatibility(ckpt_info, inspected_loras)
        if not compat["compatible"]:
            raise HTTPException(status_code=400, detail=" ".join(compat["errors"]))

        content_type = mimetypes.guess_type(original_name)[0] or "image/png"
        upload_name = f"localai_edit_{uuid.uuid4().hex[:10]}{ext}"
        uploaded = await comfy.upload_image(
            image_bytes=image_bytes,
            filename=upload_name,
            content_type=content_type,
        )
        comfy_image_name = uploaded.get("name") or upload_name
        if uploaded.get("subfolder"):
            comfy_image_name = f"{uploaded['subfolder']}/{comfy_image_name}"

        workflow_base = _load_workflow(workflow_name)
        workflow, meta = build_edit_workflow(
            workflow_base,
            checkpoint_name=ckpt_info["filename"],
            comfy_image_name=comfy_image_name,
            prompt=prompt.strip(),
            negative_prompt=negative_prompt,
            enabled_loras=enabled_loras,
            denoise=float(denoise),
            steps=int(steps),
            cfg=float(cfg),
            sampler_name=sampler_name.strip() or None,
            scheduler=scheduler.strip() or None,
            seed=seed if seed > 0 else None,
        )

        result = await comfy.queue_prompt(workflow)
        prompt_id = result.get("prompt_id")
        if not prompt_id:
            raise ValueError("ComfyUI did not return a prompt ID.")

        primary_lora = enabled_loras[0] if enabled_loras else None
        _pending_generations[prompt_id] = {
            "prompt": prompt.strip(),
            "negative_prompt": negative_prompt,
            "workflow_name": f"{workflow_name} (img2img)",
            "checkpoint_name": ckpt_info["filename"],
            "lora_name": primary_lora["lora_name"] if primary_lora else None,
            "character_id": primary_lora["character_id"] if primary_lora else None,
            "character_name": primary_lora["character_name"] if primary_lora else None,
            "lora_strength": primary_lora["strength_model"] if primary_lora else None,
            "loras": enabled_loras,
            "mode": "edit",
            "source_image_id": source_id_clean,
            "denoise": float(denoise),
            "width": None,
            "height": None,
            "steps": meta["steps"],
            "cfg": meta["cfg"],
            "sampler_name": meta["sampler_name"],
            "scheduler": meta["scheduler"],
            "highres_refine": False,
            "seed": meta["seed"],
        }

        return {
            "submitted": True,
            "prompt_id": prompt_id,
            "checkpoint_name": ckpt_info["filename"],
            "lora_name": primary_lora["lora_name"] if primary_lora else None,
            "lora_strength": primary_lora["strength_model"] if primary_lora else None,
            "loras": enabled_loras,
            "warnings": compat["warnings"],
            "denoise": float(denoise),
            "seed": meta["seed"],
            "message": "Image edit submitted successfully.",
        }

    except HTTPException:
        raise
    except Exception as exc:
        get_logger().exception("Image edit submission failed")
        raise HTTPException(status_code=502, detail=f"Image edit submission failed: {exc}")


def get_job_and_images(history: dict[str, Any], prompt_id: str):
    job = history.get(prompt_id)
    if not isinstance(job, dict):
        return None, []
    outputs = job.get("outputs", {})
    images = []
    for node_output in outputs.values():
        if not isinstance(node_output, dict):
            continue
        for image_info in node_output.get("images", []):
            if isinstance(image_info, dict) and image_info.get("filename"):
                images.append(image_info)
    return job, images


@app.get("/api/generate/{prompt_id}")
async def generation_status(prompt_id: str):
    try:
        history = await comfy.get_history(prompt_id)
        job, images = get_job_and_images(history, prompt_id)

        if job is None:
            return {
                "status": "processing",
                "prompt_id": prompt_id,
                "message": "Generation is still processing.",
            }

        status_text = job.get("status", {}).get("status_str", "")
        if status_text == "error":
            _pending_generations.pop(prompt_id, None)
            err = _extract_comfy_error_message(job)
            return {
                "status": "failed",
                "prompt_id": prompt_id,
                "error": err,
                "message": err,
            }

        if images:
            gallery_item = get_gallery_image_by_prompt(prompt_id)
            if gallery_item is None:
                try:
                    meta = _pending_generations.pop(prompt_id, {})
                    first = images[0]
                    image_bytes = await comfy.get_image(
                        filename=first["filename"],
                        subfolder=first.get("subfolder", ""),
                        image_type=first.get("type", "output"),
                    )
                    gallery_item = save_gallery_image(
                        prompt_id=prompt_id,
                        image_bytes=image_bytes,
                        original_filename=first["filename"],
                        meta=meta,
                    )
                    # Save extra batch images as separate gallery entries
                    for idx, extra in enumerate(images[1:], start=1):
                        extra_bytes = await comfy.get_image(
                            filename=extra["filename"],
                            subfolder=extra.get("subfolder", ""),
                            image_type=extra.get("type", "output"),
                        )
                        save_gallery_image(
                            prompt_id=f"{prompt_id}_{idx}",
                            image_bytes=extra_bytes,
                            original_filename=extra["filename"],
                            meta=meta,
                        )
                except Exception:
                    gallery_item = None

            return {
                "status": "completed",
                "prompt_id": prompt_id,
                "gallery_item": gallery_item,
                "images": [
                    {
                        "filename": item["filename"],
                        "image_url": f"/api/generate/{prompt_id}/image?index={index}",
                    }
                    for index, item in enumerate(images)
                ],
            }

        return {
            "status": "processing",
            "prompt_id": prompt_id,
            "message": "Generation is still processing.",
        }

    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not check generation status: {exc}")


@app.get("/api/generate/{prompt_id}/image")
async def generated_image(
    prompt_id: str,
    index: int = Query(default=0, ge=0),
):
    try:
        history = await comfy.get_history(prompt_id)
        job, images = get_job_and_images(history, prompt_id)
        if job is None or not images:
            raise HTTPException(status_code=404, detail="Generated image is not available yet.")
        if index >= len(images):
            raise HTTPException(status_code=404, detail="Image index does not exist.")
        image_info = images[index]
        image_bytes = await comfy.get_image(
            filename=image_info["filename"],
            subfolder=image_info.get("subfolder", ""),
            image_type=image_info.get("type", "output"),
        )
        media_type = mimetypes.guess_type(image_info["filename"])[0] or "application/octet-stream"
        return Response(content=image_bytes, media_type=media_type, headers={"Cache-Control": "no-store"})
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not retrieve generated image: {exc}")


# ---------------------------------------------------------
# CIVITAI IMPORTER
# ---------------------------------------------------------

@app.post("/api/civitai/fetch")
async def civitai_fetch(request: CivitaiFetchRequest):
    try:
        return await fetch_civitai_model(request.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not fetch Civitai model info: {exc}")


def _on_civitai_download_complete(dl: dict[str, Any] | None) -> None:
    if not dl:
        return
    get_logger().info("Civitai download completed: %s -> %s", dl["filename"], dl["destination"])
    if dl.get("install_type") == "lora":
        # Register trigger words if present
        words = dl.get("trained_words") or []
        trigger = words[0] if words else ""
        if get_character_by_lora(dl["filename"]) is None:
            upsert_character({
                "name": dl.get("model_name") or Path(dl["filename"]).stem,
                "trigger_word": trigger,
                "lora_name": dl["filename"],
                "status": "completed",
            })
        sync_existing_loras_and_jobs(get_loras_dir())


@app.post("/api/civitai/download")
async def civitai_download(request: CivitaiDownloadRequest):
    try:
        dl = download_manager.start_download(
            download_url=request.download_url,
            filename=request.filename,
            install_type=request.install_type,
            expected_sha256=request.expected_sha256,
            expected_size_bytes=request.expected_size_bytes,
            model_name=request.model_name,
            version_name=request.version_name,
            family=request.family,
            trained_words=request.trained_words,
            source=request.source,
            overwrite=request.overwrite,
            on_complete=_on_civitai_download_complete,
        )
        return {"started": True, "download": dl}
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not start download: {exc}")


# ---------------------------------------------------------
# CURATED MODELS, MANUAL UPLOAD, HUGGING FACE & DIRECT URL
# ---------------------------------------------------------

@app.get("/api/models/curated")
async def list_curated_checkpoints():
    ckpts_dir = get_checkpoints_dir()
    usage = shutil.disk_usage(str(ckpts_dir))
    return {
        "checkpoints": CURATED_CHECKPOINTS,
        "disk_free_bytes": usage.free,
        "disk_total_bytes": usage.total,
    }


@app.post("/api/models/upload")
async def upload_model_file(
    model_type: str = Form(..., pattern="^(checkpoint|lora)$"),
    overwrite: bool = Form(default=False),
    file: UploadFile = File(...),
):
    """Stream-upload a checkpoint or LoRA weight file to disk (avoids loading GBs into RAM)."""
    original_name = file.filename or ""
    fname = _validate_safe_model_filename(original_name)
    target_dir = get_checkpoints_dir() if model_type == "checkpoint" else get_loras_dir()
    target_dir.mkdir(parents=True, exist_ok=True)
    destination = (target_dir / fname).resolve()
    if destination.parent != target_dir.resolve():
        raise HTTPException(status_code=400, detail="Invalid upload destination.")

    if destination.is_file() and not overwrite:
        raise HTTPException(
            status_code=409,
            detail=f"'{fname}' already exists in {model_type}s. Enable overwrite to replace it.",
        )

    free_bytes = shutil.disk_usage(str(target_dir)).free
    if free_bytes < 512 * 1024 * 1024:
        raise HTTPException(
            status_code=507,
            detail=f"Insufficient disk space ({free_bytes / (1024**3):.1f} GB free).",
        )

    part_path = destination.with_suffix(destination.suffix + ".part")
    bytes_written = 0
    chunk_size = 4 * 1024 * 1024

    try:
        with open(part_path, "wb") as out:
            while True:
                chunk = await file.read(chunk_size)
                if not chunk:
                    break
                out.write(chunk)
                bytes_written += len(chunk)

        if bytes_written < 1024:
            raise HTTPException(status_code=400, detail="Uploaded file is empty or too small.")

        if destination.suffix.lower() == ".safetensors":
            _, _, st_err = read_safetensors_header(part_path)
            if st_err:
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid SafeTensors file: {st_err}",
                )

        if destination.exists():
            destination.unlink()
        part_path.replace(destination)

        info = inspect_model_file(destination, model_type)
        if model_type == "lora":
            sync_existing_loras_and_jobs(get_loras_dir())
        get_logger().info("Uploaded %s: %s (%d bytes)", model_type, fname, bytes_written)
        return {
            "uploaded": True,
            "model_type": model_type,
            "filename": fname,
            "size_bytes": bytes_written,
            "model": info,
        }
    except HTTPException:
        if part_path.exists():
            part_path.unlink(missing_ok=True)
        raise
    except Exception as exc:
        if part_path.exists():
            part_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"Model upload failed: {exc}")


@app.post("/api/huggingface/model/fetch")
async def hf_fetch_model(request: HFModelFetchRequest):
    try:
        return await fetch_hf_model(request.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not fetch Hugging Face model: {exc}")


@app.post("/api/downloads/direct")
async def direct_model_download(request: DirectDownloadRequest):
    parsed_url = request.url.strip()
    if not parsed_url.lower().startswith(("https://", "http://")):
        raise HTTPException(status_code=400, detail="Only http:// and https:// URLs are supported.")
    source = "huggingface" if "huggingface.co" in parsed_url.lower() else (
        "civitai" if "civitai.com" in parsed_url.lower() else "direct"
    )
    try:
        dl = download_manager.start_download(
            download_url=parsed_url,
            filename=request.filename,
            install_type=request.install_type,
            model_name=request.model_name or request.filename,
            family=request.family,
            source=source,
            overwrite=request.overwrite,
            on_complete=_on_civitai_download_complete,
        )
        return {"started": True, "download": dl}
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not start download: {exc}")


@app.get("/api/huggingface/token-status")
async def hf_token_status():
    return get_hf_token_status()


@app.put("/api/huggingface/token")
async def hf_save_token(request: CivitaiTokenRequest):
    return set_hf_token(request.token)


# ---------------------------------------------------------
# DATASET MANAGER (MULTI-IMAGE, ZIP, HUGGING FACE, VALIDATION)
# ---------------------------------------------------------

@app.get("/api/datasets")
async def api_list_datasets():
    return {"datasets": db_list_datasets()}


@app.get("/api/datasets/{dataset_id}")
async def api_get_dataset(dataset_id: str):
    detail = get_dataset_detail(dataset_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    return detail


@app.get("/api/datasets/{dataset_id}/file/{filename}")
async def api_serve_dataset_image(dataset_id: str, filename: str):
    img_path = get_dataset_image_path(dataset_id, filename)
    if img_path is None:
        raise HTTPException(status_code=404, detail="Dataset image not found.")
    media_type = mimetypes.guess_type(img_path.name)[0] or "image/jpeg"
    return Response(
        content=img_path.read_bytes(),
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.post("/api/datasets/upload-zip")
async def api_upload_dataset_zip(
    name: str = Form(..., min_length=1, max_length=100),
    trigger_word: str = Form(default="", max_length=100),
    repeats: int = Form(default=10, ge=1, le=100),
    file: UploadFile = File(...),
):
    fname = file.filename or ""
    if not fname.lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="Please upload a .zip archive.")
    try:
        zip_bytes = await file.read(500 * 1024 * 1024 + 1)
        return import_zip_dataset(
            zip_bytes=zip_bytes,
            name=name,
            trigger_word=trigger_word,
            repeats=repeats,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=507, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"ZIP dataset import failed: {exc}")


@app.post("/api/datasets/hf/inspect")
async def api_hf_dataset_inspect(request: HFModelFetchRequest):
    try:
        return await fetch_hf_dataset_info(request.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not inspect Hugging Face dataset: {exc}")


@app.post("/api/datasets/hf/import")
async def api_hf_dataset_import(request: HFDatasetImportRequest):
    try:
        return await import_hf_dataset_subset(
            url_or_repo=request.url,
            dataset_name=request.dataset_name,
            trigger_word=request.trigger_word,
            repeats=request.repeats,
            max_images=request.max_images,
            subfolder=request.subfolder,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=507, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Hugging Face dataset import failed: {exc}")


@app.put("/api/datasets/{dataset_id}/caption")
async def api_update_dataset_caption(dataset_id: str, request: DatasetCaptionUpdateRequest):
    try:
        return update_dataset_caption(dataset_id, request.filename, request.caption)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.post("/api/datasets/{dataset_id}/auto-caption")
async def api_auto_caption_dataset(dataset_id: str, request: DatasetAutoCaptionRequest):
    try:
        return auto_caption_missing(dataset_id, request.trigger_word)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/datasets/{dataset_id}")
async def api_delete_dataset(dataset_id: str):
    # Guard against deleting a dataset actively being trained
    for job in training_manager.list_jobs():
        if job.get("status") == "running" and job.get("character_id") == dataset_id:
            raise HTTPException(status_code=409, detail="Cannot delete a dataset while training is running.")
    try:
        deleted = db_delete_dataset(dataset_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Dataset not found.")
        return {"deleted": True, "id": dataset_id}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/civitai/downloads")
async def civitai_downloads():
    return {"downloads": download_manager.list_downloads()}


@app.post("/api/civitai/downloads/{download_id}/cancel")
async def civitai_cancel_download(download_id: str):
    if not download_manager.cancel_download(download_id):
        raise HTTPException(status_code=404, detail="Download not found.")
    return {"cancelled": True, "id": download_id}


@app.post("/api/civitai/downloads/{download_id}/pause")
async def civitai_pause_download(download_id: str):
    if not download_manager.pause_download(download_id):
        raise HTTPException(status_code=400, detail="Download cannot be paused in its current state.")
    return {"paused": True, "id": download_id}


@app.post("/api/civitai/downloads/{download_id}/resume")
async def civitai_resume_download(download_id: str):
    try:
        dl = download_manager.resume_download(download_id, on_complete=_on_civitai_download_complete)
        return {"resumed": True, "download": dl}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ---------------------------------------------------------
# UNIFIED MODEL MANAGER (DISCOVER · REGISTRY · BLUEPRINTS · STORAGE)
# ---------------------------------------------------------

@app.get("/api/model-manager/discover/civitai")
async def discover_civitai(
    q: str = Query(default="", max_length=200),
    model_type: str = Query(default="", max_length=40),
    base_model: str = Query(default="", max_length=60),
    limit: int = Query(default=12, ge=1, le=20),
):
    if not q.strip():
        return {"items": []}
    try:
        items = await search_civitai_models(q, model_type=model_type, base_model=base_model, limit=limit)
        return {"items": items}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Civitai search failed: {exc}")


@app.get("/api/model-manager/discover/huggingface")
async def discover_huggingface(
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=12, ge=1, le=25),
):
    if not q.strip():
        return {"items": []}
    try:
        items = await search_hf_models(q, limit=limit)
        return {"items": items}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Hugging Face search failed: {exc}")


@app.get("/api/model-manager/blueprints")
async def list_architecture_blueprints():
    model_dirs = get_all_model_dirs()
    blueprints = get_architecture_blueprints(model_dirs)
    hw = get_hardware_info()
    return {
        "blueprints": blueprints,
        "hardware": hw,
        "model_types": [
            {"id": t, "label": MODEL_TYPE_LABELS[t]}
            for t in MODEL_TYPES
        ],
    }


@app.post("/api/model-manager/detect")
async def detect_model_metadata(request: DetectModelRequest):
    from .models_engine import _classify_from_text
    fname = request.filename.strip()
    detected_family = _classify_from_text(f"{fname} {request.family_hint}") or "unknown"
    inferred_type = request.model_type if request.model_type in MODEL_TYPES else "checkpoint"
    low = fname.lower()
    if "vae" in low or low == "ae.safetensors":
        inferred_type = "vae"
    elif "qwen" in low or "t5xxl" in low or "clip_l" in low:
        inferred_type = "text_encoder"
    elif "lora" in low:
        inferred_type = "lora"
    elif "control" in low:
        inferred_type = "controlnet"

    confidence = "high" if request.family_hint != "unknown" and detected_family == request.family_hint else (
        "medium" if detected_family != "unknown" else "low"
    )
    return {
        "filename": fname,
        "detected_family": detected_family,
        "family_label": FAMILY_LABELS.get(detected_family, detected_family),
        "detected_type": inferred_type,
        "type_label": MODEL_TYPE_LABELS.get(inferred_type, inferred_type),
        "confidence": confidence,
        "target_directory": str(get_model_type_dir(inferred_type)),
        "size_bytes": request.size_bytes,
    }


@app.post("/api/model-manager/install-blueprint")
async def install_architecture_blueprint(request: BlueprintInstallRequest):
    model_dirs = get_all_model_dirs()
    blueprints = {b["id"]: b for b in get_architecture_blueprints(model_dirs)}
    bp = blueprints.get(request.architecture)
    if not bp:
        raise HTTPException(status_code=404, detail=f"Unknown architecture blueprint '{request.architecture}'.")

    missing = [c for c in bp["components"] if not c["installed"]]
    if not missing:
        return {"started": False, "message": f"All required components for {bp['name']} are already installed.", "downloads": []}

    queued: list[dict[str, Any]] = []
    for comp in missing:
        dl = download_manager.start_download(
            download_url=comp["download_url"],
            filename=comp["default_filename"],
            install_type=comp["model_type"],
            expected_size_bytes=int(comp.get("size_bytes") or 0),
            model_name=comp["label"],
            version_name=bp["name"],
            family=bp["family"],
            source=comp.get("source") or "huggingface",
        )
        queued.append(dl)

    return {
        "started": True,
        "architecture": bp["id"],
        "queued_count": len(queued),
        "downloads": queued,
    }


@app.get("/api/model-manager/registry")
async def get_model_registry(
    model_type: str = Query(default="", max_length=40),
    architecture: str = Query(default="", max_length=40),
    q: str = Query(default="", max_length=200),
    include_removed: bool = Query(default=False),
):
    items = list_registry_models(include_removed=include_removed)
    if model_type:
        items = [m for m in items if m["model_type"] == model_type]
    if architecture:
        items = [m for m in items if m["architecture"] == architecture]
    if q.strip():
        needle = q.strip().lower()
        items = [
            m for m in items
            if needle in m["display_name"].lower()
            or needle in m["filename"].lower()
            or needle in m["architecture"].lower()
        ]
    return {"models": items, "total": len(items)}


@app.post("/api/model-manager/registry/sync")
async def sync_registry_endpoint():
    items = sync_model_registry()
    return {"synced": True, "total": len(items), "models": items}


@app.post("/api/model-manager/registry/{model_id}/remove")
async def remove_model_from_library(model_id: str):
    try:
        return remove_from_library(model_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/model-manager/registry/{model_id}/uninstall-preview")
async def preview_model_uninstall(model_id: str):
    cfg = get_app_config()
    active_train = any(j.get("status") == "running" for j in training_manager.list_jobs())
    try:
        return preview_uninstall(
            model_id,
            active_checkpoint=cfg.get("active_checkpoint") or "",
            active_generation=False,
            active_training=active_train,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.delete("/api/model-manager/registry/{model_id}")
async def uninstall_registry_model(
    model_id: str,
    confirm_protected: bool = Query(default=False),
    confirm_shared: bool = Query(default=False),
):
    cfg = get_app_config()
    active_train = any(j.get("status") == "running" for j in training_manager.list_jobs())
    try:
        result = uninstall_model(
            model_id,
            confirm_protected=confirm_protected,
            confirm_shared=confirm_shared,
            active_checkpoint=cfg.get("active_checkpoint") or "",
            active_generation=False,
            active_training=active_train,
        )
        if cfg.get("active_checkpoint") == result["filename"]:
            save_app_config({"active_checkpoint": ""})
        return result
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/model-manager/storage")
async def model_manager_storage():
    return get_storage_report()


@app.post("/api/model-manager/storage/cleanup-incomplete")
async def model_manager_cleanup_incomplete():
    return cleanup_incomplete_downloads()


@app.post("/api/civitai/downloads/{download_id}/retry")
async def civitai_retry_download(download_id: str):
    try:
        dl = download_manager.retry_download(download_id, on_complete=_on_civitai_download_complete)
        return {"started": True, "download": dl}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/civitai/token-status")
async def civitai_token_status():
    return get_civitai_token_status()


@app.put("/api/civitai/token")
async def civitai_save_token(request: CivitaiTokenRequest):
    return set_civitai_token(request.token)


# ---------------------------------------------------------
# GALLERY
# ---------------------------------------------------------

@app.get("/api/gallery")
async def list_gallery(limit: int = Query(default=200, ge=1, le=500)):
    return {"images": db_list_gallery_images(limit=limit)}


@app.get("/api/gallery/{image_id}/image")
async def serve_gallery_image(image_id: str):
    gallery_dir = get_gallery_dir()
    row = get_gallery_image_raw(image_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Gallery image not found.")
    file_path = (gallery_dir / row["filename"]).resolve()
    if not file_path.is_file() or file_path.parent != gallery_dir.resolve():
        raise HTTPException(status_code=404, detail="Gallery image file is missing.")
    media_type = mimetypes.guess_type(file_path.name)[0] or "image/png"
    return Response(
        content=file_path.read_bytes(),
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.delete("/api/gallery/{image_id}")
async def remove_gallery_image(image_id: str):
    deleted = db_delete_gallery_image(image_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Gallery image not found.")
    return {"deleted": True, "id": image_id}


# ---------------------------------------------------------
# CHARACTER LIBRARY
# ---------------------------------------------------------

@app.get("/api/characters")
async def list_characters():
    loras_dir = get_loras_dir()
    sync_existing_loras_and_jobs(loras_dir)
    return {"characters": db_list_characters(loras_dir)}


@app.get("/api/characters/{character_id}")
async def get_character(character_id: str):
    loras_dir = get_loras_dir()
    sync_existing_loras_and_jobs(loras_dir)
    row = get_character_raw(character_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Character not found.")
    return format_character(row, loras_dir)


@app.get("/api/characters/{character_id}/thumbnail")
async def get_character_thumbnail(character_id: str):
    row = get_character_raw(character_id)
    if row is None or not row.get("thumbnail_path"):
        raise HTTPException(status_code=404, detail="Thumbnail not found.")
    thumb_path = Path(row["thumbnail_path"]).resolve()
    allowed_roots = (get_datasets_dir().resolve(), get_gallery_dir().resolve(), BACKEND_DIR.resolve())
    if not thumb_path.is_file() or not any(root in thumb_path.parents for root in allowed_roots):
        raise HTTPException(status_code=404, detail="Thumbnail file is missing.")
    media_type = mimetypes.guess_type(thumb_path.name)[0] or "image/jpeg"
    return Response(
        content=thumb_path.read_bytes(),
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.delete("/api/characters/{character_id}")
async def remove_character(character_id: str, delete_lora: bool = Query(default=True)):
    result = db_delete_character(character_id, get_loras_dir(), delete_lora_file=delete_lora)
    if result is None:
        raise HTTPException(status_code=404, detail="Character not found.")
    return result


# ---------------------------------------------------------
# CHARACTER IMAGE UPLOAD & TRAINING
# ---------------------------------------------------------

@app.post("/api/characters/upload")
async def upload_character_images(
    character_name: str = Form(..., min_length=1, max_length=100),
    trigger_word: str = Form(..., min_length=2, max_length=100),
    repeats: int = Form(default=10, ge=1, le=100),
    files: list[UploadFile] = File(...),
):
    character_name = character_name.strip()
    trigger_word = trigger_word.strip()

    if not character_name:
        raise HTTPException(status_code=400, detail="Character name cannot be empty.")
    if not re.fullmatch(r"[A-Za-z0-9_]+", trigger_word):
        raise HTTPException(
            status_code=400,
            detail="Trigger word must contain only letters, numbers, and underscores.",
        )
    if len(files) < 2:
        raise HTTPException(status_code=400, detail="Upload at least two character images.")
    if len(files) > 50:
        raise HTTPException(status_code=400, detail="A maximum of 50 images can be uploaded at once.")

    datasets_dir = get_datasets_dir()
    character_id = uuid.uuid4().hex[:12]
    character_dir = datasets_dir / character_id
    subset_dir = character_dir / f"{repeats}_{character_id}"
    validated_images = []

    for uploaded_file in files:
        original_name = uploaded_file.filename or "image"
        extension = Path(original_name).suffix.lower()
        if extension not in ALLOWED_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"Unsupported image format: {original_name}")
        image_bytes = await uploaded_file.read(MAX_IMAGE_SIZE + 1)
        if len(image_bytes) > MAX_IMAGE_SIZE:
            raise HTTPException(status_code=413, detail=f"Image exceeds the 20 MB limit: {original_name}")
        if not validate_image_bytes(image_bytes, extension):
            raise HTTPException(status_code=400, detail=f"Invalid or unsupported image file: {original_name}")
        validated_images.append((image_bytes, extension))

    try:
        subset_dir.mkdir(parents=True, exist_ok=False)
        saved_files = []
        first_image_path: str | None = None
        for index, (image_bytes, extension) in enumerate(validated_images, start=1):
            image_name = f"image_{index:03d}{extension}"
            image_path = subset_dir / image_name
            image_path.write_bytes(image_bytes)
            if first_image_path is None:
                first_image_path = str(image_path)
            (subset_dir / f"image_{index:03d}.txt").write_text(
                f"{trigger_word}, {character_name}",
                encoding="utf-8",
            )
            saved_files.append(image_name)

        upsert_character({
            "id": character_id,
            "name": character_name,
            "trigger_word": trigger_word,
            "status": "uploaded",
            "thumbnail_path": first_image_path,
            "repeats": repeats,
            "image_count": len(saved_files),
        })
        create_dataset_record(
            dataset_id=character_id,
            name=character_name,
            trigger_word=trigger_word,
            repeats=repeats,
            source="upload",
            source_ref=None,
            thumbnail_path=first_image_path,
            validation=validate_dataset_dir(character_dir, repeats=repeats),
        )

        return {
            "success": True,
            "character_id": character_id,
            "character_name": character_name,
            "trigger_word": trigger_word,
            "repeats": repeats,
            "image_count": len(saved_files),
            "images": saved_files,
            "message": "Character images and training captions uploaded successfully.",
        }
    except Exception as exc:
        if character_dir.exists():
            shutil.rmtree(character_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Could not save character dataset: {exc}")


@app.get("/api/training/status")
async def training_environment_status():
    try:
        training_manager.validate_environment()
        return {"available": True, "message": "Training environment is ready."}
    except Exception as exc:
        return {"available": False, "message": str(exc)}


@app.post("/api/training/start")
async def start_character_training(request: TrainingStartRequest):
    try:
        job = training_manager.start_training(
            character_id=request.character_id,
            character_name=request.character_name,
            trigger_word=request.trigger_word,
            epochs=request.epochs,
            network_dim=request.network_dim,
            network_alpha=request.network_alpha,
            repeats=request.repeats,
        )
        return {
            "success": True,
            "job": job,
            "message": "Character LoRA training has been submitted.",
        }
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not start character training: {exc}")


@app.get("/api/training")
async def list_training_jobs():
    sync_existing_loras_and_jobs(get_loras_dir())
    return {"jobs": training_manager.list_jobs()}


@app.get("/api/training/{job_id}/log")
async def training_job_log(job_id: str):
    log = training_manager.get_log(job_id)
    if log is None:
        raise HTTPException(status_code=404, detail="Training job not found.")
    return {"job_id": job_id, "log": log}


@app.get("/api/training/{job_id}")
async def training_job_status(job_id: str):
    job = training_manager.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Training job not found.")
    return job


# ---------------------------------------------------------
# SERVICES, SETUP WIZARD, CONFIG & DIAGNOSTICS
# ---------------------------------------------------------

@app.get("/api/setup/status")
async def setup_status():
    return get_setup_report()


@app.post("/api/setup/complete")
async def setup_complete():
    cfg = save_app_config({"setup_completed": True})
    return {"completed": True, "config": cfg}


@app.get("/api/services/status")
async def services_status():
    return {
        "backend": {"name": "backend", "state": "ready", "url": f"http://{settings.app_host}:{settings.app_port}"},
        "comfyui": service_manager.get_comfy_status(),
    }


@app.post("/api/services/comfyui/start")
async def start_comfyui_service():
    return service_manager.start_comfyui()


@app.post("/api/services/comfyui/stop")
async def stop_comfyui_service():
    return service_manager.stop_comfyui()


@app.post("/api/services/comfyui/stop-managed")
async def stop_managed_comfyui_service():
    return service_manager.stop_managed_comfyui()


@app.post("/api/services/comfyui/restart")
async def restart_comfyui_service():
    return service_manager.restart_comfyui()


@app.get("/api/diagnostics")
async def diagnostics():
    return {
        "version": "0.7.0",
        "hardware": get_hardware_info(),
        "services": {
            "backend": "ready",
            "comfyui": service_manager.get_comfy_status(),
        },
        "config": get_app_config(),
        "logs": read_diagnostic_logs(12000),
        "civitai_token": get_civitai_token_status(),
        "hf_token": get_hf_token_status(),
    }


@app.get("/api/diagnostics/logs/export")
async def export_diagnostics_logs():
    logs = read_diagnostic_logs(100000)
    combined = (
        "=== LocalAI Studio Diagnostic Export ===\n\n"
        f"--- Studio Log ---\n{logs['studio_log']}\n\n"
        f"--- ComfyUI Log ---\n{logs['comfy_log']}\n"
    )
    return Response(
        content=combined,
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="localai-studio-diagnostics.log"'},
    )


@app.get("/api/settings")
async def get_studio_settings():
    cfg = get_app_config()
    ckpts_dir = get_checkpoints_dir()
    usage = shutil.disk_usage(str(ckpts_dir))
    return {
        "settings": db_get_settings(),
        "config": cfg,
        "civitai_token": get_civitai_token_status(),
        "hf_token": get_hf_token_status(),
        "disk_free_bytes": usage.free,
        "disk_total_bytes": usage.total,
        "api_url": f"http://{settings.app_host}:{settings.app_port}",
        "comfyui_url": cfg["comfyui_url"],
        "loras_dir": cfg["loras_dir"],
        "checkpoints_dir": cfg["checkpoints_dir"],
        "gallery_dir": cfg["gallery_dir"],
        "datasets_dir": cfg["datasets_dir"],
    }


@app.put("/api/settings")
async def put_studio_settings(request: SettingsUpdateRequest):
    updated = db_update_settings(request.model_dump(exclude_none=True))
    return {"settings": updated, "message": "Settings saved."}


@app.put("/api/config")
async def put_app_config(request: AppConfigUpdateRequest):
    updated = save_app_config(request.model_dump(exclude_none=True))
    return {"config": updated, "message": "Configuration saved."}
