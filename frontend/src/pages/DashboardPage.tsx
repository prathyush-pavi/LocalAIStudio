import {
  Aperture,
  Cpu,
  GraduationCap,
  Heart,
  Images,
  Layers3,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";
import { apiUrl, formatBytes } from "../api";
import { useFavorites } from "../preferences";
import type {
  Character,
  ComfyStatus,
  GalleryItem,
  ModelDetail,
  ModelsInfo,
  PageId,
  TrainingJob,
} from "../types";

type DashboardPageProps = {
  backendOk: boolean;
  comfy: ComfyStatus;
  characters: Character[];
  modelsInfo: ModelsInfo | null;
  gallery: GalleryItem[];
  trainingJobs: TrainingJob[];
  onNavigate: (page: PageId) => void;
  onGenerateWithCharacter: (char: Character) => void;
  onSelectCheckpoint: (filename: string) => void;
  onUseLora: (lora: ModelDetail) => void;
  onOpenGalleryItem: (item: GalleryItem) => void;
};

export function DashboardPage({
  backendOk,
  comfy,
  characters,
  modelsInfo,
  gallery,
  trainingJobs,
  onNavigate,
  onGenerateWithCharacter,
  onSelectCheckpoint,
  onUseLora,
  onOpenGalleryItem,
}: DashboardPageProps) {
  const gpu = comfy.stats?.devices?.[0];
  const activeJob = trainingJobs.find((j) => j.status === "running");
  const latestJob = activeJob || trainingJobs[0] || null;

  const { isFavorite: isFavCkpt } = useFavorites("checkpoints");
  const { isFavorite: isFavLora } = useFavorites("loras");

  const checkpoints = modelsInfo?.checkpoint_details ?? [];
  const featuredCheckpoints = [...checkpoints]
    .sort((a, b) => {
      if (a.filename === modelsInfo?.active_checkpoint) return -1;
      if (b.filename === modelsInfo?.active_checkpoint) return 1;
      return Number(isFavCkpt(b.filename)) - Number(isFavCkpt(a.filename));
    })
    .slice(0, 4);

  const loras = modelsInfo?.loras ?? [];
  const featuredLoras = [...loras]
    .sort((a, b) => Number(isFavLora(b.filename)) - Number(isFavLora(a.filename)))
    .slice(0, 4);

  return (
    <div>
      <section className="intro">
        <div>
          <div className="eyebrow">Local Creative Studio</div>
          <h2>
            Your imagination,
            <br />
            <em>rendered locally.</em>
          </h2>
          <p>
            Create artwork, fine-tune custom character LoRAs, and curate your visual
            portfolio with complete local privacy.
          </p>
          <div className="quick-actions">
            <button className="btn-primary" onClick={() => onNavigate("generate")}>
              <Sparkles size={15} /> Create Image
            </button>
            <button className="btn-secondary" onClick={() => onNavigate("edit")}>
              <Wand2 size={15} /> Image Editor
            </button>
            <button className="btn-secondary" onClick={() => onNavigate("train")}>
              <GraduationCap size={15} /> Train Character
            </button>
          </div>
        </div>
        <div className="intro-mark" aria-hidden="true">
          <Aperture size={108} strokeWidth={0.75} />
        </div>
      </section>

      {latestJob && (
        <div className="panel" style={{ borderColor: activeJob ? "var(--border-accent)" : undefined }}>
          <div className="panel-heading" style={{ marginBottom: activeJob ? 10 : 4 }}>
            <div>
              <span
                className={`badge ${
                  latestJob.status === "running"
                    ? "training"
                    : latestJob.status === "completed"
                    ? "completed"
                    : "failed"
                }`}
              >
                {latestJob.status === "running" ? latestJob.stage_label : latestJob.status}
              </span>
              <h3>
                {activeJob
                  ? `Training ${latestJob.character_name}`
                  : `Latest Training: ${latestJob.character_name}`}
              </h3>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => onNavigate("train")}>
              {activeJob ? "View live progress" : "Open Trainer"}
            </button>
          </div>
          {activeJob ? (
            <>
              <div className="progress-bar-wrap">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${latestJob.progress_percent}%` }}
                />
              </div>
              <div className="prompt-hint" style={{ justifyContent: "space-between" }}>
                <span>
                  {latestJob.progress_percent.toFixed(0)}% · Step {latestJob.current_step} /{" "}
                  {latestJob.total_steps || "?"}
                </span>
                <span>ETA: {latestJob.eta || "calculating..."}</span>
              </div>
            </>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              Trigger word: <code>{latestJob.trigger_word}</code> · {latestJob.epochs ?? "—"} epochs ·{" "}
              {latestJob.total_steps || "—"} steps
            </p>
          )}
        </div>
      )}

      <div className="two-col-grid">
        <div className="panel">
          <div className="panel-heading">
            <div>
              <Images size={17} color="var(--accent-violet)" />
              <h3>Recent Artwork</h3>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => onNavigate("gallery")}>
              Open Gallery ({gallery.length})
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
                  <img src={apiUrl(item.image_url)} alt={item.prompt} loading="lazy" />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state" style={{ padding: "28px 18px" }}>
              <Sparkles size={24} color="var(--accent-violet)" />
              <h3>No generated artwork yet</h3>
              <p>Create your first image and it will appear here and in your Gallery.</p>
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-heading">
            <div>
              <Cpu size={17} color="var(--accent-cyan)" />
              <h3>System & Engine</h3>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => onNavigate("settings")}>
              Diagnostics
            </button>
          </div>
          <div className="connection-row">
            <span>FastAPI Backend</span>
            <b>
              <span className={`dot ${backendOk ? "good" : "bad"}`} style={{ marginRight: 6 }} />
              {backendOk ? "Online" : "Offline"}
            </b>
          </div>
          <div className="connection-row">
            <span>ComfyUI Engine</span>
            <b>
              <span className={`dot ${comfy.connected ? "good" : "bad"}`} style={{ marginRight: 6 }} />
              {comfy.connected ? "Connected" : "Disconnected"}
            </b>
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
          <div className="connection-row">
            <span>Active Checkpoint</span>
            <code>
              {modelsInfo?.active_checkpoint
                ? modelsInfo.active_checkpoint.replace(/\.safetensors$/i, "")
                : "None"}
            </code>
          </div>
        </div>
      </div>

      <div className="two-col-grid">
        <div className="panel">
          <div className="panel-heading">
            <div>
              <Cpu size={17} color="var(--accent-violet)" />
              <h3>Checkpoints</h3>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => onNavigate("checkpoints")}>
              All ({checkpoints.length})
            </button>
          </div>
          {featuredCheckpoints.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {featuredCheckpoints.map((ckpt) => {
                const isActive = ckpt.filename === modelsInfo?.active_checkpoint;
                return (
                  <div key={ckpt.filename} className="list-row" style={{ marginBottom: 0 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <b
                          style={{
                            fontSize: 13,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {ckpt.filename.replace(/\.safetensors$/i, "")}
                        </b>
                        {isFavCkpt(ckpt.filename) && (
                          <Heart size={12} fill="var(--accent-pink)" color="var(--accent-pink)" />
                        )}
                      </div>
                      <span className="muted" style={{ fontSize: 11 }}>
                        {ckpt.family_label} · {formatBytes(ckpt.size_bytes)}
                      </span>
                    </div>
                    {isActive ? (
                      <span className="badge completed">Active</span>
                    ) : (
                      <button
                        className="btn-secondary btn-sm"
                        onClick={() => onSelectCheckpoint(ckpt.filename)}
                      >
                        Activate
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="muted">No checkpoints detected yet.</p>
          )}
        </div>

        <div className="panel">
          <div className="panel-heading">
            <div>
              <Layers3 size={17} color="var(--accent-pink)" />
              <h3>LoRAs & Styles</h3>
            </div>
            <button className="btn-secondary btn-sm" onClick={() => onNavigate("loras")}>
              All ({loras.length})
            </button>
          </div>
          {featuredLoras.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {featuredLoras.map((lora) => (
                <div key={lora.filename} className="list-row" style={{ marginBottom: 0 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <b
                        style={{
                          fontSize: 13,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {lora.character_name || lora.filename.replace(/\.safetensors$/i, "")}
                      </b>
                      {isFavLora(lora.filename) && (
                        <Heart size={12} fill="var(--accent-pink)" color="var(--accent-pink)" />
                      )}
                    </div>
                    <span className="muted" style={{ fontSize: 11 }}>
                      {lora.family_label}
                      {lora.trigger_word ? ` · ${lora.trigger_word}` : ""}
                    </span>
                  </div>
                  <button
                    className="btn-secondary btn-sm"
                    onClick={() => onUseLora(lora)}
                  >
                    Use
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">No LoRAs installed yet.</p>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-heading">
          <div>
            <Users size={17} color="var(--accent-violet)" />
            <h3>Character Shortcuts</h3>
          </div>
          <button className="btn-secondary btn-sm" onClick={() => onNavigate("characters")}>
            Manage characters ({characters.length})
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
            <GraduationCap size={24} color="var(--accent-violet)" />
            <h3>No trained characters yet</h3>
            <p>Upload reference images on the Character Training page to create your first custom LoRA.</p>
          </div>
        )}
      </div>
    </div>
  );
}
