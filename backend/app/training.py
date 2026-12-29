
from __future__ import annotations

import os
import re
import shutil
import subprocess
import threading
import uuid

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import get_checkpoints_dir, get_datasets_dir, get_loras_dir
from .storage import (
    get_character_raw,
    get_training_job_raw,
    list_training_jobs_raw,
    parse_training_log,
    stage_label,
    upsert_character,
    upsert_training_job,
)


BACKEND_DIR = Path(__file__).resolve().parents[1]
TRAINING_ENGINE_DIR = BACKEND_DIR / "training_engine"
TRAINER_DIR = TRAINING_ENGINE_DIR / "sd-scripts"

PYTHON_EXE = TRAINING_ENGINE_DIR / "venv" / "Scripts" / "python.exe"
TRAINER_SCRIPT = TRAINER_DIR / "train_network.py"

DATASETS_DIR = get_datasets_dir()
OUTPUT_DIR = BACKEND_DIR / "training_outputs"

# Dynamically resolved from app_config / auto-discovered ComfyUI directory
COMFY_LORAS_DIR = get_loras_dir()
BASE_MODEL = get_checkpoints_dir() / "v1-5-pruned-emaonly.safetensors"


def _resolve_base_model() -> Path:
    ckpts_dir = get_checkpoints_dir()
    preferred = ckpts_dir / "v1-5-pruned-emaonly.safetensors"
    if preferred.is_file():
        return preferred
    candidates = sorted(ckpts_dir.glob("*.safetensors"))
    return candidates[0] if candidates else preferred


class TrainingManager:
    def __init__(self) -> None:
        self.jobs: dict[str, dict[str, Any]] = {}
        self.processes: dict[str, subprocess.Popen] = {}
        self.lock = threading.Lock()

        DATASETS_DIR.mkdir(parents=True, exist_ok=True)
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    def validate_environment(self) -> None:
        base_model = _resolve_base_model()
        required = {
            "Training Python": PYTHON_EXE,
            "Kohya trainer": TRAINER_SCRIPT,
            "Base model": base_model,
        }

        missing = [
            name for name, path in required.items()
            if not path.is_file()
        ]

        if missing:
            raise RuntimeError(
                "Training environment is incomplete: "
                + ", ".join(missing)
            )

    def _enrich_from_log(self, job: dict[str, Any]) -> None:
        log_path_str = job.get("log_path")
        if not log_path_str:
            job.setdefault("stage", job.get("status") or "preparing_dataset")
            job["stage_label"] = stage_label(job["stage"])
            return

        log_path = Path(log_path_str)
        if not log_path.is_file():
            stage = "completed" if job.get("status") == "completed" else (
                "failed" if job.get("status") == "failed" else "preparing_dataset"
            )
            job["stage"] = stage
            job["stage_label"] = stage_label(stage)
            return

        try:
            log_text = log_path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return

        parsed = parse_training_log(log_text, status=job.get("status") or "running")
        job["stage"] = parsed["stage"]
        job["stage_label"] = stage_label(parsed["stage"])
        job["progress_percent"] = parsed["progress_percent"]
        job["current_step"] = parsed["current_step"]
        if parsed["total_steps"]:
            job["total_steps"] = parsed["total_steps"]
        if parsed["current_epoch"]:
            job["current_epoch"] = parsed["current_epoch"]
        job["total_epochs"] = parsed["total_epochs"] or job.get("epochs") or 0
        job["eta"] = parsed["eta"]
        job["speed"] = parsed["speed"]
        job["avg_loss"] = parsed["avg_loss"]

    def start_training(
        self,
        character_id: str,
        character_name: str,
        trigger_word: str,
        epochs: int = 10,
        network_dim: int = 16,
        network_alpha: int = 16,
        repeats: int = 10,
    ) -> dict[str, Any]:

        self.validate_environment()

        if not re.fullmatch(r"[A-Za-z0-9_-]+", character_id):
            raise ValueError(
                "Character ID may only contain letters, numbers, "
                "underscores and hyphens."
            )

        if not character_name.strip():
            raise ValueError("Character name is required.")

        if not trigger_word.strip():
            raise ValueError("Trigger word is required.")

        if not 1 <= epochs <= 100:
            raise ValueError("Epochs must be between 1 and 100.")

        if network_dim not in (4, 8, 16, 32, 64):
            raise ValueError("Unsupported LoRA network dimension.")

        if not 1 <= network_alpha <= network_dim:
            raise ValueError(
                "Network alpha must be between 1 and network dimension."
            )

        if not 1 <= repeats <= 100:
            raise ValueError("Repetitions must be between 1 and 100.")

        dataset_dir = DATASETS_DIR / character_id

        if not dataset_dir.is_dir():
            raise ValueError("Character dataset does not exist.")

        subset_dir = dataset_dir / f"{repeats}_{character_id}"

        if not subset_dir.is_dir():
            raise ValueError(
                f"Training subset folder is missing: "
                f"{subset_dir.name}"
            )

        images = sorted(
            path for path in subset_dir.iterdir()
            if path.is_file() and path.suffix.lower() in {
                ".png", ".jpg", ".jpeg", ".webp"
            }
        )

        if not images:
            raise ValueError(
                "No training images were found in the character subset."
            )

        for image_path in images:
            caption_path = image_path.with_suffix(".txt")

            if not caption_path.is_file():
                raise ValueError(
                    f"Missing caption file for {image_path.name}"
                )

            if not caption_path.read_text(
                encoding="utf-8",
                errors="replace"
            ).strip():
                raise ValueError(
                    f"Caption file is empty for {image_path.name}"
                )

        with self.lock:
            for job in self.jobs.values():
                if job["status"] == "running":
                    raise RuntimeError(
                        "Another LoRA training job is already running."
                    )

            job_id = str(uuid.uuid4())

            safe_name = "".join(
                char if char.isalnum() or char in "-_" else "_"
                for char in character_name.strip()
            )

            output_name = f"{safe_name}_{job_id[:8]}"
            job_output_dir = OUTPUT_DIR / job_id
            job_output_dir.mkdir(parents=True, exist_ok=True)

            log_path = job_output_dir / "training.log"

            command = [
                str(PYTHON_EXE),
                "-m",
                "accelerate.commands.launch",
                "--num_cpu_threads_per_process",
                "1",
                str(TRAINER_SCRIPT),

                "--pretrained_model_name_or_path",
                str(_resolve_base_model()),

                # Pass the parent directory.
                # Kohya discovers the repetition-count subset inside it.
                "--train_data_dir",
                str(dataset_dir),

                "--output_dir",
                str(job_output_dir),
                "--output_name",
                output_name,

                "--resolution",
                "512",
                "--enable_bucket",
                "--train_batch_size",
                "1",
                "--max_train_epochs",
                str(epochs),
                "--learning_rate",
                "1e-4",

                "--network_module",
                "networks.lora",
                "--network_dim",
                str(network_dim),
                "--network_alpha",
                str(network_alpha),

                "--mixed_precision",
                "fp16",
                "--save_model_as",
                "safetensors",
                "--gradient_checkpointing",
                "--network_train_unet_only",

                "--caption_extension",
                ".txt",
                "--save_every_n_epochs",
                "1",
                "--optimizer_type",
                "AdamW",
                "--max_data_loader_n_workers",
                "0",
            ]

            environment = os.environ.copy()
            environment["PYTHONIOENCODING"] = "utf-8"

            log_file = open(log_path, "w", encoding="utf-8")

            try:
                process = subprocess.Popen(
                    command,
                    cwd=str(TRAINER_DIR),
                    stdout=log_file,
                    stderr=subprocess.STDOUT,
                    env=environment,
                    creationflags=getattr(
                        subprocess,
                        "CREATE_NO_WINDOW",
                        0
                    ),
                )
            except Exception:
                log_file.close()
                raise

            log_file.close()

            started_at = datetime.now(timezone.utc).isoformat()
            self.processes[job_id] = process

            job_record: dict[str, Any] = {
                "job_id": job_id,
                "character_id": character_id,
                "character_name": character_name.strip(),
                "trigger_word": trigger_word.strip(),
                "repeats": repeats,
                "epochs": epochs,
                "network_dim": network_dim,
                "network_alpha": network_alpha,
                "output_name": output_name,
                "status": "running",
                "stage": "preparing_dataset",
                "stage_label": stage_label("preparing_dataset"),
                "progress_percent": 0.0,
                "current_step": 0,
                "total_steps": len(images) * repeats * epochs,
                "current_epoch": 0,
                "total_epochs": epochs,
                "eta": None,
                "speed": None,
                "avg_loss": None,
                "started_at": started_at,
                "finished_at": None,
                "log_path": str(log_path),
                "output_dir": str(job_output_dir),
                "lora_path": None,
                "lora_name": None,
                "error": None,
            }
            self.jobs[job_id] = job_record

        upsert_training_job(job_record)
        upsert_character(
            {
                "id": character_id,
                "name": character_name.strip(),
                "trigger_word": trigger_word.strip(),
                "status": "training",
                "thumbnail_path": str(images[0]),
                "training_job_id": job_id,
                "epochs": epochs,
                "network_dim": network_dim,
                "network_alpha": network_alpha,
                "repeats": repeats,
                "image_count": len(images),
                "error": None,
            }
        )

        return self.get_job(job_id)

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        should_persist = False
        completed_lora_path: Path | None = None
        job_snapshot: dict[str, Any] | None = None

        with self.lock:
            job = self.jobs.get(job_id)

            if job is None:
                persisted = get_training_job_raw(job_id)
                if persisted is None:
                    return None
                # Treat orphaned "running" jobs from before restart carefully
                if persisted.get("status") == "running":
                    persisted["status"] = "failed"
                    persisted["stage"] = "failed"
                    persisted["error"] = "Training process was interrupted by a backend restart."
                    upsert_training_job(persisted)
                self._enrich_from_log(persisted)
                result = dict(persisted)
                result.pop("log_path", None)
                result.pop("output_dir", None)
                return result

            process = self.processes.get(job_id)

            if job["status"] == "running" and process is not None:
                return_code = process.poll()

                if return_code is not None:
                    should_persist = True
                    job["finished_at"] = datetime.now(timezone.utc).isoformat()
                    if return_code == 0:
                        try:
                            job["stage"] = "saving_lora"
                            lora_path = self._publish_lora(job)
                            job["lora_path"] = str(lora_path)
                            job["lora_name"] = lora_path.name
                            job["status"] = "completed"
                            job["stage"] = "completed"
                            job["progress_percent"] = 100.0
                            completed_lora_path = lora_path

                        except Exception as exc:
                            job["status"] = "failed"
                            job["stage"] = "failed"
                            job["error"] = str(exc)

                    else:
                        job["status"] = "failed"
                        job["stage"] = "failed"
                        job["error"] = (
                            f"Trainer exited with code {return_code}."
                        )

            self._enrich_from_log(job)
            job_snapshot = dict(job)
            result = dict(job)

        if should_persist and job_snapshot is not None:
            upsert_training_job(job_snapshot)
            char_id = job_snapshot.get("character_id")
            if char_id:
                existing_char = get_character_raw(char_id)
                if completed_lora_path is not None:
                    upsert_character(
                        {
                            "id": char_id,
                            "name": job_snapshot["character_name"],
                            "trigger_word": job_snapshot["trigger_word"],
                            "lora_name": completed_lora_path.name,
                            "status": "completed",
                            "thumbnail_path": existing_char.get("thumbnail_path") if existing_char else None,
                            "training_job_id": job_id,
                            "epochs": job_snapshot.get("epochs"),
                            "network_dim": job_snapshot.get("network_dim"),
                            "network_alpha": job_snapshot.get("network_alpha"),
                            "repeats": job_snapshot.get("repeats"),
                            "total_steps": job_snapshot.get("total_steps") or None,
                            "final_loss": job_snapshot.get("avg_loss"),
                            "error": None,
                            "trained_at": job_snapshot.get("finished_at"),
                        }
                    )
                else:
                    upsert_character(
                        {
                            "id": char_id,
                            "name": job_snapshot["character_name"],
                            "trigger_word": job_snapshot["trigger_word"],
                            "status": "failed",
                            "training_job_id": job_id,
                            "error": job_snapshot.get("error"),
                        }
                    )

        result.pop("log_path", None)
        result.pop("output_dir", None)
        return result

    def _publish_lora(self, job: dict[str, Any]) -> Path:
        candidates = list(
            Path(job["output_dir"]).glob(
                f"{job['output_name']}*.safetensors"
            )
        )

        if not candidates:
            raise FileNotFoundError(
                "Training finished but no LoRA file was produced."
            )

        # Prefer the final un-suffixed file (<output_name>.safetensors) if present
        exact = Path(job["output_dir"]) / f"{job['output_name']}.safetensors"
        if exact.is_file():
            source = exact
        else:
            source = max(
                candidates,
                key=lambda path: path.stat().st_mtime
            )

        loras_dir = get_loras_dir()
        loras_dir.mkdir(parents=True, exist_ok=True)

        destination = loras_dir / source.name

        if source.resolve() != destination.resolve():
            shutil.copy2(source, destination)

        return destination

    def get_log(self, job_id: str) -> str | None:
        with self.lock:
            job = self.jobs.get(job_id)
            log_path_str = job.get("log_path") if job else None

        if log_path_str is None:
            persisted = get_training_job_raw(job_id)
            if persisted is None:
                return None
            log_path_str = persisted.get("log_path")

        if not log_path_str:
            return ""

        log_path = Path(log_path_str)
        if not log_path.is_file():
            return ""

        return log_path.read_text(
            encoding="utf-8",
            errors="replace"
        )[-30000:]

    def list_jobs(self) -> list[dict[str, Any]]:
        with self.lock:
            active_ids = list(self.jobs.keys())

        persisted_rows = list_training_jobs_raw()
        all_ids: list[str] = []
        seen: set[str] = set()
        for jid in active_ids:
            if jid not in seen:
                seen.add(jid)
                all_ids.append(jid)
        for row in persisted_rows:
            jid = row["job_id"]
            if jid not in seen:
                seen.add(jid)
                all_ids.append(jid)

        jobs = []
        for job_id in all_ids:
            item = self.get_job(job_id)
            if item is not None:
                jobs.append(item)

        jobs.sort(key=lambda j: j.get("started_at") or j.get("finished_at") or "", reverse=True)
        return jobs


training_manager = TrainingManager()
