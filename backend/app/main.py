
from pathlib import Path
import json
import mimetypes
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .config import settings
from .comfy import ComfyUIClient


app = FastAPI(title="LocalAI Studio API", version="0.3.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "tauri://localhost",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

comfy = ComfyUIClient()

WORKFLOWS_DIR = Path(__file__).resolve().parents[1] / "workflows"


class GenerateRequest(BaseModel):
    workflow_name: str = Field(min_length=1, max_length=100)
    prompt: str = Field(min_length=1, max_length=10000)
    negative_prompt: str = Field(default="", max_length=10000)


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "service": "localai-studio",
    }


@app.get("/api/comfy/status")
async def comfy_status():
    try:
        stats = await comfy.health()
        return {
            "connected": True,
            "url": settings.comfyui_url,
            "stats": stats,
        }
    except Exception as exc:
        return {
            "connected": False,
            "url": settings.comfyui_url,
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


@app.get("/api/workflows")
async def list_workflows():
    WORKFLOWS_DIR.mkdir(parents=True, exist_ok=True)

    return {
        "workflows": [
            path.stem
            for path in WORKFLOWS_DIR.glob("*.json")
        ]
    }


@app.post("/api/generate")
async def generate(request: GenerateRequest):
    path = WORKFLOWS_DIR / f"{request.workflow_name}.json"

    if not path.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Workflow '{request.workflow_name}' not found.",
        )

    try:
        workflow: dict[str, Any] = json.loads(
            path.read_text(encoding="utf-8")
        )

        # Positive prompt: ComfyUI node 73
        if "73" not in workflow:
            raise ValueError("Positive prompt node 73 is missing.")

        workflow["73"]["inputs"]["text"] = request.prompt

        # Negative prompt: ComfyUI node 74
        if "74" not in workflow:
            raise ValueError("Negative prompt node 74 is missing.")

        workflow["74"]["inputs"]["text"] = request.negative_prompt

        result = await comfy.queue_prompt(workflow)
        prompt_id = result.get("prompt_id")

        if not prompt_id:
            raise ValueError("ComfyUI did not return a prompt ID.")

        return {
            "submitted": True,
            "prompt_id": prompt_id,
            "message": "Image generation submitted successfully.",
        }

    except HTTPException:
        raise

    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Generation submission failed: {exc}",
        )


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

        job_status = job.get("status", {})
        status_text = job_status.get("status_str", "")

        if status_text == "error":
            return {
                "status": "failed",
                "prompt_id": prompt_id,
                "message": "ComfyUI reported a generation error.",
            }

        if images:
            return {
                "status": "completed",
                "prompt_id": prompt_id,
                "images": [
                    {
                        "filename": item["filename"],
                        "image_url": (
                            f"/api/generate/{prompt_id}/image?index={index}"
                        ),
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
        raise HTTPException(
            status_code=502,
            detail=f"Could not check generation status: {exc}",
        )


@app.get("/api/generate/{prompt_id}/image")
async def generated_image(
    prompt_id: str,
    index: int = Query(default=0, ge=0),
):
    try:
        history = await comfy.get_history(prompt_id)
        job, images = get_job_and_images(history, prompt_id)

        if job is None or not images:
            raise HTTPException(
                status_code=404,
                detail="Generated image is not available yet.",
            )

        if index >= len(images):
            raise HTTPException(
                status_code=404,
                detail="Image index does not exist.",
            )

        image_info = images[index]

        image_bytes = await comfy.get_image(
            filename=image_info["filename"],
            subfolder=image_info.get("subfolder", ""),
            image_type=image_info.get("type", "output"),
        )

        media_type = (
            mimetypes.guess_type(image_info["filename"])[0]
            or "application/octet-stream"
        )

        return Response(
            content=image_bytes,
            media_type=media_type,
            headers={"Cache-Control": "no-store"},
        )

    except HTTPException:
        raise

    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Could not retrieve generated image: {exc}",
        )
