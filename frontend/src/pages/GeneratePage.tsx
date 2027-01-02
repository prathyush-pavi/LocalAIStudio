import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Heart,
  ImagePlus,
  Maximize2,
  Minimize2,
  RefreshCw,
  Repeat2,
  Shuffle,
  Sparkles,
  Square,
  Wand2,
  X,
} from "lucide-react";
import {
  api,
  apiUrl,
  downloadUrl,
  insertTriggerWord,
  waitForGeneration,
} from "../api";
import { MultiLoraPanel } from "../components/MultiLoraPanel";
import { useFavorites } from "../preferences";
import type {
  ComfyStatus,
  CompatibilityResult,
  GalleryItem,
  GenerationPrefill,
  GenerationPreset,
  LoraOption,
  LoraPreset,
  ModelDetail,
  ModelsInfo,
  SelectedLora,
  StudioSettings,
} from "../types";

type BatchEntry = {
  imageUrl: string;
  filename: string;
  galleryItem: GalleryItem | null;
};

type GeneratePageProps = {
  comfy: ComfyStatus;
  workflows: string[];
  modelsInfo: ModelsInfo | null;
  loraOptions: LoraOption[];
  loraPresets: LoraPreset[];
  generationPresets: GenerationPreset[];
  settings: StudioSettings;
  prefill: GenerationPrefill | null;
  onClearPrefill: () => void;
  onGalleryUpdated: (item?: GalleryItem | null) => void;
  onLoraPresetsChanged: () => Promise<void>;
  onOpenViewer: (item: GalleryItem) => void;
  onEditImage: (item: GalleryItem) => void;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

export function GeneratePage({
  comfy,
  workflows,
  modelsInfo,
  loraOptions,
  loraPresets,
  generationPresets,
  settings,
  prefill,
  onClearPrefill,
  onGalleryUpdated,
  onLoraPresetsChanged,
  onOpenViewer,
  onEditImage,
  onToast,
}: GeneratePageProps) {
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState(settings.default_negative_prompt);
  const [workflow, setWorkflow] = useState(settings.default_workflow || workflows[0] || "");
  const [checkpoint, setCheckpoint] = useState(modelsInfo?.active_checkpoint || "");
  const [selectedLoras, setSelectedLoras] = useState<SelectedLora[]>([]);
  const [compatibility, setCompatibility] = useState<CompatibilityResult | null>(null);

  const [width, setWidth] = useState(settings.default_width);
  const [height, setHeight] = useState(settings.default_height);
  const [steps, setSteps] = useState(settings.default_steps);
  const [cfg, setCfg] = useState(settings.default_cfg);
  const [samplerName, setSamplerName] = useState("dpmpp_2m");
  const [scheduler, setScheduler] = useState("karras");
  const [batchSize, setBatchSize] = useState(1);
  const [seed, setSeed] = useState<string>("");
  const [highresRefine, setHighresRefine] = useState(false);
  const [refineScale, setRefineScale] = useState(1.5);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [variationSource, setVariationSource] = useState<GalleryItem | null>(null);
  const [variationDenoise, setVariationDenoise] = useState(0.6);

  const [busy, setBusy] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const abortRef = useRef(false);
  const [statusMessage, setStatusMessage] = useState(
    "Select a checkpoint, add optional LoRAs, enter a prompt, and generate."
  );
  const [statusKind, setStatusKind] = useState<"info" | "success" | "error">("info");

  const [batchEntries, setBatchEntries] = useState<BatchEntry[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [recentPrompts, setRecentPrompts] = useState<string[]>([]);

  const { isFavorite, toggleFavorite } = useFavorites("images");

  const activeEntry = batchEntries[activeIdx] ?? null;
  const currentImageUrl = activeEntry?.imageUrl || "";
  const currentFilename = activeEntry?.filename || "";
  const currentGalleryItem = activeEntry?.galleryItem || null;

  const activeCkptDetail: ModelDetail | null = useMemo(() => {
    const list = modelsInfo?.checkpoint_details ?? [];
    return list.find((c) => c.filename === checkpoint) ?? list[0] ?? null;
  }, [modelsInfo, checkpoint]);

  useEffect(() => {
    if (!checkpoint && modelsInfo?.active_checkpoint) {
      setCheckpoint(modelsInfo.active_checkpoint);
    }
  }, [modelsInfo?.active_checkpoint, checkpoint]);

  useEffect(() => {
    if (!workflow && workflows.length > 0) {
      setWorkflow(
        workflows.includes(settings.default_workflow)
          ? settings.default_workflow
          : workflows[0]
      );
    }
  }, [workflows, workflow, settings.default_workflow]);

  useEffect(() => {
    if (!checkpoint) return;
    const enabledNames = selectedLoras.filter((l) => l.enabled).map((l) => l.lora_name);
    let cancelled = false;
    api
      .checkCompatibility(checkpoint, enabledNames)
      .then((res) => {
        if (!cancelled) setCompatibility(res);
      })
      .catch(() => {
        if (!cancelled) setCompatibility(null);
      });
    return () => {
      cancelled = true;
    };
  }, [checkpoint, selectedLoras]);

  useEffect(() => {
    if (!prefill) return;

    if (prefill.checkpoint_name) {
      setCheckpoint(prefill.checkpoint_name);
    }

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

    let nextPrompt = prefill.prompt ?? prompt;
    for (const l of nextLoras.filter((x) => x.enabled)) {
      const match = loraOptions.find((o) => o.lora_name === l.lora_name);
      if (match?.trigger_word) {
        nextPrompt = insertTriggerWord(nextPrompt, match.trigger_word);
      }
    }
    setPrompt(nextPrompt);

    if (prefill.negative_prompt !== undefined) setNegativePrompt(prefill.negative_prompt);
    if (prefill.width) setWidth(prefill.width);
    if (prefill.height) setHeight(prefill.height);
    if (prefill.steps) setSteps(prefill.steps);
    if (prefill.cfg) setCfg(prefill.cfg);
    if (prefill.sampler_name) setSamplerName(prefill.sampler_name);
    if (prefill.scheduler) setScheduler(prefill.scheduler);
    if (prefill.seed !== undefined) setSeed(prefill.seed ? String(prefill.seed) : "");

    setVariationSource(prefill.variationSource ?? null);
    if (prefill.variationSource) {
      setBatchEntries([
        {
          imageUrl: apiUrl(prefill.variationSource.image_url),
          filename:
            prefill.variationSource.original_filename || prefill.variationSource.filename,
          galleryItem: prefill.variationSource,
        },
      ]);
      setActiveIdx(0);
      setStatusMessage("Variation source loaded. Adjust settings and click Generate.");
      setStatusKind("info");
    }
    onClearPrefill();
  }, [prefill]);

  function handleInsertTrigger(triggerWord: string) {
    setPrompt((prev) => insertTriggerWord(prev, triggerWord));
  }

  function applyPreset(preset: GenerationPreset) {
    setSteps(preset.steps);
    setCfg(preset.cfg);
    setSamplerName(preset.sampler_name);
    setScheduler(preset.scheduler);
    if (preset.negative_prompt) setNegativePrompt(preset.negative_prompt);
    setPrompt((prev) => {
      const trimmed = prev.trim();
      if (trimmed.toLowerCase().includes(preset.prompt_suffix.toLowerCase().slice(0, 18))) {
        return prev;
      }
      return trimmed ? `${trimmed}, ${preset.prompt_suffix}` : preset.prompt_suffix;
    });
    if (preset.aspect && activeCkptDetail?.recommended?.resolutions) {
      const res = activeCkptDetail.recommended.resolutions.find((r) => r.kind === preset.aspect);
      if (res) {
        setWidth(res.width);
        setHeight(res.height);
        setHighresRefine(Boolean(res.refine));
        if (res.refine_scale) setRefineScale(res.refine_scale);
      }
    }
    onToast(`Applied "${preset.label}" style preset.`, "info");
  }

  async function handleSaveLoraPreset(name: string, loras: SelectedLora[]) {
    await api.createLoraPreset(name, loras);
    await onLoraPresetsChanged();
    onToast(`Saved LoRA combo "${name}".`, "success");
  }

  async function handleDeleteLoraPreset(id: string) {
    await api.deleteLoraPreset(id);
    await onLoraPresetsChanged();
  }

  async function handleCancel() {
    abortRef.current = true;
    try {
      await api.cancelGeneration();
      setStatusKind("info");
      setStatusMessage("Cancellation requested.");
    } catch {
      // ignore
    }
  }

  async function handleGenerate() {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setStatusKind("error");
      setStatusMessage("Enter a positive prompt before generating.");
      return;
    }
    if (!comfy.connected) {
      setStatusKind("error");
      setStatusMessage("ComfyUI is offline. Start ComfyUI in Settings and refresh.");
      return;
    }
    if (compatibility && !compatibility.compatible) {
      setStatusKind("error");
      setStatusMessage(compatibility.errors.join(" "));
      return;
    }

    let finalPrompt = trimmedPrompt;
    const enabledLoras = selectedLoras.filter((l) => l.enabled);
    for (const l of enabledLoras) {
      const opt = loraOptions.find((o) => o.lora_name === l.lora_name);
      if (opt?.trigger_word) {
        finalPrompt = insertTriggerWord(finalPrompt, opt.trigger_word);
      }
    }
    if (finalPrompt !== prompt) setPrompt(finalPrompt);

    const parsedSeed = seed.trim() ? parseInt(seed.trim(), 10) : 0;

    abortRef.current = false;
    setBusy(true);
    setElapsedSec(0);
    setStatusKind("info");
    setStatusMessage(variationSource ? "Creating variation..." : "Submitting to ComfyUI...");

    try {
      let promptId: string;

      if (variationSource) {
        const formData = new FormData();
        formData.append("prompt", finalPrompt);
        formData.append("negative_prompt", negativePrompt.trim());
        formData.append("workflow_name", workflow);
        formData.append("checkpoint_name", checkpoint);
        formData.append("loras_json", JSON.stringify(selectedLoras));
        formData.append("denoise", String(variationDenoise));
        formData.append("steps", String(steps));
        formData.append("cfg", String(cfg));
        formData.append("sampler_name", samplerName);
        formData.append("scheduler", scheduler);
        formData.append(
          "seed",
          String(Number.isFinite(parsedSeed) && parsedSeed > 0 ? parsedSeed : 0)
        );
        formData.append("source_gallery_id", variationSource.id);
        const submitted = await api.submitEdit(formData);
        promptId = submitted.prompt_id;
      } else {
        const submitted = await api.submitGenerate({
          workflow_name: workflow,
          prompt: finalPrompt,
          negative_prompt: negativePrompt.trim(),
          checkpoint_name: checkpoint || null,
          loras: selectedLoras,
          width,
          height,
          steps,
          cfg,
          sampler_name: samplerName,
          scheduler,
          batch_size: batchSize,
          seed: Number.isFinite(parsedSeed) && parsedSeed > 0 ? parsedSeed : null,
          highres_refine: highresRefine,
          refine_scale: refineScale,
        });
        promptId = submitted.prompt_id;
      }

      const result = await waitForGeneration(
        promptId,
        (attempt) => {
          const sec = Math.round(attempt * 1.5);
          setElapsedSec(sec);
          setStatusMessage(`Generating locally... (${sec}s elapsed)`);
        },
        () => abortRef.current
      );

      const newEntries: BatchEntry[] =
        result.images && result.images.length > 0
          ? result.images.map((img, i) => ({
              imageUrl: img.image_url,
              filename: img.filename,
              galleryItem: i === 0 ? result.galleryItem : null,
            }))
          : [
              {
                imageUrl: result.imageUrl,
                filename: result.filename,
                galleryItem: result.galleryItem,
              },
            ];

      setBatchEntries(newEntries);
      setActiveIdx(0);
      setZoomed(false);
      setRecentPrompts((prev) =>
        [finalPrompt, ...prev.filter((p) => p !== finalPrompt)].slice(0, 6)
      );
      setStatusKind("success");
      setStatusMessage("Image generated and saved to Gallery.");
      onGalleryUpdated(result.galleryItem);
      onToast("Image saved to Gallery.", "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Image generation failed.";
      setStatusKind(msg.includes("cancelled") ? "info" : "error");
      setStatusMessage(msg);
      if (!msg.includes("cancelled")) onToast(msg, "error");
    } finally {
      setBusy(false);
    }
  }

  const resolutions = activeCkptDetail?.recommended?.resolutions ?? [
    { label: "Square 512×512", width: 512, height: 512, kind: "square" },
    { label: "Portrait 512×768", width: 512, height: 768, kind: "portrait" },
    { label: "Landscape 768×512", width: 768, height: 512, kind: "landscape" },
  ];

  const isCompatBlocked = compatibility !== null && !compatibility.compatible;

  return (
    <div className="generate-shell">
      {/* Left: Generation Controls */}
      <aside className="generate-controls-col">
        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-heading" style={{ marginBottom: 10 }}>
            <div>
              <span className="step">Prompts</span>
              <h3>Creative Direction</h3>
            </div>
            <span className="subtle">{activeCkptDetail?.family_label || "SD 1.5"}</span>
          </div>

          {generationPresets.length > 0 && (
            <div className="chip-row" style={{ marginBottom: 10 }}>
              {generationPresets.map((p) => (
                <button key={p.id} type="button" className="chip" onClick={() => applyPreset(p)}>
                  {p.label}
                </button>
              ))}
            </div>
          )}

          <label className="field-label" htmlFor="gen-prompt">Positive Prompt</label>
          <textarea
            id="gen-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe subject, lighting, mood, composition, camera..."
          />

          <label className="field-label" htmlFor="gen-neg-prompt">Negative Prompt</label>
          <textarea
            id="gen-neg-prompt"
            className="compact"
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
          />

          {recentPrompts.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <span className="eyebrow">Recent Session Prompts</span>
              {recentPrompts.slice(0, 3).map((item, i) => (
                <button key={i} className="history-item" onClick={() => setPrompt(item)}>
                  {item}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="panel" style={{ marginBottom: 0 }}>
          <label className="field-label" htmlFor="gen-ckpt" style={{ marginTop: 0 }}>
            <span>Checkpoint</span>
            <span className="val">{activeCkptDetail?.family_label || "—"}</span>
          </label>
          <select
            id="gen-ckpt"
            value={checkpoint}
            onChange={(e) => {
              const next = e.target.value;
              setCheckpoint(next);
              api.setActiveCheckpoint(next).catch(() => {});
            }}
          >
            {(modelsInfo?.checkpoint_details ?? []).map((c) => (
              <option key={c.filename} value={c.filename}>
                {c.filename} ({c.family_label})
              </option>
            ))}
          </select>
          {activeCkptDetail?.recommended?.vram_note && (
            <div className="prompt-hint">{activeCkptDetail.recommended.vram_note}</div>
          )}

          <MultiLoraPanel
            options={loraOptions}
            selected={selectedLoras}
            compatibility={compatibility}
            presets={loraPresets}
            onChange={setSelectedLoras}
            onInsertTrigger={handleInsertTrigger}
            onSavePreset={handleSaveLoraPreset}
            onDeletePreset={handleDeleteLoraPreset}
          />

          {compatibility && compatibility.errors.length > 0 && (
            <div className="status-message error" style={{ marginTop: 10 }}>
              <AlertTriangle size={15} />
              <span>{compatibility.errors.join(" ")}</span>
            </div>
          )}

          {compatibility && compatibility.warnings.length > 0 && compatibility.compatible && (
            <div className="notice-box" style={{ marginTop: 10, padding: "8px 10px", fontSize: 11 }}>
              <AlertTriangle size={14} color="var(--accent-amber)" style={{ flexShrink: 0 }} />
              <span>{compatibility.warnings.join(" ")}</span>
            </div>
          )}

          {variationSource ? (
            <>
              <label className="field-label">
                <span>Variation Strength (Denoise)</span>
                <span className="val">{variationDenoise.toFixed(2)}</span>
              </label>
              <input
                type="range"
                min={0.15}
                max={0.95}
                step={0.05}
                value={variationDenoise}
                onChange={(e) => setVariationDenoise(parseFloat(e.target.value))}
              />
            </>
          ) : (
            <>
              <label className="field-label">
                <span>Aspect Ratio & Dimensions</span>
                <span className="val">{width} × {height}</span>
              </label>
              <div className="chip-row">
                {resolutions.map((r) => (
                  <button
                    key={r.label}
                    type="button"
                    className={`chip ${width === r.width && height === r.height ? "active" : ""}`}
                    onClick={() => {
                      setWidth(r.width);
                      setHeight(r.height);
                      setHighresRefine(Boolean(r.refine));
                      if (resRefineScale(r.refine_scale)) setRefineScale(r.refine_scale!);
                    }}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <div className="controls-row" style={{ marginTop: 8 }}>
                <input
                  type="number"
                  min={256}
                  max={1536}
                  step={64}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value) || 512)}
                />
                <input
                  type="number"
                  min={256}
                  max={1536}
                  step={64}
                  value={height}
                  onChange={(e) => setHeight(Number(e.target.value) || 512)}
                />
              </div>
            </>
          )}

          <div style={{ marginTop: 12, borderTop: "1px solid var(--border-glass)", paddingTop: 6 }}>
            <button
              type="button"
              className="collapsible-header"
              onClick={() => setAdvancedOpen((o) => !o)}
              aria-expanded={advancedOpen}
            >
              <span>Advanced Settings</span>
              {advancedOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {advancedOpen && (
              <div style={{ paddingTop: 4 }}>
                <div className="controls-row-3">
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
                  <div className="control">
                    <label className="field-label">Batch</label>
                    <select
                      value={batchSize}
                      onChange={(e) => setBatchSize(Number(e.target.value) || 1)}
                    >
                      {[1, 2, 3, 4].map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="controls-row">
                  <div className="control">
                    <label className="field-label">Sampler</label>
                    <select value={samplerName} onChange={(e) => setSamplerName(e.target.value)}>
                      {(modelsInfo?.samplers?.length
                        ? modelsInfo.samplers
                        : ["dpmpp_2m", "euler", "euler_ancestral"]
                      ).map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div className="control">
                    <label className="field-label">Scheduler</label>
                    <select value={scheduler} onChange={(e) => setScheduler(e.target.value)}>
                      {(modelsInfo?.schedulers?.length
                        ? modelsInfo.schedulers
                        : ["karras", "normal", "simple"]
                      ).map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="field-label">Seed (optional)</label>
                <div className="inline-input-btn">
                  <input
                    type="text"
                    value={seed}
                    onChange={(e) => setSeed(e.target.value.replace(/[^\d]/g, ""))}
                    placeholder="Random"
                  />
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => setSeed("")}
                    title="Random seed"
                  >
                    <Shuffle size={14} />
                  </button>
                </div>

                {!variationSource && (
                  <label className="checkbox-row" style={{ marginTop: 10 }}>
                    <input
                      type="checkbox"
                      checked={highresRefine}
                      onChange={(e) => setHighresRefine(e.target.checked)}
                    />
                    <span>
                      2-Pass High-Res Refine ({refineScale.toFixed(2)}× upscale)
                    </span>
                  </label>
                )}

                {workflows.length > 1 && (
                  <>
                    <label className="field-label">Workflow</label>
                    <select value={workflow} onChange={(e) => setWorkflow(e.target.value)}>
                      {workflows.map((w) => (
                        <option key={w} value={w}>{w}</option>
                      ))}
                    </select>
                  </>
                )}
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button
              className="generate-btn"
              style={{ flex: 1 }}
              disabled={busy || !prompt.trim() || !checkpoint || !comfy.connected || isCompatBlocked}
              onClick={handleGenerate}
            >
              {busy ? <RefreshCw size={17} className="spin" /> : <Sparkles size={17} />}
              {busy
                ? `Generating (${elapsedSec}s)...`
                : variationSource
                ? "Generate Variation"
                : "Generate Image"}
            </button>
            {busy && (
              <button className="btn-danger" onClick={handleCancel} title="Cancel generation">
                <Square size={15} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Centre: Main Image Workspace */}
      <section className="generate-canvas-col">
        {variationSource && (
          <div className="source-banner">
            <img src={apiUrl(variationSource.image_url)} alt="Variation source" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ fontSize: 12.5, display: "block" }}>
                Generating variation from Gallery image
              </b>
              <small className="muted">
                Uses image-to-image with denoise {variationDenoise.toFixed(2)}.
              </small>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => setVariationSource(null)}>
              <X size={13} /> Clear
            </button>
          </div>
        )}

        <div className="panel" style={{ marginBottom: 0 }}>
          <div className="panel-heading">
            <div>
              <span className="step">Canvas</span>
              <h3>Artwork Preview</h3>
            </div>
            {currentGalleryItem && <span className="badge completed">Saved to Gallery</span>}
          </div>

          {currentImageUrl ? (
            <>
              <div className={`canvas-stage ${zoomed ? "zoomed" : ""}`}>
                <img
                  className="canvas-artwork"
                  src={currentImageUrl}
                  alt="Generated artwork"
                  onClick={() => setZoomed((z) => !z)}
                  title={zoomed ? "Click to fit to screen" : "Click to zoom"}
                />
              </div>

              <div className="canvas-toolbar">
                <div className="image-actions">
                  <button
                    className="btn-primary btn-sm"
                    onClick={() =>
                      downloadUrl(currentImageUrl, currentFilename || "localai-image.png")
                    }
                  >
                    <Download size={14} /> Download
                  </button>
                  <button
                    className="btn-secondary btn-sm"
                    onClick={() => setZoomed((z) => !z)}
                  >
                    {zoomed ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                    {zoomed ? "Fit" : "Zoom"}
                  </button>
                  {currentGalleryItem && (
                    <>
                      <button
                        className="btn-secondary btn-sm"
                        onClick={() => toggleFavorite(currentGalleryItem.id)}
                      >
                        <Heart
                          size={14}
                          fill={isFavorite(currentGalleryItem.id) ? "var(--accent-pink)" : "none"}
                          color={isFavorite(currentGalleryItem.id) ? "var(--accent-pink)" : "currentColor"}
                        />
                        {isFavorite(currentGalleryItem.id) ? "Favourited" : "Favourite"}
                      </button>
                      <button
                        className="btn-secondary btn-sm"
                        onClick={() => onEditImage(currentGalleryItem)}
                      >
                        <Wand2 size={14} /> Edit
                      </button>
                      <button
                        className="btn-secondary btn-sm"
                        onClick={() => setVariationSource(currentGalleryItem)}
                      >
                        <Repeat2 size={14} /> Variation
                      </button>
                      <button
                        className="btn-secondary btn-sm"
                        onClick={() => onOpenViewer(currentGalleryItem)}
                      >
                        <ExternalLink size={14} /> Details
                      </button>
                    </>
                  )}
                </div>
              </div>

              {batchEntries.length > 1 && (
                <div style={{ marginTop: 14 }}>
                  <span className="eyebrow">Current Batch ({batchEntries.length})</span>
                  <div className="batch-strip" style={{ marginTop: 6 }}>
                    {batchEntries.map((entry, idx) => (
                      <button
                        key={entry.filename + idx}
                        className={`batch-thumb ${idx === activeIdx ? "active" : ""}`}
                        onClick={() => {
                          setActiveIdx(idx);
                          setZoomed(false);
                        }}
                        title={`Batch image ${idx + 1}`}
                      >
                        <img src={entry.imageUrl} alt={`Batch ${idx + 1}`} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="preview-empty" style={{ minHeight: 440 }}>
              <div className="preview-icon">
                {busy ? <RefreshCw size={28} className="spin" /> : <ImagePlus size={28} />}
              </div>
              <b>{busy ? `Rendering locally (${elapsedSec}s)...` : "Your canvas is ready"}</b>
              <p>
                {busy
                  ? "ComfyUI is generating your artwork. You can cancel anytime without losing your prompt."
                  : "Pick a checkpoint, optionally stack LoRAs, describe your scene, and click Generate Image."}
              </p>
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
  );
}

function resRefineScale(val: number | undefined): val is number {
  return typeof val === "number" && Number.isFinite(val);
}
