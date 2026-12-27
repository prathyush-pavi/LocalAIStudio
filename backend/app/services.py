from __future__ import annotations

import logging
import os
import shutil
import subprocess
import threading
import time
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

import httpx

from .config import (
    BACKEND_DIR,
    LOGS_DIR,
    get_app_config,
    get_checkpoints_dir,
    get_datasets_dir,
    get_gallery_dir,
    get_loras_dir,
)


LOGS_DIR.mkdir(parents=True, exist_ok=True)
DIAGNOSTIC_LOG_PATH = LOGS_DIR / "studio.log"
COMFY_LOG_PATH = LOGS_DIR / "comfyui.log"


def get_logger() -> logging.Logger:
    logger = logging.getLogger("localai_studio")
    if not logger.handlers:
        logger.setLevel(logging.INFO)
        handler = RotatingFileHandler(
            str(DIAGNOSTIC_LOG_PATH),
            maxBytes=2 * 1024 * 1024,
            backupCount=2,
            encoding="utf-8",
        )
        handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(message)s"))
        logger.addHandler(handler)
    return logger


def get_hardware_info() -> dict[str, Any]:
    gpu: dict[str, Any] | None = None
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.free,driver_version",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            timeout=4,
            text=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).strip()
        if out:
            line = out.splitlines()[0]
            parts = [p.strip() for p in line.split(",")]
            if len(parts) >= 4:
                gpu = {
                    "name": parts[0],
                    "vram_total_mb": int(float(parts[1])),
                    "vram_free_mb": int(float(parts[2])),
                    "driver_version": parts[3],
                }
    except Exception:
        gpu = None

    ram_total_gb: float | None = None
    ram_free_gb: float | None = None
    if os.name == "nt":
        try:
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                ram_total_gb = round(stat.ullTotalPhys / (1024**3), 1)
                ram_free_gb = round(stat.ullAvailPhys / (1024**3), 1)
        except Exception:
            pass

    cfg = get_app_config()
    disk_target = Path(cfg["models_dir"])
    if not disk_target.exists():
        disk_target = BACKEND_DIR
    disk_usage = shutil.disk_usage(str(disk_target))

    return {
        "os": os.name,
        "gpu": gpu,
        "ram_total_gb": ram_total_gb,
        "ram_free_gb": ram_free_gb,
        "disk_total_gb": round(disk_usage.total / (1024**3), 1),
        "disk_free_gb": round(disk_usage.free / (1024**3), 1),
        "low_vram_recommended": bool(gpu and gpu["vram_total_mb"] <= 8192),
    }


def _check_comfy_http(url: str) -> bool:
    try:
        resp = httpx.get(f"{url.rstrip('/')}/system_stats", timeout=2.0)
        return resp.status_code == 200
    except Exception:
        return False


class ServiceManager:
    """Manages ComfyUI lifecycle cleanly without spawning duplicate processes."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._comfy_process: subprocess.Popen | None = None
        self._comfy_state: str = "stopped"
        self._comfy_error: str | None = None
        self._comfy_started_at: str | None = None
        self._comfy_managed: bool = False

    def get_comfy_status(self) -> dict[str, Any]:
        cfg = get_app_config()
        url = cfg["comfyui_url"]
        reachable = _check_comfy_http(url)

        with self._lock:
            proc_alive = self._comfy_process is not None and self._comfy_process.poll() is None
            if reachable:
                self._comfy_state = "ready"
                self._comfy_error = None
            elif proc_alive:
                if self._comfy_state not in ("starting", "initializing"):
                    self._comfy_state = "initializing"
            elif self._comfy_state in ("starting", "initializing"):
                if self._comfy_process is not None and self._comfy_process.poll() is not None:
                    self._comfy_state = "error"
                    self._comfy_error = f"ComfyUI exited early with code {self._comfy_process.poll()}."
            else:
                self._comfy_state = "stopped"

            return {
                "name": "comfyui",
                "state": self._comfy_state,
                "url": url,
                "reachable": reachable,
                "managed": self._comfy_managed and proc_alive,
                "started_at": self._comfy_started_at,
                "error": self._comfy_error,
            }

    def start_comfyui(self) -> dict[str, Any]:
        cfg = get_app_config()
        url = cfg["comfyui_url"]

        if _check_comfy_http(url):
            with self._lock:
                self._comfy_state = "ready"
                self._comfy_managed = False
                self._comfy_error = None
            return self.get_comfy_status()

        comfy_dir = Path(cfg["comfyui_dir"]) if cfg["comfyui_dir"] else None
        comfy_py = Path(cfg["comfyui_python"]) if cfg["comfyui_python"] else None
        if not comfy_dir or not (comfy_dir / "main.py").is_file():
            with self._lock:
                self._comfy_state = "error"
                self._comfy_error = "ComfyUI installation directory not found. Configure it in Settings."
            return self.get_comfy_status()

        if not comfy_py or not comfy_py.is_file():
            with self._lock:
                self._comfy_state = "error"
                self._comfy_error = "ComfyUI Python environment not found. Configure it in Settings."
            return self.get_comfy_status()

        with self._lock:
            if self._comfy_process is not None and self._comfy_process.poll() is None:
                return self.get_comfy_status()

            cmd = [str(comfy_py), "main.py"]
            if cfg.get("low_vram", True):
                cmd.append("--lowvram")

            log_file = open(COMFY_LOG_PATH, "a", encoding="utf-8")
            try:
                proc = subprocess.Popen(
                    cmd,
                    cwd=str(comfy_dir),
                    stdout=log_file,
                    stderr=subprocess.STDOUT,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
            except Exception as exc:
                log_file.close()
                self._comfy_state = "error"
                self._comfy_error = str(exc)
                return self.get_comfy_status()
            log_file.close()

            self._comfy_process = proc
            self._comfy_managed = True
            self._comfy_state = "starting"
            self._comfy_error = None
            self._comfy_started_at = datetime.now(timezone.utc).isoformat()
            get_logger().info("Started managed ComfyUI process (pid=%s)", proc.pid)

        threading.Thread(target=self._wait_ready_bg, args=(url,), daemon=True).start()
        return self.get_comfy_status()

    def _wait_ready_bg(self, url: str) -> None:
        deadline = time.time() + 90
        while time.time() < deadline:
            if _check_comfy_http(url):
                with self._lock:
                    self._comfy_state = "ready"
                    self._comfy_error = None
                get_logger().info("ComfyUI is ready at %s", url)
                return
            with self._lock:
                if self._comfy_process is None or self._comfy_process.poll() is not None:
                    code = self._comfy_process.poll() if self._comfy_process else "unknown"
                    self._comfy_state = "error"
                    self._comfy_error = f"ComfyUI stopped unexpectedly (exit code {code})."
                    return
                self._comfy_state = "initializing"
            time.sleep(1.5)
        with self._lock:
            self._comfy_state = "error"
            self._comfy_error = "ComfyUI startup timed out after 90 seconds."

    def stop_comfyui(self) -> dict[str, Any]:
        with self._lock:
            proc = self._comfy_process
            self._comfy_process = None
            self._comfy_managed = False
            self._comfy_state = "stopped"
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
            get_logger().info("Stopped managed ComfyUI process.")
        return self.get_comfy_status()

    def stop_managed_comfyui(self) -> dict[str, Any]:
        """Stop ComfyUI ONLY if it was started and is currently managed by this backend."""
        with self._lock:
            is_managed = self._comfy_managed and self._comfy_process is not None and self._comfy_process.poll() is None
        if not is_managed:
            get_logger().info("Skipping ComfyUI stop on exit: instance is not managed by Studio.")
            return self.get_comfy_status()
        return self.stop_comfyui()

    def restart_comfyui(self) -> dict[str, Any]:
        self.stop_comfyui()
        time.sleep(0.5)
        return self.start_comfyui()


service_manager = ServiceManager()


def get_setup_report() -> dict[str, Any]:
    """Comprehensive environment detection for the first-run setup wizard."""
    cfg = get_app_config()
    hw = get_hardware_info()
    comfy_dir = Path(cfg["comfyui_dir"]) if cfg["comfyui_dir"] else None
    comfy_py = Path(cfg["comfyui_python"]) if cfg["comfyui_python"] else None
    ckpts_dir = get_checkpoints_dir()
    loras_dir = get_loras_dir()
    gallery_dir = get_gallery_dir()
    datasets_dir = get_datasets_dir()

    training_py = BACKEND_DIR / "training_engine" / "venv" / "Scripts" / "python.exe"
    trainer_script = BACKEND_DIR / "training_engine" / "sd-scripts" / "train_network.py"

    ckpts = [p.name for p in ckpts_dir.glob("*.safetensors")] if ckpts_dir.is_dir() else []
    loras = [p.name for p in loras_dir.glob("*.safetensors")] if loras_dir.is_dir() else []
    datasets = [p.name for p in datasets_dir.iterdir() if p.is_dir()] if datasets_dir.is_dir() else []

    comfy_status = service_manager.get_comfy_status()

    checks = [
        {"id": "gpu", "label": "NVIDIA GPU", "ok": hw["gpu"] is not None, "detail": hw["gpu"]["name"] if hw["gpu"] else "Not detected"},
        {"id": "comfy_dir", "label": "ComfyUI Installation", "ok": bool(comfy_dir and (comfy_dir / "main.py").is_file()), "detail": str(comfy_dir) if comfy_dir else "Not found"},
        {"id": "comfy_python", "label": "ComfyUI Python Environment", "ok": bool(comfy_py and comfy_py.is_file()), "detail": str(comfy_py) if comfy_py else "Not found"},
        {"id": "comfy_live", "label": "ComfyUI Service Connectivity", "ok": comfy_status["reachable"], "detail": comfy_status["state"].title()},
        {"id": "checkpoints", "label": "Installed Checkpoints", "ok": len(ckpts) > 0, "detail": f"{len(ckpts)} found"},
        {"id": "loras", "label": "Installed LoRAs", "ok": True, "detail": f"{len(loras)} found"},
        {"id": "kohya", "label": "Kohya Training Engine", "ok": training_py.is_file() and trainer_script.is_file(), "detail": "Ready" if (training_py.is_file() and trainer_script.is_file()) else "Missing"},
        {"id": "disk", "label": "Available Disk Space", "ok": hw["disk_free_gb"] >= 10.0, "detail": f"{hw['disk_free_gb']} GB free"},
    ]

    return {
        "hardware": hw,
        "config": cfg,
        "checks": checks,
        "checkpoints": ckpts,
        "loras": loras,
        "datasets_count": len(datasets),
        "gallery_dir_exists": gallery_dir.is_dir(),
        "setup_completed": cfg["setup_completed"],
    }


def read_diagnostic_logs(max_chars: int = 25000) -> dict[str, str]:
    studio = DIAGNOSTIC_LOG_PATH.read_text(encoding="utf-8", errors="replace")[-max_chars:] if DIAGNOSTIC_LOG_PATH.is_file() else ""
    comfy = COMFY_LOG_PATH.read_text(encoding="utf-8", errors="replace")[-max_chars:] if COMFY_LOG_PATH.is_file() else ""
    return {"studio_log": studio, "comfy_log": comfy}
