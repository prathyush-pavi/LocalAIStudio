import {
  Download,
  Repeat2,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { apiUrl, downloadUrl, formatDate } from "../api";
import type { GalleryItem } from "../types";

type ImageLightboxProps = {
  item: GalleryItem;
  onClose: () => void;
  onReusePrompt: (item: GalleryItem) => void;
  onVariation: (item: GalleryItem) => void;
  onEdit: (item: GalleryItem) => void;
  onDelete: (item: GalleryItem) => void;
};

export function ImageLightbox({
  item,
  onClose,
  onReusePrompt,
  onVariation,
  onEdit,
  onDelete,
}: ImageLightboxProps) {
  const fullUrl = apiUrl(item.image_url);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h3>{item.mode === "edit" ? "Edited Image" : "Generated Image"}</h3>
            <span className={`badge ${item.mode === "edit" ? "training" : "completed"}`}>
              {item.mode === "edit" ? "img2img Edit" : "Generated"}
            </span>
          </div>
          <button className="btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="lightbox-layout">
          <div className="lightbox-img-wrap">
            <img src={fullUrl} alt={item.prompt || "Generated image"} />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <span className="eyebrow">Prompt</span>
              <p
                style={{
                  fontSize: 12.5,
                  lineHeight: 1.55,
                  color: "var(--text-primary)",
                  margin: "6px 0 0",
                  maxHeight: 140,
                  overflowY: "auto",
                }}
              >
                {item.prompt || "—"}
              </p>
            </div>

            {item.negative_prompt && (
              <div>
                <span className="eyebrow">Negative Prompt</span>
                <p
                  className="muted"
                  style={{ margin: "5px 0 0", maxHeight: 72, overflowY: "auto" }}
                >
                  {item.negative_prompt}
                </p>
              </div>
            )}

            <div style={{ borderTop: "1px solid var(--border-glass)", paddingTop: 10 }}>
              {item.checkpoint_name && (
                <div className="connection-row">
                  <span>Checkpoint</span>
                  <code>{item.checkpoint_name}</code>
                </div>
              )}
              <div className="connection-row">
                <span>LoRAs</span>
                <b>
                  {item.loras && item.loras.length > 0
                    ? item.loras.map((l) => `${l.character_name || l.lora_name} (${l.strength_model.toFixed(2)})`).join(", ")
                    : item.character_name || item.lora_name || "Base model"}
                </b>
              </div>
              {item.sampler_name && (
                <div className="connection-row">
                  <span>Sampler</span>
                  <code>{item.sampler_name}{item.scheduler ? ` / ${item.scheduler}` : ""}</code>
                </div>
              )}
              {item.seed ? (
                <div className="connection-row">
                  <span>Seed</span>
                  <code>{item.seed}</code>
                </div>
              ) : null}
              {item.workflow_name && (
                <div className="connection-row">
                  <span>Workflow</span>
                  <code>{item.workflow_name}</code>
                </div>
              )}
              {item.width && item.height && (
                <div className="connection-row">
                  <span>Resolution</span>
                  <b>
                    {item.width} × {item.height}
                  </b>
                </div>
              )}
              {item.steps && (
                <div className="connection-row">
                  <span>Steps / CFG</span>
                  <b>
                    {item.steps} / {item.cfg ?? "—"}
                  </b>
                </div>
              )}
              {item.denoise !== null && item.mode === "edit" && (
                <div className="connection-row">
                  <span>Edit Strength</span>
                  <b>{item.denoise.toFixed(2)}</b>
                </div>
              )}
              <div className="connection-row">
                <span>Created</span>
                <b>{formatDate(item.created_at)}</b>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: "auto" }}>
              <button
                className="btn-primary"
                onClick={() => downloadUrl(fullUrl, item.original_filename || item.filename)}
              >
                <Download size={15} /> Download image
              </button>
              <div className="controls-row">
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    onReusePrompt(item);
                    onClose();
                  }}
                >
                  <Sparkles size={13} /> Reuse prompt
                </button>
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    onVariation(item);
                    onClose();
                  }}
                >
                  <Repeat2 size={13} /> Variation
                </button>
              </div>
              <button
                className="btn-secondary btn-sm"
                onClick={() => {
                  onEdit(item);
                  onClose();
                }}
              >
                <Wand2 size={13} /> Edit this image
              </button>
              <button className="btn-danger btn-sm" onClick={() => onDelete(item)}>
                <Trash2 size={13} /> Delete from Gallery
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
