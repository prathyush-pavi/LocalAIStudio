#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{Manager, RunEvent, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const BACKEND_HOST: &str = "127.0.0.1";
const BACKEND_PORT: u16 = 8000;
const APP_IDENTIFIER: &str = "com.localaistudio.desktop";

#[derive(Debug, Default, Serialize, Deserialize)]
struct LauncherConfig {
    backend_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct DesktopStatus {
    is_desktop: bool,
    backend_state: String,
    backend_managed: bool,
    backend_dir: Option<String>,
    backend_error: Option<String>,
    backend_log_tail: String,
    comfy_autostart_triggered: bool,
}

struct ManagedState {
    backend_child: Option<Child>,
    backend_managed: bool,
    backend_dir: Option<PathBuf>,
    backend_state: String,
    backend_error: Option<String>,
    backend_log_path: Option<PathBuf>,
    comfy_autostart_triggered: bool,
    starting: bool,
    shutting_down: bool,
}

impl Default for ManagedState {
    fn default() -> Self {
        Self {
            backend_child: None,
            backend_managed: false,
            backend_dir: None,
            backend_state: "starting".to_string(),
            backend_error: None,
            backend_log_path: None,
            comfy_autostart_triggered: false,
            starting: false,
            shutting_down: false,
        }
    }
}

struct AppServices(Arc<Mutex<ManagedState>>);

fn launcher_config_path() -> Option<PathBuf> {
    if let Ok(appdata) = std::env::var("APPDATA") {
        let dir = PathBuf::from(appdata).join(APP_IDENTIFIER);
        return Some(dir.join("launcher.json"));
    }
    None
}

fn read_launcher_config() -> LauncherConfig {
    let Some(path) = launcher_config_path() else {
        return LauncherConfig::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return LauncherConfig::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_launcher_config(backend_dir: &Path) {
    let Some(path) = launcher_config_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let cfg = LauncherConfig {
        backend_dir: Some(backend_dir.to_string_lossy().to_string()),
    };
    if let Ok(json) = serde_json::to_string_pretty(&cfg) {
        let _ = fs::write(path, json);
    }
}

fn is_valid_backend_dir(dir: &Path) -> bool {
    dir.join("app").join("main.py").is_file()
        && dir.join(".venv").join("Scripts").join("python.exe").is_file()
}

fn discover_backend_dir() -> Option<PathBuf> {
    // 1. Explicit environment override
    if let Ok(env_dir) = std::env::var("LOCALAI_BACKEND_DIR") {
        let p = PathBuf::from(env_dir);
        if is_valid_backend_dir(&p) {
            return Some(p.canonicalize().unwrap_or(p));
        }
    }

    // 2. Runtime persisted config in %APPDATA% (no hardcoded dev paths in binary)
    let saved = read_launcher_config();
    if let Some(ref b) = saved.backend_dir {
        let p = PathBuf::from(b);
        if is_valid_backend_dir(&p) {
            return Some(p.canonicalize().unwrap_or(p));
        }
    }

    // 3. Relative discovery from executable directory (dev, target/release, or portable layout)
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent().map(|p| p.to_path_buf());
        for _ in 0..7 {
            if let Some(dir) = cur {
                for candidate in [
                    dir.join("backend"),
                    dir.join("LocalAIStudio").join("backend"),
                    dir.join("LocalAIStudio-starter")
                        .join("LocalAIStudio")
                        .join("backend"),
                ] {
                    if is_valid_backend_dir(&candidate) {
                        let resolved = candidate.canonicalize().unwrap_or(candidate);
                        save_launcher_config(&resolved);
                        return Some(resolved);
                    }
                }
                cur = dir.parent().map(|p| p.to_path_buf());
            } else {
                break;
            }
        }
    }

    // 4. Relative discovery from current working directory
    if let Ok(cwd) = std::env::current_dir() {
        let mut cur = Some(cwd);
        for _ in 0..5 {
            if let Some(dir) = cur {
                for candidate in [
                    dir.join("backend"),
                    dir.join("LocalAIStudio").join("backend"),
                ] {
                    if is_valid_backend_dir(&candidate) {
                        let resolved = candidate.canonicalize().unwrap_or(candidate);
                        save_launcher_config(&resolved);
                        return Some(resolved);
                    }
                }
                cur = dir.parent().map(|p| p.to_path_buf());
            } else {
                break;
            }
        }
    }

    None
}

fn http_request(method: &str, path: &str, timeout_ms: u64) -> Option<(u16, String)> {
    let addr: SocketAddr = format!("{BACKEND_HOST}:{BACKEND_PORT}").parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(timeout_ms)).ok()?;
    let timeout = Duration::from_millis(timeout_ms);
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));

    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {BACKEND_HOST}:{BACKEND_PORT}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(req.as_bytes()).ok()?;

    let mut resp = String::new();
    let _ = stream.read_to_string(&mut resp);
    let mut lines = resp.lines();
    let status_line = lines.next()?;
    let code: u16 = status_line.split_whitespace().nth(1)?.parse().ok()?;
    let body = resp
        .split_once("\r\n\r\n")
        .map(|(_, b)| b.to_string())
        .unwrap_or_default();
    Some((code, body))
}

fn is_backend_healthy() -> bool {
    matches!(http_request("GET", "/api/health", 1200), Some((200, _)))
}

fn should_autostart_comfyui() -> bool {
    match http_request("GET", "/api/settings", 2000) {
        Some((200, body)) => {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) {
                val.get("config")
                    .and_then(|c| c.get("auto_start_comfyui"))
                    .and_then(|b| b.as_bool())
                    .unwrap_or(true)
            } else {
                true
            }
        }
        _ => true,
    }
}

fn trigger_comfyui_autostart() -> bool {
    if !should_autostart_comfyui() {
        return false;
    }
    matches!(
        http_request("POST", "/api/services/comfyui/start", 6000),
        Some((200, _))
    )
}

fn read_log_tail(path: &Option<PathBuf>, max_chars: usize) -> String {
    let Some(p) = path else {
        return String::new();
    };
    let Ok(text) = fs::read_to_string(p) else {
        return String::new();
    };
    if text.len() <= max_chars {
        return text;
    }
    let start = text.len().saturating_sub(max_chars);
    text.chars().skip(start).collect()
}

fn spawn_backend_lifecycle(state_arc: Arc<Mutex<ManagedState>>) {
    {
        let mut st = state_arc.lock().unwrap();
        if st.starting || st.shutting_down {
            return;
        }
        st.starting = true;
        st.backend_state = "starting".to_string();
        st.backend_error = None;
    }

    thread::spawn(move || {
        // 1. Reuse existing backend if already running (prevent duplicate instances)
        if is_backend_healthy() {
            let triggered = trigger_comfyui_autostart();
            let mut st = state_arc.lock().unwrap();
            st.backend_managed = false;
            st.backend_state = "ready".to_string();
            st.comfy_autostart_triggered = triggered;
            st.starting = false;
            return;
        }

        // 2. Discover backend directory
        let Some(backend_dir) = discover_backend_dir() else {
            let mut st = state_arc.lock().unwrap();
            st.backend_state = "missing_backend".to_string();
            st.backend_error = Some(
                "Could not locate your LocalAI Studio backend folder (containing app/main.py and .venv/Scripts/python.exe). Please select it below."
                    .to_string(),
            );
            st.starting = false;
            return;
        };

        let python_exe = backend_dir.join(".venv").join("Scripts").join("python.exe");
        let logs_dir = backend_dir.join("logs");
        let _ = fs::create_dir_all(&logs_dir);
        let log_path = logs_dir.join("desktop-backend.log");

        let log_file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path);

        let mut cmd = Command::new(&python_exe);
        cmd.args([
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            BACKEND_HOST,
            "--port",
            &BACKEND_PORT.to_string(),
        ])
        .current_dir(&backend_dir)
        .stdin(Stdio::null());

        if let Ok(file) = log_file {
            let err_file = file.try_clone().ok();
            cmd.stdout(Stdio::from(file));
            if let Some(ef) = err_file {
                cmd.stderr(Stdio::from(ef));
            } else {
                cmd.stderr(Stdio::null());
            }
        } else {
            cmd.stdout(Stdio::null()).stderr(Stdio::null());
        }

        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        match cmd.spawn() {
            Ok(child) => {
                let mut st = state_arc.lock().unwrap();
                st.backend_child = Some(child);
                st.backend_managed = true;
                st.backend_dir = Some(backend_dir.clone());
                st.backend_log_path = Some(log_path.clone());
                st.backend_state = "initializing".to_string();
            }
            Err(err) => {
                let mut st = state_arc.lock().unwrap();
                st.backend_state = "error".to_string();
                st.backend_error = Some(format!("Failed to launch FastAPI backend: {err}"));
                st.backend_dir = Some(backend_dir);
                st.backend_log_path = Some(log_path);
                st.starting = false;
                return;
            }
        }

        // 3. Wait for readiness (up to 45 seconds)
        let deadline = Instant::now() + Duration::from_secs(45);
        while Instant::now() < deadline {
            {
                let mut st = state_arc.lock().unwrap();
                if st.shutting_down {
                    st.starting = false;
                    return;
                }
                if let Some(ref mut child) = st.backend_child {
                    if let Ok(Some(exit_status)) = child.try_wait() {
                        st.backend_child = None;
                        st.backend_managed = false;
                        st.backend_state = "error".to_string();
                        st.backend_error = Some(format!(
                            "FastAPI backend exited early (code: {:?}).",
                            exit_status.code()
                        ));
                        st.starting = false;
                        return;
                    }
                }
            }

            if is_backend_healthy() {
                let triggered = trigger_comfyui_autostart();
                let mut st = state_arc.lock().unwrap();
                st.backend_state = "ready".to_string();
                st.backend_error = None;
                st.comfy_autostart_triggered = triggered;
                st.starting = false;
                return;
            }

            thread::sleep(Duration::from_millis(500));
        }

        let mut st = state_arc.lock().unwrap();
        st.backend_state = "error".to_string();
        st.backend_error =
            Some("Timed out waiting for FastAPI backend on http://127.0.0.1:8000.".to_string());
        st.starting = false;
    });
}

fn shutdown_managed_services(state_arc: &Arc<Mutex<ManagedState>>) {
    let (should_stop_backend, mut child_opt) = {
        let mut st = state_arc.lock().unwrap();
        if st.shutting_down {
            return;
        }
        st.shutting_down = true;
        (st.backend_managed, st.backend_child.take())
    };

    if should_stop_backend {
        // Ask FastAPI to stop ComfyUI ONLY if FastAPI started/manages it.
        // External ComfyUI instances remain running untouched.
        let _ = http_request("POST", "/api/services/comfyui/stop-managed", 10000);

        if let Some(ref mut child) = child_opt {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[tauri::command]
fn get_desktop_status(services: State<AppServices>) -> DesktopStatus {
    let st = services.0.lock().unwrap();
    DesktopStatus {
        is_desktop: true,
        backend_state: st.backend_state.clone(),
        backend_managed: st.backend_managed,
        backend_dir: st
            .backend_dir
            .as_ref()
            .map(|p| p.to_string_lossy().to_string()),
        backend_error: st.backend_error.clone(),
        backend_log_tail: read_log_tail(&st.backend_log_path, 3000),
        comfy_autostart_triggered: st.comfy_autostart_triggered,
    }
}

#[tauri::command]
fn retry_backend_start(services: State<AppServices>) {
    spawn_backend_lifecycle(Arc::clone(&services.0));
}

#[tauri::command]
fn set_backend_dir(path: String, services: State<AppServices>) -> Result<String, String> {
    let p = PathBuf::from(path.trim());
    if !is_valid_backend_dir(&p) {
        return Err(
            "Selected folder must contain app/main.py and .venv/Scripts/python.exe.".to_string(),
        );
    }
    let resolved = p.canonicalize().unwrap_or(p);
    save_launcher_config(&resolved);
    {
        let mut st = services.0.lock().unwrap();
        st.backend_dir = Some(resolved.clone());
        st.backend_error = None;
    }
    spawn_backend_lifecycle(Arc::clone(&services.0));
    Ok(resolved.to_string_lossy().to_string())
}

#[tauri::command]
fn choose_backend_dir(services: State<AppServices>) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = "Select your LocalAI Studio backend folder (contains app\main.py and .venv)"
$dlg.ShowNewFolderButton = $false
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    Write-Output $dlg.SelectedPath
}
"#;
        let output = Command::new("powershell")
            .args(["-NoProfile", "-STA", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Could not open folder picker: {e}"))?;

        let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if selected.is_empty() {
            return Ok(None);
        }
        let saved = set_backend_dir(selected, services)?;
        Ok(Some(saved))
    }

    #[cfg(not(windows))]
    {
        let _ = services;
        Err("Native folder picker is only implemented on Windows.".to_string())
    }
}

fn main() {
    let managed = Arc::new(Mutex::new(ManagedState::default()));
    let managed_for_setup = Arc::clone(&managed);
    let managed_for_exit = Arc::clone(&managed);

    let app = tauri::Builder::default()
        .manage(AppServices(managed))
        .invoke_handler(tauri::generate_handler![
            get_desktop_status,
            retry_backend_start,
            set_backend_dir,
            choose_backend_dir,
        ])
        .setup(move |app| {
            let _window = app.get_webview_window("main");
            spawn_backend_lifecycle(Arc::clone(&managed_for_setup));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building LocalAI Studio desktop application");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            shutdown_managed_services(&managed_for_exit);
        }
    });
}
