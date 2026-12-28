# LocalAI Studio — Antigravity Handoff & Recovery Document

Last updated: `2026-12-28`
Branch: `feature/character-lora-training`
Remote: `https://github.com/prathyush-pavi/LocalAIStudio.git` (private)
Current architecture: **Browser-only React + TypeScript + Vite frontend, FastAPI backend, ComfyUI engine, Kohya sd-scripts training, SQLite database** (Tauri desktop shell removed)

## Latest Fix (`2026-12-28`) — Browser Launcher PowerShell 5.1 Parser Error
- **Root cause**: `scripts/start-studio.ps1` was saved as UTF-8 **without** BOM and contained one non-ASCII em-dash `—` (`U+2014`, UTF-8 bytes `E2 80 94`) on line 207 (`"ExitAfterReady specified — stopping launcher-owned test processes."`). Windows PowerShell 5.1 reads BOM-less `.ps1` files as Windows-1252, turning `E2 80 94` into `â€”`, where byte `0x94` (`”`) is treated as a closing double-quote terminator. That prematurely ended the string and produced 4 cascading parser errors on lines 212, 206, 73, and 218.
- **Fix applied**:
  - Replaced `—` on line 207 of `scripts/start-studio.ps1` with plain ASCII `-`.
  - Saved `scripts/start-studio.ps1` as **UTF-8 with BOM** (`EF BB BF`) with Windows CRLF line endings.
  - Verified `scripts/start-studio.ps1` and `Start-LocalAI-Studio.bat` both have **0 non-ASCII characters**.
  - Kept `Start-LocalAI-Studio.bat` compatible and unchanged.
- **Verification**:
  - PowerShell 5.1 AST parser (`[System.Management.Automation.Language.Parser]::ParseFile`): **0 errors** (previously 4 errors).
  - Launcher run (`powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-studio.ps1 -NoBrowser -ExitAfterReady`): **PASS (exit 0)** — started FastAPI (`PID 11928`, port `8000`) and Vite (`PID 6532`, port `5173`), detected and reused already-running ComfyUI (`PID 24280`, port `8188`), stopped ONLY `PID 6532` and `PID 11928` on exit, left external ComfyUI `PID 24280` untouched.
  - Frontend production build (`npm run build` / `tsc && vite build`): **PASS** (`1.51s`, `dist/assets/index-Cp0lzlrj.js`, 0 errors).
  - Backend syntax check (`py_compile` on all 8 modules in `backend/app/`): **PASS**.
  - **Not tested**: full cold-start of ComfyUI itself (external ComfyUI `PID 24280` was already running and intentionally left untouched) and interactive browser click-through (user can double-click `Start-LocalAI-Studio.bat` directly to open in their browser).

## Project Objective
Restore LocalAI Studio as a clean, reliable **browser-based React application** with zero Tauri/Rust dependencies, preserving all existing AI features and user data, with a safe double-click Windows `.bat` launcher.

## Completed Work

### Removed (Tauri & Desktop-Only Components)
- Deleted `frontend/src-tauri/` (including Rust source, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, `gen/`, `icons/`, and `target/` build cache/installers — **~1,223.6 MB reclaimed**).
- Deleted `frontend/src/components/DesktopSplash.tsx`.
- Removed `DesktopSplash` import and JSX from `frontend/src/App.tsx`.
- Removed `@tauri-apps/api`, `@tauri-apps/cli`, and `"tauri": "tauri"` script from `frontend/package.json` and pruned `frontend/package-lock.json` (`removed 3 packages, 0 vulnerabilities`).
- Removed Tauri CORS origins (`tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`) from `backend/app/main.py`.
- Removed `frontend/src-tauri/target/` from `.gitignore`.
- Deleted stale runtime log `backend/logs/desktop-backend.log`.
- Updated minor label in `frontend/src/pages/SettingsPage.tsx` (`"desktop app"` → `"LocalAI Studio"`).

### Preserved (100% Intact)
- All React pages & shared components (Dashboard, Generate, Edit, Train Character, Characters, Model Manager, Civitai Import, Gallery, Settings, SetupWizard, MultiLoraPanel, ImageLightbox, ConfirmModal, Sidebar).
- All backend modules (`main.py`, `config.py`, `models_engine.py`, `civitai.py`, `services.py`, `comfy.py`, `storage.py`, `training.py`).
- Kept `stop_managed_comfyui()` and `POST /api/services/comfyui/stop-managed` because the browser launcher uses them for safe managed-only shutdown.
- All user data verified intact:
  - `backend/localai_studio.db`: `characters: 2`, `training_jobs: 2`, `gallery_images: 11`, `app_settings: 8`
  - Characters: `Dr Doom` (`mychar_001` / `dr_doom_64f7e474.safetensors`) and `max` (`char_002` / `max_4b924649.safetensors`)
  - `backend/training_data/`: 70 files preserved
  - `backend/gallery_images/`: 11 images preserved
  - `backend/.env` preserved
  - ComfyUI installation, models, checkpoints, LoRAs, Kohya training engine, and Python venvs untouched

### Improved Browser Launcher
- Created `scripts/start-studio.ps1` and updated `Start-LocalAI-Studio.bat`:
  - Validates `backend\.venv\Scripts\python.exe`, `npm`, and `frontend\node_modules`.
  - Starts FastAPI (`127.0.0.1:8000`), ComfyUI (`127.0.0.1:8188`, `--lowvram` via backend service manager if `auto_start_comfyui` is enabled), and React/Vite (`127.0.0.1:5173`).
  - Skips starting duplicates if any service is already running.
  - Opens `http://127.0.0.1:5173` in the default web browser.
  - On exit (`ENTER` / `Ctrl+C`), shuts down **only** the exact processes it started (calls `POST /api/services/comfyui/stop-managed` for ComfyUI and stops only spawned PIDs for FastAPI/Vite).
- Updated `README.md` to reflect the browser-only architecture and usage instructions.

## Verification Results (Real, Unmocked)

| Test | Result | Evidence |
| --- | --- | --- |
| Zero Tauri references in source/deps | PASS | `Select-String` across `frontend/package.json`, `package-lock.json`, `frontend/src/**`, `backend/app/*.py` returned 0 matches |
| Frontend build (`tsc && vite build`) | PASS | `1.63s`, `dist/assets/index-Cp0lzlrj.js`, 0 errors |
| Backend syntax (`py_compile`) | PASS | All 8 modules exited `0` |
| Launcher external-process safety | PASS | Detected existing PID `5173=25564` & `8188=24280`, started FastAPI `25128`, stopped ONLY `25128` on exit; `5173` & `8188` untouched |
| Live API & data integrity | PASS | `ckpts=1`, `loras=2`, `chars=2` (`max`, `Dr Doom`), `gallery=11`, `jobs=2`, `trainer_ready=True` |
| Real Dr Doom generation | PASS | `10.9s` (`id=e316be8bdc42`, `dr_doom_64f7e474.safetensors`) |
| Real img2img edit | PASS | `5.9s` (`id=27bf7fed1c11`, `dr_doom_64f7e474.safetensors`) |
| Cleanup after tests | PASS | Removed 2 temporary test images; gallery count exact at `11` |
| Frontend HTTP & CORS | PASS | `http://127.0.0.1:5173` returned `200 OK`; CORS allows `http://127.0.0.1:5173`, denies `tauri://localhost` |

### Not Verified in This Session
- Interactive browser UI click-through (Chrome remote debugging unavailable in this environment).
- Cold-start launcher test when **neither** ComfyUI nor Vite is already running (left user's running `5173` and `8188` untouched).
- Live Civitai model download & second checkpoint switch (requires online Civitai access / second checkpoint).

## System Software Audit (Read-Only — Nothing Uninstalled)
Found on this machine exclusively from the Tauri build:
- Installed app: `LocalAI Studio 0.6.0` (`C:\Users\prath\AppData\Local\LocalAI Studio`, 8.5 MB) + shortcuts on Desktop and Start Menu + `C:\Users\prath\AppData\Roaming\com.localaistudio.desktop`
- Rustup / Rust toolchain: `C:\Users\prath\.rustup` (1,339.3 MB) & `C:\Users\prath\.cargo` (492.8 MB)
- Tauri bundler cache (NSIS/WiX): `C:\Users\prath\AppData\Local\tauri` (123.2 MB)
- Visual Studio Community 2026 (`18.13.12514.329`): only the **Desktop development with C++** workload if no other project needs it

## Safety Notes (Do Not Delete)
- `backend/localai_studio.db`, `backend/gallery_images/`, `backend/training_data/`, `backend/training_outputs/`, `backend/.env`, `backend/.venv/`, `backend/training_engine/`
- ComfyUI installation (`C:\Users\prath\Downloads\ComfyUI-master\ComfyUI-master\`) and all model weights (`models/checkpoints/`, `models/loras/`)
- Node.js, npm, Python, Git, and `frontend/node_modules/`
