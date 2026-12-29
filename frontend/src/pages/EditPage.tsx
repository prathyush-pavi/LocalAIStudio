import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Info,
  RefreshCw,
  UploadCloud,
  Wand2,
} from "lucide-react";
import {
  api,
  apiUrl,
  downloadUrl,
  insertTriggerWord,
  waitForGeneration,
} from "../api";
import { MultiLoraPanel } from "../components/MultiLoraPanel";
import type {
  ComfyStatus,
  CompatibilityResult,
  EditPrefill,
  GalleryItem,
  LoraOption,
  LoraPreset,
  ModelsInfo,
  SelectedLora,
  StudioSettings,
} from "../types";

type EditPageProps = {
  comfy: ComfyStatus;
  workflows: string[];
  modelsInfo: ModelsInfo | null;
  loraOptions: LoraOption[];
  loraPresets: LoraPreset[];
  gallery: GalleryItem[];
  settings: StudioSettings;
  prefill: EditPrefill | null;
  onClearPrefill: () => void;
  onGalleryUpdated: (item?: GalleryItem | null) => void;
  onLoraPresetsChanged: () => Promise<void>;
  onOpenViewer: (item: GalleryItem) => void;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

export function EditPage({
  comfy,
  workflows,
  modelsInfo,
  loraOptions,
  loraPresets,
  gallery,
  settings,
  prefill,
  onClearPrefill,
  onGalleryUpdated,
  onLoraPresetsChanged,
  onOpenViewer,
  onToast,
}: EditPageProps) {
  const [sourceMode, setSourceMode] = useState<"upload" | "gallery">(
    gallery.length > 0 ? "gallery" : "upload"
  );
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState("");
  const [selectedGalleryId, setSelectedGalleryId] = useState("");
  const [dragging, setDragging] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState(settings.default_negative_prompt);
  const [workflow, setWorkflow] = useState(settings.default_workflow || workflows[0] || "");
  const [checkpoint, setCheckpoint] = useState(modelsInfo?.active_checkpoint || "");
  const [selectedLoras, setSelectedLoras] = useState<SelectedLora[]>([]);
  const [compatibility, setCompatibility] = useState<CompatibilityResult | null>(null);
  const [denoise, setDenoise] = useState(settings.default_denoise);
  const [steps, setSteps] = useState(settings.default_steps);
  const [cfg, setCfg] = useState(settings.default_cfg);

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState(
    "Choose a source image, describe your edit, and click Apply Edit."
  );
  const [statusKind, setStatusKind] = useState<"info" | "success" | "error">("info");
  const [resultUrl, setResultUrl] = useState("");
  const [resultFilename, setResultFilename] = useState("");
  const [resultItem, setResultItem] = useState<GalleryItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!checkpoint && modelsInfo?.active_checkpoint) setCheckpoint(modelsInfo.active_checkpoint);
  }, [modelsInfo?.active_checkpoint, checkpoint]);

  useEffect(() => {
    if (!workflow && workflows.length > 0) {
      setWorkflow(workflows.includes(settings.default_workflow) ? settings.default_workflow : workflows[0]);
    }
  }, [workflows, workflow, settings.default_workflow]);

  useEffect(() => {
    if (!checkpoint) return;
    const enabled = selectedLoras.filter((l) => l.enabled).map((l) => l.lora_name);
    let cancelled = false;
    api.checkCompatibility(checkpoint, enabled).then((res) => !cancelled && setCompatibility(res)).catch(() => {});
    return () => { cancelled = true; };
  }, [checkpoint, selectedLoras]);

  useEffect(() => {
    if (!prefill) return;
    if (prefill.sourceImage) {
      setSourceMode("gallery");
      setSelectedGalleryId(prefill.sourceImage.id);
    }
    if (prefill.checkpoint_name) setCheckpoint(prefill.checkpoint_name);

    const basePrompt =
      prefill.prompt !== undefined ? prefill.prompt : prefill.sourceImage?.prompt ?? prompt;

    let nextLoras: SelectedLora[] = [];
    if (prefill.loras && prefill.loras.length > 0) {
      nextLoras = prefill.loras;
    } else if (prefill.lora_name) {
      const opt = loraOptions.find((o) => o.lora_name === prefill.lora_name);
      nextLoras = [{
        lora_name: prefill.lora_name,
        strength_model: prefill.lora_strength ?? settings.default_lora_strength,
        strength_clip: prefill.lora_strength ?? settings.default_lora_strength,
        enabled: true,
        character_id: opt?.character_id ?? null,
        character_name: opt?.label ?? prefill.lora_name,
      }];
    }
    if (prefill.loras !== undefined || prefill.lora_name !== undefined) {
      setSelectedLoras(nextLoras);
    }

    let finalPrompt = basePrompt;
    for (const l of nextLoras.filter((x) => x.enabled)) {
      const match = loraOptions.find((o) => o.lora_name === l.lora_name);
      if (match?.trigger_word) finalPrompt = insertTriggerWord(finalPrompt, match.trigger_word);
    }
    setPrompt(finalPrompt);
    onClearPrefill();
  }, [prefill]);

  useEffect(() => {
    return () => { if (uploadedPreviewUrl) URL.revokeObjectURL(uploadedPreviewUrl); };
  }, [uploadedPreviewUrl]);

  function handlePickFile(file: File) {
    if (!/\.(png|jpe?g|webp)$/i.test(file.name)) {
      setStatusKind("error");
      setStatusMessage("Unsupported image format. Choose PNG, JPG, or WebP.");
      return;
    }
    if (uploadedPreviewUrl) URL.revokeObjectURL(uploadedPreviewUrl);
    setUploadedFile(file);
    setUploadedPreviewUrl(URL.createObjectURL(file));
    setSourceMode("upload");
    setStatusKind("info");
    setStatusMessage(`Loaded "${file.name}". Ready to edit.`);
  }

  const selectedGalleryItem = gallery.find((item) => item.id === selectedGalleryId) ?? null;
  const beforePreviewUrl =
    sourceMode === "upload" ? uploadedPreviewUrl : selectedGalleryItem ? apiUrl(selectedGalleryItem.image_url) : "";
  const isCompatBlocked = compatibility !== null && !compatibility.compatible;

  async function handleEdit() {
    if (!comfy.connected) {
      setStatusKind("error");
      setStatusMessage("ComfyUI is offline. Start ComfyUI in Settings and refresh.");
      return;
    }
    if (isCompatBlocked && compatibility) {
      setStatusKind("error");
      setStatusMessage(compatibility.errors.join(" "));
      return;
    }
    if (sourceMode === "upload" && !uploadedFile) {
      setStatusKind("error");
      setStatusMessage("Upload a source image first.");
      return;
    }
    if (sourceMode === "gallery" && !selectedGalleryItem) {
      setStatusKind("error");
      setStatusMessage("Select an image from the Gallery to edit.");
      return;
    }
    let finalPrompt = prompt.trim();
    if (!finalPrompt) {
      setStatusKind("error");
      setStatusMessage("Enter editing instructions.");
      return;
    }
    for (const l of selectedLoras.filter((x) => x.enabled)) {
      const opt = loraOptions.find((o) => o.lora_name === l.lora_name);
      if (opt?.trigger_word) finalPrompt = insertTriggerWord(finalPrompt, opt.trigger_word);
    }

    const formData = new FormData();
    formData.append("prompt", finalPrompt);
    formData.append("negative_prompt", negativePrompt.trim());
    formData.append("workflow_name", workflow || "localai_sd15_api");
    formData.append("checkpoint_name", checkpoint);
    formData.append("loras_json", JSON.stringify(selectedLoras));
    formData.append("denoise", String(denoise));
    formData.append("steps", String(steps));
    formData.append("cfg", String(cfg));
    formData.append("seed", "0");
    if (sourceMode === "upload" && uploadedFile) {
      formData.append("file", uploadedFile);
    } else if (selectedGalleryItem) {
      formData.append("source_gallery_id", selectedGalleryItem.id);
    }

    setBusy(true);
    setStatusKind("info");
    setStatusMessage("Uploading source image and starting ComfyUI edit...");
    try {
      const submitted = await api.submitEdit(formData);
      const result = await waitForGeneration(submitted.prompt_id, (attempt) => {
        setStatusMessage(`Applying image edit locally... (${Math.round(attempt * 1.5)}s elapsed)`);
      });
      setResultUrl(result.imageUrl);
      setResultFilename(result.filename);
      setResultItem(result.galleryItem);
      setStatusKind("success");
      setStatusMessage("Edit completed and saved to your Gallery.");
      onGalleryUpdated(result.galleryItem);
      onToast("Edited image saved to Gallery.", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Image editing failed.";
      setStatusKind("error");
      setStatusMessage(msg);
      onToast(msg, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Local Image-to-Image</span>
          <h2>Image Edit</h2>
          <p>Edit uploaded or Gallery images with active checkpoint switching and multiple compatible LoRAs.</p>
        </div>
      </div>

      <div className="notice-box" style={{ marginBottom: 18 }}>
        <Info size={16} color="#b49aff" style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          Runs real ComfyUI image-to-image (<code>LoadImage → VAEEncode → KSampler</code>) with sequential multi-LoRA chaining.
          Masked brush inpainting and ControlNet are not yet configured.
        </div>
      </div>

      <div className="studio-workspace">
        <div className="workspace-main-col">
          <section className="panel">
            <div className="panel-heading">
              <div><span className="step">Preview</span><h3>Before & After</h3></div>
              {resultItem && <span className="badge completed">Saved in Gallery</span>}
            </div>
            {beforePreviewUrl || resultUrl ? (
              <div className="compare-grid">
                <div className="compare-card">
                  <span className="eyebrow">Source</span>
                  {beforePreviewUrl ? <img src={beforePreviewUrl} alt="Source" /> : <div className="muted" style={{ padding: 40, textAlign: "center" }}>No source</div>}
                </div>
                <div className="compare-card">
                  <span className="eyebrow">Edited Output</span>
                  {busy ? (
                    <div style={{ minHeight: 240, display: "grid", placeItems: "center", color: "#b49aff" }}>
                      <RefreshCw size={28} className="spin" />
                    </div>
                  ) : resultUrl ? (
                    <img src={resultUrl} alt="Edited" style={{ cursor: "zoom-in" }} onClick={() => resultItem && onOpenViewer(resultItem)} />
                  ) : (
                    <div className="muted" style={{ padding: 40, textAlign: "center" }}>Result will appear here</div>
                  )}
                </div>
              </div>
            ) : (
              <div className="preview-empty" style={{ minHeight: 300 }}>
                <div className="preview-icon"><Wand2 size={28} /></div>
                <b>Select an image to edit</b>
                <p>Upload an image or choose one from your Gallery.</p>
              </div>
            )}

            {resultUrl && (
              <div className="image-actions">
                <button className="btn-primary btn-sm" onClick={() => downloadUrl(resultUrl, resultFilename || "localai-edit.png")}>
                  <Download size={14} /> Download
                </button>
                {resultItem && (
                  <button className="btn-secondary btn-sm" onClick={() => onOpenViewer(resultItem)}>
                    <ExternalLink size={14} /> Full viewer
                  </button>
                )}
              </div>
            )}

            <div className={`status-message ${statusKind === "error" ? "error" : statusKind === "success" ? "success" : ""}`}>
              {busy ? <RefreshCw size={15} className="spin" /> : statusKind === "error" ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
              <span>{statusMessage}</span>
            </div>
          </section>

          <section className="panel">
            <div className="panel-heading" style={{ marginBottom: 12 }}>
              <h3>Source Image</h3>
              <div style={{ display: "flex", gap: 6 }}>
                <button className={`btn-secondary btn-sm ${sourceMode === "upload" ? "active" : ""}`} onClick={() => setSourceMode("upload")}>Upload</button>
                <button className={`btn-secondary btn-sm ${sourceMode === "gallery" ? "active" : ""}`} onClick={() => setSourceMode("gallery")}>Gallery ({gallery.length})</button>
              </div>
            </div>
            {sourceMode === "upload" ? (
              <div
                className={`dropzone ${dragging ? "dragging" : ""}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files?.[0]; if (f) handlePickFile(f); }}
              >
                <UploadCloud size={26} color="#b49aff" style={{ margin: "0 auto" }} />
                <b>{uploadedFile ? uploadedFile.name : "Drop image or click to browse"}</b>
                <p>PNG, JPG, WebP · Max 20 MB</p>
                <input ref={fileInputRef} type="file" accept=".png,.jpg,.jpeg,.webp" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePickFile(f); e.target.value = ""; }} />
              </div>
            ) : gallery.length === 0 ? (
              <p className="muted">Gallery is empty. Generate an image or upload one.</p>
            ) : (
              <div className="gallery-pick-grid">
                {gallery.map((item) => (
                  <button key={item.id} type="button" className={`gallery-pick-btn ${selectedGalleryId === item.id ? "selected" : ""}`} onClick={() => { setSelectedGalleryId(item.id); if (!prompt.trim() && item.prompt) setPrompt(item.prompt); }}>
                    <img src={apiUrl(item.image_url)} alt={item.prompt} />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="workspace-settings-col">
          <div className="panel">
            <div className="panel-heading" style={{ marginBottom: 12 }}>
              <div><span className="step">Edit</span><h3>Controls</h3></div>
            </div>
            <label className="field-label">Editing Instructions</label>
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe the desired edited result..." />
            <label className="field-label">Negative Prompt</label>
            <textarea className="compact" value={negativePrompt} onChange={(e) => setNegativePrompt(e.target.value)} />

            <label className="field-label">Checkpoint</label>
            <select value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)}>
              {(modelsInfo?.checkpoint_details ?? []).map((c) => (
                <option key={c.filename} value={c.filename}>{c.filename} ({c.family_label})</option>
              ))}
            </select>

            <MultiLoraPanel
              options={loraOptions}
              selected={selectedLoras}
              compatibility={compatibility}
              presets={loraPresets}
              onChange={setSelectedLoras}
              onInsertTrigger={(w) => setPrompt((prev) => insertTriggerWord(prev, w))}
              onSavePreset={async (name, loras) => { await api.createLoraPreset(name, loras); await onLoraPresetsChanged(); }}
              onDeletePreset={async (id) => { await api.deleteLoraPreset(id); await onLoraPresetsChanged(); }}
            />

            {compatibility && compatibility.errors.length > 0 && (
              <div className="status-message error"><AlertTriangle size={14} /><span>{compatibility.errors.join(" ")}</span></div>
            )}

            <label className="field-label">
              <span>Denoise Strength</span>
              <span className="val">{denoise.toFixed(2)}</span>
            </label>
            <input type="range" min={0.1} max={1.0} step={0.05} value={denoise} onChange={(e) => setDenoise(parseFloat(e.target.value))} />

            <div className="controls-row">
              <div className="control">
                <label className="field-label">Steps</label>
                <input type="number" min={1} max={80} value={steps} onChange={(e) => setSteps(Number(e.target.value) || 20)} />
              </div>
              <div className="control">
                <label className="field-label">CFG</label>
                <input type="number" min={1} max={20} step={0.5} value={cfg} onChange={(e) => setCfg(Number(e.target.value) || 7)} />
              </div>
            </div>

            <button className="generate-btn" disabled={busy || !beforePreviewUrl || !prompt.trim() || !comfy.connected || isCompatBlocked} onClick={handleEdit}>
              {busy ? <RefreshCw size={17} className="spin" /> : <Wand2 size={17} />}
              {busy ? "Applying Edit..." : "Apply Edit"}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
