import type {
  AppConfig,
  ArchitectureBlueprint,
  Character,
  CivitaiDownload,
  CivitaiModel,
  ComfyStatus,
  CompatibilityResult,
  CuratedCheckpoint,
  DatasetDetail,
  DatasetSummary,
  GalleryItem,
  GenerationPreset,
  HFDatasetInfo,
  HFModelInfo,
  HFSearchItem,
  LoraOption,
  LoraPreset,
  ModelDetail,
  ModelsInfo,
  RegistryModel,
  SelectedLora,
  ServiceState,
  SettingsResponse,
  SetupReport,
  StorageReport,
  StudioSettings,
  TrainingJob,
  UninstallPreview,
} from "./types";

export const API_BASE = "http://127.0.0.1:8000";

export function apiUrl(path: string | null | undefined): string {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return `${API_BASE}${path}`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, init);
  let data: any = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(data?.detail || data?.message || `Request failed (${response.status}).`);
  }
  return data as T;
}

export function buildLoraOptions(
  loras: string[],
  characters: Character[],
  details: ModelDetail[] = []
): LoraOption[] {
  const byLora = new Map<string, Character>();
  for (const ch of characters) {
    if (ch.lora_name) byLora.set(ch.lora_name, ch);
  }
  const byDetail = new Map<string, ModelDetail>();
  for (const d of details) {
    byDetail.set(d.filename, d);
  }
  return loras.map((filename) => {
    const ch = byLora.get(filename);
    const d = byDetail.get(filename);
    return {
      lora_name: filename,
      label: ch ? ch.name : d?.character_name || filename.replace(/\.safetensors$/i, "").replace(/_/g, " "),
      character_id: ch ? ch.id : d?.character_id ?? null,
      trigger_word: ch?.trigger_word ?? d?.trigger_word ?? "",
      thumbnail_url: ch?.thumbnail_url ? apiUrl(ch.thumbnail_url) : d?.thumbnail_url ? apiUrl(d.thumbnail_url) : null,
      family: d?.family ?? "unknown",
      family_label: d?.family_label ?? "Unknown",
    };
  });
}

export function insertTriggerWord(prompt: string, triggerWord: string): string {
  const word = triggerWord.trim();
  if (!word) return prompt;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(^|[\\s,.;:!?()\\[\\]])${escaped}(?=$|[\\s,.;:!?()\\[\\]])`, "i");
  if (pattern.test(prompt)) {
    return prompt;
  }
  const trimmed = prompt.trim();
  return trimmed ? `${word}, ${trimmed}` : `${word}, `;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(value >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export async function downloadUrl(url: string, filename: string): Promise<void> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  } catch {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
}

export const api = {
  health: () => requestJson<{ status: string; service: string; version?: string }>("/api/health"),
  comfyStatus: () => requestJson<ComfyStatus>("/api/comfy/status"),
  workflows: () => requestJson<{ workflows: string[] }>("/api/workflows"),
  loras: () => requestJson<{ loras: string[] }>("/api/loras"),
  characters: () => requestJson<{ characters: Character[] }>("/api/characters"),
  deleteCharacter: (id: string, deleteLora = true) =>
    requestJson<{ deleted: boolean; removed_lora: boolean }>(
      `/api/characters/${encodeURIComponent(id)}?delete_lora=${deleteLora ? "true" : "false"}`,
      { method: "DELETE" }
    ),
  gallery: () => requestJson<{ images: GalleryItem[] }>("/api/gallery"),
  deleteGalleryImage: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/gallery/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  // Models, Checkpoints, Compatibility & Presets
  modelsInfo: () => requestJson<ModelsInfo>("/api/models/info"),
  setActiveCheckpoint: (checkpoint_name: string) =>
    requestJson<{ active_checkpoint: string; checkpoint: ModelDetail }>(
      "/api/models/active-checkpoint",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checkpoint_name }),
      }
    ),
  setModelOverride: (model_type: "checkpoint" | "lora", filename: string, family: string) =>
    requestJson<{ updated: boolean }>("/api/models/override", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model_type, filename, family }),
    }),
  deleteModel: (model_type: "checkpoint" | "lora", filename: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/models/${model_type}/${encodeURIComponent(filename)}`,
      { method: "DELETE" }
    ),
  checkCompatibility: (checkpoint_name: string, lora_names: string[]) =>
    requestJson<CompatibilityResult>("/api/models/compatibility", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ checkpoint_name, lora_names }),
    }),
  generationPresets: () => requestJson<{ presets: GenerationPreset[] }>("/api/presets/generation"),
  loraPresets: () => requestJson<{ presets: LoraPreset[] }>("/api/lora-presets"),
  createLoraPreset: (name: string, loras: SelectedLora[]) =>
    requestJson<LoraPreset>("/api/lora-presets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, loras }),
    }),
  deleteLoraPreset: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/lora-presets/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  // Civitai
  civitaiFetch: (url: string) =>
    requestJson<CivitaiModel>("/api/civitai/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }),
  civitaiDownload: (payload: {
    download_url: string;
    filename: string;
    install_type: string;
    expected_sha256?: string | null;
    expected_size_bytes?: number;
    model_name: string;
    version_name: string;
    family: string;
    trained_words: string[];
    source?: string;
    overwrite?: boolean;
  }) =>
    requestJson<{ started: boolean; download: CivitaiDownload }>("/api/civitai/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  curatedCheckpoints: () =>
    requestJson<{
      checkpoints: CuratedCheckpoint[];
      disk_free_bytes: number;
      disk_total_bytes: number;
    }>("/api/models/curated"),
  uploadModel: (formData: FormData) =>
    requestJson<{
      uploaded: boolean;
      model_type: string;
      filename: string;
      size_bytes: number;
      model: ModelDetail;
    }>("/api/models/upload", {
      method: "POST",
      body: formData,
    }),
  hfFetchModel: (url: string) =>
    requestJson<HFModelInfo>("/api/huggingface/model/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }),
  directDownload: (payload: {
    url: string;
    filename: string;
    install_type: string;
    family?: string;
    model_name?: string;
    overwrite?: boolean;
  }) =>
    requestJson<{ started: boolean; download: CivitaiDownload }>("/api/downloads/direct", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  hfTokenStatus: () => requestJson<{ configured: boolean; hint: string }>("/api/huggingface/token-status"),
  hfSaveToken: (token: string) =>
    requestJson<{ configured: boolean; hint: string }>("/api/huggingface/token", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }),

  // Datasets
  datasets: () => requestJson<{ datasets: DatasetSummary[] }>("/api/datasets"),
  datasetDetail: (id: string) =>
    requestJson<DatasetDetail>(`/api/datasets/${encodeURIComponent(id)}`),
  uploadDatasetZip: (formData: FormData) =>
    requestJson<{
      dataset: DatasetSummary;
      captions_preserved: number;
      skipped_files: string[];
    }>("/api/datasets/upload-zip", {
      method: "POST",
      body: formData,
    }),
  hfInspectDataset: (url: string) =>
    requestJson<HFDatasetInfo>("/api/datasets/hf/inspect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }),
  hfImportDataset: (payload: {
    url: string;
    dataset_name: string;
    trigger_word: string;
    repeats: number;
    max_images: number;
    subfolder?: string;
  }) =>
    requestJson<{
      dataset: DatasetSummary;
      captions_imported: number;
      skipped_duplicates: number;
      total_available_in_repo: number;
    }>("/api/datasets/hf/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  updateDatasetCaption: (datasetId: string, filename: string, caption: string) =>
    requestJson<DatasetDetail>(`/api/datasets/${encodeURIComponent(datasetId)}/caption`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename, caption }),
    }),
  autoCaptionDataset: (datasetId: string, trigger_word?: string) =>
    requestJson<{ filled: number; dataset: DatasetDetail }>(
      `/api/datasets/${encodeURIComponent(datasetId)}/auto-caption`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trigger_word: trigger_word || null }),
      }
    ),
  deleteDataset: (datasetId: string) =>
    requestJson<{ deleted: boolean }>(`/api/datasets/${encodeURIComponent(datasetId)}`, {
      method: "DELETE",
    }),
  civitaiDownloads: () => requestJson<{ downloads: CivitaiDownload[] }>("/api/civitai/downloads"),
  civitaiCancelDownload: (id: string) =>
    requestJson<{ cancelled: boolean }>(`/api/civitai/downloads/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
    }),
  pauseDownload: (id: string) =>
    requestJson<{ paused: boolean }>(`/api/civitai/downloads/${encodeURIComponent(id)}/pause`, {
      method: "POST",
    }),
  resumeDownload: (id: string) =>
    requestJson<{ resumed: boolean; download: CivitaiDownload }>(
      `/api/civitai/downloads/${encodeURIComponent(id)}/resume`,
      { method: "POST" }
    ),
  civitaiRetryDownload: (id: string) =>
    requestJson<{ started: boolean; download: CivitaiDownload }>(
      `/api/civitai/downloads/${encodeURIComponent(id)}/retry`,
      { method: "POST" }
    ),

  // Unified Model Manager
  discoverCivitai: (q: string, modelType = "", baseModel = "") =>
    requestJson<{ items: (CivitaiModel & { download_count?: number; rating?: number })[] }>(
      `/api/model-manager/discover/civitai?q=${encodeURIComponent(q)}&model_type=${encodeURIComponent(
        modelType
      )}&base_model=${encodeURIComponent(baseModel)}`
    ),
  discoverHuggingFace: (q: string) =>
    requestJson<{ items: HFSearchItem[] }>(
      `/api/model-manager/discover/huggingface?q=${encodeURIComponent(q)}`
    ),
  modelBlueprints: () =>
    requestJson<{
      blueprints: ArchitectureBlueprint[];
      hardware: SetupReport["hardware"];
      model_types: { id: string; label: string }[];
    }>("/api/model-manager/blueprints"),
  detectModel: (payload: {
    filename: string;
    source?: string;
    model_type?: string;
    family_hint?: string;
    size_bytes?: number;
  }) =>
    requestJson<{
      filename: string;
      detected_family: string;
      family_label: string;
      detected_type: string;
      type_label: string;
      confidence: string;
      target_directory: string;
      size_bytes: number;
    }>("/api/model-manager/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  installBlueprint: (architecture: string) =>
    requestJson<{
      started: boolean;
      architecture?: string;
      queued_count?: number;
      message?: string;
      downloads: CivitaiDownload[];
    }>("/api/model-manager/install-blueprint", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ architecture }),
    }),
  registryModels: (params?: {
    model_type?: string;
    architecture?: string;
    q?: string;
    include_removed?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params?.model_type) qs.set("model_type", params.model_type);
    if (params?.architecture) qs.set("architecture", params.architecture);
    if (params?.q) qs.set("q", params.q);
    if (params?.include_removed) qs.set("include_removed", "true");
    return requestJson<{ models: RegistryModel[]; total: number }>(
      `/api/model-manager/registry?${qs.toString()}`
    );
  },
  syncRegistry: () =>
    requestJson<{ synced: boolean; total: number; models: RegistryModel[] }>(
      "/api/model-manager/registry/sync",
      { method: "POST" }
    ),
  removeFromLibrary: (modelId: string) =>
    requestJson<{ removed: boolean; id: string; filename: string; file_preserved: boolean }>(
      `/api/model-manager/registry/${encodeURIComponent(modelId)}/remove`,
      { method: "POST" }
    ),
  previewUninstall: (modelId: string) =>
    requestJson<UninstallPreview>(
      `/api/model-manager/registry/${encodeURIComponent(modelId)}/uninstall-preview`
    ),
  uninstallModel: (modelId: string, confirmProtected = false, confirmShared = false) =>
    requestJson<{ uninstalled: boolean; id: string; filename: string; recovered_bytes: number }>(
      `/api/model-manager/registry/${encodeURIComponent(
        modelId
      )}?confirm_protected=${confirmProtected}&confirm_shared=${confirmShared}`,
      { method: "DELETE" }
    ),
  storageReport: () => requestJson<StorageReport>("/api/model-manager/storage"),
  cleanupIncomplete: () =>
    requestJson<{ removed_files: string[]; recovered_bytes: number }>(
      "/api/model-manager/storage/cleanup-incomplete",
      { method: "POST" }
    ),
  civitaiTokenStatus: () => requestJson<{ configured: boolean; hint: string }>("/api/civitai/token-status"),
  civitaiSaveToken: (token: string) =>
    requestJson<{ configured: boolean; hint: string }>("/api/civitai/token", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    }),

  // Services, Setup, Settings & Diagnostics
  setupStatus: () => requestJson<SetupReport>("/api/setup/status"),
  setupComplete: () => requestJson<{ completed: boolean }>("/api/setup/complete", { method: "POST" }),
  servicesStatus: () =>
    requestJson<{ backend: ServiceState; comfyui: ServiceState }>("/api/services/status"),
  startComfyui: () => requestJson<ServiceState>("/api/services/comfyui/start", { method: "POST" }),
  stopComfyui: () => requestJson<ServiceState>("/api/services/comfyui/stop", { method: "POST" }),
  restartComfyui: () => requestJson<ServiceState>("/api/services/comfyui/restart", { method: "POST" }),
  freeMemory: () => requestJson<{ requested: boolean }>("/api/system/free-memory", { method: "POST" }),
  diagnostics: () =>
    requestJson<{
      version: string;
      hardware: SetupReport["hardware"];
      services: { backend: string; comfyui: ServiceState };
      config: AppConfig;
      logs: { studio_log: string; comfy_log: string };
      civitai_token: { configured: boolean; hint: string };
    }>("/api/diagnostics"),
  settings: () => requestJson<SettingsResponse>("/api/settings"),
  saveSettings: (updates: Partial<StudioSettings>) =>
    requestJson<{ settings: StudioSettings; message: string }>("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    }),
  saveConfig: (updates: Partial<AppConfig>) =>
    requestJson<{ config: AppConfig; message: string }>("/api/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    }),

  // Training
  trainingStatus: () => requestJson<{ available: boolean; message: string }>("/api/training/status"),
  trainingJobs: () => requestJson<{ jobs: TrainingJob[] }>("/api/training"),
  trainingJob: (jobId: string) =>
    requestJson<TrainingJob>(`/api/training/${encodeURIComponent(jobId)}`),
  trainingLog: (jobId: string) =>
    requestJson<{ job_id: string; log: string }>(`/api/training/${encodeURIComponent(jobId)}/log`),
  uploadCharacterImages: (formData: FormData) =>
    requestJson<{
      success: boolean;
      character_id: string;
      character_name: string;
      trigger_word: string;
      repeats: number;
      image_count: number;
      message: string;
    }>("/api/characters/upload", {
      method: "POST",
      body: formData,
    }),
  startTraining: (payload: {
    character_id: string;
    character_name: string;
    trigger_word: string;
    epochs: number;
    network_dim: number;
    network_alpha: number;
    repeats: number;
  }) =>
    requestJson<{ success: boolean; job: TrainingJob; message: string }>("/api/training/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  // Generation & Editing
  submitGenerate: (payload: {
    workflow_name: string;
    prompt: string;
    negative_prompt: string;
    checkpoint_name?: string | null;
    lora_name?: string | null;
    lora_strength?: number;
    loras?: SelectedLora[];
    character_id?: string | null;
    width?: number;
    height?: number;
    steps?: number;
    cfg?: number;
    sampler_name?: string | null;
    scheduler?: string | null;
    batch_size?: number;
    seed?: number | null;
    highres_refine?: boolean;
    refine_scale?: number;
  }) =>
    requestJson<{
      submitted: boolean;
      prompt_id: string;
      checkpoint_name?: string;
      lora_name: string | null;
      lora_strength: number | null;
      warnings?: string[];
      seed: number | null;
      message: string;
    }>("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  cancelGeneration: () =>
    requestJson<{ interrupted: boolean }>("/api/generate/cancel", { method: "POST" }),
  submitEdit: (formData: FormData) =>
    requestJson<{
      submitted: boolean;
      prompt_id: string;
      lora_name: string | null;
      lora_strength: number | null;
      denoise: number;
      seed: number | null;
      message: string;
    }>("/api/edit", {
      method: "POST",
      body: formData,
    }),
  pollGeneration: (promptId: string) =>
    requestJson<{
      status: "processing" | "completed" | "failed";
      prompt_id: string;
      message?: string;
      error?: string;
      gallery_item?: GalleryItem | null;
      images?: { filename: string; image_url: string }[];
    }>(`/api/generate/${encodeURIComponent(promptId)}`),
};

export async function waitForGeneration(
  promptId: string,
  onProgress: (attempt: number, maxAttempts: number) => void,
  shouldAbort?: () => boolean,
  maxAttempts = 300,
  intervalMs = 1500
): Promise<{
  imageUrl: string;
  filename: string;
  galleryItem: GalleryItem | null;
  images: { filename: string; image_url: string }[];
}> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (shouldAbort?.()) {
      throw new Error("Generation cancelled.");
    }
    onProgress(attempt, maxAttempts);
    const result = await api.pollGeneration(promptId);

    if (result.status === "completed") {
      const batch = (result.images ?? []).map((img) => ({
        filename: img.filename,
        image_url: apiUrl(img.image_url),
      }));
      if (result.gallery_item?.image_url) {
        const primaryUrl = apiUrl(result.gallery_item.image_url);
        const primaryName =
          result.gallery_item.original_filename || result.gallery_item.filename;
        return {
          imageUrl: primaryUrl,
          filename: primaryName,
          galleryItem: result.gallery_item,
          images: batch.length > 0 ? batch : [{ filename: primaryName, image_url: primaryUrl }],
        };
      }
      const first = result.images?.[0];
      if (!first?.image_url) {
        throw new Error("Generation completed, but no image was returned.");
      }
      return {
        imageUrl: apiUrl(first.image_url),
        filename: first.filename || "generated-image.png",
        galleryItem: null,
        images: batch,
      };
    }

    if (result.status === "failed") {
      throw new Error(result.error || result.message || "Image generation failed.");
    }

    await new Promise((resolve) => window.setTimeout(resolve, intervalMs));
  }

  throw new Error("Generation timed out. Check that ComfyUI is still responding.");
}
