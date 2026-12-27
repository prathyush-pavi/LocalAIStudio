# LocalAI Studio

A local, browser-based AI image generation, editing, model-management, and character LoRA training studio for Windows.

## Architecture
- **Frontend**: React + TypeScript + Vite (runs in your default web browser at `http://127.0.0.1:5173`)
- **Backend**: FastAPI + SQLite (`http://127.0.0.1:8000`)
- **Image engine**: ComfyUI (`http://127.0.0.1:8188`, `--lowvram` mode supported for 6 GB GPUs)
- **Training engine**: Kohya `sd-scripts` (character LoRA training)

## Quick Start (Recommended)
Double-click **`Start-LocalAI-Studio.bat`** in the project root.

It will automatically:
1. Check required project paths and dependencies.
2. Start the FastAPI backend (`127.0.0.1:8000`) if not already running.
3. Start ComfyUI (`127.0.0.1:8188`, `--lowvram` when enabled in Settings) if not already running.
4. Start the React frontend (`127.0.0.1:5173`) if not already running.
5. Open `http://127.0.0.1:5173` in your default web browser.
6. When you press `ENTER` (or close the launcher window), it shuts down **only** the services that it started — any external ComfyUI, backend, or dev-server instances remain untouched.

## Manual Development Commands
Backend:
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Frontend:
```powershell
cd frontend
npm install
npm run dev
```

Production build check:
```powershell
cd frontend
npm run build
```

## Features
- Multi-checkpoint Model Manager with SafeTensors metadata family detection & manual overrides
- Sequential Multi-LoRA stack with independent Model/CLIP strengths, trigger-word insertion, compatibility validation, and saved LoRA combinations
- Civitai URL importer with version/file selection, download progress, cancel/retry, SHA256 verification, and masked local API-token storage
- Style & wallpaper presets (16:9, 21:9, 9:16) and optional 2-pass High-Res Refine
- Character LoRA training with live stage tracking, progress metrics, logs, and auto-registration
- Image-to-image editing with before/after preview and multi-LoRA support
- Persistent Gallery with search, filtering, sorting, lightbox viewer, download, prompt reuse, and variations
- Setup Wizard, Service Manager, Free VRAM request, and diagnostic log export

## Notes
- No Rust or Tauri toolchain is required.
- Model weights, datasets, gallery images, SQLite database, and secrets remain local and excluded from Git.
- Keep the backend bound to `127.0.0.1` (localhost).
