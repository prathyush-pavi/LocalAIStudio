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
import type {
  CivitaiDownload,
  CivitaiFile,
  CivitaiModel,
  CivitaiVersion,
  HFModelFile,
  HFModelInfo,
} from "../types";

type CivitaiImportPageProps = {
  prefillUrl?: string;
  onClearPrefillUrl?: () => void;
  onInstalled: () => Promise<void>;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

export function CivitaiImportPage({
  prefillUrl,
  onClearPrefillUrl,
  onInstalled,
  onToast,
}: CivitaiImportPageProps) {
  const [sourceTab, setSourceTab] = useState<"civitai" | "huggingface" | "direct">("civitai");

  // Civitai state
  const [url, setUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const [model, setModel] = useState<CivitaiModel | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<number | null>(null);
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null);

  // Hugging Face state
  const [hfUrl, setHfUrl] = useState("");
  const [hfFetching, setHfFetching] = useState(false);
  const [hfError, setHfError] = useState("");
  const [hfModel, setHfModel] = useState<HFModelInfo | null>(null);
  const [hfFileName, setHfFileName] = useState("");
  const [hfInstallType, setHfInstallType] = useState<"checkpoint" | "lora">("checkpoint");

  // Direct URL state
  const [directUrl, setDirectUrl] = useState("");
  const [directFilename, setDirectFilename] = useState("");
  const [directType, setDirectType] = useState<"checkpoint" | "lora">("checkpoint");
  const [directFamily, setDirectFamily] = useState("sd15");

  const [downloads, setDownloads] = useState<CivitaiDownload[]>([]);
  const [civitaiToken, setCivitaiToken] = useState({ configured: false, hint: "" });
  const [hfToken, setHfToken] = useState({ configured: false, hint: "" });

  async function refreshDownloads() {
    try {
      const [dlRes, tokRes, hfTokRes] = await Promise.all([
        api.civitaiDownloads(),
        api.civitaiTokenStatus(),
        api.hfTokenStatus(),
      ]);
      const hadActive = downloads.some(
        (d) => d.status === "downloading" || d.status === "verifying" || d.status === "queued"
      );
      const next = dlRes.downloads ?? [];
      setDownloads(next);
      setCivitaiToken(tokRes);
      setHfToken(hfTokRes);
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

  useEffect(() => {
    if (!prefillUrl) return;
    if (prefillUrl.includes("huggingface.co")) {
      setSourceTab("huggingface");
      setHfUrl(prefillUrl);
    } else if (prefillUrl.includes("civitai.com")) {
      setSourceTab("civitai");
      setUrl(prefillUrl);
    } else {
      setSourceTab("direct");
      setDirectUrl(prefillUrl);
    }
    onClearPrefillUrl?.();
  }, [prefillUrl]);

  async function handleFetchCivitai() {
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

  async function handleDownloadCivitai() {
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
        expected_size_bytes: file.size_bytes,
        model_name: model.name,
        version_name: version.name,
        family: version.family,
        trained_words: version.trained_words,
        source: "civitai",
      });
      onToast(`Started downloading ${file.name}.`, "success");
      await refreshDownloads();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to start download.", "error");
    }
  }

  async function handleFetchHf() {
    if (!hfUrl.trim()) return;
    setHfFetching(true);
    setHfError("");
    setHfModel(null);
    try {
      const data = await api.hfFetchModel(hfUrl.trim());
      setHfModel(data);
      setHfInstallType(data.install_type === "lora" ? "lora" : "checkpoint");
      const first = data.files.find((f) => f.is_target) ?? data.files.find((f) => f.is_safetensors) ?? data.files[0];
      setHfFileName(first?.rfilename ?? "");
    } catch (err) {
      setHfError(err instanceof Error ? err.message : "Could not fetch Hugging Face model.");
    } finally {
      setHfFetching(false);
    }
  }

  const hfFile: HFModelFile | null =
    hfModel?.files.find((f) => f.rfilename === hfFileName) ?? hfModel?.files[0] ?? null;

  async function handleDownloadHf() {
    if (!hfModel || !hfFile) return;
    try {
      await api.civitaiDownload({
        download_url: hfFile.download_url,
        filename: hfFile.name,
        install_type: hfInstallType,
        expected_sha256: hfFile.sha256,
        expected_size_bytes: hfFile.size_bytes,
        model_name: hfModel.name,
        version_name: hfModel.revision,
        family: hfModel.family,
        trained_words: [],
        source: "huggingface",
      });
      onToast(`Started downloading ${hfFile.name} from Hugging Face.`, "success");
      await refreshDownloads();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to start HF download.", "error");
    }
  }

  async function handleDirectDownload() {
    if (!directUrl.trim() || !directFilename.trim()) {
      onToast("Enter both a direct URL and target filename.", "error");
      return;
    }
    try {
      await api.directDownload({
        url: directUrl.trim(),
        filename: directFilename.trim(),
        install_type: directType,
        family: directFamily,
      });
      onToast(`Started downloading ${directFilename.trim()}.`, "success");
      await refreshDownloads();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Direct download failed.", "error");
    }
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Civitai · Hugging Face · Direct URL</span>
          <h2>Model Downloads</h2>
          <p>Download checkpoints and LoRAs with progress tracking, duplicate guards, disk-space checks, and SafeTensors/SHA256 verification.</p>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <span className={`badge ${civitaiToken.configured ? "completed" : "neutral"}`}>
            Civitai: {civitaiToken.configured ? civitaiToken.hint : "Public"}
          </span>
          <span className={`badge ${hfToken.configured ? "completed" : "neutral"}`}>
            HF: {hfToken.configured ? hfToken.hint : "Public"}
          </span>
        </div>
      </div>

      <section className="panel" style={{ marginBottom: 20 }}>
        <div className="panel-heading" style={{ marginBottom: 14 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className={`btn-secondary btn-sm ${sourceTab === "civitai" ? "active" : ""}`} onClick={() => setSourceTab("civitai")}>
              Civitai URL
            </button>
            <button className={`btn-secondary btn-sm ${sourceTab === "huggingface" ? "active" : ""}`} onClick={() => setSourceTab("huggingface")}>
              Hugging Face Repo
            </button>
            <button className={`btn-secondary btn-sm ${sourceTab === "direct" ? "active" : ""}`} onClick={() => setSourceTab("direct")}>
              Direct Model URL
            </button>
          </div>
        </div>

        {sourceTab === "civitai" && (
          <>
            <label className="field-label">Civitai Model URL or ID</label>
            <div className="inline-input-btn">
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleFetchCivitai()}
                placeholder="https://civitai.com/models/..."
              />
              <button className="btn-primary" onClick={handleFetchCivitai} disabled={fetching || !url.trim()}>
                {fetching ? <RefreshCw size={15} className="spin" /> : <Search size={15} />}
                {fetching ? "Fetching..." : "Fetch Model"}
              </button>
            </div>
            {fetchError && (
              <div className="status-message error"><AlertCircle size={15} /><span>{fetchError}</span></div>
            )}
          </>
        )}

        {sourceTab === "huggingface" && (
          <>
            <label className="field-label">Hugging Face Model Repo or File URL</label>
            <div className="inline-input-btn">
              <input
                type="text"
                value={hfUrl}
                onChange={(e) => setHfUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleFetchHf()}
                placeholder="gsdf/Counterfeit-V3.0 or https://huggingface.co/owner/repo"
              />
              <button className="btn-primary" onClick={handleFetchHf} disabled={hfFetching || !hfUrl.trim()}>
                {hfFetching ? <RefreshCw size={15} className="spin" /> : <Search size={15} />}
                {hfFetching ? "Fetching..." : "Inspect Repo"}
              </button>
            </div>
            {hfError && (
              <div className="status-message error"><AlertCircle size={15} /><span>{hfError}</span></div>
            )}
          </>
        )}

        {sourceTab === "direct" && (
          <div>
            <p className="muted" style={{ margin: "0 0 10px" }}>
              Provide a permitted direct HTTPS link to a .safetensors model file. Downloaded headers are verified before installing.
            </p>
            <label className="field-label">Direct Download URL</label>
            <input type="text" value={directUrl} onChange={(e) => setDirectUrl(e.target.value)} placeholder="https://.../model.safetensors" />
            <div className="controls-row-3" style={{ marginTop: 10 }}>
              <div>
                <label className="field-label">Save Filename</label>
                <input type="text" value={directFilename} onChange={(e) => setDirectFilename(e.target.value)} placeholder="my_model.safetensors" />
              </div>
              <div>
                <label className="field-label">Install Type</label>
                <select value={directType} onChange={(e) => setDirectType(e.target.value as "checkpoint" | "lora")}>
                  <option value="checkpoint">Checkpoint</option>
                  <option value="lora">LoRA</option>
                </select>
              </div>
              <div>
                <label className="field-label">Family Hint</label>
                <select value={directFamily} onChange={(e) => setDirectFamily(e.target.value)}>
                  <option value="sd15">SD 1.5</option>
                  <option value="sdxl">SDXL</option>
                  <option value="unknown">Auto-detect</option>
                </select>
              </div>
            </div>
            <button className="btn-primary" style={{ marginTop: 12 }} onClick={handleDirectDownload} disabled={!directUrl.trim() || !directFilename.trim()}>
              <CloudDownload size={15} /> Start Download
            </button>
          </div>
        )}
      </section>

      {sourceTab === "civitai" && model && version && (
        <section className="panel" style={{ marginBottom: 20 }}>
          <div className="panel-heading">
            <div>
              <CloudDownload size={18} color="#b49aff" />
              <div>
                <h3>{model.name}</h3>
                <small className="muted">by {model.creator || "unknown"} · {model.type}</small>
              </div>
            </div>
            <span className={`badge ${model.supported_type ? "completed" : "failed"}`}>{model.install_type.toUpperCase()}</span>
          </div>
          {version.previews.length > 0 && (
            <div className="recent-strip" style={{ marginBottom: 14 }}>
              {version.previews.map((imgUrl, idx) => (
                <div key={idx} className="recent-tile"><img src={imgUrl} alt={`preview ${idx + 1}`} /></div>
              ))}
            </div>
          )}
          <div className="controls-row">
            <div className="control">
              <label className="field-label">Version</label>
              <select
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
                  <option key={v.id} value={v.id}>{v.name} — {v.base_model || v.family}</option>
                ))}
              </select>
            </div>
            <div className="control">
              <label className="field-label">File (SafeTensors preferred)</label>
              <select value={file?.id ?? ""} onChange={(e) => setSelectedFileId(Number(e.target.value))}>
                {version.files.map((f) => (
                  <option key={f.id} value={f.id}>{f.name} ({formatBytes(f.size_bytes)}) · {f.format}</option>
                ))}
              </select>
            </div>
          </div>
          {file?.sha256 && (
            <div className="connection-row" style={{ marginTop: 10 }}>
              <span>SHA256 Verification</span>
              <code style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <ShieldCheck size={13} color="#63d6a1" /> {file.sha256.slice(0, 16)}...
              </code>
            </div>
          )}
          <button className="generate-btn" disabled={!file || !model.supported_type} onClick={handleDownloadCivitai}>
            <CloudDownload size={17} /> Download & Install {file ? `(${formatBytes(file.size_bytes)})` : ""}
          </button>
        </section>
      )}

      {sourceTab === "huggingface" && hfModel && (
        <section className="panel" style={{ marginBottom: 20 }}>
          <div className="panel-heading">
            <div>
              <h3>{hfModel.repo_id}</h3>
              <small className="muted">
                {hfModel.gated ? "Gated repo · " : ""}{hfModel.private ? "Private · " : ""}Detected family: {hfModel.family}
              </small>
            </div>
            <span className="badge completed">{hfModel.files.length} weight files</span>
          </div>
          {hfModel.files.length === 0 ? (
            <p className="muted">No .safetensors / .ckpt files found in this repository.</p>
          ) : (
            <>
              <div className="controls-row">
                <div>
                  <label className="field-label">Model File</label>
                  <select value={hfFileName} onChange={(e) => setHfFileName(e.target.value)}>
                    {hfModel.files.map((f) => (
                      <option key={f.rfilename} value={f.rfilename}>
                        {f.rfilename} ({f.size_label}) · {f.format}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">Install As</label>
                  <select value={hfInstallType} onChange={(e) => setHfInstallType(e.target.value as "checkpoint" | "lora")}>
                    <option value="checkpoint">Checkpoint</option>
                    <option value="lora">LoRA</option>
                  </select>
                </div>
              </div>
              <button className="generate-btn" disabled={!hfFile} onClick={handleDownloadHf}>
                <CloudDownload size={17} /> Download & Install {hfFile ? `(${hfFile.size_label})` : ""}
              </button>
            </>
          )}
        </section>
      )}

      <section className="panel">
        <div className="panel-heading">
          <h3>Downloads</h3>
          <span className="subtle">{downloads.length} tasks</span>
        </div>
        {downloads.length === 0 ? (
          <p className="muted">No downloads yet.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {downloads.map((dl) => (
              <div key={dl.id} style={{ background: "var(--surface-input)", border: "1px solid var(--border-glass)", borderRadius: 14, padding: 13 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <div>
                    <b style={{ display: "block", fontSize: 13 }}>{dl.model_name}</b>
                    <small className="muted">{dl.filename} · {dl.install_type} · {dl.family}</small>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span className={`badge ${dl.status === "completed" ? "completed" : dl.status === "failed" || dl.status === "cancelled" ? "failed" : "training"}`}>
                      {dl.status}
                    </span>
                    {(dl.status === "downloading" || dl.status === "queued") && (
                      <button className="btn-danger btn-sm" onClick={() => api.civitaiCancelDownload(dl.id).then(refreshDownloads)}>
                        <X size={12} /> Cancel
                      </button>
                    )}
                    {(dl.status === "failed" || dl.status === "cancelled") && (
                      <button className="btn-secondary btn-sm" onClick={() => api.civitaiRetryDownload(dl.id).then(refreshDownloads)}>
                        <RotateCcw size={12} /> Retry
                      </button>
                    )}
                  </div>
                </div>
                <div className="progress-bar-wrap" style={{ marginTop: 10 }}>
                  <div className={`progress-bar-fill ${dl.status === "completed" ? "completed" : dl.status === "failed" ? "failed" : ""}`} style={{ width: `${dl.progress_percent}%` }} />
                </div>
                <div className="prompt-hint" style={{ justifyContent: "space-between" }}>
                  <span>
                    {dl.progress_percent.toFixed(1)}% · {formatBytes(dl.downloaded_bytes)}
                    {dl.total_bytes > 0 ? ` / ${formatBytes(dl.total_bytes)}` : ""}
                    {dl.status === "downloading" && dl.speed_bps > 0 ? ` · ${formatBytes(dl.speed_bps)}/s` : ""}
                  </span>
                  {dl.hash_verified === true && (
                    <span style={{ color: "var(--accent-mint)", display: "inline-flex", gap: 4, alignItems: "center" }}>
                      <CheckCircle2 size={12} /> SHA256 verified
                    </span>
                  )}
                  {dl.error && <span style={{ color: "var(--accent-rose)" }}>{dl.error}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
