export type PageId =
  | "dashboard"
  | "generate"
  | "edit"
  | "train"
  | "characters"
  | "models"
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
  status: "queued" | "downloading" | "verifying" | "completed" | "failed" | "cancelled" | string;
  downloaded_bytes: number;
  total_bytes: number;
  progress_percent: number;
  speed_bps: number;
  error: string | null;
  created_at: string;
  finished_at: string | null;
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
  api_url: string;
  comfyui_url: string;
  loras_dir: string;
  checkpoints_dir?: string;
  gallery_dir: string;
  datasets_dir?: string;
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
