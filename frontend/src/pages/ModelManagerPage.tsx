import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  CloudDownload,
  Cpu,
  ExternalLink,
  EyeOff,
  FolderOpen,
  HardDrive,
  Layers3,
  Link2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api, formatBytes } from "../api";
import type {
  ArchitectureBlueprint,
  CivitaiDownload,
  CivitaiModel,
  HFModelInfo,
  HFSearchItem,
  ModelsInfo,
  RegistryModel,
  SetupReport,
  StorageReport,
  UninstallPreview,
} from "../types";

type TabId = "discover" | "downloads" | "installed" | "dependencies" | "storage";

type ModelManagerPageProps = {
  modelsInfo: ModelsInfo | null;
  onSelectActiveCheckpoint: (filename: string) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

function formatEta(sec: number | null | undefined): string {
  if (!sec || sec <= 0) return "";
  if (sec < 60) return `${sec}s left`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s left`;
}

export function ModelManagerPage({
  modelsInfo,
  onSelectActiveCheckpoint,
  onRefreshAll,
  onToast,
}: ModelManagerPageProps) {
  const [tab, setTab] = useState<TabId>("installed");

  // Discover state
  const [discoverSource, setDiscoverSource] = useState<"civitai" | "huggingface" | "direct">("civitai");
  const [searchQuery, setSearchQuery] = useState("");
  const [civitaiTypeFilter, setCivitaiTypeFilter] = useState("");
  const [civitaiBaseFilter, setCivitaiBaseFilter] = useState("");
  const [searching, setSearching] = useState(false);
  const [civitaiResults, setCivitaiResults] = useState<(CivitaiModel & { download_count?: number; rating?: number })[]>([]);
  const [hfResults, setHfResults] = useState<HFSearchItem[]>([]);
  const [selectedHfRepo, setSelectedHfRepo] = useState<HFModelInfo | null>(null);
  const [inspectingRepo, setInspectingRepo] = useState(false);

  // Direct URL state
  const [directUrl, setDirectUrl] = useState("");
  const [directFilename, setDirectFilename] = useState("");
  const [directType, setDirectType] = useState("checkpoint");
  const [directFamily, setDirectFamily] = useState("auto");
  const [detectionPreview, setDetectionPreview] = useState<{
    detected_family: string;
    family_label: string;
    detected_type: string;
    type_label: string;
    confidence: string;
    target_directory: string;
  } | null>(null);

  // Downloads state
  const [downloads, setDownloads] = useState<CivitaiDownload[]>([]);

  // Registry (Installed Models) state
  const [registry, setRegistry] = useState<RegistryModel[]>([]);
  const [regSearch, setRegSearch] = useState("");
  const [regType, setRegType] = useState("");
  const [regArch, setRegArch] = useState("");
  const [regSort, setRegSort] = useState<"name" | "size" | "arch">("name");
  const [syncing, setSyncing] = useState(false);
  const [detailModel, setDetailModel] = useState<RegistryModel | null>(null);

  // Uninstall modal state
  const [uninstallPreview, setUninstallPreview] = useState<UninstallPreview | null>(null);
  const [confirmProtected, setConfirmProtected] = useState(false);
  const [confirmShared, setConfirmShared] = useState(false);
  const [uninstalling, setUninstalling] = useState(false);

  // Blueprints & Storage state
  const [blueprints, setBlueprints] = useState<ArchitectureBlueprint[]>([]);
  const [hardware, setHardware] = useState<SetupReport["hardware"] | null>(null);
  const [confirmBlueprint, setConfirmBlueprint] = useState<ArchitectureBlueprint | null>(null);
  const [storage, setStorage] = useState<StorageReport | null>(null);

  const loadDownloads = useCallback(async () => {
    try {
      const res = await api.civitaiDownloads();
      setDownloads(res.downloads ?? []);
    } catch {
      // ignore
    }
  }, []);

  const loadRegistry = useCallback(async () => {
    try {
      const res = await api.registryModels();
      setRegistry(res.models ?? []);
    } catch {
      // ignore
    }
  }, []);

  const loadBlueprints = useCallback(async () => {
    try {
      const res = await api.modelBlueprints();
      setBlueprints(res.blueprints ?? []);
      setHardware(res.hardware ?? null);
    } catch {
      // ignore
    }
  }, []);

  const loadStorage = useCallback(async () => {
    try {
      const res = await api.storageReport();
      setStorage(res);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadDownloads();
    loadRegistry();
    loadBlueprints();
    loadStorage();
  }, [loadDownloads, loadRegistry, loadBlueprints, loadStorage]);

  useEffect(() => {
    const hasActive = downloads.some(
      (d) => d.status === "queued" || d.status === "downloading" || d.status === "verifying"
    );
    const id = window.setInterval(
      () => {
        loadDownloads();
        if (hasActive) {
          loadRegistry();
        }
      },
      hasActive ? 1500 : 6000
    );
    return () => window.clearInterval(id);
  }, [downloads, loadDownloads, loadRegistry]);

  async function handleSearch() {
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      if (discoverSource === "civitai") {
        const res = await api.discoverCivitai(searchQuery, civitaiTypeFilter, civitaiBaseFilter);
        setCivitaiResults(res.items ?? []);
      } else if (discoverSource === "huggingface") {
        const res = await api.discoverHuggingFace(searchQuery);
        setHfResults(res.items ?? []);
        setSelectedHfRepo(null);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Search failed.", "error");
    } finally {
      setSearching(false);
    }
  }

  async function handleInspectHfRepo(repoId: string) {
    setInspectingRepo(true);
    try {
      const info = await api.hfFetchModel(repoId);
      setSelectedHfRepo(info);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not inspect repository.", "error");
    } finally {
      setInspectingRepo(false);
    }
  }

  async function handleDetectDirect() {
    const cleanUrl = directUrl.trim();
    const fname =
      directFilename.trim() ||
      cleanUrl.split("?")[0].split("/").filter(Boolean).pop() ||
      "model.safetensors";
    setDirectFilename(fname);
    try {
      const res = await api.detectModel({
        filename: fname,
        source: "direct",
        model_type: directType,
        family_hint: directFamily === "auto" ? "unknown" : directFamily,
      });
      setDetectionPreview(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Detection failed.", "error");
    }
  }

  async function handleStartDirectDownload() {
    const url = directUrl.trim();
    const fname = directFilename.trim();
    if (!url || !fname) {
      onToast("Enter both an HTTPS URL and filename.", "error");
      return;
    }
    try {
      await api.directDownload({
        url,
        filename: fname,
        install_type: directType,
        family:
          directFamily !== "auto"
            ? directFamily
            : detectionPreview?.detected_family || "unknown",
        model_name: fname.replace(/\.(safetensors|gguf|ckpt|pt|pth)$/i, ""),
      });
      onToast(`Queued download for ${fname}.`, "success");
      setTab("downloads");
      await loadDownloads();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to queue download.", "error");
    }
  }

  async function handleQueueCivitai(model: CivitaiModel, verIdx = 0) {
    const ver = model.versions[verIdx] || model.versions[0];
    const file = ver?.files?.find((f) => f.is_safetensors) || ver?.files?.[0];
    if (!ver || !file) {
      onToast("No downloadable file found for this model version.", "error");
      return;
    }
    try {
      await api.civitaiDownload({
        download_url: file.download_url,
        filename: file.name,
        install_type: model.install_type || "checkpoint",
        expected_sha256: file.sha256,
        expected_size_bytes: file.size_bytes,
        model_name: model.name,
        version_name: ver.name,
        family: ver.family,
        trained_words: ver.trained_words,
        source: "civitai",
      });
      onToast(`Queued ${file.name} (${ver.family}).`, "success");
      setTab("downloads");
      await loadDownloads();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not start download.", "error");
    }
  }

  async function handleQueueHfFile(repo: HFModelInfo, file: HFModelInfo["files"][0]) {
    try {
      await api.civitaiDownload({
        download_url: file.download_url,
        filename: file.name,
        install_type: repo.install_type || "checkpoint",
        expected_sha256: file.sha256,
        expected_size_bytes: file.size_bytes,
        model_name: repo.name,
        version_name: repo.revision,
        family: repo.family,
        trained_words: [],
        source: "huggingface",
      });
      onToast(`Queued ${file.name} from ${repo.repo_id}.`, "success");
      setTab("downloads");
      await loadDownloads();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not start download.", "error");
    }
  }

  async function handleSyncRegistry() {
    setSyncing(true);
    try {
      const res = await api.syncRegistry();
      setRegistry(res.models ?? []);
      await onRefreshAll();
      await loadBlueprints();
      await loadStorage();
      onToast(`Synchronized ${res.total} model files from ComfyUI directories.`, "success");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Sync failed.", "error");
    } finally {
      setSyncing(false);
    }
  }

  async function handleRemoveFromLibrary(m: RegistryModel) {
    try {
      await api.removeFromLibrary(m.id);
      onToast(`Removed "${m.display_name}" from library (file preserved on disk).`, "info");
      await loadRegistry();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Remove failed.", "error");
    }
  }

  async function handleOpenUninstall(m: RegistryModel) {
    try {
      const preview = await api.previewUninstall(m.id);
      setUninstallPreview(preview);
      setConfirmProtected(false);
      setConfirmShared(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not inspect model dependencies.", "error");
    }
  }

  async function handleConfirmUninstall() {
    if (!uninstallPreview) return;
    setUninstalling(true);
    try {
      const res = await api.uninstallModel(
        uninstallPreview.id,
        confirmProtected,
        confirmShared
      );
      onToast(
        `Uninstalled ${res.filename} (${formatBytes(res.recovered_bytes)} recovered).`,
        "success"
      );
      setUninstallPreview(null);
      await loadRegistry();
      await loadBlueprints();
      await loadStorage();
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Uninstall failed.", "error");
    } finally {
      setUninstalling(false);
    }
  }

  async function handleInstallBlueprint(bp: ArchitectureBlueprint) {
    try {
      const res = await api.installBlueprint(bp.id);
      setConfirmBlueprint(null);
      if (!res.started) {
        onToast(res.message || "All components already installed.", "info");
        return;
      }
      onToast(`Queued ${res.queued_count} component(s) for ${bp.name}.`, "success");
      setTab("downloads");
      await loadDownloads();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not queue dependencies.", "error");
    }
  }

  async function handleCleanupIncomplete() {
    try {
      const res = await api.cleanupIncomplete();
      onToast(
        res.removed_files.length > 0
          ? `Removed ${res.removed_files.length} incomplete file(s), recovered ${formatBytes(res.recovered_bytes)}.`
          : "No incomplete .part files found.",
        "success"
      );
      await loadStorage();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Cleanup failed.", "error");
    }
  }

  const filteredRegistry = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    const list = registry.filter((m) => {
      if (regType && m.model_type !== regType) return false;
      if (regArch && m.architecture !== regArch) return false;
      if (q) {
        const hay = `${m.display_name} ${m.filename} ${m.architecture} ${m.model_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (regSort === "size") return b.size_bytes - a.size_bytes;
      if (regSort === "arch") return a.architecture.localeCompare(b.architecture);
      return a.display_name.localeCompare(b.display_name);
    });
  }, [registry, regSearch, regType, regArch, regSort]);

  const activeDownloadCount = downloads.filter((d) =>
    ["queued", "downloading", "verifying", "paused"].includes(d.status)
  ).length;

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Multi-Architecture Marketplace & Registry</span>
          <h2>Unified Model Manager</h2>
          <p>
            Discover, download, validate dependencies, switch architectures (SD 1.5, SDXL, Anima, FLUX.1), and manage storage safely.
          </p>
        </div>
        <button className="btn-secondary btn-sm" onClick={handleSyncRegistry} disabled={syncing}>
          <RefreshCw size={14} className={syncing ? "spin" : ""} /> Sync Disk Registry
        </button>
      </div>

      {/* Navigation Tabs */}
      <div className="chip-row" style={{ marginBottom: 18 }}>
        <button
          className={`chip ${tab === "installed" ? "active" : ""}`}
          onClick={() => setTab("installed")}
        >
          <Box size={13} style={{ marginRight: 5, verticalAlign: "-2px" }} />
          Installed Models ({registry.length})
        </button>
        <button
          className={`chip ${tab === "discover" ? "active" : ""}`}
          onClick={() => setTab("discover")}
        >
          <Search size={13} style={{ marginRight: 5, verticalAlign: "-2px" }} />
          Discover Models
        </button>
        <button
          className={`chip ${tab === "downloads" ? "active" : ""}`}
          onClick={() => setTab("downloads")}
        >
          <CloudDownload size={13} style={{ marginRight: 5, verticalAlign: "-2px" }} />
          Downloads {activeDownloadCount > 0 ? `(${activeDownloadCount})` : ""}
        </button>
        <button
          className={`chip ${tab === "dependencies" ? "active" : ""}`}
          onClick={() => setTab("dependencies")}
        >
          <Layers3 size={13} style={{ marginRight: 5, verticalAlign: "-2px" }} />
          Model Dependencies
        </button>
        <button
          className={`chip ${tab === "storage" ? "active" : ""}`}
          onClick={() => setTab("storage")}
        >
          <HardDrive size={13} style={{ marginRight: 5, verticalAlign: "-2px" }} />
          Storage Manager
        </button>
      </div>

      {/* ==================== TAB 1: INSTALLED MODELS ==================== */}
      {tab === "installed" && (
        <div>
          <div className="filter-bar">
            <input
              type="text"
              value={regSearch}
              onChange={(e) => setRegSearch(e.target.value)}
              placeholder="Search installed models, filenames, architectures..."
            />
            <select value={regType} onChange={(e) => setRegType(e.target.value)}>
              <option value="">All Component Types</option>
              <option value="checkpoint">Checkpoints</option>
              <option value="diffusion_model">Diffusion Models (Anima / FLUX)</option>
              <option value="lora">LoRAs</option>
              <option value="vae">VAEs</option>
              <option value="text_encoder">Text Encoders</option>
              <option value="controlnet">ControlNet</option>
              <option value="ipadapter">IP-Adapters</option>
              <option value="upscaler">Upscalers</option>
            </select>
            <select value={regArch} onChange={(e) => setRegArch(e.target.value)}>
              <option value="">All Architectures</option>
              <option value="sd15">SD 1.5</option>
              <option value="sdxl">SDXL</option>
              <option value="pony">Pony (SDXL)</option>
              <option value="illustrious">Illustrious (SDXL)</option>
              <option value="anima">Anima Base 1.0</option>
              <option value="flux_schnell">FLUX.1 Schnell</option>
              <option value="flux_dev">FLUX.1 Dev</option>
              <option value="flux">FLUX.1</option>
              <option value="unknown">Unknown</option>
            </select>
            <select value={regSort} onChange={(e) => setRegSort(e.target.value as "name" | "size" | "arch")}>
              <option value="name">Sort: Name</option>
              <option value="size">Sort: Size (Largest)</option>
              <option value="arch">Sort: Architecture</option>
            </select>
          </div>

          {filteredRegistry.length === 0 ? (
            <div className="empty-state">
              <Box size={30} color="var(--accent-violet)" />
              <h3>No matching models in registry</h3>
              <p>Click "Sync Disk Registry" or discover new models to install.</p>
            </div>
          ) : (
            <div className="card-grid">
              {filteredRegistry.map((m) => {
                const isActive = modelsInfo?.active_checkpoint === m.filename;
                const canActivate =
                  m.status === "installed" &&
                  (m.model_type === "checkpoint" || m.model_type === "diffusion_model");
                return (
                  <div
                    key={m.id}
                    className="entity-card"
                    style={{ borderColor: isActive ? "var(--border-accent)" : undefined }}
                  >
                    <div className="entity-body">
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "flex-start" }}>
                        <h4 style={{ wordBreak: "break-word" }}>{m.display_name}</h4>
                        <span
                          className={`badge ${
                            m.status === "installed"
                              ? "completed"
                              : m.status === "missing"
                              ? "failed"
                              : "warn"
                          }`}
                        >
                          {m.status}
                        </span>
                      </div>

                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <span className="badge">{m.architecture_label}</span>
                        <span className="badge training">{m.model_type_label}</span>
                        {m.protected && (
                          <span className="badge completed" title="Protected user-trained LoRA">
                            <Shield size={10} /> Protected
                          </span>
                        )}
                      </div>

                      <div className="entity-meta">
                        <div className="entity-meta-row">
                          <span>File</span>
                          <code title={m.filename}>{m.filename}</code>
                        </div>
                        <div className="entity-meta-row">
                          <span>Size / Source</span>
                          <b>{formatBytes(m.size_bytes)} · {m.source}</b>
                        </div>
                        <div className="entity-meta-row">
                          <span>Detection</span>
                          <span>{m.confidence}</span>
                        </div>
                      </div>

                      <div className="entity-actions">
                        {canActivate && (
                          <button
                            className={isActive ? "btn-secondary btn-sm" : "btn-primary btn-sm"}
                            onClick={() => onSelectActiveCheckpoint(m.filename)}
                          >
                            {isActive ? <CheckCircle2 size={13} /> : <Sparkles size={13} />}
                            {isActive ? "Active" : "Activate"}
                          </button>
                        )}
                        <button
                          className="btn-secondary btn-sm"
                          onClick={() => setDetailModel(m)}
                          title="View details & file path"
                        >
                          <FolderOpen size={13} /> Details
                        </button>
                        <button
                          className="btn-secondary btn-sm"
                          onClick={() => handleRemoveFromLibrary(m)}
                          title="Remove from library (keeps physical file)"
                        >
                          <EyeOff size={13} />
                        </button>
                        <button
                          className="btn-danger btn-sm"
                          onClick={() => handleOpenUninstall(m)}
                          title="Uninstall model file"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: DISCOVER MODELS ==================== */}
      {tab === "discover" && (
        <div>
          <div className="panel">
            <div className="chip-row" style={{ marginBottom: 14 }}>
              <button
                className={`chip ${discoverSource === "civitai" ? "active" : ""}`}
                onClick={() => setDiscoverSource("civitai")}
              >
                Civitai Marketplace
              </button>
              <button
                className={`chip ${discoverSource === "huggingface" ? "active" : ""}`}
                onClick={() => setDiscoverSource("huggingface")}
              >
                Hugging Face Hub
              </button>
              <button
                className={`chip ${discoverSource === "direct" ? "active" : ""}`}
                onClick={() => setDiscoverSource("direct")}
              >
                Direct HTTPS URL
              </button>
            </div>

            {discoverSource !== "direct" ? (
              <div>
                <div className="inline-input-btn">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                    placeholder={
                      discoverSource === "civitai"
                        ? "Search Civitai models (e.g. Realistic Vision, DreamShaper, SDXL, FLUX, Anima)..."
                        : "Search Hugging Face repos (e.g. Anima, FLUX.1-schnell-gguf, Counterfeit)..."
                    }
                  />
                  <button className="btn-primary" onClick={handleSearch} disabled={searching}>
                    {searching ? <RefreshCw size={15} className="spin" /> : <Search size={15} />}
                    Search
                  </button>
                </div>

                {discoverSource === "civitai" && (
                  <div className="controls-row" style={{ marginTop: 10 }}>
                    <select value={civitaiTypeFilter} onChange={(e) => setCivitaiTypeFilter(e.target.value)}>
                      <option value="">All Types</option>
                      <option value="Checkpoint">Checkpoints</option>
                      <option value="LORA">LoRAs</option>
                      <option value="VAE">VAEs</option>
                      <option value="Controlnet">ControlNet</option>
                    </select>
                    <select value={civitaiBaseFilter} onChange={(e) => setCivitaiBaseFilter(e.target.value)}>
                      <option value="">All Base Models</option>
                      <option value="SD 1.5">SD 1.5</option>
                      <option value="SDXL 1.0">SDXL 1.0</option>
                      <option value="Flux.1 S">FLUX.1 Schnell</option>
                      <option value="Flux.1 D">FLUX.1 Dev</option>
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <label className="field-label" style={{ marginTop: 0 }}>Direct HTTPS Model URL</label>
                <div className="inline-input-btn">
                  <input
                    type="text"
                    value={directUrl}
                    onChange={(e) => setDirectUrl(e.target.value)}
                    placeholder="https://huggingface.co/.../model.safetensors"
                  />
                  <button className="btn-secondary" onClick={handleDetectDirect}>
                    <Sparkles size={14} /> Detect Architecture
                  </button>
                </div>
                <div className="controls-row-3" style={{ marginTop: 10 }}>
                  <div className="control">
                    <label className="field-label">Filename</label>
                    <input
                      type="text"
                      value={directFilename}
                      onChange={(e) => setDirectFilename(e.target.value)}
                      placeholder="model.safetensors"
                    />
                  </div>
                  <div className="control">
                    <label className="field-label">Component Type</label>
                    <select value={directType} onChange={(e) => setDirectType(e.target.value)}>
                      <option value="checkpoint">Checkpoint</option>
                      <option value="diffusion_model">Diffusion Model</option>
                      <option value="lora">LoRA</option>
                      <option value="vae">VAE</option>
                      <option value="text_encoder">Text Encoder</option>
                      <option value="controlnet">ControlNet</option>
                      <option value="upscaler">Upscaler</option>
                    </select>
                  </div>
                  <div className="control">
                    <label className="field-label">Architecture</label>
                    <select value={directFamily} onChange={(e) => setDirectFamily(e.target.value)}>
                      <option value="auto">Auto-detect</option>
                      <option value="sd15">SD 1.5</option>
                      <option value="sdxl">SDXL</option>
                      <option value="anima">Anima Base 1.0</option>
                      <option value="flux_schnell">FLUX.1 Schnell</option>
                      <option value="flux_dev">FLUX.1 Dev</option>
                    </select>
                  </div>
                </div>
                {detectionPreview && (
                  <div className="notice-box" style={{ marginTop: 12, justifyContent: "space-between" }}>
                    <div>
                      <b>Detected: {detectionPreview.family_label} · {detectionPreview.type_label}</b>
                      <div className="muted" style={{ fontSize: 11 }}>
                        Confidence: {detectionPreview.confidence} · Target: <code>{detectionPreview.target_directory}</code>
                      </div>
                    </div>
                    <button className="btn-primary btn-sm" onClick={handleStartDirectDownload}>
                      <CloudDownload size={14} /> Download & Install
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Civitai Results */}
          {discoverSource === "civitai" && civitaiResults.length > 0 && (
            <div className="card-grid">
              {civitaiResults.map((m) => {
                const ver = m.versions[0];
                const preview = ver?.previews?.[0];
                const file = ver?.files?.find((f) => f.is_safetensors) || ver?.files?.[0];
                return (
                  <div key={m.id} className="entity-card">
                    <div className="entity-thumb">
                      {preview ? <img src={preview} alt={m.name} /> : <Box size={28} />}
                      <span className="badge badge-overlay">{ver?.base_model || m.type}</span>
                    </div>
                    <div className="entity-body">
                      <h4>{m.name}</h4>
                      <div className="entity-meta">
                        <div className="entity-meta-row">
                          <span>Creator</span>
                          <b>{m.creator || "Community"}</b>
                        </div>
                        <div className="entity-meta-row">
                          <span>Size</span>
                          <b>{file ? formatBytes(file.size_bytes) : "—"}</b>
                        </div>
                        {m.download_count ? (
                          <div className="entity-meta-row">
                            <span>Downloads</span>
                            <span>{m.download_count.toLocaleString()}</span>
                          </div>
                        ) : null}
                      </div>
                      <div className="entity-actions">
                        <button
                          className="btn-primary btn-sm"
                          style={{ flex: 1 }}
                          disabled={!file}
                          onClick={() => handleQueueCivitai(m, 0)}
                        >
                          <CloudDownload size={13} /> Install {m.install_type}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Hugging Face Results */}
          {discoverSource === "huggingface" && (
            <div className="two-col-grid">
              <div className="panel">
                <div className="panel-heading">
                  <h3>Repositories ({hfResults.length})</h3>
                </div>
                {hfResults.length === 0 ? (
                  <p className="muted">Search Hugging Face to browse models and select individual files.</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {hfResults.map((repo) => (
                      <div key={repo.repo_id} className="list-row" style={{ marginBottom: 0 }}>
                        <div style={{ minWidth: 0 }}>
                          <b style={{ fontSize: 13, display: "block" }}>{repo.repo_id}</b>
                          <span className="muted" style={{ fontSize: 11 }}>
                            {repo.family} · {repo.downloads.toLocaleString()} downloads
                            {repo.gated ? " · Gated (HF token required)" : ""}
                          </span>
                        </div>
                        <button
                          className="btn-secondary btn-sm"
                          disabled={inspectingRepo}
                          onClick={() => handleInspectHfRepo(repo.repo_id)}
                        >
                          Inspect Files
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="panel">
                <div className="panel-heading">
                  <h3>{selectedHfRepo ? selectedHfRepo.repo_id : "Select a Repository"}</h3>
                </div>
                {!selectedHfRepo ? (
                  <p className="muted">Click "Inspect Files" to list downloadable .safetensors / .gguf components.</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {selectedHfRepo.files.map((f) => (
                      <div key={f.rfilename} className="list-row" style={{ marginBottom: 0 }}>
                        <div style={{ minWidth: 0 }}>
                          <b style={{ fontSize: 12.5, display: "block", wordBreak: "break-all" }}>
                            {f.rfilename}
                          </b>
                          <span className="muted" style={{ fontSize: 11 }}>
                            {f.size_label} · {f.format.toUpperCase()}
                          </span>
                        </div>
                        <button
                          className="btn-primary btn-sm"
                          onClick={() => handleQueueHfFile(selectedHfRepo, f)}
                        >
                          <CloudDownload size={13} /> Download
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: DOWNLOADS ==================== */}
      {tab === "downloads" && (
        <div className="panel">
          <div className="panel-heading">
            <div>
              <CloudDownload size={17} color="var(--accent-violet)" />
              <h3>Download Queue ({downloads.length})</h3>
            </div>
            <button className="btn-secondary btn-sm" onClick={loadDownloads}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          {downloads.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <CloudDownload size={26} color="var(--accent-violet)" />
              <h3>No downloads queued</h3>
              <p>Discover models or install an architecture blueprint to start downloading.</p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {downloads.map((dl) => (
                <div
                  key={dl.id}
                  style={{
                    background: "var(--surface-input)",
                    border: "1px solid var(--border-glass)",
                    borderRadius: 16,
                    padding: 14,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <div>
                      <b style={{ fontSize: 13.5, display: "block" }}>{dl.model_name}</b>
                      <small className="muted">
                        {dl.filename} · {dl.install_type} · {dl.family}
                        {dl.resumable ? " · Resumable (Range supported)" : ""}
                      </small>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <span
                        className={`badge ${
                          dl.status === "completed"
                            ? "completed"
                            : dl.status === "failed" || dl.status === "cancelled"
                            ? "failed"
                            : "training"
                        }`}
                      >
                        {dl.status}
                      </span>
                      {(dl.status === "downloading" || dl.status === "queued") && (
                        <button
                          className="btn-secondary btn-sm"
                          onClick={() => api.pauseDownload(dl.id).then(loadDownloads)}
                        >
                          <Pause size={12} /> Pause
                        </button>
                      )}
                      {dl.status === "paused" && (
                        <button
                          className="btn-primary btn-sm"
                          onClick={() => api.resumeDownload(dl.id).then(loadDownloads)}
                        >
                          <Play size={12} /> Resume
                        </button>
                      )}
                      {["queued", "downloading", "paused"].includes(dl.status) && (
                        <button
                          className="btn-danger btn-sm"
                          onClick={() => api.civitaiCancelDownload(dl.id).then(loadDownloads)}
                        >
                          <X size={12} /> Cancel
                        </button>
                      )}
                      {(dl.status === "failed" || dl.status === "cancelled") && (
                        <button
                          className="btn-secondary btn-sm"
                          onClick={() => api.civitaiRetryDownload(dl.id).then(loadDownloads)}
                        >
                          <RotateCcw size={12} /> Retry
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="progress-bar-wrap" style={{ marginTop: 10 }}>
                    <div className="progress-bar-fill" style={{ width: `${dl.progress_percent}%` }} />
                  </div>
                  <div className="prompt-hint" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
                    <span>
                      {dl.progress_percent.toFixed(1)}% · {formatBytes(dl.downloaded_bytes)}
                      {dl.total_bytes > 0 ? ` / ${formatBytes(dl.total_bytes)}` : ""}
                      {dl.status === "downloading" && dl.speed_bps > 0
                        ? ` · ${formatBytes(dl.speed_bps)}/s ${formatEta(dl.eta_seconds)}`
                        : ""}
                    </span>
                    {dl.hash_verified === true && (
                      <span style={{ color: "var(--accent-mint)", display: "inline-flex", gap: 4, alignItems: "center" }}>
                        <ShieldCheck size={12} /> SHA256 verified
                      </span>
                    )}
                    {dl.error && <span style={{ color: "var(--accent-rose)" }}>{dl.error}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 4: MODEL DEPENDENCIES (BLUEPRINTS) ==================== */}
      {tab === "dependencies" && (
        <div>
          {hardware && (
            <div className="notice-box" style={{ marginBottom: 16, justifyContent: "space-between", flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Cpu size={16} color="var(--accent-cyan)" />
                <span>
                  Hardware: <b>{hardware.gpu?.name || "GPU"}</b> (
                  {hardware.gpu ? `${Math.round(hardware.gpu.vram_total_mb / 1024)} GB VRAM` : "—"} ·{" "}
                  {hardware.ram_total_gb ?? 16} GB RAM) ·{" "}
                  <b>{hardware.disk_free_gb} GB</b> disk free
                </span>
              </div>
              <span className="muted" style={{ fontSize: 11.5 }}>
                Shared components (e.g. clip_l, t5xxl_fp8, ae.safetensors) are automatically reused across models.
              </span>
            </div>
          )}

          <div className="card-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(330px, 1fr))" }}>
            {blueprints.map((bp) => (
              <div key={bp.id} className="entity-card">
                <div className="entity-body">
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                    <h4>{bp.name}</h4>
                    <span className={`badge ${bp.ready ? "completed" : "warn"}`}>
                      {bp.ready ? "Ready" : "Missing Deps"}
                    </span>
                  </div>
                  <p className="muted" style={{ margin: 0, lineHeight: 1.45, fontSize: 12 }}>
                    {bp.description}
                  </p>

                  <div className="entity-meta">
                    <div className="entity-meta-row">
                      <span>Est. VRAM / RAM</span>
                      <b>~{bp.vram_estimate_gb} GB VRAM · {bp.ram_estimate_gb} GB RAM</b>
                    </div>
                    <div className="entity-meta-row">
                      <span>6 GB Low-VRAM Mode</span>
                      <span>
                        {bp.low_vram_supported ? "Supported" : "May OOM"}
                        {bp.quantization_required ? " (Quantized)" : ""}
                      </span>
                    </div>
                    {!bp.ready && (
                      <div className="entity-meta-row">
                        <span>Missing Download Size</span>
                        <b style={{ color: "var(--accent-amber)" }}>{formatBytes(bp.missing_bytes)}</b>
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                    {bp.components.map((c) => (
                      <div key={c.role} className="list-row" style={{ padding: "8px 10px", marginBottom: 0 }}>
                        <div style={{ minWidth: 0 }}>
                          <b style={{ fontSize: 12, display: "block" }}>{c.label}</b>
                          <small className="muted" style={{ fontSize: 10.5 }}>
                            {c.installed_filename || c.default_filename} · {formatBytes(c.size_bytes)}
                          </small>
                        </div>
                        <span className={`badge ${c.installed ? "completed" : "failed"}`}>
                          {c.installed ? "Installed" : "Missing"}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="entity-actions">
                    {bp.ready ? (
                      <span className="muted" style={{ fontSize: 12 }}>
                        All required components are installed and verified.
                      </span>
                    ) : (
                      <button
                        className="btn-primary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => setConfirmBlueprint(bp)}
                      >
                        <CloudDownload size={13} /> Install Missing ({formatBytes(bp.missing_bytes)})
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== TAB 5: STORAGE MANAGER ==================== */}
      {tab === "storage" && storage && (
        <div>
          <div className="stats-grid">
            <div className="stat-card">
              <span className="eyebrow">Available Disk Space</span>
              <strong>{formatBytes(storage.disk_free_bytes)}</strong>
              <span>of {formatBytes(storage.disk_total_bytes)} total</span>
            </div>
            <div className="stat-card">
              <span className="eyebrow">Installed Models</span>
              <strong>{storage.total_models}</strong>
              <span>Across all ComfyUI folders</span>
            </div>
            <div className="stat-card">
              <span className="eyebrow">Checkpoints & Diffusion</span>
              <strong>
                {formatBytes(
                  (storage.categories.checkpoints || 0) +
                    (storage.categories.diffusion_models || 0)
                )}
              </strong>
              <span>Base generation weights</span>
            </div>
            <div className="stat-card">
              <span className="eyebrow">LoRAs / Encoders / VAE</span>
              <strong>
                {formatBytes(
                  (storage.categories.loras || 0) +
                    (storage.categories.text_encoders || 0) +
                    (storage.categories.vae || 0)
                )}
              </strong>
              <span>Adapters & supporting weights</span>
            </div>
          </div>

          <div className="two-col-grid">
            <div className="panel">
              <div className="panel-heading">
                <h3>Storage Breakdown</h3>
              </div>
              {Object.entries(storage.categories).map(([cat, bytes]) => (
                <div key={cat} className="connection-row">
                  <span style={{ textTransform: "capitalize" }}>{cat.replace(/_/g, " ")}</span>
                  <b>{formatBytes(bytes)}</b>
                </div>
              ))}
            </div>

            <div className="panel">
              <div className="panel-heading">
                <h3>Cleanup & Diagnostics</h3>
                {storage.incomplete_downloads.length > 0 && (
                  <button className="btn-secondary btn-sm" onClick={handleCleanupIncomplete}>
                    Clean Incomplete (.part)
                  </button>
                )}
              </div>
              <div className="connection-row">
                <span>Large Model Files (&ge; 1.5 GB)</span>
                <b>{storage.large_files.length}</b>
              </div>
              <div className="connection-row">
                <span>Missing Registry Entries</span>
                <b>{storage.missing_files.length}</b>
              </div>
              <div className="connection-row">
                <span>Duplicate Filenames</span>
                <b>{storage.duplicates.length}</b>
              </div>
              <div className="connection-row">
                <span>Incomplete Downloads (.part)</span>
                <b>{storage.incomplete_downloads.length}</b>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODEL DETAILS MODAL ==================== */}
      {detailModel && (
        <div className="modal-backdrop" onClick={() => setDetailModel(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{detailModel.display_name}</h3>
              <button className="btn-secondary btn-sm" onClick={() => setDetailModel(null)}>
                <X size={14} />
              </button>
            </div>
            <div className="connection-row">
              <span>Architecture</span>
              <b>{detailModel.architecture_label}</b>
            </div>
            <div className="connection-row">
              <span>Type</span>
              <b>{detailModel.model_type_label}</b>
            </div>
            <div className="connection-row">
              <span>Size</span>
              <b>{formatBytes(detailModel.size_bytes)}</b>
            </div>
            <div className="connection-row">
              <span>Origin</span>
              <b>{detailModel.origin}</b>
            </div>
            <div className="connection-row">
              <span>Detection Evidence</span>
              <span>{detailModel.evidence}</span>
            </div>
            <div style={{ marginTop: 12 }}>
              <span className="eyebrow">Local File Location</span>
              <code style={{ display: "block", marginTop: 4, fontSize: 11, wordBreak: "break-all" }}>
                {detailModel.install_path}
              </code>
            </div>
          </div>
        </div>
      )}

      {/* ==================== BLUEPRINT CONFIRM MODAL ==================== */}
      {confirmBlueprint && (
        <div className="modal-backdrop" onClick={() => setConfirmBlueprint(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Install {confirmBlueprint.name}?</h3>
              <button className="btn-secondary btn-sm" onClick={() => setConfirmBlueprint(null)}>
                <X size={14} />
              </button>
            </div>
            <p className="muted" style={{ lineHeight: 1.55 }}>
              This will download <b>{formatBytes(confirmBlueprint.missing_bytes)}</b> of missing
              components into your ComfyUI model folders.
            </p>
            <div className="connection-row">
              <span>Est. VRAM / RAM</span>
              <b>~{confirmBlueprint.vram_estimate_gb} GB VRAM · {confirmBlueprint.ram_estimate_gb} GB RAM</b>
            </div>
            {confirmBlueprint.requires_hf_token && (
              <div className="notice-box" style={{ marginTop: 10 }}>
                <AlertTriangle size={15} color="var(--accent-amber)" />
                <span>Requires Hugging Face token & accepted license in Settings.</span>
              </div>
            )}
            <div className="image-actions" style={{ justifyContent: "flex-end", marginTop: 18 }}>
              <button className="btn-secondary" onClick={() => setConfirmBlueprint(null)}>
                Cancel
              </button>
              <button className="btn-primary" onClick={() => handleInstallBlueprint(confirmBlueprint)}>
                <CloudDownload size={14} /> Confirm & Queue Downloads
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SAFE UNINSTALL MODAL ==================== */}
      {uninstallPreview && (
        <div className="modal-backdrop" onClick={() => setUninstallPreview(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AlertTriangle size={18} color="var(--accent-rose)" />
                <h3>Uninstall {uninstallPreview.filename}?</h3>
              </div>
              <button className="btn-secondary btn-sm" onClick={() => setUninstallPreview(null)}>
                <X size={14} />
              </button>
            </div>

            <div className="connection-row">
              <span>Disk Space Recovered</span>
              <b>{formatBytes(uninstallPreview.recoverable_bytes)}</b>
            </div>
            <div style={{ marginTop: 8 }}>
              <span className="eyebrow">Exact File(s) to Delete</span>
              {uninstallPreview.files_to_delete.map((f) => (
                <code key={f} style={{ display: "block", fontSize: 11, marginTop: 4, wordBreak: "break-all" }}>
                  {f}
                </code>
              ))}
            </div>

            {uninstallPreview.warnings.map((w, i) => (
              <div key={i} className="notice-box" style={{ marginTop: 10 }}>
                <AlertTriangle size={14} color="var(--accent-amber)" style={{ flexShrink: 0 }} />
                <span>{w}</span>
              </div>
            ))}

            {uninstallPreview.blocked_reasons.map((b, i) => (
              <div key={i} className="status-message error" style={{ marginTop: 10 }}>
                <span>{b}</span>
              </div>
            ))}

            {uninstallPreview.protected && (
              <label className="checkbox-row" style={{ marginTop: 12 }}>
                <input
                  type="checkbox"
                  checked={confirmProtected}
                  onChange={(e) => setConfirmProtected(e.target.checked)}
                />
                <span>I confirm deleting this protected user-trained LoRA weight file (character records & datasets remain safe).</span>
              </label>
            )}

            {uninstallPreview.shared_dependents.length > 0 && (
              <label className="checkbox-row" style={{ marginTop: 10 }}>
                <input
                  type="checkbox"
                  checked={confirmShared}
                  onChange={(e) => setConfirmShared(e.target.checked)}
                />
                <span>
                  I confirm removing a shared component used by {uninstallPreview.shared_dependents.join(", ")}.
                </span>
              </label>
            )}

            <div className="image-actions" style={{ justifyContent: "flex-end", marginTop: 18 }}>
              <button className="btn-secondary" onClick={() => setUninstallPreview(null)}>
                Cancel
              </button>
              <button
                className="btn-danger"
                disabled={
                  uninstalling ||
                  !uninstallPreview.can_uninstall ||
                  (uninstallPreview.protected && !confirmProtected) ||
                  (uninstallPreview.shared_dependents.length > 0 && !confirmShared)
                }
                onClick={handleConfirmUninstall}
              >
                {uninstalling ? "Uninstalling..." : "Uninstall Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
