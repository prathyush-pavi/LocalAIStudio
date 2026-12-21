Place ComfyUI **API-format** workflow JSON files in this folder.

In ComfyUI:
1. Build and test a workflow.
2. Enable Dev Mode in ComfyUI settings.
3. Use "Save (API Format)".
4. Save the resulting JSON here, for example `sdxl_basic.json`.

The starter backend replaces the first `CLIPTextEncode` node's `text` input with the prompt from the UI. This convention works for many SD/SDXL workflows but may need model-specific mapping for other architectures (FLUX, Qwen Image, etc.).
