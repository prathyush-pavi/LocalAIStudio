import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  FileArchive,
  FolderArchive,
  GraduationCap,
  RefreshCw,
  Save,
  Trash2,
  UploadCloud,
  Wand2,
} from "lucide-react";
import { api, apiUrl, formatBytes, formatDate } from "../api";
import { ConfirmModal } from "../components/ConfirmModal";
import type { DatasetDetail, DatasetSummary, HFDatasetInfo } from "../types";

type DatasetManagerPageProps = {
  datasets: DatasetSummary[];
  onRefreshAll: () => Promise<void>;
  onTrainDataset: (ds: DatasetSummary) => void;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

export function DatasetManagerPage({
  datasets,
  onRefreshAll,
  onTrainDataset,
  onToast,
}: DatasetManagerPageProps) {
  const [importTab, setImportTab] = useState<"zip" | "hf" | "images">("zip");
  const [selectedId, setSelectedId] = useState<string | null>(datasets[0]?.id ?? null);
  const [detail, setDetail] = useState<DatasetDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // ZIP import state
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [zipName, setZipName] = useState("");
  const [zipTrigger, setZipTrigger] = useState("");
  const [zipRepeats, setZipRepeats] = useState(10);
  const [importingZip, setImportingZip] = useState(false);
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  // HF dataset state
  const [hfUrl, setHfUrl] = useState("");
  const [hfInfo, setHfInfo] = useState<HFDatasetInfo | null>(null);
  const [hfInspecting, setHfInspecting] = useState(false);
  const [hfImporting, setHfImporting] = useState(false);
  const [hfName, setHfName] = useState("");
  const [hfTrigger, setHfTrigger] = useState("");
  const [hfRepeats, setHfRepeats] = useState(10);
  const [hfMaxImages, setHfMaxImages] = useState(20);
  const [hfSubfolder, setHfSubfolder] = useState("");

  // Quick multi-image upload state
  const [imgFiles, setImgFiles] = useState<File[]>([]);
  const [imgName, setImgName] = useState("");
  const [imgTrigger, setImgTrigger] = useState("");
  const [imgRepeats, setImgRepeats] = useState(10);
  const [uploadingImgs, setUploadingImgs] = useState(false);
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  // Inline caption editing
  const [captionDrafts, setCaptionDrafts] = useState<Record<string, string>>({});
  const [autoCaptionTrigger, setAutoCaptionTrigger] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<DatasetSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!selectedId && datasets.length > 0) {
      setSelectedId(datasets[0].id);
    }
  }, [datasets, selectedId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    api
      .datasetDetail(selectedId)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setAutoCaptionTrigger(res.trigger_word || "");
        const drafts: Record<string, string> = {};
        for (const img of res.validation.images) {
          drafts[img.filename] = img.caption;
        }
        setCaptionDrafts(drafts);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  async function handleZipImport() {
    if (!zipFile || !zipName.trim()) {
      onToast("Select a .zip archive and enter a dataset name.", "error");
      return;
    }
    setImportingZip(true);
    try {
      const fd = new FormData();
      fd.append("name", zipName.trim());
      fd.append("trigger_word", zipTrigger.trim());
      fd.append("repeats", String(zipRepeats));
      fd.append("file", zipFile);
      const res = await api.uploadDatasetZip(fd);
      onToast(
        `Imported "${res.dataset.name}" (${res.dataset.image_count} images, ${res.captions_preserved} captions).`,
        "success"
      );
      setZipFile(null);
      setZipName("");
      setZipTrigger("");
      await onRefreshAll();
      setSelectedId(res.dataset.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "ZIP import failed.", "error");
    } finally {
      setImportingZip(false);
    }
  }

  async function handleHfInspect() {
    if (!hfUrl.trim()) return;
    setHfInspecting(true);
    setHfInfo(null);
    try {
      const info = await api.hfInspectDataset(hfUrl.trim());
      setHfInfo(info);
      if (!hfName) setHfName(info.repo_id.split("/").pop() || "hf_dataset");
      if (info.folders.length > 0) setHfSubfolder("");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not inspect Hugging Face dataset.", "error");
    } finally {
      setHfInspecting(false);
    }
  }

  async function handleHfImport() {
    if (!hfInfo || !hfInfo.direct_import_supported) return;
    setHfImporting(true);
    try {
      const res = await api.hfImportDataset({
        url: hfUrl.trim(),
        dataset_name: hfName.trim() || hfInfo.repo_id.split("/").pop() || "hf_dataset",
        trigger_word: hfTrigger.trim(),
        repeats: hfRepeats,
        max_images: hfMaxImages,
        subfolder: hfSubfolder,
      });
      onToast(
        `Imported ${res.dataset.image_count} images (${res.captions_imported} captions, ${res.skipped_duplicates} dupes skipped).`,
        "success"
      );
      await onRefreshAll();
      setSelectedId(res.dataset.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Hugging Face import failed.", "error");
    } finally {
      setHfImporting(false);
    }
  }

  async function handleImageUpload() {
    if (imgFiles.length < 2 || !imgName.trim() || !imgTrigger.trim()) {
      onToast("Enter name, trigger word, and at least 2 images.", "error");
      return;
    }
    setUploadingImgs(true);
    try {
      const fd = new FormData();
      fd.append("character_name", imgName.trim());
      fd.append("trigger_word", imgTrigger.trim());
      fd.append("repeats", String(imgRepeats));
      for (const f of imgFiles) fd.append("files", f);
      const res = await api.uploadCharacterImages(fd);
      onToast(`Uploaded "${res.character_name}" (${res.image_count} images).`, "success");
      setImgFiles([]);
      setImgName("");
      setImgTrigger("");
      await onRefreshAll();
      setSelectedId(res.character_id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Image upload failed.", "error");
    } finally {
      setUploadingImgs(false);
    }
  }

  async function handleSaveCaption(filename: string) {
    if (!detail) return;
    try {
      const updated = await api.updateDatasetCaption(detail.id, filename, captionDrafts[filename] ?? "");
      setDetail(updated);
      onToast(`Saved caption for ${filename}.`, "success");
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save caption.", "error");
    }
  }

  async function handleAutoCaption() {
    if (!detail) return;
    try {
      const res = await api.autoCaptionDataset(detail.id, autoCaptionTrigger.trim() || undefined);
      setDetail(res.dataset);
      const drafts: Record<string, string> = {};
      for (const img of res.dataset.validation.images) drafts[img.filename] = img.caption;
      setCaptionDrafts(drafts);
      onToast(`Filled ${res.filled} missing caption(s).`, "success");
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Auto-caption failed.", "error");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteDataset(deleteTarget.id);
      onToast(`Deleted dataset "${deleteTarget.name}".`, "success");
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Delete failed.", "error");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Kohya-Ready Training Datasets</span>
          <h2>Dataset Manager</h2>
          <p>Import ZIP archives, Hugging Face dataset subsets, or images, inspect captions and duplicates, then train directly.</p>
        </div>
        <button className="btn-secondary" onClick={onRefreshAll}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {/* Import Section */}
      <section className="panel" style={{ marginBottom: 20 }}>
        <div className="panel-heading">
          <h3>Import Dataset</h3>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className={`btn-secondary btn-sm ${importTab === "zip" ? "active" : ""}`} onClick={() => setImportTab("zip")}>
              <FileArchive size={13} /> ZIP Archive
            </button>
            <button className={`btn-secondary btn-sm ${importTab === "hf" ? "active" : ""}`} onClick={() => setImportTab("hf")}>
              <CloudDownload size={13} /> Hugging Face
            </button>
            <button className={`btn-secondary btn-sm ${importTab === "images" ? "active" : ""}`} onClick={() => setImportTab("images")}>
              <UploadCloud size={13} /> Multi-Image
            </button>
          </div>
        </div>

        {importTab === "zip" && (
          <div>
            <div className="dropzone" onClick={() => zipInputRef.current?.click()} style={{ padding: 18 }}>
              <FileArchive size={26} color="#b49aff" style={{ margin: "0 auto" }} />
              <b>{zipFile ? `${zipFile.name} (${formatBytes(zipFile.size)})` : "Click to select a .zip dataset archive"}</b>
              <p>Preserves paired .txt captions automatically. Blocks unsafe paths, executables, and oversized archives (max 500 MB).</p>
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setZipFile(f);
                    if (!zipName) setZipName(f.name.replace(/\.zip$/i, "").replace(/[_-]+/g, " "));
                  }
                  e.target.value = "";
                }}
              />
            </div>
            <div className="controls-row-3" style={{ marginTop: 12 }}>
              <div>
                <label className="field-label">Dataset Name</label>
                <input type="text" value={zipName} onChange={(e) => setZipName(e.target.value)} placeholder="e.g. Cyber Hero" />
              </div>
              <div>
                <label className="field-label">Trigger Word (optional)</label>
                <input type="text" value={zipTrigger} onChange={(e) => setZipTrigger(e.target.value.replace(/[^A-Za-z0-9_]/g, ""))} placeholder="hero_001" />
              </div>
              <div>
                <label className="field-label">Repeats / Image</label>
                <input type="number" min={1} max={100} value={zipRepeats} onChange={(e) => setZipRepeats(Number(e.target.value) || 10)} />
              </div>
            </div>
            <button className="btn-primary" style={{ marginTop: 12 }} disabled={!zipFile || !zipName.trim() || importingZip} onClick={handleZipImport}>
              {importingZip ? <RefreshCw size={15} className="spin" /> : <FileArchive size={15} />}
              {importingZip ? "Extracting & validating..." : "Import ZIP Dataset"}
            </button>
          </div>
        )}

        {importTab === "hf" && (
          <div>
            <p className="muted" style={{ margin: "0 0 10px" }}>
              Imports standalone image subsets (+ paired .txt or metadata.jsonl captions) without cloning full repos. Configure your HF token in Settings for private/gated datasets.
            </p>
            <div className="inline-input-btn">
              <input
                type="text"
                value={hfUrl}
                onChange={(e) => setHfUrl(e.target.value)}
                placeholder="https://huggingface.co/datasets/owner/repo or owner/repo"
              />
              <button className="btn-secondary" onClick={handleHfInspect} disabled={hfInspecting || !hfUrl.trim()}>
                {hfInspecting ? <RefreshCw size={14} className="spin" /> : "Inspect"}
              </button>
            </div>
            {hfInfo && (
              <div style={{ marginTop: 12, padding: 12, background: "var(--surface-input)", borderRadius: 12, border: "1px solid var(--border-glass)" }}>
                <div className="connection-row">
                  <span>Repository</span>
                  <code>{hfInfo.repo_id}</code>
                </div>
                <div className="connection-row">
                  <span>Standalone Images / Captions</span>
                  <b>{hfInfo.image_count} imgs · {hfInfo.caption_count} .txt{hfInfo.has_metadata_jsonl ? " + metadata.jsonl" : ""}</b>
                </div>
                {hfInfo.conversion_notice && (
                  <div className="status-message error" style={{ marginTop: 8 }}>
                    <AlertTriangle size={15} />
                    <span>{hfInfo.conversion_notice}</span>
                  </div>
                )}
                {hfInfo.direct_import_supported && (
                  <>
                    <div className="controls-row" style={{ marginTop: 10 }}>
                      <div>
                        <label className="field-label">Dataset Name</label>
                        <input type="text" value={hfName} onChange={(e) => setHfName(e.target.value)} />
                      </div>
                      <div>
                        <label className="field-label">Trigger Word</label>
                        <input type="text" value={hfTrigger} onChange={(e) => setHfTrigger(e.target.value.replace(/[^A-Za-z0-9_]/g, ""))} placeholder="mychar_003" />
                      </div>
                    </div>
                    <div className="controls-row-3" style={{ marginTop: 8 }}>
                      <div>
                        <label className="field-label">Max Images</label>
                        <input type="number" min={2} max={100} value={hfMaxImages} onChange={(e) => setHfMaxImages(Number(e.target.value) || 20)} />
                      </div>
                      <div>
                        <label className="field-label">Repeats</label>
                        <input type="number" min={1} max={100} value={hfRepeats} onChange={(e) => setHfRepeats(Number(e.target.value) || 10)} />
                      </div>
                      <div>
                        <label className="field-label">Subfolder (optional)</label>
                        <select value={hfSubfolder} onChange={(e) => setHfSubfolder(e.target.value)}>
                          <option value="">All folders</option>
                          {hfInfo.folders.map((f) => <option key={f} value={f}>{f}</option>)}
                        </select>
                      </div>
                    </div>
                    <button className="btn-primary" style={{ marginTop: 12 }} disabled={hfImporting} onClick={handleHfImport}>
                      {hfImporting ? <RefreshCw size={15} className="spin" /> : <CloudDownload size={15} />}
                      {hfImporting ? "Downloading subset..." : `Import up to ${hfMaxImages} Images`}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {importTab === "images" && (
          <div>
            <div className="dropzone" onClick={() => imgInputRef.current?.click()} style={{ padding: 18 }}>
              <UploadCloud size={26} color="#b49aff" style={{ margin: "0 auto" }} />
              <b>{imgFiles.length > 0 ? `${imgFiles.length} image(s) selected` : "Click to select 2–50 PNG/JPG/WEBP images"}</b>
              <p>Creates a Kohya-compatible dataset with automatic initial captions.</p>
              <input
                ref={imgInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files?.length) setImgFiles(Array.from(e.target.files).slice(0, 50));
                  e.target.value = "";
                }}
              />
            </div>
            <div className="controls-row-3" style={{ marginTop: 12 }}>
              <div>
                <label className="field-label">Dataset / Character Name</label>
                <input type="text" value={imgName} onChange={(e) => setImgName(e.target.value)} placeholder="e.g. Knight" />
              </div>
              <div>
                <label className="field-label">Trigger Word</label>
                <input type="text" value={imgTrigger} onChange={(e) => setImgTrigger(e.target.value.replace(/[^A-Za-z0-9_]/g, ""))} placeholder="knight_01" />
              </div>
              <div>
                <label className="field-label">Repeats / Image</label>
                <input type="number" min={1} max={100} value={imgRepeats} onChange={(e) => setImgRepeats(Number(e.target.value) || 10)} />
              </div>
            </div>
            <button className="btn-primary" style={{ marginTop: 12 }} disabled={imgFiles.length < 2 || !imgName.trim() || !imgTrigger.trim() || uploadingImgs} onClick={handleImageUpload}>
              {uploadingImgs ? <RefreshCw size={15} className="spin" /> : <UploadCloud size={15} />}
              {uploadingImgs ? "Uploading..." : "Create Dataset"}
            </button>
          </div>
        )}
      </section>

      {/* Dataset List + Inspector */}
      <div className="workspace-grid" style={{ gridTemplateColumns: "minmax(260px, 360px) minmax(0, 1fr)" }}>
        <section className="panel">
          <div className="panel-heading">
            <h3>Datasets ({datasets.length})</h3>
          </div>
          {datasets.length === 0 ? (
            <div className="empty-state" style={{ padding: 24 }}>
              <FolderArchive size={28} color="#7e66bf" />
              <p>No datasets yet. Import a ZIP, Hugging Face subset, or images above.</p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {datasets.map((ds) => (
                <div
                  key={ds.id}
                  onClick={() => setSelectedId(ds.id)}
                  style={{
                    display: "flex",
                    gap: 10,
                    padding: 10,
                    borderRadius: 10,
                    cursor: "pointer",
                    background: selectedId === ds.id ? "var(--surface-pill)" : "var(--surface-subtle)",
                    border: `1px solid ${selectedId === ds.id ? "var(--border-accent)" : "var(--border-glass)"}`,
                  }}
                >
                  {ds.thumbnail_url ? (
                    <img src={apiUrl(ds.thumbnail_url)} alt={ds.name} style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 7 }} />
                  ) : (
                    <div style={{ width: 52, height: 52, borderRadius: 7, background: "var(--surface-pill)", display: "grid", placeItems: "center" }}>
                      <FolderArchive size={20} />
                    </div>
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                      <b style={{ fontSize: 13 }}>{ds.name}</b>
                      <span className={`badge ${ds.ready ? "completed" : "failed"}`} style={{ fontSize: 9 }}>
                        {ds.ready ? "Ready" : "Check"}
                      </span>
                    </div>
                    <small className="muted" style={{ display: "block", marginTop: 3 }}>
                      {ds.image_count} imgs · {ds.caption_count} captions · {ds.source}
                    </small>
                    {ds.trigger_word && (
                      <span className="trigger-pill" style={{ marginTop: 4, fontSize: 10 }}>
                        {ds.trigger_word}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel">
          {loadingDetail ? (
            <p className="muted">Validating dataset...</p>
          ) : !detail ? (
            <div className="empty-state" style={{ minHeight: 260 }}>
              <FolderArchive size={28} color="#7e66bf" />
              <h3>Select a dataset</h3>
              <p>Inspect images, captions, duplicate warnings, and launch Kohya training.</p>
            </div>
          ) : (
            <>
              <div className="panel-heading">
                <div>
                  <h3>{detail.name}</h3>
                  <span className={`badge ${detail.ready ? "completed" : "failed"}`}>
                    {detail.ready ? "Ready to train" : "Needs attention"}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="btn-primary btn-sm" disabled={!detail.ready} onClick={() => onTrainDataset(detail)}>
                    <GraduationCap size={14} /> Train Character
                  </button>
                  <button className="btn-danger btn-sm" onClick={() => setDeleteTarget(detail)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="progress-metrics" style={{ marginTop: 0, marginBottom: 14 }}>
                <div className="metric-box">
                  <span>Images</span>
                  <b>{detail.image_count}</b>
                </div>
                <div className="metric-box">
                  <span>Captions</span>
                  <b>{detail.caption_count} / {detail.image_count}</b>
                </div>
                <div className="metric-box">
                  <span>Duplicates</span>
                  <b>{detail.duplicate_group_count} group(s)</b>
                </div>
                <div className="metric-box">
                  <span>Invalid Files</span>
                  <b>{detail.invalid_file_count}</b>
                </div>
              </div>

              {detail.warnings.map((w, idx) => (
                <div key={idx} className="notice-box" style={{ marginBottom: 8, padding: "8px 12px", fontSize: 12 }}>
                  <AlertTriangle size={14} color="#f0cb78" style={{ flexShrink: 0 }} />
                  <span>{w}</span>
                </div>
              ))}

              {detail.missing_caption_count > 0 && (
                <div className="inline-input-btn" style={{ margin: "12px 0" }}>
                  <input
                    type="text"
                    value={autoCaptionTrigger}
                    onChange={(e) => setAutoCaptionTrigger(e.target.value.replace(/[^A-Za-z0-9_]/g, ""))}
                    placeholder="Trigger word for auto-caption..."
                  />
                  <button className="btn-secondary btn-sm" onClick={handleAutoCaption}>
                    <Wand2 size={13} /> Auto-caption missing
                  </button>
                </div>
              )}

              <div className="card-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", marginTop: 12 }}>
                {detail.validation.images.map((img) => (
                  <div key={img.filename} className="entity-card">
                    <div className="entity-thumb" style={{ aspectRatio: "1 / 1" }}>
                      <img src={apiUrl(img.image_url)} alt={img.filename} />
                      {!img.has_caption && (
                        <span className="badge badge-overlay failed">No caption</span>
                      )}
                      {img.has_caption && (
                        <span className="badge badge-overlay completed">
                          <CheckCircle2 size={10} /> Captioned
                        </span>
                      )}
                    </div>
                    <div className="entity-body" style={{ padding: 8, gap: 6 }}>
                      <small className="muted" style={{ fontSize: 10 }}>
                        {img.filename} · {formatBytes(img.size_bytes)}
                      </small>
                      <textarea
                        value={captionDrafts[img.filename] ?? ""}
                        onChange={(e) =>
                          setCaptionDrafts((prev) => ({ ...prev, [img.filename]: e.target.value }))
                        }
                        placeholder="Enter caption..."
                        style={{ minHeight: 52, fontSize: 11, padding: 6 }}
                      />
                      <button className="btn-secondary btn-sm" onClick={() => handleSaveCaption(img.filename)}>
                        <Save size={11} /> Save caption
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <p className="muted" style={{ marginTop: 12, fontSize: 11 }}>
                Created: {formatDate(detail.created_at)} · Source: {detail.source}
                {detail.source_ref ? ` (${detail.source_ref})` : ""} · Repeats: {detail.repeats}
              </p>
            </>
          )}
        </section>
      </div>

      {deleteTarget && (
        <ConfirmModal
          title={`Delete dataset "${deleteTarget.name}"?`}
          description="Removes this dataset folder and uploaded images. Any already-trained LoRA files in ComfyUI are preserved."
          busy={deleting}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}
