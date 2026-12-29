import { useEffect, useState } from "react";
import {
  Download,
  KeyRound,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  Wrench,
} from "lucide-react";
import { API_BASE, api, formatBytes } from "../api";
import type { AppConfig, ServiceState, SettingsResponse, StudioSettings } from "../types";

type SettingsPageProps = {
  settingsInfo: SettingsResponse | null;
  workflows: string[];
  onSaved: (next: StudioSettings) => void;
  onRefreshAll: () => Promise<void>;
  onOpenSetupWizard: () => void;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

export function SettingsPage({
  settingsInfo,
  workflows,
  onSaved,
  onRefreshAll,
  onOpenSetupWizard,
  onToast,
}: SettingsPageProps) {
  const [draft, setDraft] = useState<StudioSettings | null>(settingsInfo?.settings ?? null);
  const [cfgDraft, setCfgDraft] = useState<AppConfig | null>(settingsInfo?.config ?? null);
  const [comfyService, setComfyService] = useState<ServiceState | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [tokenStatus, setTokenStatus] = useState(
    settingsInfo?.civitai_token ?? { configured: false, hint: "" }
  );
  const [hfTokenInput, setHfTokenInput] = useState("");
  const [hfTokenStatus, setHfTokenStatus] = useState(
    settingsInfo?.hf_token ?? { configured: false, hint: "" }
  );
  const [saving, setSaving] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [diagLog, setDiagLog] = useState("");
  const [showDiag, setShowDiag] = useState(false);

  async function refreshServices() {
    try {
      const [svc, tok, hfTok] = await Promise.all([
        api.servicesStatus(),
        api.civitaiTokenStatus(),
        api.hfTokenStatus(),
      ]);
      setComfyService(svc.comfyui);
      setTokenStatus(tok);
      setHfTokenStatus(hfTok);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    if (settingsInfo?.settings) setDraft(settingsInfo.settings);
    if (settingsInfo?.config) setCfgDraft(settingsInfo.config);
    if (settingsInfo?.civitai_token) setTokenStatus(settingsInfo.civitai_token);
    if (settingsInfo?.hf_token) setHfTokenStatus(settingsInfo.hf_token);
  }, [settingsInfo]);

  useEffect(() => {
    refreshServices();
  }, []);

  async function handleSaveDefaults() {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await api.saveSettings(draft);
      onSaved(res.settings);
      onToast("Studio defaults saved.", "success");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save settings.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveConfig() {
    if (!cfgDraft) return;
    setSavingCfg(true);
    try {
      await api.saveConfig({
        comfyui_dir: cfgDraft.comfyui_dir,
        comfyui_python: cfgDraft.comfyui_python,
        comfyui_url: cfgDraft.comfyui_url,
        models_dir: cfgDraft.models_dir,
        gallery_dir: cfgDraft.gallery_dir,
        datasets_dir: cfgDraft.datasets_dir,
        low_vram: cfgDraft.low_vram,
        auto_start_comfyui: cfgDraft.auto_start_comfyui,
      });
      await onRefreshAll();
      onToast("Storage & service settings saved.", "success");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save configuration.", "error");
    } finally {
      setSavingCfg(false);
    }
  }

  async function handleSaveToken() {
    try {
      const res = await api.civitaiSaveToken(tokenInput);
      setTokenStatus(res);
      setTokenInput("");
      onToast(res.configured ? "Civitai API token saved locally." : "Civitai token cleared.", "success");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save token.", "error");
    }
  }

  async function handleSaveHfToken() {
    try {
      const res = await api.hfSaveToken(hfTokenInput);
      setHfTokenStatus(res);
      setHfTokenInput("");
      onToast(res.configured ? "Hugging Face token saved locally." : "Hugging Face token cleared.", "success");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save HF token.", "error");
    }
  }

  async function handleLoadDiagnostics() {
    const d = await api.diagnostics();
    setDiagLog(
      `=== Hardware ===\nGPU: ${d.hardware.gpu?.name ?? "None"} (${d.hardware.gpu?.vram_total_mb ?? 0} MiB)\nRAM: ${d.hardware.ram_total_gb ?? "?"} GB\nDisk Free: ${d.hardware.disk_free_gb} GB\n\n=== Studio Log ===\n${d.logs.studio_log || "(empty)"}\n\n=== ComfyUI Log ===\n${d.logs.comfy_log || "(empty)"}`
    );
    setShowDiag(true);
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Studio Configuration & Diagnostics</span>
          <h2>Settings</h2>
          <p>Configure generation defaults, local storage paths, ComfyUI service, VRAM mode, and Civitai token.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn-secondary" onClick={onOpenSetupWizard}>
            <Wrench size={14} /> Setup Wizard
          </button>
          <button className="btn-secondary" onClick={() => { refreshServices(); onRefreshAll(); }}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      <div className="workspace-grid">
        <section className="panel">
          <div className="panel-heading"><h3>Generation Defaults</h3></div>
          {!draft ? (
            <p className="muted">Loading settings...</p>
          ) : (
            <>
              <label className="field-label">Default Workflow</label>
              <select value={draft.default_workflow} onChange={(e) => setDraft({ ...draft, default_workflow: e.target.value })}>
                {workflows.map((w) => <option key={w} value={w}>{w}</option>)}
              </select>

              <label className="field-label">Default Negative Prompt</label>
              <textarea className="compact" value={draft.default_negative_prompt} onChange={(e) => setDraft({ ...draft, default_negative_prompt: e.target.value })} />

              <div className="controls-row">
                <div className="control">
                  <label className="field-label">Width</label>
                  <input type="number" min={256} max={1536} step={64} value={draft.default_width} onChange={(e) => setDraft({ ...draft, default_width: Number(e.target.value) || 512 })} />
                </div>
                <div className="control">
                  <label className="field-label">Height</label>
                  <input type="number" min={256} max={1536} step={64} value={draft.default_height} onChange={(e) => setDraft({ ...draft, default_height: Number(e.target.value) || 512 })} />
                </div>
              </div>

              <div className="controls-row-3">
                <div className="control">
                  <label className="field-label">Steps</label>
                  <input type="number" min={1} max={80} value={draft.default_steps} onChange={(e) => setDraft({ ...draft, default_steps: Number(e.target.value) || 20 })} />
                </div>
                <div className="control">
                  <label className="field-label">CFG</label>
                  <input type="number" min={1} max={20} step={0.5} value={draft.default_cfg} onChange={(e) => setDraft({ ...draft, default_cfg: Number(e.target.value) || 7 })} />
                </div>
                <div className="control">
                  <label className="field-label">LoRA Str.</label>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.05}
                    value={draft.default_lora_strength}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      setDraft({ ...draft, default_lora_strength: Number.isNaN(val) ? 0.75 : val });
                    }}
                  />
                </div>
              </div>

              <label className="field-label">
                <span>Default Edit Denoise</span>
                <span className="val">{draft.default_denoise.toFixed(2)}</span>
              </label>
              <input type="range" min={0.1} max={1} step={0.05} value={draft.default_denoise} onChange={(e) => setDraft({ ...draft, default_denoise: parseFloat(e.target.value) })} />

              <button className="generate-btn" onClick={handleSaveDefaults} disabled={saving}>
                <Save size={16} /> {saving ? "Saving..." : "Save Defaults"}
              </button>
            </>
          )}
        </section>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="panel">
            <div className="panel-heading">
              <h3>Service Manager & VRAM</h3>
              <span className={`badge ${comfyService?.state === "ready" ? "completed" : comfyService?.state === "error" ? "failed" : "neutral"}`}>
                {comfyService?.state || "checking"}
              </span>
            </div>
            <div className="connection-row">
              <span>ComfyUI Endpoint</span>
              <code>{comfyService?.url || settingsInfo?.comfyui_url}</code>
            </div>
            <div className="connection-row">
              <span>Process Ownership</span>
              <b>{comfyService?.managed ? "Managed by Studio" : comfyService?.reachable ? "External instance" : "Stopped"}</b>
            </div>
            {comfyService?.error && (
              <div className="status-message error">{comfyService.error}</div>
            )}
            <div className="image-actions">
              <button className="btn-primary btn-sm" onClick={() => api.startComfyui().then((s) => { setComfyService(s); onToast("ComfyUI start requested.", "info"); }).catch((e) => onToast(e.message, "error"))}>
                <Play size={13} /> Start
              </button>
              <button className="btn-secondary btn-sm" onClick={() => api.restartComfyui().then((s) => { setComfyService(s); onToast("ComfyUI restarting...", "info"); }).catch((e) => onToast(e.message, "error"))}>
                <RotateCcw size={13} /> Restart
              </button>
              <button className="btn-danger btn-sm" onClick={() => api.stopComfyui().then((s) => { setComfyService(s); onToast("ComfyUI stopped.", "info"); }).catch((e) => onToast(e.message, "error"))}>
                <Square size={13} /> Stop
              </button>
              <button className="btn-secondary btn-sm" onClick={() => api.freeMemory().then(() => onToast("Requested ComfyUI VRAM model unload.", "info")).catch((e) => onToast(e.message, "error"))}>
                <Trash2 size={13} /> Request Free VRAM
              </button>
            </div>
          </section>

          <section className="panel">
            <div className="panel-heading">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <KeyRound size={16} color="#b49aff" />
                <h3>API Tokens (Local Only)</h3>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <span className={`badge ${tokenStatus.configured ? "completed" : "neutral"}`}>
                  Civitai: {tokenStatus.configured ? tokenStatus.hint : "None"}
                </span>
                <span className={`badge ${hfTokenStatus.configured ? "completed" : "neutral"}`}>
                  HF: {hfTokenStatus.configured ? hfTokenStatus.hint : "None"}
                </span>
              </div>
            </div>
            <p className="muted" style={{ margin: "0 0 10px" }}>
              Stored securely in gitignored <code>backend/secrets.json</code>. Never logged or exposed to the frontend.
            </p>
            <label className="field-label" style={{ marginTop: 4 }}>Civitai API Token</label>
            <div className="inline-input-btn">
              <input
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste Civitai API token..."
                style={{ width: "100%", background: "#0e0d15", border: "1px solid #353243", borderRadius: 8, color: "#e9e6f1", padding: "10px 12px" }}
              />
              <button className="btn-primary btn-sm" onClick={handleSaveToken}>
                <ShieldCheck size={14} /> Save
              </button>
            </div>
            <label className="field-label" style={{ marginTop: 12 }}>Hugging Face Access Token (for gated/private models & datasets)</label>
            <div className="inline-input-btn">
              <input
                type="password"
                value={hfTokenInput}
                onChange={(e) => setHfTokenInput(e.target.value)}
                placeholder="Paste hf_... access token..."
                style={{ width: "100%", background: "#0e0d15", border: "1px solid #353243", borderRadius: 8, color: "#e9e6f1", padding: "10px 12px" }}
              />
              <button className="btn-primary btn-sm" onClick={handleSaveHfToken}>
                <ShieldCheck size={14} /> Save
              </button>
            </div>
            {settingsInfo?.disk_total_bytes ? (
              <div className="connection-row" style={{ marginTop: 12 }}>
                <span>Models Disk Space</span>
                <b>{formatBytes(settingsInfo.disk_free_bytes ?? 0)} free / {formatBytes(settingsInfo.disk_total_bytes)}</b>
              </div>
            ) : null}
          </section>
        </div>
      </div>

      {cfgDraft && (
        <section className="panel" style={{ marginTop: 20 }}>
          <div className="panel-heading">
            <h3>Storage Paths & Hardware Mode</h3>
            <span className="subtle">Changing paths does not move existing files automatically</span>
          </div>
          <div className="controls-row">
            <div>
              <label className="field-label">ComfyUI Directory</label>
              <input type="text" value={cfgDraft.comfyui_dir} onChange={(e) => setCfgDraft({ ...cfgDraft, comfyui_dir: e.target.value })} />
            </div>
            <div>
              <label className="field-label">ComfyUI Python Executable</label>
              <input type="text" value={cfgDraft.comfyui_python} onChange={(e) => setCfgDraft({ ...cfgDraft, comfyui_python: e.target.value })} />
            </div>
            <div>
              <label className="field-label">Models Directory</label>
              <input type="text" value={cfgDraft.models_dir} onChange={(e) => setCfgDraft({ ...cfgDraft, models_dir: e.target.value })} />
            </div>
            <div>
              <label className="field-label">Gallery Directory</label>
              <input type="text" value={cfgDraft.gallery_dir} onChange={(e) => setCfgDraft({ ...cfgDraft, gallery_dir: e.target.value })} />
            </div>
          </div>
          <div style={{ display: "flex", gap: 20, marginTop: 12, flexWrap: "wrap" }}>
            <label className="checkbox-row">
              <input type="checkbox" checked={cfgDraft.low_vram} onChange={(e) => setCfgDraft({ ...cfgDraft, low_vram: e.target.checked })} />
              <span>Enable Low-VRAM mode (recommended for 6 GB RTX 4050)</span>
            </label>
            <label className="checkbox-row">
              <input type="checkbox" checked={cfgDraft.auto_start_comfyui} onChange={(e) => setCfgDraft({ ...cfgDraft, auto_start_comfyui: e.target.checked })} />
              <span>Auto-start ComfyUI when launching LocalAI Studio</span>
            </label>
          </div>
          <button className="btn-primary" onClick={handleSaveConfig} disabled={savingCfg}>
            <Save size={15} /> {savingCfg ? "Saving..." : "Save Storage & Service Settings"}
          </button>
        </section>
      )}

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="panel-heading">
          <h3>Diagnostics & Logs</h3>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn-secondary btn-sm" onClick={handleLoadDiagnostics}>View Logs</button>
            <a className="btn-secondary btn-sm" href={`${API_BASE}/api/diagnostics/logs/export`} download="localai-studio-diagnostics.log" style={{ textDecoration: "none" }}>
              <Download size={13} /> Export Logs
            </a>
          </div>
        </div>
        {showDiag ? (
          <div className="log-console">{diagLog}</div>
        ) : (
          <p className="muted">View or export local Studio & ComfyUI diagnostic logs for troubleshooting. Secrets are never written to logs.</p>
        )}
      </section>
    </div>
  );
}
