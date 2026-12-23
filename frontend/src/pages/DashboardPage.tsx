import {
  Aperture,
  Cpu,
  GraduationCap,
  Images,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";
import { apiUrl, formatBytes } from "../api";
import type {
  Character,
  ComfyStatus,
  GalleryItem,
  PageId,
  TrainingJob,
} from "../types";

type DashboardPageProps = {
  backendOk: boolean;
  comfy: ComfyStatus;
  characters: Character[];
  loraCount: number;
  gallery: GalleryItem[];
  trainingJobs: TrainingJob[];
  onNavigate: (page: PageId) => void;
  onGenerateWithCharacter: (char: Character) => void;
  onOpenGalleryItem: (item: GalleryItem) => void;
};

export function DashboardPage({
  backendOk,
  comfy,
  characters,
  loraCount,
  gallery,
  trainingJobs,
  onNavigate,
  onGenerateWithCharacter,
  onOpenGalleryItem,
}: DashboardPageProps) {
  const gpu = comfy.stats?.devices?.[0];
  const activeJob = trainingJobs.find((j) => j.status === "running");

  return (
    <div>
      <section className="intro">
        <div>
          <div className="eyebrow">Local Creative Workspace</div>
          <h2>
            Your imagination,
            <br />
            <em>rendered locally.</em>
          </h2>
          <p>
            Train custom character LoRAs, generate images, edit scenes, and browse your
            persistent gallery — all inside one studio.
          </p>
          <div className="quick-actions">
            <button className="btn-primary" onClick={() => onNavigate("generate")}>
              <Sparkles size={15} /> Generate image
            </button>
            <button className="btn-secondary" onClick={() => onNavigate("train")}>
              <GraduationCap size={15} /> Train character
            </button>
            <button className="btn-secondary" onClick={() => onNavigate("edit")}>
              <Wand2 size={15} /> Edit image
            </button>
          </div>
        </div>
        <div className="intro-mark">
          <Aperture size={96} strokeWidth={0.7} />
        </div>
      </section>

      {activeJob && (
        <div className="panel" style={{ marginBottom: 20, borderColor: "#4f3f7a" }}>
          <div className="panel-heading" style={{ marginBottom: 10 }}>
            <div>
              <span className="badge training">{activeJob.stage_label}</span>
              <h3>Training {activeJob.character_name}</h3>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => onNavigate("train")}>
              View live progress
            </button>
          </div>
          <div className="progress-bar-wrap">
            <div
              className="progress-bar-fill"
              style={{ width: `${activeJob.progress_percent}%` }}
            />
          </div>
          <div className="prompt-hint" style={{ justifyContent: "space-between" }}>
            <span>
              {activeJob.progress_percent.toFixed(0)}% · Step {activeJob.current_step} /{" "}
              {activeJob.total_steps || "?"}
            </span>
            <span>ETA: {activeJob.eta || "calculating..."}</span>
          </div>
        </div>
      )}

      <div className="stats-grid">
        <div className="stat-card">
          <span className="eyebrow">Trained Characters</span>
          <strong>{characters.filter((c) => c.lora_available).length}</strong>
          <span>{characters.length} total in library</span>
        </div>
        <div className="stat-card">
          <span className="eyebrow">Available LoRAs</span>
          <strong>{loraCount}</strong>
          <span>Synced from ComfyUI folder</span>
        </div>
        <div className="stat-card">
          <span className="eyebrow">Gallery Images</span>
          <strong>{gallery.length}</strong>
          <span>Saved permanently locally</span>
        </div>
        <div className="stat-card">
          <span className="eyebrow">Engine Status</span>
          <strong style={{ color: backendOk && comfy.connected ? "#7ae2b1" : "#ff9c9c" }}>
            {backendOk && comfy.connected ? "Ready" : "Offline"}
          </strong>
          <span>{comfy.connected ? "ComfyUI connected" : "Start ComfyUI to generate"}</span>
        </div>
      </div>

      <div className="two-col-grid">
        <div className="panel">
          <div className="panel-heading">
            <div>
              <Images size={17} color="#b49aff" />
              <h3>Recent creations</h3>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => onNavigate("gallery")}>
              Open Gallery
            </button>
          </div>

          {gallery.length > 0 ? (
            <div className="recent-strip">
              {gallery.slice(0, 8).map((item) => (
                <button
                  key={item.id}
                  className="recent-tile"
                  onClick={() => onOpenGalleryItem(item)}
                  title={item.prompt}
                >
                  <img src={apiUrl(item.image_url)} alt={item.prompt} />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state" style={{ padding: "28px 18px" }}>
              <Sparkles size={24} color="#7e66bf" />
              <h3>No generated images yet</h3>
              <p>Create your first image and it will automatically appear here and in the Gallery.</p>
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-heading">
            <div>
              <Cpu size={17} color="#b49aff" />
              <h3>Hardware & Engine</h3>
            </div>
          </div>
          <div className="connection-row">
            <span>FastAPI Backend</span>
            <b>{backendOk ? "Online (127.0.0.1:8000)" : "Offline"}</b>
          </div>
          <div className="connection-row">
            <span>ComfyUI</span>
            <b>{comfy.connected ? `Connected (${comfy.url})` : "Disconnected"}</b>
          </div>
          <div className="connection-row">
            <span>GPU</span>
            <b>{gpu ? gpu.name.replace(/^cuda:\d+\s*/, "").split(":")[0] : "—"}</b>
          </div>
          {gpu && (
            <div className="connection-row">
              <span>VRAM</span>
              <b>
                {formatBytes(gpu.vram_free)} free / {formatBytes(gpu.vram_total)}
              </b>
            </div>
          )}
          {comfy.stats?.system?.comfyui_version && (
            <div className="connection-row">
              <span>ComfyUI Version</span>
              <code>{comfy.stats.system.comfyui_version}</code>
            </div>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div>
            <Users size={17} color="#b49aff" />
            <h3>Your characters</h3>
          </div>
          <button className="btn-secondary btn-sm" onClick={() => onNavigate("characters")}>
            Manage characters
          </button>
        </div>
        {characters.length > 0 ? (
          <div className="card-grid">
            {characters.slice(0, 4).map((char) => (
              <div key={char.id} className="entity-card">
                <div className="entity-thumb">
                  {char.thumbnail_url ? (
                    <img src={apiUrl(char.thumbnail_url)} alt={char.name} />
                  ) : (
                    <Users size={30} />
                  )}
                  <span className={`badge badge-overlay ${char.status}`}>
                    {char.status}
                  </span>
                </div>
                <div className="entity-body">
                  <h4>{char.name}</h4>
                  {char.trigger_word && (
                    <div>
                      <span className="trigger-pill">{char.trigger_word}</span>
                    </div>
                  )}
                  <div className="entity-actions">
                    <button
                      className="btn-primary btn-sm"
                      disabled={!char.lora_available}
                      onClick={() => onGenerateWithCharacter(char)}
                    >
                      <Sparkles size={13} /> Generate
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-state" style={{ padding: "28px 18px" }}>
            <GraduationCap size={24} color="#7e66bf" />
            <h3>No trained characters yet</h3>
            <p>Upload reference images on the Train Character page to create your first custom LoRA.</p>
          </div>
        )}
      </div>
    </div>
  );
}
