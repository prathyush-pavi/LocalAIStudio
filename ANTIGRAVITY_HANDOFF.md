# LocalAI Studio — Antigravity Handoff & Recovery Document

Last updated: `2026-12-27`
Branch: `feature/character-lora-training`
Remote: `https://github.com/prathyush-pavi/LocalAIStudio.git` (private)
Latest milestone: **v0.6.0 — Standalone Tauri Windows Desktop Application & Installers (Phases 6 & 8 Completed)**

## Current Phase Status

| Phase | Description | Status |
| --- | --- | --- |
| Phase 0 | Project inspection, DB/metadata audit, implementation plan | **Completed** |
| Phase 1 | Code stabilisation, `.gitignore` hygiene, dynamic paths (no hardcoded Downloads paths) | **Completed** |
| Phase 2 | Multi-checkpoint Model Manager + SafeTensors header family detection & manual override | **Completed** |
| Phase 3 | Multi-LoRA sequential chaining (`LoraLoader` stack), independent model/CLIP strengths, saved combos, compatibility engine, presets & 2-pass High-Res Refine | **Completed** |
| Phase 4 | Civitai official API importer (URL fetch, version/file selection, background download, cancel/retry, SHA256 verification, masked local token) | **Completed** |
| Phase 5 | Backend Service Manager (ComfyUI start/stop/restart, duplicate prevention, `--lowvram`, hardware probe, diagnostics log export) & First-Run Setup Wizard UI | **Completed** |
| Phase 6 | Tauri 2 desktop shell integration (native window, zero-console FastAPI + ComfyUI `--lowvram` lifecycle, safe managed-only shutdown, startup splash, native folder picker) | **Completed & Live-Tested** |
| Phase 7 | First-run setup wizard UI | **Completed** |
| Phase 8 | Windows packaging & installers (NSIS `.exe` + WiX `.msi`, alpha-blended aperture icons, Desktop & Start Menu shortcuts, current-user install, weights & data outside installer) | **Completed & Live-Tested** |
| Phase 9 | Live multi-checkpoint download + dual-LoRA ComfyUI render + full UI click-through | **Partially completed** (installed app launch, auto-start, Dr Doom generation, clean shutdown, external-process safety all verified live; second checkpoint download & dual-LoRA live render pending online Civitai access) |
| Phase 10 | Final documentation & handover | **Pending Phase 9** |

## Preserved User Data (Verified Intact)

- **SQLite database**: `backend/localai_studio.db` untouched and preserved outside the installer
- **Characters**: `Dr Doom` (`id: 435a5384efe7`, trigger word `mychar_001`, LoRA `dr_doom_64f7e474.safetensors`, `sd15`/high confidence)
- **Gallery images**: original `8` images preserved in `backend/gallery_images/` (temporary desktop test image deleted after verification)
- **Training data & outputs**: preserved under `backend/training_data/` and `backend/training_outputs/`
- **Settings**: preserved in `app_settings`
- **Model weights**: remain outside the installer inside ComfyUI's `models/` directory

## Files Created / Modified in Phases 6 & 8

### Desktop Shell (`frontend/src-tauri/`)
- `Cargo.toml` — added minimal dependencies `serde` and `serde_json` (zero TLS/async bloat; raw localhost TCP HTTP health/shutdown checks via `std::net::TcpStream`).
- `tauri.conf.json` — bumped version to `0.6.0`, configured icons, window geometry, and Windows NSIS (`installMode: "currentUser"`) + MSI bundle settings.
- `src/main.rs` — full sidecar lifecycle manager:
  - Dynamic backend discovery (env override → runtime `%APPDATA%\com.localaistudio.desktop\launcher.json` → relative parent walk from exe/cwd; zero hardcoded dev paths in binary).
  - Duplicate-process prevention (attaches to existing healthy backend on `:8000` with `backend_managed = false`).
  - Launches FastAPI with `CREATE_NO_WINDOW` (no console flash) and logs to `backend/logs/desktop-backend.log`.
  - Triggers `POST /api/services/comfyui/start` automatically once FastAPI is ready (respecting `auto_start_comfyui` and `--lowvram`).
  - Safe shutdown on `RunEvent::Exit`: calls `POST /api/services/comfyui/stop-managed` and terminates FastAPI **only** if started by this app instance.
  - Exposes IPC commands: `get_desktop_status`, `retry_backend_start`, `set_backend_dir`, `choose_backend_dir` (native Windows `FolderBrowserDialog`).
- `icons/` *(new)* — alpha-blended aperture brand icons (`32x32.png`, `64x64.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, multi-size `icon.ico`).

### Backend (`backend/app/`)
- `services.py` — added `stop_managed_comfyui()` (never stops external ComfyUI instances).
- `main.py` — added `POST /api/services/comfyui/stop-managed`.

### Frontend (`frontend/src/`)
- `components/DesktopSplash.tsx` *(new)* — native startup splash showing live FastAPI + ComfyUI `--lowvram` startup states, log tail on errors, Retry button, and native "Locate Backend Folder" button if unconfigured. No-op in normal browser mode.
- `App.tsx` — mounted `<DesktopSplash />`.

## Build Artifacts (gitignored)

- Executable: `frontend/src-tauri/target/release/local-ai-studio.exe`
- NSIS Installer: `frontend/src-tauri/target/release/bundle/nsis/LocalAI Studio_0.6.0_x64-setup.exe` (`2.00 MiB`)
- MSI Installer: `frontend/src-tauri/target/release/bundle/msi/LocalAI Studio_0.6.0_x64_en-US.msi` (`2.91 MiB`)
- Installed location: `%LOCALAPPDATA%\LocalAI Studio\local-ai-studio.exe`
- Shortcuts created:
  - Desktop: `%USERPROFILE%\Desktop\LocalAI Studio.lnk`
  - Start Menu: `%APPDATA%\Microsoft\Windows\Start Menu\Programs\LocalAI Studio.lnk`

## Real Unmocked Verification Results

| Test | Result | Evidence |
| --- | --- | --- |
| Toolchain check | PASS | `rustc 1.100.1`, `cargo 1.100.1`, `x86_64-pc-windows-msvc`, VS Community 18 MSVC, Windows SDK `10.0.28000.0`, `tauri-cli 2.13.1` |
| Backend syntax (`py_compile`) | PASS | `services.py`, `main.py` exit `0` |
| Frontend build (`tsc && vite build`) | PASS | Built in `2.26s` (`dist/assets/index-C_sjWDAs.js`, 0 errors) |
| Tauri release + NSIS + MSI build | PASS | Built in `4m 11s` with 0 errors (`2.00 MiB` NSIS, `2.91 MiB` MSI) |
| NSIS silent install + shortcuts | PASS | Exit code `0`; installed exe, Desktop shortcut, and Start Menu shortcut all verified |
| Portable exe auto-start (`target/release`) | PASS | FastAPI ready in `4s`, ComfyUI `--lowvram` ready in `14s` (`managed=True`), window title `'LocalAI Studio'` (`Responding: True`), WebView2 API calls all `200 OK` |
| Installed exe auto-start (`%LOCALAPPDATA%`) | PASS | FastAPI ready in `3s`, ComfyUI `--lowvram` ready in `9s` (`managed=True`), `Dr Doom [mychar_001]` & `8` gallery images intact |
| Real Dr Doom generation via installed app | PASS | Completed in `27.7s` (`v1-5-pruned-emaonly.safetensors`, `dr_doom_64f7e474.safetensors`, `dpmpp_2m/karras`, `418,281 bytes` PNG); temporary image cleaned up |
| Graceful shutdown (`CloseMainWindow`) | PASS | `ExitCode=0`; Port `8000` listening: `False`, Port `8188` listening: `False` |
| External-process safety test | PASS | External FastAPI started before app launch survived app close (`alive=True`, Port `8000` listening: `True`) |

### Known Minor Polish / Not Yet Tested
- `launcher.json` stores Rust `canonicalize()` path with the Windows verbatim prefix (`\\?\C:\...`). Windows/Python handle it cleanly, but stripping `\\?\` is nicer for readability in future edits.
- **Not yet tested live**: downloading a second real checkpoint/LoRA from Civitai (network/DNS was unavailable previously), switching checkpoints without restart on a second checkpoint, dual-LoRA live render, and MSI installer run (NSIS installer was installed and verified end-to-end).

## Next Steps (Phase 9 & 10)
1. Use the installed **LocalAI Studio** desktop shortcut directly to test all UI pages interactively.
2. When online, test Civitai Import with a small real SD 1.5 LoRA and a second checkpoint, verify SHA256 verification, switch checkpoints without restart, and run a dual-LoRA generation.
3. Update `README.md` with standalone Windows desktop instructions (Phase 10) and optionally add automatic minor path prefix stripping (`\\?\`) in `src-tauri/src/main.rs`.
