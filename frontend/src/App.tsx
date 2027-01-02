import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Info,
  Menu,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
} from "lucide-react";
import { api, buildLoraOptions } from "./api";
import { ConfirmModal } from "./components/ConfirmModal";
import { ImageLightbox } from "./components/ImageLightbox";
import { SetupWizard } from "./components/SetupWizard";
import { Sidebar } from "./components/Sidebar";
import { CharactersPage } from "./pages/CharactersPage";
import { CivitaiImportPage } from "./pages/CivitaiImportPage";
import { DashboardPage } from "./pages/DashboardPage";
import { DatasetManagerPage } from "./pages/DatasetManagerPage";
import { EditPage } from "./pages/EditPage";
import { GalleryPage } from "./pages/GalleryPage";
import { GeneratePage } from "./pages/GeneratePage";
import { ModelManagerPage } from "./pages/ModelManagerPage";
import { ModelsPage } from "./pages/ModelsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TrainCharacterPage } from "./pages/TrainCharacterPage";
import { useSidebarExpanded, useTheme } from "./preferences";
import type {
  Character,
  ComfyStatus,
  DatasetSummary,
  EditPrefill,
  GalleryItem,
  GenerationPrefill,
  GenerationPreset,
  LoraPreset,
  ModelDetail,
  ModelsInfo,
  PageId,
  SettingsResponse,
  StudioSettings,
  TrainingJob,
} from "./types";

const PAGE_TITLES: Record<PageId, { eyebrow: string; title: string }> = {
  dashboard: { eyebrow: "Studio Overview", title: "Dashboard" },
  generate: { eyebrow: "Creative Workspace", title: "Generate" },
  edit: { eyebrow: "Image-to-Image Studio", title: "Image Editor" },
  "model-manager": { eyebrow: "Multi-Architecture Hub", title: "Model Manager" },
  checkpoints: { eyebrow: "Base Models", title: "Checkpoint Library" },
  loras: { eyebrow: "Adapters & Styles", title: "LoRA Library" },
  datasets: { eyebrow: "Training Data & Captions", title: "Dataset Manager" },
  train: { eyebrow: "Kohya LoRA Trainer", title: "Character Training" },
  characters: { eyebrow: "Saved Identities", title: "Characters" },
  civitai: { eyebrow: "Civitai · Hugging Face · URL", title: "Model Downloads" },
  gallery: { eyebrow: "Creative Portfolio", title: "Gallery" },
  settings: { eyebrow: "System & Preferences", title: "Settings & Diagnostics" },
};

const FALLBACK_SETTINGS: StudioSettings = {
  default_workflow: "localai_sd15_api",
  default_negative_prompt: "blurry, low quality, distorted, watermark, text, artifacts",
  default_width: 512,
  default_height: 512,
  default_steps: 24,
  default_cfg: 7.0,
  default_lora_strength: 0.75,
  default_denoise: 0.65,
};

export default function App() {
  const [page, setPage] = useState<PageId>("dashboard");
  const [theme, toggleTheme] = useTheme();
  const [sidebarExpanded, toggleSidebarExpanded] = useSidebarExpanded();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [backendOk, setBackendOk] = useState(false);
  const [comfy, setComfy] = useState<ComfyStatus>({ connected: false });
  const [workflows, setWorkflows] = useState<string[]>([]);
  const [loras, setLoras] = useState<string[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [trainingJobs, setTrainingJobs] = useState<TrainingJob[]>([]);
  const [trainingEnv, setTrainingEnv] = useState({
    available: false,
    message: "Checking training environment...",
  });
  const [modelsInfo, setModelsInfo] = useState<ModelsInfo | null>(null);
  const [loraPresets, setLoraPresets] = useState<LoraPreset[]>([]);
  const [generationPresets, setGenerationPresets] = useState<GenerationPreset[]>([]);
  const [activeDownloads, setActiveDownloads] = useState(0);
  const [settingsInfo, setSettingsInfo] = useState<SettingsResponse | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [showSetupWizard, setShowSetupWizard] = useState(false);

  const [downloadPrefillUrl, setDownloadPrefillUrl] = useState<string | undefined>(undefined);
  const [trainDatasetPrefill, setTrainDatasetPrefill] = useState<DatasetSummary | null>(null);
  const [genPrefill, setGenPrefill] = useState<GenerationPrefill | null>(null);
  const [editPrefill, setEditPrefill] = useState<EditPrefill | null>(null);
  const [viewerItem, setViewerItem] = useState<GalleryItem | null>(null);
  const [lightboxDeleteItem, setLightboxDeleteItem] = useState<GalleryItem | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error" | "info";
  } | null>(null);

  const showToast = useCallback(
    (message: string, type: "success" | "error" | "info" = "info") => {
      setToast({ message, type });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const refreshModels = useCallback(async () => {
    try {
      const info = await api.modelsInfo();
      setModelsInfo(info);
    } catch {
      // ignore transient error
    }
  }, []);

  const refreshLoraPresets = useCallback(async () => {
    try {
      const res = await api.loraPresets();
      setLoraPresets(res.presets ?? []);
    } catch {
      // ignore
    }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      await api.health();
      setBackendOk(true);

      const [
        comfyRes,
        workflowsRes,
        lorasRes,
        charsRes,
        dsRes,
        galleryRes,
        jobsRes,
        trainEnvRes,
        settingsRes,
        modelsRes,
        genPresetsRes,
        loraPresetsRes,
        dlRes,
      ] = await Promise.all([
        api.comfyStatus(),
        api.workflows(),
        api.loras(),
        api.characters(),
        api.datasets(),
        api.gallery(),
        api.trainingJobs(),
        api.trainingStatus(),
        api.settings(),
        api.modelsInfo(),
        api.generationPresets(),
        api.loraPresets(),
        api.civitaiDownloads(),
      ]);

      setComfy(comfyRes);
      setWorkflows(workflowsRes.workflows ?? []);
      setLoras(lorasRes.loras ?? []);
      setCharacters(charsRes.characters ?? []);
      setDatasets(dsRes.datasets ?? []);
      setGallery(galleryRes.images ?? []);
      setTrainingJobs(jobsRes.jobs ?? []);
      setTrainingEnv(trainEnvRes);
      setSettingsInfo(settingsRes);
      setModelsInfo(modelsRes);
      setGenerationPresets(genPresetsRes.presets ?? []);
      setLoraPresets(loraPresetsRes.presets ?? []);
      setActiveDownloads(
        (dlRes.downloads ?? []).filter(
          (d) => d.status === "queued" || d.status === "downloading" || d.status === "verifying"
        ).length
      );
    } catch {
      setBackendOk(false);
      setComfy({ connected: false, error: "Local backend is not running." });
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    refreshAll();
    const id = window.setInterval(refreshAll, 12000);
    return () => window.clearInterval(id);
  }, [refreshAll]);

  const loraOptions = useMemo(
    () => buildLoraOptions(loras, characters, modelsInfo?.loras ?? []),
    [loras, characters, modelsInfo?.loras]
  );

  const activeSettings = settingsInfo?.settings ?? FALLBACK_SETTINGS;
  const isTrainingActive = trainingJobs.some((j) => j.status === "running");

  async function handleSelectActiveCheckpoint(filename: string) {
    try {
      await api.setActiveCheckpoint(filename);
      await refreshModels();
      showToast(`Active checkpoint switched to ${filename}.`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not switch checkpoint.", "error");
    }
  }

  function handleOpenDownloads(prefillUrl?: string) {
    setDownloadPrefillUrl(prefillUrl);
    setPage("civitai");
  }

  function handleTrainDataset(ds: DatasetSummary) {
    setTrainDatasetPrefill(ds);
    setPage("train");
  }

  function handleGenerateWithCharacter(char: Character) {
    setGenPrefill({
      lora_name: char.lora_name,
      lora_strength: activeSettings.default_lora_strength,
      prompt: char.trigger_word ? `${char.trigger_word}, ` : "",
      variationSource: null,
    });
    setPage("generate");
  }

  function handleEditWithCharacter(char: Character) {
    setEditPrefill({
      lora_name: char.lora_name,
      lora_strength: activeSettings.default_lora_strength,
      prompt: char.trigger_word ? `${char.trigger_word}, ` : "",
    });
    setPage("edit");
  }

  function handleUseLoraFromModels(lora: ModelDetail) {
    setGenPrefill({
      lora_name: lora.filename,
      lora_strength: activeSettings.default_lora_strength,
      prompt: lora.trigger_word ? `${lora.trigger_word}, ` : "",
      variationSource: null,
    });
    setPage("generate");
  }

  function handleReusePrompt(item: GalleryItem) {
    setGenPrefill({
      prompt: item.prompt,
      negative_prompt: item.negative_prompt,
      checkpoint_name: item.checkpoint_name,
      lora_name: item.lora_name,
      lora_strength: item.lora_strength ?? activeSettings.default_lora_strength,
      loras: item.loras,
      width: item.width ?? activeSettings.default_width,
      height: item.height ?? activeSettings.default_height,
      steps: item.steps ?? activeSettings.default_steps,
      cfg: item.cfg ?? activeSettings.default_cfg,
      sampler_name: item.sampler_name,
      scheduler: item.scheduler,
      seed: item.seed,
      variationSource: null,
    });
    setPage("generate");
  }

  function handleVariation(item: GalleryItem) {
    setGenPrefill({
      prompt: item.prompt,
      negative_prompt: item.negative_prompt,
      checkpoint_name: item.checkpoint_name,
      lora_name: item.lora_name,
      lora_strength: item.lora_strength ?? activeSettings.default_lora_strength,
      loras: item.loras,
      steps: item.steps ?? activeSettings.default_steps,
      cfg: item.cfg ?? activeSettings.default_cfg,
      variationSource: item,
    });
    setPage("generate");
  }

  function handleEditGalleryItem(item: GalleryItem) {
    setEditPrefill({
      sourceImage: item,
      checkpoint_name: item.checkpoint_name,
      lora_name: item.lora_name,
      lora_strength: item.lora_strength ?? activeSettings.default_lora_strength,
      loras: item.loras,
      prompt: item.prompt,
    });
    setPage("edit");
  }

  async function confirmLightboxDelete() {
    if (!lightboxDeleteItem) return;
    try {
      await api.deleteGalleryImage(lightboxDeleteItem.id);
      if (viewerItem?.id === lightboxDeleteItem.id) setViewerItem(null);
      setLightboxDeleteItem(null);
      showToast("Image deleted from Gallery.", "success");
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Delete failed.", "error");
    }
  }

  const header = PAGE_TITLES[page];

  return (
    <>
      <div className="ambient-bg" aria-hidden="true">
        <div className="ambient-orb orb-1" />
        <div className="ambient-orb orb-2" />
        <div className="ambient-orb orb-3" />
      </div>

      <div className="app-shell">
        <Sidebar
          page={page}
          expanded={sidebarExpanded}
          mobileOpen={mobileNavOpen}
          onToggleExpand={toggleSidebarExpanded}
          onCloseMobile={() => setMobileNavOpen(false)}
          onNavigate={setPage}
          backendOk={backendOk}
          comfy={comfy}
          checkpointCount={modelsInfo?.checkpoint_details?.length ?? 0}
          loraCount={loras.length}
          datasetCount={datasets.length}
          characterCount={characters.length}
          galleryCount={gallery.length}
          activeDownloads={activeDownloads}
          isTrainingActive={isTrainingActive}
          onRefresh={refreshAll}
        />

        <main className="main">
          <header className="topbar">
            <div className="topbar-left">
              <button
                className="icon-btn mobile-menu-btn"
                onClick={() => setMobileNavOpen((o) => !o)}
                aria-label="Toggle navigation"
              >
                <Menu size={17} />
              </button>
              <div>
                <span className="eyebrow">{header.eyebrow}</span>
                <h1>{header.title}</h1>
              </div>
            </div>

            <div className="topbar-actions">
              {page !== "generate" && (
                <button
                  className="btn-primary btn-sm"
                  onClick={() => setPage("generate")}
                >
                  <Sparkles size={14} /> Create Image
                </button>
              )}

              <div
                className="top-status"
                title={
                  comfy.connected
                    ? "Backend & ComfyUI connected"
                    : "ComfyUI offline"
                }
              >
                <Cpu size={14} />
                <span>
                  {modelsInfo?.active_checkpoint
                    ? modelsInfo.active_checkpoint.replace(/\.safetensors$/i, "")
                    : comfy.connected
                    ? "Engine Ready"
                    : "Engine Offline"}
                </span>
                <span className={`dot ${backendOk && comfy.connected ? "good" : "bad"}`} />
              </div>

              <button
                className="icon-btn"
                onClick={refreshAll}
                title="Refresh status"
                aria-label="Refresh status"
              >
                <RefreshCw size={15} />
              </button>

              <button
                className="icon-btn"
                onClick={toggleTheme}
                title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              >
                {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
              </button>
            </div>
          </header>

          <div className="content" key={page}>
            {page === "dashboard" && (
              <DashboardPage
                backendOk={backendOk}
                comfy={comfy}
                characters={characters}
                modelsInfo={modelsInfo}
                gallery={gallery}
                trainingJobs={trainingJobs}
                onNavigate={setPage}
                onGenerateWithCharacter={handleGenerateWithCharacter}
                onSelectCheckpoint={handleSelectActiveCheckpoint}
                onUseLora={handleUseLoraFromModels}
                onOpenGalleryItem={setViewerItem}
              />
            )}

            {page === "generate" && (
              <GeneratePage
                comfy={comfy}
                workflows={workflows}
                modelsInfo={modelsInfo}
                loraOptions={loraOptions}
                loraPresets={loraPresets}
                generationPresets={generationPresets}
                settings={activeSettings}
                prefill={genPrefill}
                onClearPrefill={() => setGenPrefill(null)}
                onGalleryUpdated={() => refreshAll()}
                onLoraPresetsChanged={refreshLoraPresets}
                onOpenViewer={setViewerItem}
                onEditImage={handleEditGalleryItem}
                onToast={showToast}
              />
            )}

            {page === "edit" && (
              <EditPage
                comfy={comfy}
                workflows={workflows}
                modelsInfo={modelsInfo}
                loraOptions={loraOptions}
                loraPresets={loraPresets}
                gallery={gallery}
                settings={activeSettings}
                prefill={editPrefill}
                onClearPrefill={() => setEditPrefill(null)}
                onGalleryUpdated={() => refreshAll()}
                onLoraPresetsChanged={refreshLoraPresets}
                onOpenViewer={setViewerItem}
                onGoGallery={() => setPage("gallery")}
                onToast={showToast}
              />
            )}

            {page === "model-manager" && (
              <ModelManagerPage
                modelsInfo={modelsInfo}
                onSelectActiveCheckpoint={handleSelectActiveCheckpoint}
                onRefreshAll={refreshAll}
                onToast={showToast}
              />
            )}

            {page === "checkpoints" && (
              <ModelsPage
                view="checkpoints"
                modelsInfo={modelsInfo}
                loading={loadingData && !modelsInfo}
                onRefresh={refreshModels}
                onUseLora={handleUseLoraFromModels}
                onSelectActiveCheckpoint={handleSelectActiveCheckpoint}
                onOpenDownloads={handleOpenDownloads}
                onToast={showToast}
              />
            )}

            {page === "loras" && (
              <ModelsPage
                view="loras"
                modelsInfo={modelsInfo}
                loading={loadingData && !modelsInfo}
                onRefresh={refreshModels}
                onUseLora={handleUseLoraFromModels}
                onSelectActiveCheckpoint={handleSelectActiveCheckpoint}
                onOpenDownloads={handleOpenDownloads}
                onToast={showToast}
              />
            )}

            {page === "datasets" && (
              <DatasetManagerPage
                datasets={datasets}
                onRefreshAll={refreshAll}
                onTrainDataset={handleTrainDataset}
                onToast={showToast}
              />
            )}

            {page === "train" && (
              <TrainCharacterPage
                trainingEnv={trainingEnv}
                jobs={trainingJobs}
                datasets={datasets}
                initialDataset={trainDatasetPrefill}
                onClearInitialDataset={() => setTrainDatasetPrefill(null)}
                onRefreshAll={refreshAll}
                onOpenCharacters={() => setPage("characters")}
                onOpenDatasets={() => setPage("datasets")}
                onToast={showToast}
              />
            )}

            {page === "characters" && (
              <CharactersPage
                characters={characters}
                loading={loadingData}
                onGenerateWithCharacter={handleGenerateWithCharacter}
                onEditWithCharacter={handleEditWithCharacter}
                onGoTrain={() => setPage("train")}
                onRefreshAll={refreshAll}
                onToast={showToast}
              />
            )}

            {page === "civitai" && (
              <CivitaiImportPage
                prefillUrl={downloadPrefillUrl}
                onClearPrefillUrl={() => setDownloadPrefillUrl(undefined)}
                onInstalled={refreshAll}
                onToast={showToast}
              />
            )}

            {page === "gallery" && (
              <GalleryPage
                items={gallery}
                characters={characters}
                loading={loadingData}
                onOpenViewer={setViewerItem}
                onReusePrompt={handleReusePrompt}
                onVariation={handleVariation}
                onEditImage={handleEditGalleryItem}
                onGoGenerate={() => setPage("generate")}
                onRefreshAll={refreshAll}
                onToast={showToast}
              />
            )}

            {page === "settings" && (
              <SettingsPage
                settingsInfo={settingsInfo}
                workflows={workflows}
                onSaved={(next) =>
                  setSettingsInfo((prev) => (prev ? { ...prev, settings: next } : null))
                }
                onRefreshAll={refreshAll}
                onOpenSetupWizard={() => setShowSetupWizard(true)}
                onToast={showToast}
              />
            )}
          </div>
        </main>

        {showSetupWizard && (
          <SetupWizard
            onClose={() => setShowSetupWizard(false)}
            onCompleted={refreshAll}
          />
        )}

        {viewerItem && (
          <ImageLightbox
            item={viewerItem}
            onClose={() => setViewerItem(null)}
            onReusePrompt={handleReusePrompt}
            onVariation={handleVariation}
            onEdit={handleEditGalleryItem}
            onDelete={(item) => setLightboxDeleteItem(item)}
          />
        )}

        {lightboxDeleteItem && (
          <ConfirmModal
            title="Delete image from Gallery?"
            description="This permanently removes the image file and its metadata from your local Gallery."
            onCancel={() => setLightboxDeleteItem(null)}
            onConfirm={confirmLightboxDelete}
          />
        )}

        {toast && (
          <div className={`toast ${toast.type}`} role="status">
            {toast.type === "success" ? (
              <CheckCircle2 size={16} color="var(--accent-mint)" />
            ) : toast.type === "error" ? (
              <AlertCircle size={16} color="var(--accent-rose)" />
            ) : (
              <Info size={16} color="var(--accent-violet)" />
            )}
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    </>
  );
}
