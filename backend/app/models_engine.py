from __future__ import annotations

import json
import random
import struct
from pathlib import Path
from typing import Any


SUPPORTED_FAMILIES = ("sd15", "sdxl", "pony", "illustrious", "flux", "unknown")

# Only model families with verified ComfyUI CheckpointLoaderSimple workflows are enabled.
WORKFLOW_ENABLED_FAMILIES = {"sd15", "sdxl", "pony", "illustrious"}

FAMILY_LABELS: dict[str, str] = {
    "sd15": "SD 1.5",
    "sdxl": "SDXL",
    "pony": "Pony (SDXL)",
    "illustrious": "Illustrious (SDXL)",
    "flux": "Flux",
    "unknown": "Unknown",
}

# SDXL-based families share the SDXL UNet/dual-CLIP architecture; Pony/Illustrious
# still emit warnings when cross-combined with generic SDXL checkpoints.
_SDXL_GROUP = {"sdxl", "pony", "illustrious"}

FAMILY_RECOMMENDATIONS: dict[str, dict[str, Any]] = {
    "sd15": {
        "native_res": (512, 512),
        "recommended_steps": 24,
        "recommended_cfg": 7.0,
        "recommended_sampler": "dpmpp_2m",
        "recommended_scheduler": "karras",
        "recommended_lora_strength": 0.75,
        "max_recommended_pixels": 768 * 768,
        "vram_note": "Ideal for 6 GB VRAM. Native 512×512 (use high-res refine for wallpapers).",
        "resolutions": [
            {"label": "Square 512×512", "width": 512, "height": 512, "kind": "square"},
            {"label": "Portrait 512×768", "width": 512, "height": 768, "kind": "portrait"},
            {"label": "Landscape 768×512", "width": 768, "height": 512, "kind": "landscape"},
            {"label": "Desktop 16:9 (768×432 + Refine)", "width": 768, "height": 432, "kind": "wallpaper_16_9", "refine": True, "refine_scale": 1.66},
            {"label": "Ultrawide 21:9 (896×384 + Refine)", "width": 896, "height": 384, "kind": "wallpaper_21_9", "refine": True, "refine_scale": 1.6},
            {"label": "Mobile 9:16 (432×768 + Refine)", "width": 432, "height": 768, "kind": "wallpaper_9_16", "refine": True, "refine_scale": 1.66},
        ],
    },
    "sdxl": {
        "native_res": (1024, 1024),
        "recommended_steps": 26,
        "recommended_cfg": 6.0,
        "recommended_sampler": "dpmpp_2m",
        "recommended_scheduler": "karras",
        "recommended_lora_strength": 0.8,
        "max_recommended_pixels": 1280 * 1024,
        "vram_note": "Uses ~5–6 GB VRAM in --lowvram mode on RTX 4050.",
        "resolutions": [
            {"label": "Square 1024×1024", "width": 1024, "height": 1024, "kind": "square"},
            {"label": "Portrait 832×1216", "width": 832, "height": 1216, "kind": "portrait"},
            {"label": "Landscape 1216×832", "width": 1216, "height": 832, "kind": "landscape"},
            {"label": "Desktop 16:9 (1280×720)", "width": 1280, "height": 720, "kind": "wallpaper_16_9"},
            {"label": "Ultrawide 21:9 (1344×576)", "width": 1344, "height": 576, "kind": "wallpaper_21_9"},
            {"label": "Mobile 9:16 (720×1280)", "width": 720, "height": 1280, "kind": "wallpaper_9_16"},
        ],
    },
    "pony": {
        "native_res": (1024, 1024),
        "recommended_steps": 28,
        "recommended_cfg": 6.5,
        "recommended_sampler": "euler_ancestral",
        "recommended_scheduler": "normal",
        "recommended_lora_strength": 0.8,
        "max_recommended_pixels": 1280 * 1024,
        "vram_note": "SDXL-based. Uses ~5–6 GB VRAM in --lowvram mode.",
        "resolutions": [
            {"label": "Square 1024×1024", "width": 1024, "height": 1024, "kind": "square"},
            {"label": "Portrait 832×1216", "width": 832, "height": 1216, "kind": "portrait"},
            {"label": "Landscape 1216×832", "width": 1216, "height": 832, "kind": "landscape"},
            {"label": "Desktop 16:9 (1280×720)", "width": 1280, "height": 720, "kind": "wallpaper_16_9"},
            {"label": "Mobile 9:16 (720×1280)", "width": 720, "height": 1280, "kind": "wallpaper_9_16"},
        ],
    },
    "illustrious": {
        "native_res": (1024, 1024),
        "recommended_steps": 26,
        "recommended_cfg": 5.5,
        "recommended_sampler": "euler_ancestral",
        "recommended_scheduler": "normal",
        "recommended_lora_strength": 0.8,
        "max_recommended_pixels": 1280 * 1024,
        "vram_note": "SDXL-based anime model. Uses ~5–6 GB VRAM in --lowvram mode.",
        "resolutions": [
            {"label": "Square 1024×1024", "width": 1024, "height": 1024, "kind": "square"},
            {"label": "Portrait 832×1216", "width": 832, "height": 1216, "kind": "portrait"},
            {"label": "Landscape 1216×832", "width": 1216, "height": 832, "kind": "landscape"},
            {"label": "Desktop 16:9 (1280×720)", "width": 1280, "height": 720, "kind": "wallpaper_16_9"},
            {"label": "Mobile 9:16 (720×1280)", "width": 720, "height": 1280, "kind": "wallpaper_9_16"},
        ],
    },
    "flux": {
        "native_res": (1024, 1024),
        "recommended_steps": 20,
        "recommended_cfg": 3.5,
        "recommended_sampler": "euler",
        "recommended_scheduler": "simple",
        "recommended_lora_strength": 0.8,
        "max_recommended_pixels": 1280 * 1024,
        "vram_note": "Flux workflow is not yet enabled (exceeds 6 GB VRAM without quantized GGUF/FP8 loader).",
        "resolutions": [
            {"label": "Square 1024×1024", "width": 1024, "height": 1024, "kind": "square"},
        ],
    },
    "unknown": {
        "native_res": (512, 512),
        "recommended_steps": 24,
        "recommended_cfg": 7.0,
        "recommended_sampler": "dpmpp_2m",
        "recommended_scheduler": "karras",
        "recommended_lora_strength": 0.75,
        "max_recommended_pixels": 1024 * 1024,
        "vram_note": "Model family uncertain. Verify compatibility manually in Model Manager.",
        "resolutions": [
            {"label": "Square 512×512", "width": 512, "height": 512, "kind": "square"},
            {"label": "Portrait 512×768", "width": 512, "height": 768, "kind": "portrait"},
            {"label": "Landscape 768×512", "width": 768, "height": 512, "kind": "landscape"},
        ],
    },
}

GENERATION_PRESETS: list[dict[str, Any]] = [
    {
        "id": "photorealistic",
        "label": "Photorealistic",
        "prompt_suffix": "photorealistic, 35mm DSLR photography, natural lighting, sharp focus, skin texture",
        "negative_prompt": "cartoon, anime, painting, blurry, distorted, deformed, watermark, text, low quality",
        "steps": 26,
        "cfg": 6.5,
        "sampler_name": "dpmpp_2m",
        "scheduler": "karras",
    },
    {
        "id": "cinematic",
        "label": "Cinematic",
        "prompt_suffix": "cinematic film still, dramatic lighting, volumetric atmosphere, shallow depth of field, movie color grading",
        "negative_prompt": "flat lighting, cartoon, blurry, low resolution, deformed, watermark, text",
        "steps": 26,
        "cfg": 7.0,
        "sampler_name": "dpmpp_2m",
        "scheduler": "karras",
    },
    {
        "id": "fantasy",
        "label": "Fantasy",
        "prompt_suffix": "epic dark fantasy illustration, intricate armor and lighting, rich painterly detail, atmospheric",
        "negative_prompt": "modern photo, blurry, flat, deformed hands, watermark, text, low quality",
        "steps": 26,
        "cfg": 7.5,
        "sampler_name": "euler_ancestral",
        "scheduler": "normal",
    },
    {
        "id": "anime",
        "label": "Anime",
        "prompt_suffix": "high quality anime artwork, crisp linework, cel shading, expressive lighting, studio quality",
        "negative_prompt": "photorealistic, 3d render, blurry, deformed anatomy, extra fingers, watermark, text",
        "steps": 24,
        "cfg": 7.0,
        "sampler_name": "euler_ancestral",
        "scheduler": "normal",
    },
    {
        "id": "concept_art",
        "label": "Concept Art",
        "prompt_suffix": "professional concept art, dynamic composition, detailed brushwork, rim lighting, artstation style",
        "negative_prompt": "blurry, muddy colors, low detail, watermark, signature, text, distorted",
        "steps": 26,
        "cfg": 7.0,
        "sampler_name": "dpmpp_2m",
        "scheduler": "karras",
    },
    {
        "id": "landscape",
        "label": "Landscape",
        "prompt_suffix": "sweeping scenic landscape, golden hour light, sharp distant detail, atmospheric perspective",
        "negative_prompt": "blurry, oversaturated, watermark, text, deformed horizon, low quality",
        "steps": 24,
        "cfg": 6.5,
        "sampler_name": "dpmpp_2m",
        "scheduler": "karras",
        "aspect": "landscape",
    },
    {
        "id": "portrait",
        "label": "Portrait",
        "prompt_suffix": "editorial portrait, centered composition, sharp eyes, studio softbox lighting, detailed textures",
        "negative_prompt": "cropped head, deformed face, asymmetric eyes, blurry, extra limbs, watermark, text",
        "steps": 25,
        "cfg": 6.5,
        "sampler_name": "dpmpp_2m",
        "scheduler": "karras",
        "aspect": "portrait",
    },
    {
        "id": "desktop_wallpaper",
        "label": "Desktop Wallpaper (16:9)",
        "prompt_suffix": "ultra detailed wide scenic composition, crisp focal subject, dramatic lighting, balanced negative space",
        "negative_prompt": "blurry, stretched, distorted, text, watermark, logo, low resolution",
        "steps": 26,
        "cfg": 6.5,
        "sampler_name": "dpmpp_2m",
        "scheduler": "karras",
        "aspect": "wallpaper_16_9",
    },
    {
        "id": "mobile_wallpaper",
        "label": "Mobile Wallpaper (9:16)",
        "prompt_suffix": "vertical cinematic composition, dramatic focal subject, rich depth, clean atmospheric background",
        "negative_prompt": "horizontal framing, blurry, distorted, text, watermark, logo, low resolution",
        "steps": 26,
        "cfg": 6.5,
        "sampler_name": "dpmpp_2m",
        "scheduler": "karras",
        "aspect": "wallpaper_9_16",
    },
]

# Curated SD 1.5 checkpoints well-suited for RTX 4050 (6 GB VRAM).
# Users can browse these and import via Civitai / Hugging Face / direct URL or manual upload.
CURATED_CHECKPOINTS: list[dict[str, Any]] = [
    {
        "id": "realistic_vision_v6",
        "name": "Realistic Vision V6.0 B1",
        "category": "Photorealistic",
        "family": "sd15",
        "family_label": "SD 1.5",
        "size_hint": "~2.1 GB (fp16 pruned)",
        "vram_fit": "Excellent on 6 GB VRAM",
        "description": "High-detail photorealism, portraits, cinematic photography and natural skin textures. Strong upgrade over base SD 1.5.",
        "recommended": {"steps": 25, "cfg": 5.5, "sampler_name": "dpmpp_sde", "scheduler": "karras"},
        "source_type": "civitai",
        "source_url": "https://civitai.com/models/4201/realistic-vision-v60-b1",
        "compatibility_note": "Compatible with existing SD 1.5 LoRAs (including Dr Doom and max).",
    },
    {
        "id": "epicrealism",
        "name": "epiCRealism",
        "category": "Photorealistic",
        "family": "sd15",
        "family_label": "SD 1.5",
        "size_hint": "~2.1 GB (fp16 pruned)",
        "vram_fit": "Excellent on 6 GB VRAM",
        "description": "Balanced natural realism with clean lighting and fewer artifacts at 512x512 and 512x768.",
        "recommended": {"steps": 24, "cfg": 6.0, "sampler_name": "dpmpp_2m", "scheduler": "karras"},
        "source_type": "civitai",
        "source_url": "https://civitai.com/models/25694/epicrealism",
        "compatibility_note": "Compatible with existing SD 1.5 LoRAs.",
    },
    {
        "id": "dreamshaper_8",
        "name": "DreamShaper 8",
        "category": "General-Purpose",
        "family": "sd15",
        "family_label": "SD 1.5",
        "size_hint": "~2.1 GB (fp16 pruned)",
        "vram_fit": "Excellent on 6 GB VRAM",
        "description": "Versatile all-rounder covering stylized realism, concept art, fantasy, portraits and anime-adjacent looks.",
        "recommended": {"steps": 24, "cfg": 7.0, "sampler_name": "dpmpp_2m", "scheduler": "karras"},
        "source_type": "civitai",
        "source_url": "https://civitai.com/models/4384/dreamshaper",
        "compatibility_note": "Compatible with existing SD 1.5 LoRAs.",
    },
    {
        "id": "rev_animated",
        "name": "ReV Animated",
        "category": "Artistic / Illustration",
        "family": "sd15",
        "family_label": "SD 1.5",
        "size_hint": "~2.1 GB (fp16 pruned)",
        "vram_fit": "Excellent on 6 GB VRAM",
        "description": "Vibrant 2.5D fantasy, stylized characters, game concept art and dramatic comic/illustration lighting.",
        "recommended": {"steps": 26, "cfg": 7.0, "sampler_name": "dpmpp_2m", "scheduler": "karras"},
        "source_type": "civitai",
        "source_url": "https://civitai.com/models/7371/rev-animated",
        "compatibility_note": "Compatible with existing SD 1.5 LoRAs.",
    },
    {
        "id": "anything_v5",
        "name": "Anything V5",
        "category": "Anime",
        "family": "sd15",
        "family_label": "SD 1.5",
        "size_hint": "~2.1 GB (fp16 pruned)",
        "vram_fit": "Excellent on 6 GB VRAM",
        "description": "Crisp anime linework, cel-shaded characters, expressive faces and vibrant backgrounds.",
        "recommended": {"steps": 24, "cfg": 7.0, "sampler_name": "euler_ancestral", "scheduler": "normal"},
        "source_type": "civitai",
        "source_url": "https://civitai.com/models/9409/or-anything-v5anything-v3",
        "compatibility_note": "Compatible with SD 1.5 LoRAs; anime LoRAs work best.",
    },
    {
        "id": "counterfeit_v3",
        "name": "Counterfeit V3.0",
        "category": "Anime",
        "family": "sd15",
        "family_label": "SD 1.5",
        "size_hint": "~2.1 GB (fp16 pruned)",
        "vram_fit": "Excellent on 6 GB VRAM",
        "description": "High-detail painterly anime illustration with strong composition and lighting depth.",
        "recommended": {"steps": 25, "cfg": 7.0, "sampler_name": "dpmpp_2m", "scheduler": "karras"},
        "source_type": "huggingface",
        "source_url": "https://huggingface.co/gsdf/Counterfeit-V3.0",
        "compatibility_note": "Compatible with SD 1.5 LoRAs.",
    },
    {
        "id": "juggernaut_xl",
        "name": "Juggernaut XL (Optional)",
        "category": "Photorealistic",
        "family": "sdxl",
        "family_label": "SDXL",
        "size_hint": "~6.6 GB (fp16)",
        "vram_fit": "Tight on 6 GB VRAM (--lowvram required, slower)",
        "description": "High-resolution 1024x1024 SDXL photorealism. Slower on 6 GB VRAM and incompatible with SD 1.5 LoRAs.",
        "recommended": {"steps": 26, "cfg": 5.5, "sampler_name": "dpmpp_2m", "scheduler": "karras"},
        "source_type": "civitai",
        "source_url": "https://civitai.com/models/133005/juggernaut-xl",
        "compatibility_note": "NOT compatible with existing SD 1.5 LoRAs (Dr Doom / max).",
    },
]


def read_safetensors_header(file_path: Path) -> tuple[dict[str, Any], list[str], str | None]:
    """Read metadata dict and tensor key list from a .safetensors header without loading weights."""
    try:
        file_size = file_path.stat().st_size
        if file_size < 16:
            return {}, [], "File is too small to be a valid SafeTensors model."
        with open(file_path, "rb") as f:
            raw_len = f.read(8)
            if len(raw_len) < 8:
                return {}, [], "Truncated SafeTensors header."
            header_len = struct.unpack("<Q", raw_len)[0]
            if header_len == 0 or header_len > min(64 * 1024 * 1024, file_size - 8):
                return {}, [], "Invalid SafeTensors header length."
            header_bytes = f.read(header_len)
        header = json.loads(header_bytes.decode("utf-8"))
        if not isinstance(header, dict):
            return {}, [], "Malformed SafeTensors JSON header."
        metadata = header.get("__metadata__", {})
        if not isinstance(metadata, dict):
            metadata = {}
        tensor_keys = [k for k in header.keys() if k != "__metadata__"]
        return metadata, tensor_keys, None
    except Exception as exc:
        return {}, [], f"Could not read SafeTensors header: {exc}"


def _classify_from_text(text: str) -> str | None:
    t = text.lower()
    if "illustrious" in t:
        return "illustrious"
    if "pony" in t or "pdxl" in t:
        return "pony"
    if "flux" in t:
        return "flux"
    if "sdxl" in t or "stable-diffusion-xl" in t or "sd_xl" in t:
        return "sdxl"
    if any(tok in t for tok in ("sd_v1", "sd15", "sd1.5", "sd-v1", "stable-diffusion-v1", "v1-5", "v1_5")):
        return "sd15"
    return None


def inspect_model_file(
    file_path: Path,
    model_type: str,
    manual_family: str | None = None,
) -> dict[str, Any]:
    """Inspect a checkpoint or LoRA file and detect family, validity, and metadata."""
    ext = file_path.suffix.lower()
    size_bytes = file_path.stat().st_size if file_path.is_file() else 0
    valid = file_path.is_file() and size_bytes > 0
    error: str | None = None
    metadata: dict[str, Any] = {}
    tensor_keys: list[str] = []

    if not valid:
        error = "Model file is missing or empty."
    elif ext == ".safetensors":
        metadata, tensor_keys, error = read_safetensors_header(file_path)
        if error:
            valid = False
    elif ext in {".ckpt", ".pt", ".pth"}:
        # Legacy pickle formats are detected without unpickling/executing them.
        metadata = {}
        tensor_keys = []
    else:
        valid = False
        error = f"Unsupported model format: {ext}"

    detected_family = "unknown"
    confidence = "low"
    evidence = "No metadata found."

    if valid:
        # 1. Authoritative metadata fields (Kohya / modelspec)
        meta_blob = " ".join(
            str(metadata.get(k, ""))
            for k in (
                "modelspec.architecture",
                "ss_base_model_version",
                "ss_sd_model_name",
                "modelspec.title",
                "ss_base_model",
            )
            if metadata.get(k)
        )
        from_meta = _classify_from_text(meta_blob)
        if from_meta:
            detected_family = from_meta
            confidence = "high"
            evidence = f"Metadata ({meta_blob.strip()[:120]})"

        # 2. Tensor key structure inspection
        if detected_family == "unknown" and tensor_keys:
            joined_sample = " ".join(tensor_keys[:120])
            has_flux = any("double_blocks" in k or "single_blocks" in k for k in tensor_keys)
            has_sdxl_cond = any(k.startswith("conditioner.embedders.") for k in tensor_keys)
            has_sdxl_lora = any("lora_te2_" in k or "lora_te1_" in k for k in tensor_keys)
            has_sd15_cond = any(k.startswith("cond_stage_model.") for k in tensor_keys)
            has_sd15_lora = any("lora_unet_" in k or "lora_te_" in k for k in tensor_keys)

            if has_flux:
                detected_family = "flux"
                confidence = "high"
                evidence = "Tensor structure matches Flux (double/single blocks)."
            elif has_sdxl_cond or has_sdxl_lora:
                detected_family = "sdxl"
                confidence = "high"
                evidence = "Tensor structure matches SDXL dual-CLIP architecture."
            elif has_sd15_cond:
                detected_family = "sd15"
                confidence = "high"
                evidence = "Tensor structure matches SD 1.5 checkpoint."
            elif has_sd15_lora:
                detected_family = "sd15"
                confidence = "medium"
                evidence = "LoRA tensor keys match SD 1.5 structure."
            elif "mid_block" in joined_sample and "down_blocks" in joined_sample:
                detected_family = "sd15"
                confidence = "low"
                evidence = "UNet block keys detected."

        # 3. Filename used ONLY as supporting evidence
        if detected_family == "unknown":
            from_name = _classify_from_text(file_path.stem)
            if from_name:
                detected_family = from_name
                confidence = "low"
                evidence = f"Filename hint only ({file_path.name}). Verify manually if unsure."
        elif detected_family == "sdxl":
            # Refine SDXL subtype if filename/metadata strongly indicates Pony or Illustrious
            subtype = _classify_from_text(f"{meta_blob} {file_path.stem}")
            if subtype in ("pony", "illustrious"):
                detected_family = subtype
                evidence += f" Refined to {FAMILY_LABELS[subtype]}."

    effective_family = manual_family if manual_family in SUPPORTED_FAMILIES else detected_family
    workflow_supported = effective_family in WORKFLOW_ENABLED_FAMILIES

    return {
        "filename": file_path.name,
        "model_type": model_type,
        "format": ext.lstrip("."),
        "size_bytes": size_bytes,
        "path": str(file_path),
        "valid": valid,
        "error": error,
        "detected_family": detected_family,
        "family": effective_family,
        "family_label": FAMILY_LABELS.get(effective_family, effective_family),
        "manual_override": bool(manual_family),
        "confidence": confidence,
        "evidence": evidence,
        "workflow_supported": workflow_supported,
        "recommended": FAMILY_RECOMMENDATIONS.get(effective_family, FAMILY_RECOMMENDATIONS["unknown"]),
        "base_model_name": metadata.get("ss_sd_model_name"),
        "network_dim": metadata.get("ss_network_dim"),
        "network_alpha": metadata.get("ss_network_alpha"),
        "metadata_title": metadata.get("modelspec.title"),
    }


def check_compatibility(
    checkpoint_info: dict[str, Any],
    lora_infos: list[dict[str, Any]],
) -> dict[str, Any]:
    """Validate a checkpoint against one or more enabled LoRAs."""
    ckpt_family = checkpoint_info.get("family", "unknown")
    errors: list[str] = []
    warnings: list[str] = []
    lora_results: list[dict[str, Any]] = []

    if not checkpoint_info.get("valid", True):
        errors.append(f"Checkpoint '{checkpoint_info['filename']}' is invalid or missing.")

    if not checkpoint_info.get("workflow_supported", False):
        errors.append(
            f"Checkpoint family '{FAMILY_LABELS.get(ckpt_family, ckpt_family)}' does not have an "
            "enabled ComfyUI workflow yet. Switch to an SD 1.5 or SDXL checkpoint."
        )

    for lora in lora_infos:
        lora_family = lora.get("family", "unknown")
        status = "compatible"
        message = f"{FAMILY_LABELS.get(lora_family, lora_family)} matches {FAMILY_LABELS.get(ckpt_family, ckpt_family)}."

        if not lora.get("valid", True):
            status = "incompatible"
            message = f"LoRA '{lora['filename']}' is invalid or missing."
            errors.append(message)
        elif ckpt_family == "unknown" or lora_family == "unknown":
            status = "warning"
            message = (
                f"Compatibility uncertain between '{checkpoint_info['filename']}' ({ckpt_family}) "
                f"and '{lora['filename']}' ({lora_family}). Set model family manually in Model Manager to verify."
            )
            warnings.append(message)
        elif ckpt_family == lora_family:
            status = "compatible"
        elif ckpt_family in _SDXL_GROUP and lora_family in _SDXL_GROUP:
            status = "warning"
            message = (
                f"'{lora['filename']}' ({FAMILY_LABELS[lora_family]}) and "
                f"'{checkpoint_info['filename']}' ({FAMILY_LABELS[ckpt_family]}) share SDXL architecture "
                "but belong to different fine-tune families; output quality may vary."
            )
            warnings.append(message)
        else:
            status = "incompatible"
            message = (
                f"Incompatible combination: LoRA '{lora['filename']}' ({FAMILY_LABELS.get(lora_family, lora_family)}) "
                f"cannot be used with checkpoint '{checkpoint_info['filename']}' "
                f"({FAMILY_LABELS.get(ckpt_family, ckpt_family)})."
            )
            errors.append(message)

        lora_results.append({
            "lora_name": lora["filename"],
            "family": lora_family,
            "family_label": FAMILY_LABELS.get(lora_family, lora_family),
            "status": status,
            "message": message,
        })

    return {
        "compatible": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "loras": lora_results,
    }


def _apply_sequential_loras(
    workflow: dict[str, Any],
    enabled_loras: list[dict[str, Any]],
    start_node_id: int = 100,
) -> tuple[list[Any], list[Any]]:
    """Chain enabled LoraLoader nodes sequentially; return final (model_ref, clip_ref)."""
    model_ref: list[Any] = ["72", 0]
    clip_ref: list[Any] = ["72", 1]

    for idx, lora in enumerate(enabled_loras):
        node_id = str(start_node_id + idx)
        while node_id in workflow:
            start_node_id += 1
            node_id = str(start_node_id + idx)

        strength_model = float(lora.get("strength_model", 0.75))
        strength_clip = float(lora.get("strength_clip", strength_model))

        workflow[node_id] = {
            "class_type": "LoraLoader",
            "inputs": {
                "model": model_ref,
                "clip": clip_ref,
                "lora_name": lora["lora_name"],
                "strength_model": strength_model,
                "strength_clip": strength_clip,
            },
        }
        model_ref = [node_id, 0]
        clip_ref = [node_id, 1]

    return model_ref, clip_ref


def build_generation_workflow(
    base_workflow: dict[str, Any],
    *,
    checkpoint_name: str,
    prompt: str,
    negative_prompt: str,
    enabled_loras: list[dict[str, Any]],
    width: int | None = None,
    height: int | None = None,
    steps: int | None = None,
    cfg: float | None = None,
    sampler_name: str | None = None,
    scheduler: str | None = None,
    seed: int | None = None,
    batch_size: int = 1,
    highres_refine: bool = False,
    refine_scale: float = 1.5,
    refine_denoise: float = 0.45,
    refine_steps: int = 14,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Build a complete ComfyUI API workflow with active checkpoint, multi-LoRA, and optional refine pass."""
    workflow = json.loads(json.dumps(base_workflow))

    # Node 72: CheckpointLoaderSimple
    if "72" not in workflow or "inputs" not in workflow["72"]:
        raise ValueError("Workflow is missing CheckpointLoaderSimple node 72.")
    workflow["72"]["inputs"]["ckpt_name"] = checkpoint_name

    # Nodes 73 / 74: CLIPTextEncode
    workflow["73"]["inputs"]["text"] = prompt
    workflow["74"]["inputs"]["text"] = negative_prompt

    # Node 75: EmptyLatentImage
    used_width = width
    used_height = height
    if "75" in workflow and "inputs" in workflow["75"]:
        if width is not None:
            workflow["75"]["inputs"]["width"] = max(256, (int(width) // 8) * 8)
        if height is not None:
            workflow["75"]["inputs"]["height"] = max(256, (int(height) // 8) * 8)
        workflow["75"]["inputs"]["batch_size"] = max(1, min(4, int(batch_size)))
        used_width = workflow["75"]["inputs"]["width"]
        used_height = workflow["75"]["inputs"]["height"]

    # Node 76: KSampler
    if "76" not in workflow or "inputs" not in workflow["76"]:
        raise ValueError("Workflow is missing KSampler node 76.")

    used_seed = int(seed) if seed and int(seed) > 0 else random.randint(1, 2**31 - 1)
    workflow["76"]["inputs"]["seed"] = used_seed
    if steps is not None:
        workflow["76"]["inputs"]["steps"] = int(steps)
    if cfg is not None:
        workflow["76"]["inputs"]["cfg"] = float(cfg)
    if sampler_name:
        workflow["76"]["inputs"]["sampler_name"] = sampler_name
    if scheduler:
        workflow["76"]["inputs"]["scheduler"] = scheduler

    # Sequential multi-LoRA chain
    model_ref, clip_ref = _apply_sequential_loras(workflow, enabled_loras)
    workflow["73"]["inputs"]["clip"] = clip_ref
    workflow["74"]["inputs"]["clip"] = clip_ref
    workflow["76"]["inputs"]["model"] = model_ref

    final_width = used_width
    final_height = used_height
    if highres_refine and refine_scale > 1.05:
        scale = min(2.0, max(1.1, float(refine_scale)))
        workflow["200"] = {
            "class_type": "LatentUpscaleBy",
            "inputs": {
                "samples": ["76", 0],
                "upscale_method": "bilinear",
                "scale_by": round(scale, 2),
            },
        }
        workflow["201"] = {
            "class_type": "KSampler",
            "inputs": {
                "seed": used_seed + 1,
                "steps": max(8, min(30, int(refine_steps))),
                "cfg": float(workflow["76"]["inputs"]["cfg"]),
                "sampler_name": workflow["76"]["inputs"]["sampler_name"],
                "scheduler": workflow["76"]["inputs"]["scheduler"],
                "denoise": max(0.2, min(0.65, float(refine_denoise))),
                "model": model_ref,
                "positive": ["73", 0],
                "negative": ["74", 0],
                "latent_image": ["200", 0],
            },
        }
        workflow["77"]["inputs"]["samples"] = ["201", 0]
        if used_width and used_height:
            final_width = int(round(used_width * scale / 8.0)) * 8
            final_height = int(round(used_height * scale / 8.0)) * 8

    meta = {
        "checkpoint_name": checkpoint_name,
        "width": final_width,
        "height": final_height,
        "base_width": used_width,
        "base_height": used_height,
        "highres_refine": bool(highres_refine and refine_scale > 1.05),
        "refine_scale": round(min(2.0, max(1.1, float(refine_scale))), 2) if highres_refine else None,
        "steps": workflow["76"]["inputs"].get("steps"),
        "cfg": workflow["76"]["inputs"].get("cfg"),
        "sampler_name": workflow["76"]["inputs"].get("sampler_name"),
        "scheduler": workflow["76"]["inputs"].get("scheduler"),
        "seed": used_seed,
        "batch_size": max(1, min(4, int(batch_size))),
    }
    return workflow, meta


def build_edit_workflow(
    base_workflow: dict[str, Any],
    *,
    checkpoint_name: str,
    comfy_image_name: str,
    prompt: str,
    negative_prompt: str,
    enabled_loras: list[dict[str, Any]],
    denoise: float,
    steps: int,
    cfg: float,
    sampler_name: str | None = None,
    scheduler: str | None = None,
    seed: int | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Build a real ComfyUI img2img workflow with active checkpoint and sequential multi-LoRA."""
    workflow = json.loads(json.dumps(base_workflow))

    workflow["72"]["inputs"]["ckpt_name"] = checkpoint_name
    workflow["73"]["inputs"]["text"] = prompt
    workflow["74"]["inputs"]["text"] = negative_prompt

    workflow.pop("75", None)
    workflow["80"] = {
        "class_type": "LoadImage",
        "inputs": {"image": comfy_image_name},
    }
    workflow["81"] = {
        "class_type": "VAEEncode",
        "inputs": {"pixels": ["80", 0], "vae": ["72", 2]},
    }

    used_seed = int(seed) if seed and int(seed) > 0 else random.randint(1, 2**31 - 1)
    workflow["76"]["inputs"]["latent_image"] = ["81", 0]
    workflow["76"]["inputs"]["denoise"] = float(denoise)
    workflow["76"]["inputs"]["steps"] = int(steps)
    workflow["76"]["inputs"]["cfg"] = float(cfg)
    workflow["76"]["inputs"]["seed"] = used_seed
    if sampler_name:
        workflow["76"]["inputs"]["sampler_name"] = sampler_name
    if scheduler:
        workflow["76"]["inputs"]["scheduler"] = scheduler

    model_ref, clip_ref = _apply_sequential_loras(workflow, enabled_loras)
    workflow["73"]["inputs"]["clip"] = clip_ref
    workflow["74"]["inputs"]["clip"] = clip_ref
    workflow["76"]["inputs"]["model"] = model_ref

    meta = {
        "checkpoint_name": checkpoint_name,
        "steps": int(steps),
        "cfg": float(cfg),
        "denoise": float(denoise),
        "sampler_name": workflow["76"]["inputs"].get("sampler_name"),
        "scheduler": workflow["76"]["inputs"].get("scheduler"),
        "seed": used_seed,
    }
    return workflow, meta
