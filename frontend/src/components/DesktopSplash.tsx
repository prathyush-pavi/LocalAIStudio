import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle, Aperture, CheckCircle2, FolderOpen, RefreshCw } from "lucide-react";

type DesktopStatus = {
  is_desktop: boolean;
  backend_state: "starting" | "initializing" | "ready" | "error" | "missing_backend" | string;
  backend_managed: boolean;
  backend_dir: string | null;
  backend_error: string | null;
  backend_log_tail: string;
  comfy_autostart_triggered: boolean;
};

export function isTauriDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

type DesktopSplashProps = {
  backendOk: boolean;
  comfyConnected: boolean;
  onBackendReady: () => void;
};

export function DesktopSplash({
  backendOk,
  comfyConnected,
  onBackendReady,
}: DesktopSplashProps) {
  const [status, setStatus] = useState<DesktopStatus | null>(null);
  const [pickerError, setPickerError] = useState("");
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    let cancelled = false;

    async function poll() {
      try {
        const res = await invoke<DesktopStatus>("get_desktop_status");
        if (cancelled) return;
        setStatus(res);
        if (res.backend_state === "ready") {
          onBackendReady();
        }
      } catch {
        // Ignore transient invoke error during window init
      }
    }

    poll();
    const id = window.setInterval(poll, 800);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [onBackendReady]);

  if (!isTauriDesktop() || backendOk) return null;

  const state = status?.backend_state ?? "starting";
  const isError = state === "error" || state === "missing_backend";

  async function handleRetry() {
    setPickerError("");
    setRetrying(true);
    try {
      await invoke("retry_backend_start");
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : String(err));
    } finally {
      setRetrying(false);
    }
  }

  async function handleChooseFolder() {
    setPickerError("");
    try {
      await invoke<string | null>("choose_backend_dir");
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "radial-gradient(circle at 50% 35%, #1d1734 0%, #0c0c12 65%)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <div
        className="panel"
        style={{
          width: "100%",
          maxWidth: 520,
          textAlign: "center",
          padding: "36px 32px",
          borderColor: "#3a3159",
          boxShadow: "0 24px 80px rgba(0, 0, 0, 0.7)",
        }}
      >
        <div
          className="brand-icon"
          style={{
            width: 64,
            height: 64,
            borderRadius: 18,
            margin: "0 auto 18px",
            boxShadow: "0 0 36px rgba(154, 118, 245, 0.25)",
          }}
        >
          <Aperture size={34} />
        </div>

        <h2 style={{ margin: "0 0 6px", fontSize: 22, letterSpacing: "0.06em" }}>
          LOCALAI STUDIO
        </h2>
        <p className="muted" style={{ margin: "0 0 24px" }}>
          Starting your local AI workspace automatically…
        </p>

        <div
          style={{
            background: "#0f0e17",
            border: "1px solid #2b283a",
            borderRadius: 11,
            padding: 14,
            textAlign: "left",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div className="engine-line" style={{ margin: 0 }}>
            {state === "ready" ? (
              <CheckCircle2 size={16} color="#63d6a1" />
            ) : isError ? (
              <AlertCircle size={16} color="#ef7777" />
            ) : (
              <RefreshCw size={15} color="#b49aff" className="spin" />
            )}
            <span>FastAPI Backend</span>
            <b>
              {state === "ready"
                ? "Ready"
                : state === "initializing"
                ? "Initializing…"
                : state === "missing_backend"
                ? "Folder needed"
                : state === "error"
                ? "Error"
                : "Starting…"}
            </b>
          </div>

          <div className="engine-line" style={{ margin: 0 }}>
            {comfyConnected ? (
              <CheckCircle2 size={16} color="#63d6a1" />
            ) : (
              <RefreshCw size={15} color={state === "ready" ? "#b49aff" : "#67637a"} className={state === "ready" ? "spin" : ""} />
            )}
            <span>ComfyUI Engine (--lowvram)</span>
            <b>
              {comfyConnected
                ? "Ready"
                : state === "ready"
                ? "Starting…"
                : "Waiting…"}
            </b>
          </div>
        </div>

        {(status?.backend_error || pickerError) && (
          <div className="status-message error" style={{ textAlign: "left", marginTop: 14 }}>
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span>{pickerError || status?.backend_error}</span>
          </div>
        )}

        {isError && status?.backend_log_tail && (
          <div className="log-console" style={{ textAlign: "left", maxHeight: 150, marginTop: 12 }}>
            {status.backend_log_tail}
          </div>
        )}

        {isError && (
          <div className="image-actions" style={{ justifyContent: "center", marginTop: 18 }}>
            <button className="btn-primary" onClick={handleChooseFolder}>
              <FolderOpen size={15} /> Locate Backend Folder
            </button>
            <button className="btn-secondary" onClick={handleRetry} disabled={retrying}>
              <RefreshCw size={14} className={retrying ? "spin" : ""} /> Retry
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
