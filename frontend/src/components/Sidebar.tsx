import {
  Aperture,
  Box,
  ChevronLeft,
  ChevronRight,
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
  expanded: boolean;
  mobileOpen: boolean;
  onToggleExpand: () => void;
  onCloseMobile: () => void;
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

type NavItem = {
  id: PageId;
  label: string;
  icon: typeof Sparkles;
  badge?: string | number;
  live?: boolean;
};

export function Sidebar({
  page,
  expanded,
  mobileOpen,
  onToggleExpand,
  onCloseMobile,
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
  const sections: { title: string; items: NavItem[] }[] = [
    {
      title: "Workspace",
      items: [
        { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
        { id: "generate", label: "Generate", icon: Sparkles },
        { id: "edit", label: "Image Editor", icon: Wand2 },
        {
          id: "gallery",
          label: "Gallery",
          icon: Images,
          badge: galleryCount > 0 ? galleryCount : undefined,
        },
      ],
    },
    {
      title: "Libraries",
      items: [
        {
          id: "model-manager",
          label: "Model Manager",
          icon: Box,
          badge: activeDownloads > 0 ? activeDownloads : undefined,
          live: activeDownloads > 0,
        },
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
          id: "civitai",
          label: "Model Downloads",
          icon: CloudDownload,
          badge: activeDownloads > 0 ? activeDownloads : undefined,
          live: activeDownloads > 0,
        },
      ],
    },
    {
      title: "Management",
      items: [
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
        { id: "settings", label: "Settings & Diagnostics", icon: Settings2 },
      ],
    },
  ];

  function handleSelect(id: PageId) {
    onNavigate(id);
    onCloseMobile();
  }

  return (
    <aside
      className={`sidebar ${expanded ? "expanded" : ""} ${mobileOpen ? "mobile-open" : ""}`}
      aria-label="Primary Navigation"
    >
      <div className="sidebar-top">
        <button
          className="brand"
          onClick={() => handleSelect("dashboard")}
          title="LocalAI Studio"
        >
          <div className="brand-icon">
            <Aperture size={21} />
          </div>
          {expanded && (
            <div className="brand-text">
              <b>LOCALAI</b>
              <span>STUDIO</span>
            </div>
          )}
        </button>

        <button
          className="sidebar-toggle"
          onClick={onToggleExpand}
          aria-label={expanded ? "Collapse navigation rail" : "Expand navigation rail"}
          title={expanded ? "Collapse sidebar" : "Expand sidebar"}
        >
          {expanded ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
        </button>
      </div>

      <div className="sidebar-scroll">
        {sections.map((section, sIdx) => (
          <div key={section.title} className="nav-group">
            {sIdx > 0 && <div className="nav-divider" />}
            <div className="nav-label">{section.title}</div>
            {section.items.map((item) => {
              const Icon = item.icon;
              const isActive = page === item.id;
              return (
                <button
                  key={item.id}
                  className={`nav ${isActive ? "active" : ""}`}
                  onClick={() => handleSelect(item.id)}
                  data-tooltip={item.label}
                  aria-current={isActive ? "page" : undefined}
                >
                  <Icon size={18} />
                  <span className="nav-text">{item.label}</span>
                  {item.badge !== undefined && (
                    <span className={`nav-badge ${item.live ? "live" : ""}`}>
                      {item.badge}
                    </span>
                  )}
                  {item.live && <span className="nav-dot-indicator" />}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="sidebar-bottom">
        {expanded && (
          <div className="engine-card">
            <div className="engine-line">
              <span className={`dot ${backendOk ? "good" : "bad"}`} />
              <span>Backend</span>
              <b>{backendOk ? "Online" : "Offline"}</b>
            </div>
            <div className="engine-line">
              <span className={`dot ${comfy.connected ? "good" : "bad"}`} />
              <span>ComfyUI</span>
              <b>{comfy.connected ? "Ready" : "Stopped"}</b>
            </div>
          </div>
        )}
        <button
          className="nav"
          onClick={onRefresh}
          data-tooltip="Refresh studio status"
          title="Refresh status"
        >
          <RefreshCw size={17} />
          <span className="nav-text">Refresh status</span>
        </button>
      </div>
    </aside>
  );
}
