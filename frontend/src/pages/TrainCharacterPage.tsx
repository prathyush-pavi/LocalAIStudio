import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GraduationCap,
  RefreshCw,
  Shuffle,
  UploadCloud,
  Users,
  X,
} from "lucide-react";
import { api, formatDate } from "../api";
import type { DatasetSummary, TrainingJob } from "../types";

type TrainCharacterPageProps = {
  trainingEnv: { available: boolean; message: string };
  jobs: TrainingJob[];
  datasets: DatasetSummary[];
  initialDataset: DatasetSummary | null;
  onClearInitialDataset: () => void;
  onRefreshAll: () => Promise<void>;
  onOpenCharacters: () => void;
  onOpenDatasets: () => void;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

type LocalFile = {
  file: File;
  previewUrl: string;
};

const QUALITY_PRESETS = [
  { label: "Quick", epochs: 5, repeats: 8, dim: 16, alpha: 16 },
  { label: "Balanced", epochs: 10, repeats: 10, dim: 16, alpha: 16 },
  { label: "High Detail", epochs: 12, repeats: 12, dim: 32, alpha: 16 },
];

const STAGES: { key: string; label: string }[] = [
  { key: "preparing_dataset", label: "Preparing dataset" },
  { key: "training", label: "Training" },
  { key: "saving_lora", label: "Saving LoRA" },
  { key: "completed", label: "Completed" },
];

function makeTriggerWord(name: string): string {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 14);
  const rand = Math.floor(100 + Math.random() * 900);
  return `${clean || "mychar"}_${rand}`;
}

export function TrainCharacterPage({
  trainingEnv,
  jobs,
  datasets,
  initialDataset,
  onClearInitialDataset,
  onRefreshAll,
  onOpenCharacters,
  onOpenDatasets,
  onToast,
}: TrainCharacterPageProps) {
  const [sourceMode, setSourceMode] = useState<"upload" | "dataset">(
    initialDataset ? "dataset" : "upload"
  );
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>(initialDataset?.id ?? "");
  const [characterName, setCharacterName] = useState(initialDataset?.name ?? "");
  const [triggerWord, setTriggerWord] = useState(
    () => initialDataset?.trigger_word || makeTriggerWord("char")
  );
  const [epochs, setEpochs] = useState(5);
  const [repeats, setRepeats] = useState(initialDataset?.repeats ?? 10);
  const [networkDim, setNetworkDim] = useState(16);
  const [networkAlpha, setNetworkAlpha] = useState(16);
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [dragging, setDragging] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitPhase, setSubmitPhase] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const [trackedJobId, setTrackedJobId] = useState<string | null>(null);
  const [trackedJob, setTrackedJob] = useState<TrainingJob | null>(null);
  const [logText, setLogText] = useState("");
  const [showLog, setShowLog] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  // Hydrate when sent directly from Dataset Manager
  useEffect(() => {
    if (!initialDataset) return;
    setSourceMode("dataset");
    setSelectedDatasetId(initialDataset.id);
    setCharacterName(initialDataset.name);
    if (initialDataset.trigger_word) setTriggerWord(initialDataset.trigger_word);
    setRepeats(initialDataset.repeats);
    onClearInitialDataset();
  }, [initialDataset]);

  // Pick up any currently running job automatically
  useEffect(() => {
    const running = jobs.find((j) => j.status === "running");
    if (running && trackedJobId !== running.job_id) {
      setTrackedJobId(running.job_id);
      setTrackedJob(running);
    } else if (!trackedJobId && jobs.length > 0) {
      setTrackedJobId(jobs[0].job_id);
      setTrackedJob(jobs[0]);
    }
  }, [jobs]);

  // Poll live job status & logs
  useEffect(() => {
    if (!trackedJobId) return;
    let cancelled = false;

    async function fetchJobAndLog() {
      try {
        const [job, logRes] = await Promise.all([
          api.trainingJob(trackedJobId!),
          api.trainingLog(trackedJobId!),
        ]);
        if (cancelled) return;
        const wasRunning = trackedJob?.status === "running";
        setTrackedJob(job);
        setLogText(logRes.log || "");
        if (wasRunning && job.status === "completed") {
          onToast(`"${job.character_name}" training completed and added to Characters!`, "success");
          await onRefreshAll();
        } else if (wasRunning && job.status === "failed") {
          onToast(`Training failed: ${job.error || "Check logs."}`, "error");
          await onRefreshAll();
        }
      } catch {
        // Ignore transient poll errors
      }
    }

    fetchJobAndLog();
    if (trackedJob?.status === "running") {
      const id = window.setInterval(fetchJobAndLog, 3000);
      return () => {
        cancelled = true;
        window.clearInterval(id);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [trackedJobId, trackedJob?.status]);

  useEffect(() => {
    if (showLog && trackedJob?.status === "running") {
      logEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [logText, showLog, trackedJob?.status]);

  useEffect(() => {
    return () => {
      files.forEach((f) => URL.revokeObjectURL(f.previewUrl));
    };
  }, []);

  function addFiles(incoming: FileList | File[]) {
    const allowed = new Set(["image/png", "image/jpeg", "image/webp"]);
    const next: LocalFile[] = [];
    for (const file of Array.from(incoming)) {
      if (
        allowed.has(file.type) ||
        /\.(png|jpe?g|webp)$/i.test(file.name)
      ) {
        next.push({
          file,
          previewUrl: URL.createObjectURL(file),
        });
      }
    }
    if (next.length === 0) {
      setErrorMsg("Select PNG, JPG, or WebP reference images.");
      return;
    }
    setErrorMsg("");
    setFiles((prev) => [...prev, ...next].slice(0, 50));
  }

  function removeFile(index: number) {
    setFiles((prev) => {
      const copy = [...prev];
      const [removed] = copy.splice(index, 1);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      return copy;
    });
  }

  function handleNameChange(val: string) {
    setCharacterName(val);
  }

  async function handleStartTraining() {
    setErrorMsg("");
    const cleanName = characterName.trim();
    const cleanTrigger = triggerWord.trim();

    if (!cleanName) {
      setErrorMsg("Enter a character name.");
      return;
    }
    if (!/^[A-Za-z0-9_]{2,}$/.test(cleanTrigger)) {
      setErrorMsg("Trigger word must use only letters, numbers, and underscores (min 2 chars).");
      return;
    }
    if (sourceMode === "upload" && files.length < 2) {
      setErrorMsg("Upload at least 2 reference images (10–25 varied images recommended).");
      return;
    }
    const chosenDataset = datasets.find((d) => d.id === selectedDatasetId) ?? null;
    if (sourceMode === "dataset") {
      if (!chosenDataset) {
        setErrorMsg("Select a dataset from the Dataset Manager list.");
        return;
      }
      if (!chosenDataset.ready) {
        setErrorMsg("Selected dataset has missing captions or invalid files. Open Dataset Manager to fix it first.");
        return;
      }
    }
    if (!trainingEnv.available) {
      setErrorMsg(trainingEnv.message || "Training environment is not ready.");
      return;
    }

    setSubmitting(true);
    try {
      let targetCharId = "";
      let targetRepeats = repeats;

      if (sourceMode === "dataset" && chosenDataset) {
        targetCharId = chosenDataset.id;
        targetRepeats = chosenDataset.repeats;
      } else {
        setSubmitPhase("Preparing dataset & uploading images...");
        const formData = new FormData();
        formData.append("character_name", cleanName);
        formData.append("trigger_word", cleanTrigger);
        formData.append("repeats", String(repeats));
        for (const item of files) {
          formData.append("files", item.file);
        }
        const uploadRes = await api.uploadCharacterImages(formData);
        targetCharId = uploadRes.character_id;
      }

      setSubmitPhase("Starting LoRA training...");
      const startRes = await api.startTraining({
        character_id: targetCharId,
        character_name: cleanName,
        trigger_word: cleanTrigger,
        epochs,
        network_dim: networkDim,
        network_alpha: Math.min(networkAlpha, networkDim),
        repeats: targetRepeats,
      });

      setTrackedJobId(startRes.job.job_id);
      setTrackedJob(startRes.job);
      setShowLog(true);
      onToast(`Training started for "${cleanName}".`, "success");
      await onRefreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not start training.";
      setErrorMsg(msg);
      onToast(msg, "error");
    } finally {
      setSubmitting(false);
      setSubmitPhase("");
    }
  }

  const activeStageIndex = trackedJob
    ? trackedJob.stage === "completed"
      ? 4
      : trackedJob.stage === "failed"
      ? -1
      : STAGES.findIndex((s) => s.key === trackedJob.stage)
    : -1;

  const isAnyRunning = jobs.some((j) => j.status === "running");

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Custom LoRA Training</span>
          <h2>Train Character</h2>
          <p>
            Upload reference images, configure training, and track real-time progress. Completed
            LoRAs register automatically in your Characters library and Generate dropdown.
          </p>
        </div>
        <span className={`badge ${trainingEnv.available ? "completed" : "failed"}`}>
          {trainingEnv.available ? "Trainer Ready" : "Trainer Unavailable"}
        </span>
      </div>

      <div className="workspace-grid">
        {/* Form column */}
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="step">01</span>
              <h3>Dataset & Parameters</h3>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className={`btn-secondary btn-sm ${sourceMode === "dataset" ? "active" : ""}`}
                onClick={() => setSourceMode("dataset")}
              >
                Existing Dataset ({datasets.length})
              </button>
              <button
                type="button"
                className={`btn-secondary btn-sm ${sourceMode === "upload" ? "active" : ""}`}
                onClick={() => setSourceMode("upload")}
              >
                Upload New
              </button>
            </div>
          </div>

          {sourceMode === "dataset" ? (
            <div style={{ marginBottom: 14 }}>
              <label className="field-label">Select Validated Dataset</label>
              <div className="inline-input-btn">
                <select
                  value={selectedDatasetId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedDatasetId(id);
                    const ds = datasets.find((d) => d.id === id);
                    if (ds) {
                      setCharacterName(ds.name);
                      if (ds.trigger_word) setTriggerWord(ds.trigger_word);
                      setRepeats(ds.repeats);
                    }
                  }}
                >
                  <option value="">Choose a dataset...</option>
                  {datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.name} ({ds.image_count} imgs · {ds.repeats} rep · {ds.ready ? "Ready" : "Needs captions"})
                    </option>
                  ))}
                </select>
                <button type="button" className="btn-secondary btn-sm" onClick={onOpenDatasets}>
                  Manage
                </button>
              </div>
              {selectedDatasetId && (() => {
                const ds = datasets.find((d) => d.id === selectedDatasetId);
                if (!ds) return null;
                return (
                  <div className="prompt-hint" style={{ justifyContent: "space-between", marginTop: 8 }}>
                    <span>
                      {ds.image_count} images · {ds.caption_count} captions · {ds.repeats} repeats/image
                    </span>
                    <span className={`badge ${ds.ready ? "completed" : "failed"}`}>
                      {ds.ready ? "Ready" : "Fix in Dataset Manager"}
                    </span>
                  </div>
                );
              })()}
            </div>
          ) : (
            <>
              <div
                className={`dropzone ${dragging ? "dragging" : ""}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
                }}
              >
                <UploadCloud size={30} color="#b49aff" style={{ margin: "0 auto" }} />
                <b>Drop reference images here or click to browse</b>
                <p>PNG, JPG, or WebP · Upload 2–50 images (10–25 varied angles give best likeness).</p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => {
                    if (e.target.files?.length) addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>

              {files.length > 0 && (
                <div className="thumb-grid">
                  {files.map((item, idx) => (
                    <div key={idx} className="thumb-item">
                      <img src={item.previewUrl} alt={item.file.name} />
                      <button
                        type="button"
                        className="thumb-remove"
                        onClick={() => removeFile(idx)}
                        aria-label="Remove image"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          <div className="controls-row">
            <div className="control">
              <label className="field-label" htmlFor="train-name">
                Character Name
              </label>
              <input
                id="train-name"
                type="text"
                value={characterName}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="e.g. Doctor Doom"
              />
            </div>
            <div className="control">
              <label className="field-label" htmlFor="train-trigger">
                Trigger Word
              </label>
              <div className="inline-input-btn">
                <input
                  id="train-trigger"
                  type="text"
                  value={triggerWord}
                  onChange={(e) =>
                    setTriggerWord(e.target.value.replace(/[^A-Za-z0-9_]/g, ""))
                  }
                  placeholder="mychar_001"
                />
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => setTriggerWord(makeTriggerWord(characterName))}
                  title="Generate unique trigger word"
                >
                  <Shuffle size={14} />
                </button>
              </div>
            </div>
          </div>

          <label className="field-label">
            <span>Training Presets</span>
          </label>
          <div className="chip-row">
            {QUALITY_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`chip ${
                  epochs === preset.epochs && repeats === preset.repeats && networkDim === preset.dim
                    ? "active"
                    : ""
                }`}
                onClick={() => {
                  setEpochs(preset.epochs);
                  setRepeats(preset.repeats);
                  setNetworkDim(preset.dim);
                  setNetworkAlpha(preset.alpha);
                }}
              >
                {preset.label} ({preset.epochs} ep · dim {preset.dim})
              </button>
            ))}
          </div>

          <div className="controls-row">
            <div className="control">
              <label className="field-label" htmlFor="train-epochs">
                <span>Epochs</span>
                <span className="val">{epochs}</span>
              </label>
              <input
                id="train-epochs"
                type="number"
                min={1}
                max={100}
                value={epochs}
                onChange={(e) => setEpochs(Number(e.target.value) || 5)}
              />
            </div>
            <div className="control">
              <label className="field-label" htmlFor="train-repeats">
                <span>Repeats / Image</span>
                <span className="val">{repeats}</span>
              </label>
              <input
                id="train-repeats"
                type="number"
                min={1}
                max={100}
                value={repeats}
                onChange={(e) => setRepeats(Number(e.target.value) || 10)}
              />
            </div>
          </div>

          <div className="controls-row">
            <div className="control">
              <label className="field-label" htmlFor="train-dim">
                LoRA Rank (Dim)
              </label>
              <select
                id="train-dim"
                value={networkDim}
                onChange={(e) => {
                  const dim = Number(e.target.value);
                  setNetworkDim(dim);
                  if (networkAlpha > dim) setNetworkAlpha(dim);
                }}
              >
                {[4, 8, 16, 32, 64].map((v) => (
                  <option key={v} value={v}>
                    {v} {v === 16 ? "(Recommended)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="control">
              <label className="field-label" htmlFor="train-alpha">
                Network Alpha
              </label>
              <input
                id="train-alpha"
                type="number"
                min={1}
                max={networkDim}
                value={networkAlpha}
                onChange={(e) =>
                  setNetworkAlpha(Math.min(networkDim, Math.max(1, Number(e.target.value) || 1)))
                }
              />
            </div>
          </div>

          {files.length > 0 && (
            <div className="prompt-hint">
              Estimated total training steps:{" "}
              <b style={{ color: "var(--accent-violet)" }}>
                {(files.length * repeats * epochs).toLocaleString()}
              </b>
            </div>
          )}

          {errorMsg && (
            <div className="status-message error">
              <AlertCircle size={15} />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            className="generate-btn"
            disabled={submitting || isAnyRunning || !trainingEnv.available}
            onClick={handleStartTraining}
          >
            {submitting || isAnyRunning ? (
              <RefreshCw size={17} className="spin" />
            ) : (
              <GraduationCap size={17} />
            )}
            {submitting
              ? submitPhase || "Starting..."
              : isAnyRunning
              ? "Training job already running"
              : "Start Training"}
          </button>
        </section>

        {/* Live Progress Column */}
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="step">02</span>
              <h3>Training Progress</h3>
            </div>
            {trackedJob && (
              <span className={`badge ${trackedJob.status}`}>
                {trackedJob.stage_label || trackedJob.status}
              </span>
            )}
          </div>

          {trackedJob ? (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <div>
                  <b style={{ fontSize: 16 }}>{trackedJob.character_name}</b>
                  <div style={{ marginTop: 5, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span className="trigger-pill">{trackedJob.trigger_word}</span>
                    {trackedJob.lora_name && (
                      <code className="muted">{trackedJob.lora_name}</code>
                    )}
                  </div>
                </div>
                {trackedJob.status === "completed" && (
                  <button className="btn-secondary btn-sm" onClick={onOpenCharacters}>
                    <Users size={13} /> Open Characters
                  </button>
                )}
              </div>

              <div className="stage-track">
                {STAGES.map((st, idx) => {
                  const isFailed = trackedJob.status === "failed";
                  const isDone = activeStageIndex > idx || trackedJob.status === "completed";
                  const isActive = !isFailed && activeStageIndex === idx;
                  return (
                    <div
                      key={st.key}
                      className={`stage-pill ${
                        isFailed && idx === 1
                          ? "failed"
                          : isDone
                          ? "done"
                          : isActive
                          ? "active"
                          : ""
                      }`}
                    >
                      {st.label}
                    </div>
                  );
                })}
              </div>

              <div className="progress-bar-wrap">
                <div
                  className={`progress-bar-fill ${trackedJob.status}`}
                  style={{ width: `${trackedJob.progress_percent}%` }}
                />
              </div>

              <div className="progress-metrics">
                <div className="metric-box">
                  <span>Progress</span>
                  <b>{trackedJob.progress_percent.toFixed(0)}%</b>
                </div>
                <div className="metric-box">
                  <span>Steps</span>
                  <b>
                    {trackedJob.current_step} / {trackedJob.total_steps || "?"}
                  </b>
                </div>
                <div className="metric-box">
                  <span>Epoch</span>
                  <b>
                    {trackedJob.current_epoch || 0} /{" "}
                    {trackedJob.total_epochs || trackedJob.epochs || "?"}
                  </b>
                </div>
                <div className="metric-box">
                  <span>{trackedJob.status === "running" ? "ETA" : "Avg Loss"}</span>
                  <b>
                    {trackedJob.status === "running"
                      ? trackedJob.eta || "—"
                      : trackedJob.avg_loss?.toFixed(3) ?? "—"}
                  </b>
                </div>
              </div>

              {trackedJob.status === "completed" && (
                <div className="status-message success">
                  <CheckCircle2 size={15} />
                  <span>
                    LoRA saved and automatically registered in your Characters library!
                  </span>
                </div>
              )}

              {trackedJob.status === "failed" && (
                <div className="status-message error">
                  <AlertCircle size={15} />
                  <span>{trackedJob.error || "Training failed. Inspect the log below."}</span>
                </div>
              )}

              <div style={{ marginTop: 16 }}>
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => setShowLog((v) => !v)}
                >
                  {showLog ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  {showLog ? "Hide training log" : "Show training log"}
                </button>
                {showLog && (
                  <div className="log-console">
                    {logText || "Waiting for trainer output..."}
                    <div ref={logEndRef} />
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="empty-state" style={{ minHeight: 300 }}>
              <GraduationCap size={28} color="#7e66bf" />
              <h3>No training jobs yet</h3>
              <p>
                Upload character images and click Start Training to watch live progress,
                steps, loss, and trainer logs right here.
              </p>
            </div>
          )}

          {jobs.length > 0 && (
            <div style={{ marginTop: 22 }}>
              <span className="eyebrow">Training History</span>
              <div style={{ marginTop: 8 }}>
                {jobs.map((job) => (
                  <div
                    key={job.job_id}
                    className="list-row"
                    style={{ cursor: "pointer" }}
                    onClick={() => {
                      setTrackedJobId(job.job_id);
                      setTrackedJob(job);
                    }}
                  >
                    <div>
                      <b style={{ display: "block" }}>{job.character_name}</b>
                      <small className="muted">
                        {job.trigger_word} · {formatDate(job.finished_at || job.started_at)}
                      </small>
                    </div>
                    <span className={`badge ${job.status}`}>
                      {job.stage_label || job.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
