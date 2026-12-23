import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Layers3,
  RefreshCw,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";
import { api, apiUrl, formatBytes } from "../api";
import { ConfirmModal } from "../components/ConfirmModal";
import type { ModelDetail, ModelsInfo } from "../types";

type ModelsPageProps = {
  modelsInfo: ModelsInfo | null;
  loading: boolean;
  onRefresh: () => void;
  onUseLora: (lora: ModelDetail) => void;
  onSelectActiveCheckpoint: (filename: string) => Promise<void>;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

const FAMILY_OPTIONS = [
  { id: "auto", label: "Auto-detect" },
  { id: "sd15", label: "SD 1.5" },
  { id: "sdxl", label: "SDXL" },
  { id: "pony", label: "Pony (SDXL)" },
  { id: "illustrious", label: "Illustrious (SDXL)" },
  { id: "flux", label: "Flux" },
];

export function ModelsPage({
  modelsInfo,
  loading,
  onRefresh,
  onUseLora,
  onSelectActiveCheckpoint,
  onToast,
}: ModelsPageProps) {
  const [deleteTarget, setDeleteTarget] = useState<{
    model_type: "checkpoint" | "lora";
    filename: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function handleOverride(model_type: "checkpoint" | "lora", filename: string, family: string) {
    try {
      await api.setModelOverride(model_type, filename, family);
      onToast(`Updated family for ${filename}.`, "success");
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to update model family.", "error");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteModel(deleteTarget.model_type, deleteTarget.filename);
      onToast(`Deleted ${deleteTarget.filename}.`, "success");
      setDeleteTarget(null);
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Delete failed.", "error");
    } finally {
      setDeleting(false);
    }
  }

  const checkpointDetails: ModelDetail[] = modelsInfo?.checkpoint_details ?? [];

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Multi-Checkpoint & Compatibility Engine</span>
          <h2>Model Manager</h2>
          <p>
            Inspect checkpoints and LoRAs with real SafeTensors metadata detection, switch active
            checkpoints without restarting, and override model families when needed.
          </p>
        </div>
        <button className="btn-secondary" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={14} className={loading ? "spin" : ""} /> Refresh inventory
        </button>
      </div>

      {!modelsInfo ? (
        <div className="empty-state">
          <p>Scanning local models...</p>
        </div>
      ) : (
        <>
          <section className="panel" style={{ marginBottom: 20 }}>
            <div className="panel-heading">
              <div>
                <Cpu size={17} color="#b49aff" />
                <h3>Checkpoints ({checkpointDetails.length})</h3>
              </div>
              <span className="subtle">{modelsInfo.checkpoints_dir || modelsInfo.loras_dir}</span>
            </div>

            {checkpointDetails.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>
                <h3>No checkpoints found</h3>
                <p>Import a SafeTensors checkpoint via Civitai Import or place it in ComfyUI's checkpoints folder.</p>
              </div>
            ) : (
              <div className="card-grid">
                {checkpointDetails.map((ckpt) => {
                  const isActive = modelsInfo.active_checkpoint === ckpt.filename;
                  return (
                    <div
                      key={ckpt.filename}
                      className="entity-card"
                      style={{ borderColor: isActive ? "#8e70e6" : undefined }}
                    >
                      <div className="entity-body">
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                          <h4 style={{ wordBreak: "break-word" }}>{ckpt.filename}</h4>
                          <span className={`badge ${ckpt.valid ? "completed" : "failed"}`}>
                            {ckpt.family_label}
                          </span>
                        </div>

                        {!ckpt.valid && (
                          <div className="status-message error" style={{ marginTop: 4 }}>
                            <AlertTriangle size={13} />
                            <span>{ckpt.error}</span>
                          </div>
                        )}

                        {!ckpt.workflow_supported && ckpt.valid && (
                          <div className="prompt-hint" style={{ color: "#f0cb78" }}>
                            <AlertTriangle size={13} />
                            <span>Workflow not yet enabled for {ckpt.family_label}.</span>
                          </div>
                        )}

                        <div className="entity-meta">
                          <div className="entity-meta-row">
                            <span>Size / Format</span>
                            <b>{formatBytes(ckpt.size_bytes)} · {ckpt.format.toUpperCase()}</b>
                          </div>
                          <div className="entity-meta-row">
                            <span>Confidence</span>
                            <span>{ckpt.manual_override ? "Manual override" : ckpt.confidence}</span>
                          </div>
                          <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.4 }}>
                            {ckpt.evidence}
                          </div>
                        </div>

                        <label className="field-label" style={{ marginTop: 6, marginBottom: 4 }}>
                          Model Family Override
                        </label>
                        <select
                          value={ckpt.manual_override ? ckpt.family : "auto"}
                          onChange={(e) => handleOverride("checkpoint", ckpt.filename, e.target.value)}
                          style={{ padding: "7px 9px", fontSize: 11.5 }}
                        >
                          {FAMILY_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <div className="entity-actions">
                          <button
                            className={isActive ? "btn-secondary btn-sm active" : "btn-primary btn-sm"}
                            style={{ flex: 1 }}
                            disabled={!ckpt.valid || !ckpt.workflow_supported}
                            onClick={() => onSelectActiveCheckpoint(ckpt.filename)}
                          >
                            {isActive ? <CheckCircle2 size={13} /> : <Sparkles size={13} />}
                            {isActive ? "Active" : "Set Active"}
                          </button>
                          <button
                            className="btn-danger btn-sm"
                            onClick={() =>
                              setDeleteTarget({ model_type: "checkpoint", filename: ckpt.filename })
                            }
                            title="Delete checkpoint"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="panel">
            <div className="panel-heading">
              <div>
                <Layers3 size={17} color="#b49aff" />
                <h3>Installed LoRAs ({modelsInfo.loras.length})</h3>
              </div>
              <span className="subtle">{modelsInfo.samplers.length} samplers · {modelsInfo.schedulers.length} schedulers</span>
            </div>

            {modelsInfo.loras.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>
                <h3>No LoRA files found</h3>
                <p>Train a character LoRA or import one from Civitai.</p>
              </div>
            ) : (
              <div className="card-grid">
                {modelsInfo.loras.map((lora) => (
                  <div key={lora.filename} className="entity-card">
                    <div className="entity-thumb">
                      {lora.thumbnail_url ? (
                        <img src={apiUrl(lora.thumbnail_url)} alt={lora.character_name || lora.filename} />
                      ) : (
                        <UserRound size={36} />
                      )}
                      <span className={`badge badge-overlay ${lora.valid ? "completed" : "failed"}`}>
                        {lora.family_label}
                      </span>
                    </div>
                    <div className="entity-body">
                      <h4>{lora.character_name || lora.filename.replace(/\.safetensors$/i, "")}</h4>
                      {lora.trigger_word && (
                        <div>
                          <span className="trigger-pill">{lora.trigger_word}</span>
                        </div>
                      )}
                      <div className="entity-meta">
                        <div className="entity-meta-row">
                          <span>Filename</span>
                          <code title={lora.filename}>{lora.filename}</code>
                        </div>
                        <div className="entity-meta-row">
                          <span>Size</span>
                          <b>{formatBytes(lora.size_bytes)}</b>
                        </div>
                        {lora.network_dim && (
                          <div className="entity-meta-row">
                            <span>Rank / Alpha</span>
                            <b>{lora.network_dim} / {lora.network_alpha ?? "—"}</b>
                          </div>
                        )}
                        <div className="muted" style={{ fontSize: 10.5 }}>
                          {lora.evidence}
                        </div>
                      </div>

                      <select
                        value={lora.manual_override ? lora.family : "auto"}
                        onChange={(e) => handleOverride("lora", lora.filename, e.target.value)}
                        style={{ padding: "6px 8px", fontSize: 11 }}
                      >
                        {FAMILY_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            Family: {opt.label}
                          </option>
                        ))}
                      </select>

                      <div className="entity-actions">
                        <button
                          className="btn-primary btn-sm"
                          style={{ flex: 1 }}
                          onClick={() => onUseLora(lora)}
                        >
                          <Sparkles size={13} /> Use in Generate
                        </button>
                        <button
                          className="btn-danger btn-sm"
                          onClick={() =>
                            setDeleteTarget({ model_type: "lora", filename: lora.filename })
                          }
                          title="Delete LoRA"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {deleteTarget && (
        <ConfirmModal
          title={`Delete ${deleteTarget.model_type}?`}
          description={`Permanently delete "${deleteTarget.filename}" from your local ComfyUI models directory?`}
          busy={deleting}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}
