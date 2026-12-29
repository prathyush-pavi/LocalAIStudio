# LocalAI Studio — Antigravity Handoff & Recovery Document

Last updated: `2026-12-29`
Branch: `feature/character-lora-training`
Remote: `https://github.com/prathyush-pavi/LocalAIStudio.git` (private)
Latest milestone: **v0.7.0 — Model Quality, Checkpoint/LoRA Libraries, Hugging Face & Dataset Import (Browser-Only)**

## Current Architecture
- **Browser-only** React + TypeScript + Vite frontend (`http://127.0.0.1:5173`) — **no Tauri / no Rust**
- FastAPI backend (`http://127.0.0.1:8000`, version `0.7.0`, **71 unique endpoints**)
- ComfyUI engine (`http://127.0.0.1:8188`, `--lowvram` mode for RTX 4050 6 GB VRAM)
- Kohya `sd-scripts` LoRA training engine
- SQLite database (`backend/localai_studio.db`) + local storage (`gallery_images/`, `training_data/`, `secrets.json`)

## A. Completed in v0.7.0

### Backend (`backend/app/`)
- **`config.py`**: added secure local Hugging Face token helpers (`get_hf_token`, `set_hf_token`, `get_hf_token_status`) stored in gitignored `backend/secrets.json` (masked hints only, never exposed raw or logged).
- **`models_engine.py`**: added `CURATED_CHECKPOINTS` catalog (7 recommended models: 6 SD 1.5 fp16 ~2.1 GB models suited for 6 GB VRAM covering Photorealistic, Anime, Artistic/Illustration, and General-Purpose, plus optional Juggernaut XL with explicit VRAM/incompatibility note).
- **`huggingface.py`** *(new)*:
  - URL/repo ID parsers for Hugging Face models and datasets.
  - `fetch_hf_model()` via official HF Hub API (`.safetensors` preference, sizes, SHA256/LFS OID, gated/private detection, Bearer token support).
  - `fetch_hf_dataset_info()` detecting standalone image files vs Parquet/Arrow/tar archives with clear conversion notices (avoids downloading full huge repos unnecessarily).
  - `import_hf_dataset_subset()` downloading bounded subsets of standalone PNG/JPG/JPEG/WEBP + paired `.txt` or `metadata.jsonl` captions with deduplication and disk-space checks.
- **`civitai.py`**: upgraded `DownloadManager` with `source` tracking (`civitai` / `huggingface` / `direct`), duplicate download & existing-file guards, disk-space pre-check (1 GB buffer), Hugging Face Bearer auth header (never in URLs), SafeTensors header integrity validation post-download, and redaction of both Civitai & HF tokens in errors.
- **`datasets.py`** *(new)*:
  - Persistent SQLite `datasets` table (additive migration, auto-discovers existing `training_data/` folders including `Dr Doom` and `max`).
  - Safe **ZIP archive import** with Zip Slip traversal protection, symlink filtering, 500 MB zip limit, 300 file limit, 1 GB uncompressed limit, 25x compression-ratio bomb guard, extension whitelist, and paired `.txt` caption preservation.
  - Validation engine: image count, caption count, missing captions, SHA256 duplicate image groups, invalid/corrupt file checks.
  - Inline caption editing, auto-caption missing helper, preview file serving, safe deletion.
- **`main.py`**: bumped API & `/api/health` to `0.7.0`, added 16 new endpoints (71 unique routes total):
  - `GET /api/models/curated`, `POST /api/models/upload` (4 MB chunked streaming upload, SafeTensors header check, duplicate `409` guard, disk check), `POST /api/huggingface/model/fetch`, `POST /api/downloads/direct`, `GET /api/huggingface/token-status`, `PUT /api/huggingface/token`.
  - `GET /api/datasets`, `GET /api/datasets/{id}`, `GET /api/datasets/{id}/file/{filename}`, `POST /api/datasets/upload-zip`, `POST /api/datasets/hf/inspect`, `POST /api/datasets/hf/import`, `PUT /api/datasets/{id}/caption`, `POST /api/datasets/{id}/auto-caption`, `DELETE /api/datasets/{id}`.
  - Updated `POST /api/characters/upload` to sync uploaded datasets into the `datasets` table, `/api/settings` & `/api/diagnostics` to include `hf_token` & disk usage, and `DELETE /api/models/lora/{filename}` to clean up auto-registered `lora_*` rows (never deleting user-trained characters).

### Frontend (`frontend/src/`)
- **`types.ts` & `api.ts`**: added typed models & API helpers for curated checkpoints, streaming uploads, Hugging Face models/datasets, direct downloads, HF token, and dataset CRUD.
- **`components/Sidebar.tsx`**: organized clearly into `Dashboard`, `Image Generation`, `Image Editing`, `Checkpoint Library`, `LoRA Library`, `Dataset Manager`, `Character Training`, `Characters`, `Model Downloads`, `Gallery`, `Settings & Diagnostics` (`Mode: Browser`).
- **`pages/DatasetManagerPage.tsx`** *(new)*: import via ZIP Archive, Hugging Face subset, or Multi-Image upload; dataset list with status badges; validation metrics (images, captions, duplicates, invalid files); auto-caption missing; inline caption editing; thumbnail grid; one-click **Train Character** handoff; confirmed delete.
- **`pages/ModelsPage.tsx`**: split into dedicated `view="checkpoints"` (**Checkpoint Library** with active switching, streaming upload, disk space bar, and curated 6 GB VRAM catalog) and `view="loras"` (**LoRA Library** with live compatibility badges vs active checkpoint, upload, family override, delete).
- **`pages/CivitaiImportPage.tsx`**: expanded into **Model Downloads** supporting Civitai URL, Hugging Face repo/file URL, and direct HTTPS `.safetensors` URLs with progress, cancel, retry, SHA256 verification, and token status badges.
- **`pages/TrainCharacterPage.tsx`**: added **Existing Dataset / Upload New** switcher so datasets imported via Dataset Manager train directly with the existing Kohya pipeline.
- **`pages/SettingsPage.tsx`**: added **Hugging Face Access Token** card alongside Civitai token and Models disk-space readout.
- **`App.tsx`**: wired all new views, prefill handoffs (`Dataset Manager → Train Character`, `Curated Checkpoint → Model Downloads`).

## B. Verification Results (Real, Unmocked)

| Test | Result | Evidence |
| --- | --- | --- |
| Frontend build (`tsc && vite build`) | **PASS** | `dist/assets/index-Cj6WO3Cs.js`, 0 errors |
| Backend syntax (`py_compile`) | **PASS** | All 10 backend modules exited `0` |
| Route uniqueness | **PASS** | `71` unique endpoints, `0` duplicates |
| `/api/health` | **PASS** | `{'status': 'ok', 'service': 'localai-studio', 'version': '0.7.0'}` |
| Curated checkpoints & disk readout | **PASS** | `7` models returned, disk free readout live (`34.7 GB`) |
| Existing dataset auto-discovery | **PASS** | `max` (`12/12`, ready) and `Dr Doom` (`23/23`, ready) preserved untouched |
| Real ZIP dataset import | **PASS** | 3 imgs, 1 caption preserved, 1 duplicate group detected, `ignored.exe` skipped |
| Auto-caption, edit caption & preview | **PASS** | Filled 2 missing captions → `ready=True`; edited caption persisted; thumbnail HTTP `200`; deleted temp dataset |
| Zip Slip traversal rejection | **PASS** | `../../evil.jpg` rejected with HTTP `400` |
| Fake `.safetensors` upload rejection | **PASS** | HTML payload rejected with HTTP `400` |
| Streaming valid `.safetensors` upload | **PASS** | Accepted valid copy (`sd15`), duplicate blocked (`409`), deleted cleanly |
| Token masking | **PASS** | Both HF & Civitai status endpoints return only `{configured, hint}` |
| Live Hugging Face model fetch | **PASS** | `gsdf/Counterfeit-V3.0` → 5 weight files discovered |
| Live Hugging Face dataset inspect | **PASS** | `lambdalabs/naruto-blip-captions` → detected `2 Parquet file(s)`, returned clear conversion notice |
| Real Dr Doom ComfyUI generation | **PASS** | `16.2s`, `v1-5-pruned-emaonly.safetensors` + `dr_doom_64f7e474.safetensors`; temp image deleted |
| User data integrity | **PASS** | `Dr Doom`, `max`, `11` gallery images, `2` training jobs, `70` dataset files intact |

### Bugs Caught & Fixed During Testing
1. `/api/health` returned `"0.6.0"` instead of `"0.7.0"` → updated.
2. `datasets.auto_caption_missing()` called `_find_subset_dir(..., repeats=...)` instead of `preferred_repeats=` → fixed.
3. `DELETE /api/models/lora/{filename}` left behind auto-registered `lora_*` character rows → now removes only `lora_*` auto-entries (preserves user-trained characters).

## C. Remaining / Not Yet Tested
- **Restart the user's running backend on port `8000`** (it was started without `--reload` and still serves `0.6.0`). Run `Start-LocalAI-Studio.bat` (or restart uvicorn) to load `0.7.0`.
- **Actual multi-GB checkpoint download & live switching to a second checkpoint**: not run automatically to avoid filling the user's `~34.7 GB` free disk space without explicit choice. Pick one recommended SD 1.5 checkpoint (e.g., Realistic Vision V6.0 B1 or DreamShaper 8, ~2.1 GB) in **Checkpoint Library → Open in Downloader**.
- **End-to-end Kohya training run launched directly from an imported ZIP/HF dataset**: backend dataset layout matches Kohya exactly (`<repeats>_<id>/`), validated with existing `Dr Doom`/`max` datasets, but a fresh full training run on a newly imported dataset was not executed in this turn.
- **Interactive browser UI click-through**: Chrome remote debugging was unavailable in this environment.
- **Note**: `scripts/start-studio.ps1` had a local uncommitted BOM edit before this task started; it was intentionally left untouched and excluded from the v0.7.0 commit.

## D. Continuation Prompt
```text
Read ANTIGRAVITY_HANDOFF.md in c:\Users\prath\Downloads\LocalAIStudio-starter\LocalAIStudio and inspect git status and git log. LocalAI Studio v0.7.0 (browser-only) is complete with Checkpoint Library, LoRA Library, Dataset Manager (ZIP + Hugging Face + validation), streaming model uploads, curated 6 GB VRAM checkpoints, and HF/Civitai/direct downloads. Next steps: restart the FastAPI backend on port 8000 so v0.7.0 is live, help the user download one curated SD 1.5 checkpoint (~2.1 GB) via Model Downloads, verify live checkpoint switching and multi-LoRA compatibility against ComfyUI, and test launching Kohya training from an imported dataset.
```
