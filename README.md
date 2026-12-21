# LocalAI Studio

A Windows-first local AI image studio starter. The first milestone provides:
- Tauri + React + TypeScript desktop shell
- FastAPI local backend
- ComfyUI connection/status and workflow submission API
- A simple generation workspace UI

## Prerequisites
- Node.js 20+ and npm
- Python 3.10+
- Rust toolchain (stable) and Tauri prerequisites for Windows
- NVIDIA driver
- ComfyUI installed separately (recommended for the first development iteration)

## Run the backend
```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Set `COMFYUI_URL` in `backend/.env` if ComfyUI is not at `http://127.0.0.1:8188`.

## Run the frontend in browser during development
```powershell
cd frontend
npm install
npm run dev
```

## Run as a Tauri desktop app
Install the Tauri prerequisites, then:
```powershell
cd frontend
npm install
npm run tauri dev
```

The current scaffold uses the Vite dev server. Tauri configuration is in `frontend/src-tauri/`.

## First milestone
1. Start ComfyUI separately.
2. Start the FastAPI backend.
3. Start the frontend/Tauri app.
4. Use Settings to check backend and ComfyUI connectivity.
5. Generation currently expects a ComfyUI API-format workflow JSON. Add a workflow in `backend/workflows/` and select it in the UI.

## Important
This is a starter scaffold, not a bundled one-click installer. Model weights and ComfyUI are intentionally kept separate from the app so they can be installed/updated independently. Keep the backend bound to localhost.
