import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Play, RefreshCw, X } from "lucide-react";
import { api } from "../api";
import type { SetupReport } from "../types";

type SetupWizardProps = {
  onClose: () => void;
  onCompleted: () => Promise<void>;
};

export function SetupWizard({ onClose, onCompleted }: SetupWizardProps) {
  const [report, setReport] = useState<SetupReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [startingComfy, setStartingComfy] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      setReport(await api.setupStatus());
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handleStartComfy() {
    setStartingComfy(true);
    try {
      await api.startComfyui();
      window.setTimeout(refresh, 2500);
    } finally {
      setStartingComfy(false);
    }
  }

  async function handleFinish() {
    await api.setupComplete();
    await onCompleted();
    onClose();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <span className="eyebrow">First-Run Environment Check</span>
            <h3>LocalAI Studio Setup Wizard</h3>
          </div>
          <button className="btn-secondary btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {loading && !report ? (
          <p className="muted">Scanning GPU, ComfyUI, Python environments, models, and storage...</p>
        ) : report ? (
          <>
            <div className="progress-metrics" style={{ marginTop: 0, marginBottom: 14 }}>
              <div className="metric-box">
                <span>GPU</span>
                <b style={{ fontSize: 12 }}>
                  {report.hardware.gpu ? report.hardware.gpu.name.replace("NVIDIA GeForce ", "") : "None"}
                </b>
              </div>
              <div className="metric-box">
                <span>VRAM</span>
                <b>
                  {report.hardware.gpu ? `${(report.hardware.gpu.vram_total_mb / 1024).toFixed(1)} GB` : "—"}
                </b>
              </div>
              <div className="metric-box">
                <span>System RAM</span>
                <b>{report.hardware.ram_total_gb ?? "—"} GB</b>
              </div>
              <div className="metric-box">
                <span>Disk Free</span>
                <b>{report.hardware.disk_free_gb} GB</b>
              </div>
            </div>

            <div className="panel" style={{ padding: 14, background: "var(--surface-input)" }}>
              {report.checks.map((chk) => (
                <div key={chk.id} className="list-row" style={{ padding: "9px 0" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                    {chk.ok ? (
                      <CheckCircle2 size={16} color="var(--accent-mint)" />
                    ) : (
                      <AlertCircle size={16} color="var(--accent-amber)" />
                    )}
                    <div>
                      <b style={{ display: "block", fontSize: 12.5 }}>{chk.label}</b>
                      <small className="muted">{chk.detail}</small>
                    </div>
                  </div>
                  <span className={`badge ${chk.ok ? "completed" : "failed"}`}>
                    {chk.ok ? "OK" : "Check"}
                  </span>
                </div>
              ))}
            </div>

            <div className="image-actions" style={{ justifyContent: "space-between", marginTop: 18 }}>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn-secondary" onClick={refresh} disabled={loading}>
                  <RefreshCw size={14} className={loading ? "spin" : ""} /> Re-scan
                </button>
                <button
                  className="btn-secondary"
                  onClick={handleStartComfy}
                  disabled={startingComfy}
                >
                  <Play size={14} /> {startingComfy ? "Starting ComfyUI..." : "Start ComfyUI"}
                </button>
              </div>
              <button className="btn-primary" onClick={handleFinish}>
                Finish Setup
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
