import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Cpu,
  HardDrive,
  Heart,
  Layers3,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
  UserRound,
} from "lucide-react";
import { api, apiUrl, formatBytes } from "../api";
import { ConfirmModal } from "../components/ConfirmModal";
import { useFavorites } from "../preferences";
import type { CuratedCheckpoint, ModelDetail, ModelsInfo } from "../types";

type ModelsPageProps = {
  view: "checkpoints" | "loras";
  modelsInfo: ModelsInfo | null;
  loading: boolean;
  onRefresh: () => void;
  onUseLora: (lora: ModelDetail) => void;
  onSelectActiveCheckpoint: (filename: string) => Promise<void>;
  onOpenDownloads: (prefillUrl?: string) => void;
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
  view,
  modelsInfo,
  loading,
  onRefresh,
  onUseLora,
  onSelectActiveCheckpoint,
  onOpenDownloads,
  onToast,
}: ModelsPageProps) {
  const [deleteTarget, setDeleteTarget] = useState<{
    model_type: "checkpoint" | "lora";
    filename: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [curated, setCurated] = useState<CuratedCheckpoint[]>([]);
  const [diskFree, setDiskFree] = useState(0);
  const [diskTotal, setDiskTotal] = useState(0);
  const [uploading, setUploading] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const { isFavorite: isFavCkpt, toggleFavorite: toggleFavCkpt } = useFavorites("checkpoints");
  const { isFavorite: isFavLora, toggleFavorite: toggleFavLora } = useFavorites("loras");

  useEffect(() => {
    api
      .curatedCheckpoints()
      .then((res) => {
        setCurated(res.checkpoints ?? []);
        setDiskFree(res.disk_free_bytes ?? 0);
        setDiskTotal(res.disk_total_bytes ?? 0);
      })
      .catch(() => {});
  }, [view]);

  async function handleOverride(model_type: "checkpoint" | "lora", filename: string, family: string) {
    try {
      await api.setModelOverride(model_type, filename, family);
      onToast(`Updated family for ${filename}.`, "success");
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to update model family.", "error");
    }
  }

  async function handleUploadFile(file: File, modelType: "checkpoint" | "lora") {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("model_type", modelType);
      fd.append("overwrite", "false");
      fd.append("file", file);
      const res = await api.uploadModel(fd);
      onToast(`Uploaded ${res.filename} (${formatBytes(res.size_bytes)}) into ${modelType}s.`, "success");
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Upload failed.", "error");
    } finally {
      setUploading(false);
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
  const activeCkpt = checkpointDetails.find((c) => c.filename === modelsInfo?.active_checkpoint) ?? checkpointDetails[0] ?? null;
  const activeFamily = activeCkpt?.family ?? "sd15";

  function loraCompatStatus(lora: ModelDetail): { kind: "completed" | "failed" | "neutral"; text: string } {
    if (!lora.valid) return { kind: "failed", text: "Invalid file" };
    if (lora.family === "unknown" || activeFamily === "unknown") return { kind: "neutral", text: "Check family" };
    if (lora.family === activeFamily) return { kind: "completed", text: `Compatible (${activeCkpt?.family_label})` };
    const sdxlGroup = new Set(["sdxl", "pony", "illustrious"]);
    if (sdxlGroup.has(lora.family) && sdxlGroup.has(activeFamily)) {
      return { kind: "neutral", text: "SDXL cross-family" };
    }
    return { kind: "failed", text: `Incompatible w/ ${activeCkpt?.family_label}` };
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">
            {view === "checkpoints" ? "Multi-Checkpoint Management" : "LoRA Library & Compatibility"}
          </span>
          <h2>{view === "checkpoints" ? "Checkpoint Library" : "LoRA Library"}</h2>
          <p>
            {view === "checkpoints"
              ? "Switch active checkpoints live without restarting, upload local weights, or install recommended 6 GB VRAM models."
              : `Installed LoRAs checked automatically against active checkpoint: ${activeCkpt?.filename ?? "none"} (${activeCkpt?.family_label ?? "—"}).`}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            className="btn-primary btn-sm"
            disabled={uploading}
            onClick={() => uploadInputRef.current?.click()}
          >
            <UploadCloud size={14} />
            {uploading ? "Uploading..." : view === "checkpoints" ? "Upload Checkpoint" : "Upload LoRA"}
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            accept=".safetensors,.ckpt,.pt,.pth"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleUploadFile(f, view === "checkpoints" ? "checkpoint" : "lora");
              e.target.value = "";
            }}
          />
          <button className="btn-secondary btn-sm" onClick={() => onOpenDownloads()}>
            <CloudDownload size={14} /> Download Model
          </button>
          <button className="btn-secondary btn-sm" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={14} className={loading ? "spin" : ""} /> Refresh
          </button>
        </div>
      </div>

      {diskTotal > 0 && (
        <div className="notice-box" style={{ marginBottom: 18, justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <HardDrive size={15} color="var(--accent-violet)" />
            <span>
              Storage: <b>{formatBytes(diskFree)} free</b> / {formatBytes(diskTotal)} total
            </span>
          </div>
          <span className="muted" style={{ fontSize: 11 }}>
            Recommended SD 1.5 fp16 checkpoints are ~2.1 GB each (ideal for RTX 4050 6 GB VRAM)
          </span>
        </div>
      )}

      {!modelsInfo ? (
        <div className="empty-state">
          <p>Scanning local models...</p>
        </div>
      ) : view === "checkpoints" ? (
        <>
          <section className="panel" style={{ marginBottom: 20 }}>
            <div className="panel-heading">
              <div>
                <Cpu size={17} color="var(--accent-violet)" />
                <h3>Installed Checkpoints ({checkpointDetails.length})</h3>
              </div>
              <span className="subtle">{modelsInfo.checkpoints_dir}</span>
            </div>

            {checkpointDetails.length === 0 ? (
              <div className="empty-state" style={{ padding: 24 }}>
                <h3>No checkpoints found</h3>
                <p>Upload a SafeTensors checkpoint or download one from Civitai / Hugging Face.</p>
              </div>
            ) : (
              <div className="card-grid">
                {checkpointDetails.map((ckpt) => {
                  const isActive = modelsInfo.active_checkpoint === ckpt.filename;
                  return (
                    <div
                      key={ckpt.filename}
                      className="entity-card"
                      style={{ borderColor: isActive ? "var(--border-accent)" : undefined }}
                    >
                      <div className="entity-body">
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                          <h4 style={{ wordBreak: "break-word" }}>{ckpt.filename}</h4>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 28, height: 28, borderRadius: 8 }}
                              onClick={() => toggleFavCkpt(ckpt.filename)}
                              title={isFavCkpt(ckpt.filename) ? "Remove favourite" : "Favourite checkpoint"}
                            >
                              <Heart
                                size={13}
                                fill={isFavCkpt(ckpt.filename) ? "var(--accent-pink)" : "none"}
                                color={isFavCkpt(ckpt.filename) ? "var(--accent-pink)" : "currentColor"}
                              />
                            </button>
                            <span className={`badge ${ckpt.valid ? "completed" : "failed"}`}>
                              {ckpt.family_label}
                            </span>
                          </div>
                        </div>

                        {!ckpt.valid && (
                          <div className="status-message error" style={{ marginTop: 4 }}>
                            <AlertTriangle size={13} />
                            <span>{ckpt.error}</span>
                          </div>
                        )}

                        {!ckpt.workflow_supported && ckpt.valid && (
                          <div className="prompt-hint" style={{ color: "var(--accent-amber)" }}>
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
                            <span>Detection</span>
                            <span>{ckpt.manual_override ? "Manual" : ckpt.confidence}</span>
                          </div>
                          <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.4 }}>
                            {ckpt.evidence}
                          </div>
                        </div>

                        <select
                          value={ckpt.manual_override ? ckpt.family : "auto"}
                          onChange={(e) => handleOverride("checkpoint", ckpt.filename, e.target.value)}
                          style={{ padding: "7px 9px", fontSize: 11.5 }}
                        >
                          {FAMILY_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>Family: {opt.label}</option>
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
                <Sparkles size={17} color="var(--accent-violet)" />
                <h3>Recommended Checkpoints for RTX 4050 (6 GB VRAM)</h3>
              </div>
              <span className="subtle">Upgrades over base v1.5</span>
            </div>
            <div className="card-grid">
              {curated.map((item) => (
                <div key={item.id} className="entity-card">
                  <div className="entity-body">
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "flex-start" }}>
                      <h4>{item.name}</h4>
                      <span className="badge neutral">{item.category}</span>
                    </div>
                    <p className="muted" style={{ margin: 0, lineHeight: 1.45, fontSize: 12 }}>
                      {item.description}
                    </p>
                    <div className="entity-meta">
                      <div className="entity-meta-row">
                        <span>Family / Size</span>
                        <b>{item.family_label} · {item.size_hint}</b>
                      </div>
                      <div className="entity-meta-row">
                        <span>VRAM</span>
                        <span>{item.vram_fit}</span>
                      </div>
                      <div className="entity-meta-row">
                        <span>Suggested</span>
                        <code>{item.recommended.steps} steps · CFG {item.recommended.cfg}</code>
                      </div>
                      <small className="muted" style={{ fontSize: 10.5 }}>{item.compatibility_note}</small>
                    </div>
                    <div className="entity-actions">
                      <button
                        className="btn-primary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => onOpenDownloads(item.source_url)}
                      >
                        <CloudDownload size={13} /> Open in Downloader ({item.source_type})
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <Layers3 size={17} color="var(--accent-violet)" />
              <h3>Installed LoRAs ({modelsInfo.loras.length})</h3>
            </div>
            <span className="subtle">{modelsInfo.loras_dir}</span>
          </div>

          {modelsInfo.loras.length === 0 ? (
            <div className="empty-state" style={{ padding: 24 }}>
              <h3>No LoRA files found</h3>
              <p>Train a character LoRA, upload a .safetensors file, or download one from Civitai / Hugging Face.</p>
            </div>
          ) : (
            <div className="card-grid">
              {modelsInfo.loras.map((lora) => {
                const compat = loraCompatStatus(lora);
                return (
                  <div key={lora.filename} className="entity-card">
                    <div className="entity-thumb">
                      {lora.thumbnail_url ? (
                        <img src={apiUrl(lora.thumbnail_url)} alt={lora.character_name || lora.filename} />
                      ) : (
                        <UserRound size={36} />
                      )}
                      <span className={`badge badge-overlay ${compat.kind}`}>
                        {compat.text}
                      </span>
                      <button
                        type="button"
                        className={`fav-pill-btn ${isFavLora(lora.filename) ? "active" : ""}`}
                        onClick={() => toggleFavLora(lora.filename)}
                        title={isFavLora(lora.filename) ? "Remove favourite" : "Favourite LoRA"}
                      >
                        <Heart size={13} fill={isFavLora(lora.filename) ? "currentColor" : "none"} />
                      </button>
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
                          <span>Architecture / Size</span>
                          <b>{lora.family_label} · {formatBytes(lora.size_bytes)}</b>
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
                          <option key={opt.id} value={opt.id}>Family: {opt.label}</option>
                        ))}
                      </select>

                      <div className="entity-actions">
                        <button
                          className="btn-primary btn-sm"
                          style={{ flex: 1 }}
                          disabled={compat.kind === "failed"}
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
                );
              })}
            </div>
          )}
        </section>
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
