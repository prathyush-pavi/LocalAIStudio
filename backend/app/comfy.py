from typing import Any

import httpx

from .config import get_app_config


class ComfyUIClient:
    @property
    def base_url(self) -> str:
        return get_app_config()["comfyui_url"].rstrip("/")

    async def health(self) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=4.0) as client:
            response = await client.get(f"{self.base_url}/system_stats")
            response.raise_for_status()
            return response.json()

    async def object_info(self) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.get(f"{self.base_url}/object_info")
            response.raise_for_status()
            return response.json()

    async def object_info_node(self, node_name: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(f"{self.base_url}/object_info/{node_name}")
            response.raise_for_status()
            return response.json()

    async def upload_image(
        self,
        image_bytes: bytes,
        filename: str,
        content_type: str = "image/png",
    ) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(
                f"{self.base_url}/upload/image",
                files={"image": (filename, image_bytes, content_type)},
                data={"overwrite": "true", "type": "input"},
            )
            response.raise_for_status()
            return response.json()

    async def queue_prompt(self, workflow: dict[str, Any]) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(
                f"{self.base_url}/prompt",
                json={"prompt": workflow},
            )
            response.raise_for_status()
            return response.json()

    async def interrupt(self) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(f"{self.base_url}/interrupt")
            response.raise_for_status()
            return {"interrupted": True}

    async def free_memory(self, unload_models: bool = True, free_memory: bool = True) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(
                f"{self.base_url}/free",
                json={"unload_models": unload_models, "free_memory": free_memory},
            )
            response.raise_for_status()
            return {"requested": True, "unload_models": unload_models, "free_memory": free_memory}

    async def get_history(self, prompt_id: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.get(
                f"{self.base_url}/history/{prompt_id}"
            )
            response.raise_for_status()
            return response.json()

    async def get_image(
        self,
        filename: str,
        subfolder: str = "",
        image_type: str = "output",
    ) -> bytes:
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.get(
                f"{self.base_url}/view",
                params={
                    "filename": filename,
                    "subfolder": subfolder,
                    "type": image_type,
                },
            )
            response.raise_for_status()
            return response.content
