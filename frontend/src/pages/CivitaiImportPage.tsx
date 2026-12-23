import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  CloudDownload,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type { CivitaiDownload, CivitaiFile, CivitaiModel, CivitaiVersion } from "../types";

type CivitaiImportPageProps = {
  onInstalled: () => Promise<void>;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

export function CivitaiImportPage({ onInstalled, onToast }: CivitaiImportPageProps) {
  const [url, setUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [model, setModel] = useState<CivitaiModel | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null);
  const [downloads, setDownloads] = useState<CivitaiDownload[]>([]);
  const [tokenStatus, setTokenStatus] = useState<{ configured: boolean; hint: string }>({
    configured: false,
    hint: "",
  });

  async function refreshDownloads() {
    try {
      const [dlRes, tokRes] = await Promise.all([
        api.civitaiDownloads(),
        api.civitaiTokenStatus(),
      ]);
      const hadActive = downloads.some(
        (d) => d.status === "downloading" || d.status === "verifying" || d.status === "queued"
      );
      const next = dlRes.downloads ?? [];
      setDownloads(next);
      setTokenStatus(tokRes);
      if (hadActive && !next.some((d) => d.status === "downloading" || d.status === "verifying")) {
        await onInstalled();
      }
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    refreshDownloads();
    const id = window.setInterval(refreshDownloads, 2000);
    return () => window.clearInterval(id);
  }, []);

  async function handleFetch() {
    if (!url.trim()) return;
    setFetching(true);
    setFetchError("");
    setModel(null);
    try {
      const data = await api.civitaiFetch(url.trim());
      setModel(data);
      const target = data.versions.find((v) => v.is_target) ?? data.versions[0] ?? null;
      setSelectedVersionId(target?.id ?? null);
      const prefFile = target?.files.find((f) => f.is_safetensors) ?? target?.files[0] ?? null;
      setSelectedFileId(prefFile?.id ?? null);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Could not fetch model from Civitai.");
    } finally {
      setFetching(false);
    }
  }

  const version: CivitaiVersion | null =
    model?.versions.find((v) => v.id === selectedVersionId) ?? model?.versions[0] ?? null;
  const file: CivitaiFile | null =
    version?.files.find((f) => f.id === selectedFileId) ?? version?.files[0] ?? null;

  async function handleDownload() {
    if (!model || !version || !file) return;
    if (!model.supported_type || (model.install_type !== "checkpoint" && model.install_type !== "lora")) {
      onToast(`Unsupported Civitai model type: ${model.type}`, "error");
      return;
    }
    try {
      await api.civitaiDownload({
        download_url: file.download_url,
        filename: file.name,
        install_type: model.install_type,
        expected_sha256: file.sha256,
        model_name: model.name,
        version_name: version.name,
        family: version.family,
        trained_words: version.trained_words,
      });
      onToast(`Started downloading ${file.name}.`, "success");
      await refreshDownloads();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to start download.", "error");
    }
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Official Civitai API</span>
          <h2>Civitai Import</h2>
          <p>
            Paste any Civitai model URL to inspect versions, verify SafeTensors format and SHA256
            hashes, and install checkpoints or LoRAs directly into ComfyUI.
          </p>
        </div>
        <span className={`badge ${tokenStatus.configured ? "completed" : "neutral"}`}>
          {tokenStatus.configured ? `API Token ${tokenStatus.hint}` : "No API Token (Public Models)"}
        </span>
      </div>

      <section className="panel" style={{ marginBottom: 20 }}>
        <label className="field-label" htmlFor="civitai-url">
          Civitai Model URL or ID
        </label>
        <div className="inline-input-btn">
          <input
            id="civitai-url"
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleFetch()}
            placeholder="https://civitai.com/models/..."
          />
          <button className="btn-primary" onClick={handleFetch} disabled={fetching || !url.trim()}>
            {fetching ? <RefreshCw size={15} className="spin" /> : <Search size={15} />}
            {fetching ? "Fetching..." : "Fetch Model"}
          </button>
        </div>
        {fetchError && (
          <div className="status-message error">
            <AlertCircle size={15} />
            <span>{fetchError}</span>
          </div>
        )}
      </section>

      {model && version && (
        <section className="panel" style={{ marginBottom: 20 }}>
          <div className="panel-heading">
            <div>
              <CloudDownload size={18} color="#b49aff" />
              <div>
                <h3>{model.name}</h3>
                <small className="muted">
                  by {model.creator || "unknown"} · {model.type}
                </small>
              </div>
            </div>
            <span className={`badge ${model.supported_type ? "completed" : "failed"}`}>
              {model.install_type.toUpperCase()}
            </span>
          </div>

          {version.previews.length > 0 && (
            <div className="recent-strip" style={{ marginBottom: 16 }}>
              {version.previews.map((imgUrl, idx) => (
                <div key={idx} className="recent-tile">
                  <img src={imgUrl} alt={`${model.name} preview ${idx + 1}`} />
                </div>
              ))}
            </div>
          )}

          <div className="controls-row">
            <div className="control">
              <label className="field-label" htmlFor="civ-version">
                Version
              </label>
              <select
                id="civ-version"
                value={version.id}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  setSelectedVersionId(nextId);
                  const nv = model.versions.find((v) => v.id === nextId);
                  const pf = nv?.files.find((f) => f.is_safetensors) ?? nv?.files[0];
                  setSelectedFileId(pf?.id ?? null);
                }}
              >
                {model.versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {v.base_model || v.family}
                  </option>
                ))}
              </select>
            </div>
            <div className="control">
              <label className="field-label" htmlFor="civ-file">
                File (SafeTensors preferred)
              </label>
              <select
                id="civ-file"
                value={file?.id ?? ""}
                onChange={(e) => setSelectedFileId(Number(e.target.value))}
              >
                {version.files.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({formatBytes(f.size_bytes)}) · {f.format}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ marginTop: 12 }}>
            <div className="connection-row">
              <span>Base Model Family</span>
              <b>{version.base_model || version.family}</b>
            </div>
            {version.trained_words.length > 0 && (
              <div className="connection-row">
                <span>Trigger Words</span>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {version.trained_words.slice(0, 6).map((w) => (
                    <span key={w} className="trigger-pill">
                      {w}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {file?.sha256 && (
              <div className="connection-row">
                <span>SHA256 Verification</span>
                <code style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <ShieldCheck size={13} color="#63d6a1" />
                  {file.sha256.slice(0, 16)}…
                </code>
              </div>
            )}
          </div>

          <button
            className="generate-btn"
            disabled={!file || !model.supported_type}
            onClick={handleDownload}
          >
            <CloudDownload size={17} />
            Download & Install {file ? `(${formatBytes(file.size_bytes)})` : ""}
          </button>
        </section>
      )}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h3>Downloads</h3>
          </div>
          <span className="subtle">{downloads.length} tasks</span>
        </div>

        {downloads.length === 0 ? (
          <p className="muted">No downloads yet. Paste a Civitai URL above to install a model.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {downloads.map((dl) => (
              <div
                key={dl.id}
                style={{
                  background: "#0f0e16",
                  border: "1px solid #2b283a",
                  borderRadius: 10,
                  padding: 13,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <b style={{ display: "block", fontSize: 13 }}>{dl.model_name}</b>
                    <small className="muted">
                      {dl.filename} · {dl.install_type} · {dl.family}
                    </small>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span
                      className={`badge ${
                        dl.status === "completed"
                          ? "completed"
                          : dl.status === "failed" || dl.status === "cancelled"
                          ? "failed"
                          : "training"
                      }`}
                    >
                      {dl.status}
                    </span>
                    {(dl.status === "downloading" || dl.status === "queued") && (
                      <button
                        className="btn-danger btn-sm"
                        onClick={() => api.civitaiCancelDownload(dl.id).then(refreshDownloads)}
                      >
                        <X size={12} /> Cancel
                      </button>
                    )}
                    {(dl.status === "failed" || dl.status === "cancelled") && (
                      <button
                        className="btn-secondary btn-sm"
                        onClick={() => api.civitaiRetryDownload(dl.id).then(refreshDownloads)}
                      >
                        <RotateCcw size={12} /> Retry
                      </button>
                    )}
                  </div>
                </div>

                <div className="progress-bar-wrap" style={{ marginTop: 10 }}>
                  <div
                    className={`progress-bar-fill ${
                      dl.status === "completed" ? "completed" : dl.status === "failed" ? "failed" : ""
                    }`}
                    style={{ width: `${dl.progress_percent}%` }}
                  />
                </div>

                <div className="prompt-hint" style={{ justifyContent: "space-between" }}>
                  <span>
                    {dl.progress_percent.toFixed(1)}% · {formatBytes(dl.downloaded_bytes)}
                    {dl.total_bytes > 0 ? ` / ${formatBytes(dl.total_bytes)}` : ""}
                    {dl.status === "downloading" && dl.speed_bps > 0
                      ? ` · ${formatBytes(dl.speed_bps)}/s`
                      : ""}
                  </span>
                  {dl.hash_verified === true && (
                    <span style={{ color: "#7ae2b1", display: "inline-flex", gap: 4, alignItems: "center" }}>
                      <CheckCircle2 size={12} /> SHA256 verified
                    </span>
                  )}
                  {dl.error && <span style={{ color: "#ff9c9c" }}>{dl.error}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
