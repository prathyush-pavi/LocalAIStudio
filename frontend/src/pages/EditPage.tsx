import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Columns2,
  Download,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  SlidersHorizontal,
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
  onGoGallery: () => void;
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
  onGoGallery,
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
  const [compareMode, setCompareMode] = useState<"slider" | "side">("slider");
  const [splitPos, setSplitPos] = useState(50);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!checkpoint && modelsInfo?.active_checkpoint) setCheckpoint(modelsInfo.active_checkpoint);
  }, [modelsInfo?.active_checkpoint, checkpoint]);

  useEffect(() => {
    if (!workflow && workflows.length > 0) {
      setWorkflow(
        workflows.includes(settings.default_workflow) ? settings.default_workflow : workflows[0]
      );
    }
  }, [workflows, workflow, settings.default_workflow]);

  useEffect(() => {
    if (!checkpoint) return;
    const enabled = selectedLoras.filter((l) => l.enabled).map((l) => l.lora_name);
    let cancelled = false;
    api
      .checkCompatibility(checkpoint, enabled)
      .then((res) => !cancelled && setCompatibility(res))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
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
      nextLoras = [
        {
          lora_name: prefill.lora_name,
          strength_model: prefill.lora_strength ?? settings.default_lora_strength,
          strength_clip: prefill.lora_strength ?? settings.default_lora_strength,
          enabled: true,
          character_id: opt?.character_id ?? null,
          character_name: opt?.label ?? prefill.lora_name,
        },
      ];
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
    return () => {
      if (uploadedPreviewUrl) URL.revokeObjectURL(uploadedPreviewUrl);
    };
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
    setResultUrl("");
    setStatusKind("info");
    setStatusMessage(`Loaded "${file.name}". Ready to edit.`);
  }

  const selectedGalleryItem = gallery.find((item) => item.id === selectedGalleryId) ?? null;
  const beforePreviewUrl =
    sourceMode === "upload"
      ? uploadedPreviewUrl
      : selectedGalleryItem
      ? apiUrl(selectedGalleryItem.image_url)
      : "";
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
          <h2>Image Editor</h2>
          <p>Transform uploaded or Gallery images with checkpoint switching, LoRA stacking, and before/after comparison.</p>
        </div>
        <button className="btn-secondary btn-sm" onClick={onGoGallery}>
          <ArrowLeft size={14} /> Back to Gallery
        </button>
      </div>

      <div className="generate-shell">
        {/* Left: Editing Controls */}
        <aside className="generate-controls-col">
          <div className="panel" style={{ marginBottom: 0 }}>
            <div className="panel-heading" style={{ marginBottom: 10 }}>
              <div>
                <span className="step">Source</span>
                <h3>Input Image</h3>
              </div>
            </div>

            <div className="chip-row" style={{ marginBottom: 10 }}>
              <button
                type="button"
                className={`chip ${sourceMode === "upload" ? "active" : ""}`}
                onClick={() => setSourceMode("upload")}
              >
                Upload File
              </button>
              <button
                type="button"
                className={`chip ${sourceMode === "gallery" ? "active" : ""}`}
                onClick={() => setSourceMode("gallery")}
              >
                From Gallery ({gallery.length})
              </button>
            </div>

            {sourceMode === "upload" ? (
              <div
                className={`dropzone ${dragging ? "dragging" : ""}`}
                style={{ padding: "18px 14px" }}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handlePickFile(f);
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePickFile(f);
                  }}
                />
                <UploadCloud size={24} color="var(--accent-violet)" />
                <p style={{ margin: "6px 0 0", fontSize: 12.5 }}>
                  {uploadedFile ? uploadedFile.name : "Drop PNG/JPG/WebP or click to browse"}
                </p>
              </div>
            ) : gallery.length === 0 ? (
              <p className="muted">No images in Gallery yet. Switch to Upload File.</p>
            ) : (
              <div className="gallery-pick-grid">
                {gallery.slice(0, 24).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`gallery-pick-btn ${selectedGalleryId === item.id ? "active" : ""}`}
                    onClick={() => {
                      setSelectedGalleryId(item.id);
                      if (!prompt.trim() && item.prompt) setPrompt(item.prompt);
                    }}
                    title={item.prompt}
                  >
                    <img src={apiUrl(item.image_url)} alt={item.prompt} />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="panel" style={{ marginBottom: 0 }}>
            <label className="field-label" style={{ marginTop: 0 }}>Edit Instructions</label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe the changes, style, lighting, or scene transformation..."
            />

            <label className="field-label">Negative Prompt</label>
            <textarea
              className="compact"
              value={negativePrompt}
              onChange={(e) => setNegativePrompt(e.target.value)}
            />

            <label className="field-label">Checkpoint</label>
            <select value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)}>
              {(modelsInfo?.checkpoint_details ?? []).map((c) => (
                <option key={c.filename} value={c.filename}>
                  {c.filename} ({c.family_label})
                </option>
              ))}
            </select>

            <MultiLoraPanel
              options={loraOptions}
              selected={selectedLoras}
              compatibility={compatibility}
              presets={loraPresets}
              onChange={setSelectedLoras}
              onInsertTrigger={(w) => setPrompt((p) => insertTriggerWord(p, w))}
              onSavePreset={async (n, l) => {
                await api.createLoraPreset(n, l);
                await onLoraPresetsChanged();
              }}
              onDeletePreset={async (id) => {
                await api.deleteLoraPreset(id);
                await onLoraPresetsChanged();
              }}
            />

            {compatibility && compatibility.errors.length > 0 && (
              <div className="status-message error" style={{ marginTop: 10 }}>
                <AlertTriangle size={15} />
                <span>{compatibility.errors.join(" ")}</span>
              </div>
            )}

            <label className="field-label">
              <span>Denoise Strength</span>
              <span className="val">{denoise.toFixed(2)}</span>
            </label>
            <input
              type="range"
              min={0.15}
              max={0.95}
              step={0.05}
              value={denoise}
              onChange={(e) => setDenoise(parseFloat(e.target.value))}
            />
            <div className="slider-meta">
              <span>Subtle (0.15)</span>
              <span>Reimagine (0.95)</span>
            </div>

            <div className="controls-row" style={{ marginTop: 8 }}>
              <div className="control">
                <label className="field-label">Steps</label>
                <input
                  type="number"
                  min={1}
                  max={80}
                  value={steps}
                  onChange={(e) => setSteps(Number(e.target.value) || 24)}
                />
              </div>
              <div className="control">
                <label className="field-label">CFG</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  step={0.5}
                  value={cfg}
                  onChange={(e) => setCfg(Number(e.target.value) || 7)}
                />
              </div>
            </div>

            <button
              className="generate-btn"
              style={{ width: "100%", marginTop: 16 }}
              disabled={busy || !beforePreviewUrl || !prompt.trim() || !comfy.connected || isCompatBlocked}
              onClick={handleEdit}
            >
              {busy ? <RefreshCw size={17} className="spin" /> : <Wand2 size={17} />}
              {busy ? "Applying Edit..." : "Apply Edit"}
            </button>
          </div>
        </aside>

        {/* Centre: Dominant Canvas & Before/After Comparison */}
        <section className="generate-canvas-col">
          <div className="panel" style={{ marginBottom: 0 }}>
            <div className="panel-heading">
              <div>
                <span className="step">Canvas</span>
                <h3>{resultUrl ? "Before & After Comparison" : "Source Preview"}</h3>
              </div>

              {beforePreviewUrl && resultUrl && (
                <div className="chip-row">
                  <button
                    type="button"
                    className={`chip ${compareMode === "slider" ? "active" : ""}`}
                    onClick={() => setCompareMode("slider")}
                  >
                    <SlidersHorizontal size={12} style={{ marginRight: 4, verticalAlign: "-1px" }} />
                    Slider
                  </button>
                  <button
                    type="button"
                    className={`chip ${compareMode === "side" ? "active" : ""}`}
                    onClick={() => setCompareMode("side")}
                  >
                    <Columns2 size={12} style={{ marginRight: 4, verticalAlign: "-1px" }} />
                    Side-by-Side
                  </button>
                </div>
              )}
            </div>

            {!beforePreviewUrl && !resultUrl ? (
              <div className="preview-empty" style={{ minHeight: 440 }}>
                <div className="preview-icon">
                  <ImageIcon size={28} />
                </div>
                <b>Select or upload an image to edit</b>
                <p>Choose an artwork from your Gallery or drop an image on the left to start editing.</p>
              </div>
            ) : beforePreviewUrl && resultUrl ? (
              compareMode === "slider" ? (
                <div>
                  <div className="compare-slider-wrap">
                    <img src={resultUrl} alt="Edited result" />
                    <div
                      className="compare-slider-overlay"
                      style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
                    >
                      <img src={beforePreviewUrl} alt="Original source" />
                    </div>
                    <div className="compare-slider-divider" style={{ left: `${splitPos}%` }} />
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={splitPos}
                      onChange={(e) => setSplitPos(Number(e.target.value))}
                      aria-label="Before and after split position"
                    />
                    <div className="slider-meta">
                      <span>Original</span>
                      <span>Edited</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="compare-grid">
                  <div className="compare-card">
                    <span className="eyebrow">Before</span>
                    <img src={beforePreviewUrl} alt="Original source" />
                  </div>
                  <div className="compare-card">
                    <span className="eyebrow">After</span>
                    <img
                      src={resultUrl}
                      alt="Edited result"
                      style={{ cursor: "zoom-in" }}
                      onClick={() => resultItem && onOpenViewer(resultItem)}
                    />
                  </div>
                </div>
              )
            ) : (
              <div className="canvas-stage">
                <img
                  className="canvas-artwork"
                  src={resultUrl || beforePreviewUrl}
                  alt={resultUrl ? "Edited result" : "Source preview"}
                />
              </div>
            )}

            {resultUrl && (
              <div className="image-actions" style={{ marginTop: 14 }}>
                <button
                  className="btn-primary btn-sm"
                  onClick={() => downloadUrl(resultUrl, resultFilename || "localai-edit.png")}
                >
                  <Download size={14} /> Download Edited Image
                </button>
                {resultItem && (
                  <button
                    className="btn-secondary btn-sm"
                    onClick={() => onOpenViewer(resultItem)}
                  >
                    <ExternalLink size={14} /> Open in Viewer
                  </button>
                )}
              </div>
            )}

            <div
              className={`status-message ${
                statusKind === "error" ? "error" : statusKind === "success" ? "success" : ""
              }`}
            >
              {busy ? (
                <RefreshCw size={15} className="spin" />
              ) : statusKind === "error" ? (
                <AlertCircle size={15} />
              ) : (
                <CheckCircle2 size={15} />
              )}
              <span>{statusMessage}</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
