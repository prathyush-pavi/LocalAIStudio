export type PageId =
  | "dashboard"
  | "generate"
  | "edit"
  | "model-manager"
  | "checkpoints"
  | "loras"
  | "datasets"
  | "train"
  | "characters"
  | "civitai"
  | "gallery"
  | "settings";

export type ComfyDevice = {
  name: string;
  type: string;
  index: number;
  vram_total: number;
  vram_free: number;
};

export type ComfyStats = {
  system?: {
    os?: string;
    ram_total?: number;
    ram_free?: number;
    comfyui_version?: string;
    python_version?: string;
    pytorch_version?: string;
  };
  devices?: ComfyDevice[];
};

export type ComfyStatus = {
  connected: boolean;
  url?: string;
  error?: string;
  stats?: ComfyStats;
};

export type ServiceState = {
  name: string;
  state: "starting" | "initializing" | "ready" | "stopped" | "recovering" | "error" | string;
  url?: string;
  reachable?: boolean;
  managed?: boolean;
  started_at?: string | null;
  error?: string | null;
};

export type Character = {
  id: string;
  name: string;
  trigger_word: string;
  lora_name: string | null;
  lora_available: boolean;
  status: string;
  thumbnail_url: string | null;
  training_job_id: string | null;
  epochs: number | null;
  network_dim: number | null;
  network_alpha: number | null;
  repeats: number | null;
  image_count: number | null;
  total_steps: number | null;
  final_loss: number | null;
  error: string | null;
  created_at: string | null;
  trained_at: string | null;
};

export type TrainingJob = {
  job_id: string;
  character_id: string | null;
  character_name: string;
  trigger_word: string;
  repeats: number | null;
  epochs: number | null;
  network_dim: number | null;
  network_alpha: number | null;
  output_name: string | null;
  status: "running" | "completed" | "failed" | string;
  stage: "preparing_dataset" | "training" | "saving_lora" | "completed" | "failed" | string;
  stage_label: string;
  progress_percent: number;
  current_step: number;
  total_steps: number;
  current_epoch: number;
  total_epochs: number;
  eta: string | null;
  speed: string | null;
  avg_loss: number | null;
  started_at: string | null;
  finished_at: string | null;
  lora_path: string | null;
  lora_name: string | null;
  error: string | null;
};

export type SelectedLora = {
  lora_name: string;
  strength_model: number;
  strength_clip: number;
  enabled: boolean;
  character_id?: string | null;
  character_name?: string | null;
};

export type LoraPreset = {
  id: string;
  name: string;
  loras: SelectedLora[];
  created_at: string;
};

export type GalleryItem = {
  id: string;
  filename: string;
  original_filename: string;
  image_url: string;
  prompt: string;
  negative_prompt: string;
  workflow_name: string | null;
  checkpoint_name?: string | null;
  lora_name: string | null;
  character_id: string | null;
  character_name: string | null;
  lora_strength: number | null;
  loras?: SelectedLora[];
  mode: "generate" | "edit" | string;
  source_image_id: string | null;
  denoise: number | null;
  width: number | null;
  height: number | null;
  steps: number | null;
  cfg: number | null;
  sampler_name?: string | null;
  scheduler?: string | null;
  highres_refine?: boolean;
  seed: number | null;
  created_at: string;
};

export type ResolutionOption = {
  label: string;
  width: number;
  height: number;
  kind: string;
  refine?: boolean;
  refine_scale?: number;
};

export type ModelRecommendations = {
  native_res: [number, number];
  recommended_steps: number;
  recommended_cfg: number;
  recommended_sampler: string;
  recommended_scheduler: string;
  recommended_lora_strength: number;
  max_recommended_pixels: number;
  vram_note: string;
  resolutions: ResolutionOption[];
};

export type ModelDetail = {
  filename: string;
  model_type: "checkpoint" | "lora" | string;
  format: string;
  size_bytes: number;
  path: string;
  valid: boolean;
  error: string | null;
  detected_family: string;
  family: string;
  family_label: string;
  manual_override: boolean;
  confidence: "high" | "medium" | "low" | string;
  evidence: string;
  workflow_supported: boolean;
  recommended: ModelRecommendations;
  base_model_name?: string | null;
  network_dim?: number | string | null;
  network_alpha?: number | string | null;
  character_id?: string | null;
  character_name?: string | null;
  trigger_word?: string;
  thumbnail_url?: string | null;
};

export type ModelLoraInfo = ModelDetail;

export type ModelsInfo = {
  comfy_connected: boolean;
  comfy_error: string | null;
  checkpoints: string[];
  checkpoint_details: ModelDetail[];
  active_checkpoint: string;
  loras: ModelDetail[];
  samplers: string[];
  schedulers: string[];
  loras_dir: string;
  checkpoints_dir?: string;
  supported_families?: { id: string; label: string }[];
};

export type CompatibilityResult = {
  compatible: boolean;
  errors: string[];
  warnings: string[];
  loras: {
    lora_name: string;
    family: string;
    family_label: string;
    status: "compatible" | "warning" | "incompatible" | string;
    message: string;
  }[];
};

export type GenerationPreset = {
  id: string;
  label: string;
  prompt_suffix: string;
  negative_prompt: string;
  steps: number;
  cfg: number;
  sampler_name: string;
  scheduler: string;
  aspect?: string;
};

export type CivitaiFile = {
  id: number;
  name: string;
  size_kb: number;
  size_bytes: number;
  format: string;
  is_safetensors: boolean;
  primary: boolean;
  sha256: string | null;
  download_url: string;
};

export type CivitaiVersion = {
  id: number;
  name: string;
  base_model: string;
  family: string;
  trained_words: string[];
  published_at: string | null;
  previews: string[];
  files: CivitaiFile[];
  is_target: boolean;
};

export type CivitaiModel = {
  id: number;
  name: string;
  type: string;
  install_type: "checkpoint" | "lora" | string;
  supported_type: boolean;
  creator: string | null;
  nsfw: boolean;
  versions: CivitaiVersion[];
};

export type CivitaiDownload = {
  id: string;
  filename: string;
  model_name: string;
  version_name: string;
  install_type: "checkpoint" | "lora" | string;
  family: string;
  destination: string;
  expected_sha256: string | null;
  actual_sha256: string | null;
  hash_verified: boolean | null;
  status: "queued" | "downloading" | "verifying" | "paused" | "completed" | "failed" | "cancelled" | string;
  resumable?: boolean;
  downloaded_bytes: number;
  total_bytes: number;
  progress_percent: number;
  speed_bps: number;
  eta_seconds?: number | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
};

export type RegistryModel = {
  id: string;
  display_name: string;
  filename: string;
  source: string;
  source_url: string;
  architecture: string;
  architecture_label: string;
  model_type: string;
  model_type_label: string;
  version: string;
  install_path: string;
  size_bytes: number;
  sha256: string | null;
  status: "installed" | "missing" | "incomplete" | "removed" | string;
  confidence: string;
  evidence: string;
  compatibility: { workflow_supported?: boolean };
  dependencies: string[];
  origin: "user_trained" | "downloaded" | "local_discovered" | string;
  protected: boolean;
  installed_at: string;
  updated_at: string;
};

export type BlueprintComponent = {
  role: string;
  label: string;
  model_type: string;
  required: boolean;
  default_filename: string;
  size_bytes: number;
  source: string;
  download_url: string;
  installed: boolean;
  installed_path: string | null;
  installed_filename: string | null;
};

export type ArchitectureBlueprint = {
  id: string;
  name: string;
  family: string;
  description: string;
  vram_estimate_gb: number;
  ram_estimate_gb: number;
  low_vram_supported: boolean;
  quantization_required: boolean;
  requires_hf_token?: boolean;
  ready: boolean;
  missing_bytes: number;
  components: BlueprintComponent[];
};

export type UninstallPreview = {
  id: string;
  display_name: string;
  filename: string;
  model_type: string;
  architecture: string;
  protected: boolean;
  is_active: boolean;
  shared_dependents: string[];
  files_to_delete: string[];
  recoverable_bytes: number;
  warnings: string[];
  blocked_reasons: string[];
  can_uninstall: boolean;
};

export type StorageReport = {
  disk_total_bytes: number;
  disk_free_bytes: number;
  disk_used_bytes: number;
  categories: Record<string, number>;
  total_models: number;
  large_files: {
    id: string;
    filename: string;
    model_type: string;
    architecture: string;
    size_bytes: number;
    install_path: string;
  }[];
  missing_files: RegistryModel[];
  incomplete_downloads: {
    filename: string;
    path: string;
    model_type: string;
    size_bytes: number;
  }[];
  duplicates: {
    filename: string;
    count: number;
    items: RegistryModel[];
  }[];
};

export type HFSearchItem = {
  source: string;
  repo_id: string;
  name: string;
  author: string;
  downloads: number;
  likes: number;
  gated: boolean;
  private: boolean;
  family: string;
  url: string;
};

export type StudioSettings = {
  default_workflow: string;
  default_negative_prompt: string;
  default_width: number;
  default_height: number;
  default_steps: number;
  default_cfg: number;
  default_lora_strength: number;
  default_denoise: number;
};

export type AppConfig = {
  comfyui_dir: string;
  comfyui_python: string;
  comfyui_url: string;
  models_dir: string;
  checkpoints_dir: string;
  loras_dir: string;
  gallery_dir: string;
  datasets_dir: string;
  outputs_dir: string;
  low_vram: boolean;
  auto_start_comfyui: boolean;
  setup_completed: boolean;
  active_checkpoint: string;
};

export type SettingsResponse = {
  settings: StudioSettings;
  config?: AppConfig;
  civitai_token?: { configured: boolean; hint: string };
  hf_token?: { configured: boolean; hint: string };
  disk_free_bytes?: number;
  disk_total_bytes?: number;
  api_url: string;
  comfyui_url: string;
  loras_dir: string;
  checkpoints_dir?: string;
  gallery_dir: string;
  datasets_dir?: string;
};

export type CuratedCheckpoint = {
  id: string;
  name: string;
  category: string;
  family: string;
  family_label: string;
  size_hint: string;
  vram_fit: string;
  description: string;
  recommended: {
    steps: number;
    cfg: number;
    sampler_name: string;
    scheduler: string;
  };
  source_type: "civitai" | "huggingface" | string;
  source_url: string;
  compatibility_note: string;
};

export type HFModelFile = {
  name: string;
  rfilename: string;
  size_bytes: number;
  size_label: string;
  format: string;
  is_safetensors: boolean;
  sha256: string | null;
  download_url: string;
  is_target: boolean;
};

export type HFModelInfo = {
  source: string;
  repo_id: string;
  name: string;
  revision: string;
  gated: boolean;
  private: boolean;
  install_type: "checkpoint" | "lora" | string;
  family: string;
  downloads?: number;
  likes?: number;
  tags: string[];
  files: HFModelFile[];
};

export type DatasetSummary = {
  id: string;
  name: string;
  trigger_word: string;
  repeats: number;
  source: string;
  source_ref: string | null;
  thumbnail_url: string | null;
  image_count: number;
  caption_count: number;
  missing_caption_count: number;
  duplicate_group_count: number;
  invalid_file_count: number;
  ready: boolean;
  warnings: string[];
  created_at: string | null;
};

export type DatasetImageInfo = {
  filename: string;
  image_url: string;
  size_bytes: number;
  sha256_short: string;
  valid: boolean;
  has_caption: boolean;
  caption: string;
};

export type DatasetDetail = DatasetSummary & {
  validation: {
    ready: boolean;
    subset_dir: string | null;
    repeats: number;
    image_count: number;
    caption_count: number;
    missing_captions: string[];
    duplicate_groups: string[][];
    invalid_files: string[];
    images: DatasetImageInfo[];
    warnings: string[];
  };
};

export type HFDatasetInfo = {
  repo_id: string;
  revision: string;
  gated: boolean;
  private: boolean;
  image_count: number;
  caption_count: number;
  has_metadata_jsonl: boolean;
  parquet_count: number;
  arrow_count: number;
  folders: string[];
  direct_import_supported: boolean;
  conversion_notice: string | null;
};

export type HardwareInfo = {
  os: string;
  gpu: {
    name: string;
    vram_total_mb: number;
    vram_free_mb: number;
    driver_version: string;
  } | null;
  ram_total_gb: number | null;
  ram_free_gb: number | null;
  disk_total_gb: number;
  disk_free_gb: number;
  low_vram_recommended: boolean;
};

export type SetupReport = {
  hardware: HardwareInfo;
  config: AppConfig;
  checks: { id: string; label: string; ok: boolean; detail: string }[];
  checkpoints: string[];
  loras: string[];
  datasets_count: number;
  setup_completed: boolean;
};

export type LoraOption = {
  lora_name: string;
  label: string;
  character_id: string | null;
  trigger_word: string;
  thumbnail_url: string | null;
  family?: string;
  family_label?: string;
};

export type GenerationPrefill = {
  prompt?: string;
  negative_prompt?: string;
  checkpoint_name?: string | null;
  lora_name?: string | null;
  lora_strength?: number;
  loras?: SelectedLora[];
  width?: number;
  height?: number;
  steps?: number;
  cfg?: number;
  sampler_name?: string | null;
  scheduler?: string | null;
  seed?: number | null;
  variationSource?: GalleryItem | null;
};

export type EditPrefill = {
  sourceImage?: GalleryItem | null;
  checkpoint_name?: string | null;
  lora_name?: string | null;
  lora_strength?: number;
  loras?: SelectedLora[];
  prompt?: string;
};
