
from __future__ import annotations

import os
import shutil
import subprocess
import threading
import uuid

from datetime import datetime, timezone
from pathlib import Path
from typing import Any


BACKEND_DIR = Path(__file__).resolve().parents[1]
TRAINING_ENGINE_DIR = BACKEND_DIR / "training_engine"
TRAINER_DIR = TRAINING_ENGINE_DIR / "sd-scripts"

PYTHON_EXE = TRAINING_ENGINE_DIR / "venv" / "Scripts" / "python.exe"
TRAINER_SCRIPT = TRAINER_DIR / "train_network.py"

DATASETS_DIR = BACKEND_DIR / "training_data"
OUTPUT_DIR = BACKEND_DIR / "training_outputs"

COMFY_LORAS_DIR = Path(
    r"C:\Users\prath\Downloads\ComfyUI-master"
    r"\ComfyUI-master\models\loras"
)


class TrainingManager:
    def __init__(self) -> None:
        self.jobs: dict[str, dict[str, Any]] = {}
        self.processes: dict[str, subprocess.Popen] = {}
        self.lock = threading.Lock()

        DATASETS_DIR.mkdir(parents=True, exist_ok=True)
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    def validate_environment(self) -> None:
        required = {
            "Training Python": PYTHON_EXE,
            "Kohya trainer": TRAINER_SCRIPT,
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

    def start_training(
        self,
        character_id: str,
        character_name: str,
        trigger_word: str,
        epochs: int = 10,
        network_dim: int = 16,
        network_alpha: int = 16,
    ) -> dict[str, Any]:

        self.validate_environment()

        if not character_id.strip():
            raise ValueError("Character ID is required.")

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

        dataset_dir = DATASETS_DIR / character_id

        if not dataset_dir.is_dir():
            raise ValueError("Character dataset does not exist.")

        images = [
            path for path in dataset_dir.iterdir()
            if path.suffix.lower() in {
                ".png", ".jpg", ".jpeg", ".webp"
            }
        ]

        if not images:
            raise ValueError("No training images were found.")

        for image_path in images:
            caption_path = image_path.with_suffix(".txt")
            if not caption_path.is_file():
                raise ValueError(
                    f"Missing caption file for {image_path.name}"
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
                str(
                    Path(
                        r"C:\Users\prath\Downloads\ComfyUI-master"
                        r"\ComfyUI-master\models\checkpoints"
                        r"\v1-5-pruned-emaonly.safetensors"
                    )
                ),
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
                        subprocess, "CREATE_NO_WINDOW", 0
                    ),
                )
            except Exception:
                log_file.close()
                raise

            log_file.close()

            self.processes[job_id] = process

            self.jobs[job_id] = {
                "job_id": job_id,
                "character_id": character_id,
                "character_name": character_name,
                "trigger_word": trigger_word,
                "output_name": output_name,
                "status": "running",
                "started_at": datetime.now(
                    timezone.utc
                ).isoformat(),
                "log_path": str(log_path),
                "output_dir": str(job_output_dir),
                "lora_path": None,
                "error": None,
            }

        return self.get_job(job_id)

    def get_job(self, job_id: str) -> dict[str, Any]:
        with self.lock:
            job = self.jobs.get(job_id)

            if job is None:
                raise KeyError("Training job not found.")

            process = self.processes.get(job_id)

            if job["status"] == "running" and process is not None:
                return_code = process.poll()

                if return_code is not None:
                    if return_code == 0:
                        try:
                            lora_path = self._publish_lora(job)
                            job["lora_path"] = str(lora_path)
                            job["status"] = "completed"
                        except Exception as exc:
                            job["status"] = "failed"
                            job["error"] = str(exc)
                    else:
                        job["status"] = "failed"
                        job["error"] = (
                            f"Trainer exited with code {return_code}."
                        )

                    job["finished_at"] = datetime.now(
                        timezone.utc
                    ).isoformat()

            result = dict(job)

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

        source = max(candidates, key=lambda path: path.stat().st_mtime)

        COMFY_LORAS_DIR.mkdir(parents=True, exist_ok=True)

        destination = COMFY_LORAS_DIR / source.name

        if source.resolve() != destination.resolve():
            shutil.copy2(source, destination)

        return destination

    def get_log(self, job_id: str) -> str:
        with self.lock:
            job = self.jobs.get(job_id)

            if job is None:
                raise KeyError("Training job not found.")

            log_path = Path(job["log_path"])

        if not log_path.is_file():
            return ""

        return log_path.read_text(
            encoding="utf-8",
            errors="replace"
        )[-30000:]

    def list_jobs(self) -> list[dict[str, Any]]:
        with self.lock:
            job_ids = list(self.jobs.keys())

        return [self.get_job(job_id) for job_id in job_ids]


training_manager = TrainingManager()
