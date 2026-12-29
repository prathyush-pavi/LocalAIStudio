import {
  Aperture,
  CloudDownload,
  Cpu,
  FolderArchive,
  GraduationCap,
  Images,
  Layers3,
  LayoutDashboard,
  RefreshCw,
  Settings2,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";
import type { ComfyStatus, PageId } from "../types";

type SidebarProps = {
  page: PageId;
  onNavigate: (page: PageId) => void;
  backendOk: boolean;
  comfy: ComfyStatus;
  checkpointCount: number;
  loraCount: number;
  datasetCount: number;
  characterCount: number;
  galleryCount: number;
  activeDownloads: number;
  isTrainingActive: boolean;
  onRefresh: () => void;
};

export function Sidebar({
  page,
  onNavigate,
  backendOk,
  comfy,
  checkpointCount,
  loraCount,
  datasetCount,
  characterCount,
  galleryCount,
  activeDownloads,
  isTrainingActive,
  onRefresh,
}: SidebarProps) {
  const navItems: {
    id: PageId;
    label: string;
    icon: typeof Sparkles;
    badge?: string | number;
    live?: boolean;
  }[] = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "generate", label: "Image Generation", icon: Sparkles },
    { id: "edit", label: "Image Editing", icon: Wand2 },
    {
      id: "checkpoints",
      label: "Checkpoint Library",
      icon: Cpu,
      badge: checkpointCount > 0 ? checkpointCount : undefined,
    },
    {
      id: "loras",
      label: "LoRA Library",
      icon: Layers3,
      badge: loraCount > 0 ? loraCount : undefined,
    },
    {
      id: "datasets",
      label: "Dataset Manager",
      icon: FolderArchive,
      badge: datasetCount > 0 ? datasetCount : undefined,
    },
    {
      id: "train",
      label: "Character Training",
      icon: GraduationCap,
      badge: isTrainingActive ? "LIVE" : undefined,
      live: isTrainingActive,
    },
    {
      id: "characters",
      label: "Characters",
      icon: Users,
      badge: characterCount > 0 ? characterCount : undefined,
    },
    {
      id: "civitai",
      label: "Model Downloads",
      icon: CloudDownload,
      badge: activeDownloads > 0 ? activeDownloads : undefined,
      live: activeDownloads > 0,
    },
    {
      id: "gallery",
      label: "Gallery",
      icon: Images,
      badge: galleryCount > 0 ? galleryCount : undefined,
    },
    { id: "settings", label: "Settings & Diagnostics", icon: Settings2 },
  ];

  return (
    <aside className="sidebar">
      <button className="brand" onClick={() => onNavigate("dashboard")}>
        <div className="brand-icon">
          <Aperture size={20} />
        </div>
        <div>
          <b>LOCALAI</b>
          <span>STUDIO v0.7</span>
        </div>
      </button>

      <div className="nav-label">Workspace</div>
      {navItems.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            className={`nav ${page === item.id ? "active" : ""}`}
            onClick={() => onNavigate(item.id)}
            title={item.label}
          >
            <Icon size={17} />
            <span>{item.label}</span>
            {item.badge !== undefined && (
              <span className={`nav-badge ${item.live ? "live" : ""}`}>
                {item.badge}
              </span>
            )}
          </button>
        );
      })}

      <div className="sidebar-bottom">
        <div className="nav-label">Local Engine</div>
        <div className="engine-card">
          <div className="engine-line">
            <span className={`dot ${backendOk ? "good" : "bad"}`} />
            <span>Backend</span>
            <b>{backendOk ? "Ready" : "Offline"}</b>
          </div>
          <div className="engine-line">
            <span className={`dot ${comfy.connected ? "good" : "bad"}`} />
            <span>ComfyUI</span>
            <b>{comfy.connected ? "Ready" : "Stopped"}</b>
          </div>
          <div className="engine-line">
            <Cpu size={11} />
            <span>Mode</span>
            <b>Browser</b>
          </div>
        </div>
        <button className="nav" onClick={onRefresh} title="Refresh status">
          <RefreshCw size={16} />
          <span>Refresh status</span>
        </button>
      </div>
    </aside>
  );
}
