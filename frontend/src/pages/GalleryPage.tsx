import { useMemo, useState } from "react";
import { Download, Heart, Images, Repeat2, Sparkles, Trash2, Wand2 } from "lucide-react";
import { api, apiUrl, downloadUrl, formatDate } from "../api";
import { ConfirmModal } from "../components/ConfirmModal";
import { useFavorites } from "../preferences";
import type { Character, GalleryItem } from "../types";

type GalleryPageProps = {
  items: GalleryItem[];
  characters: Character[];
  loading: boolean;
  onOpenViewer: (item: GalleryItem) => void;
  onReusePrompt: (item: GalleryItem) => void;
  onVariation: (item: GalleryItem) => void;
  onEditImage: (item: GalleryItem) => void;
  onGoGenerate: () => void;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

export function GalleryPage({
  items,
  characters,
  loading,
  onOpenViewer,
  onReusePrompt,
  onVariation,
  onEditImage,
  onGoGenerate,
  onRefreshAll,
  onToast,
}: GalleryPageProps) {
  const [search, setSearch] = useState("");
  const [loraFilter, setLoraFilter] = useState("all");
  const [modeFilter, setModeFilter] = useState<"all" | "generate" | "edit">("all");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const [favOnly, setFavOnly] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<GalleryItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { isFavorite, toggleFavorite } = useFavorites("images");

  const filterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const ch of characters) {
      if (ch.lora_name) map.set(ch.lora_name, ch.name);
    }
    for (const item of items) {
      if (item.lora_name && !map.has(item.lora_name)) {
        map.set(item.lora_name, item.character_name || item.lora_name);
      }
    }
    return Array.from(map.entries());
  }, [characters, items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (favOnly && !isFavorite(item.id)) return false;
      if (modeFilter !== "all" && item.mode !== modeFilter) return false;
      if (loraFilter === "none" && item.lora_name) return false;
      if (loraFilter !== "all" && loraFilter !== "none" && item.lora_name !== loraFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.prompt} ${item.checkpoint_name ?? ""} ${item.character_name ?? ""} ${item.lora_name ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortOrder === "oldest" ? [...list].reverse() : list;
  }, [items, search, loraFilter, modeFilter, sortOrder, favOnly, isFavorite]);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteGalleryImage(pendingDelete.id);
      onToast("Image deleted from Gallery.", "success");
      setPendingDelete(null);
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to delete image.", "error");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Creative Portfolio</span>
          <h2>Gallery</h2>
          <p>Browse, curate favourites, inspect prompts, or send any artwork back into Generate or Image Editor.</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            type="button"
            className={`chip ${favOnly ? "active" : ""}`}
            onClick={() => setFavOnly((f) => !f)}
          >
            <Heart
              size={12}
              fill={favOnly ? "currentColor" : "none"}
              style={{ marginRight: 5, verticalAlign: "-1px" }}
            />
            Favourites
          </button>
          <span className="subtle">{filtered.length} artworks</span>
        </div>
      </div>

      <div className="filter-bar">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search prompts, checkpoints, characters..."
        />
        <select value={loraFilter} onChange={(e) => setLoraFilter(e.target.value)}>
          <option value="all">All characters / LoRAs</option>
          <option value="none">Base model only</option>
          {filterOptions.map(([loraName, label]) => (
            <option key={loraName} value={loraName}>{label}</option>
          ))}
        </select>
        <select
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value as "all" | "generate" | "edit")}
        >
          <option value="all">All modes</option>
          <option value="generate">Generated only</option>
          <option value="edit">Edited only</option>
        </select>
        <select
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value as "newest" | "oldest")}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </div>

      {loading && items.length === 0 ? (
        <div className="empty-state"><p>Loading gallery...</p></div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">
          <Images size={34} color="var(--accent-violet)" />
          <h3>
            {items.length === 0
              ? "Your Gallery is empty"
              : favOnly
              ? "No favourited artworks yet"
              : "No matching artworks"}
          </h3>
          <p>
            {items.length === 0
              ? "Generate or edit an image and it will persist here."
              : "Try clearing your search or filters."}
          </p>
          {items.length === 0 && (
            <button className="btn-primary" onClick={onGoGenerate}>
              <Sparkles size={14} /> Create your first image
            </button>
          )}
        </div>
      ) : (
        <div className="masonry-grid">
          {filtered.map((item) => {
            const fullUrl = apiUrl(item.image_url);
            const loraCount = item.loras?.length ?? (item.lora_name ? 1 : 0);
            const fav = isFavorite(item.id);
            return (
              <article key={item.id} className="masonry-card">
                <div className="masonry-media">
                  <img
                    src={fullUrl}
                    alt={item.prompt}
                    loading="lazy"
                    onClick={() => onOpenViewer(item)}
                  />
                  <span
                    className={`badge badge-overlay ${
                      item.mode === "edit" ? "training" : "completed"
                    }`}
                  >
                    {item.mode === "edit" ? "Edit" : item.highres_refine ? "Refine" : "Gen"}
                  </span>
                  <button
                    type="button"
                    className={`fav-pill-btn ${fav ? "active" : ""}`}
                    onClick={() => toggleFavorite(item.id)}
                    aria-label={fav ? "Remove from favourites" : "Add to favourites"}
                    title={fav ? "Remove from favourites" : "Add to favourites"}
                  >
                    <Heart size={14} fill={fav ? "currentColor" : "none"} />
                  </button>
                </div>

                <div className="entity-body">
                  <p className="entity-prompt" title={item.prompt}>
                    {item.prompt || "—"}
                  </p>
                  <div className="entity-meta">
                    {item.checkpoint_name && (
                      <div className="entity-meta-row">
                        <span>Model</span>
                        <code title={item.checkpoint_name}>
                          {item.checkpoint_name.replace(/\.safetensors$/i, "")}
                        </code>
                      </div>
                    )}
                    <div className="entity-meta-row">
                      <span>LoRAs</span>
                      <code>
                        {loraCount === 0
                          ? "Base model"
                          : loraCount === 1
                          ? `${item.character_name || item.lora_name} (${(
                              item.lora_strength ?? 0.75
                            ).toFixed(2)})`
                          : `${loraCount} LoRAs`}
                      </code>
                    </div>
                    <div className="entity-meta-row">
                      <span>Date</span>
                      <span>{formatDate(item.created_at)}</span>
                    </div>
                  </div>
                  <div className="entity-actions">
                    <button
                      className="btn-secondary btn-sm"
                      onClick={() =>
                        downloadUrl(fullUrl, item.original_filename || item.filename)
                      }
                      title="Download"
                    >
                      <Download size={13} />
                    </button>
                    <button
                      className="btn-secondary btn-sm"
                      onClick={() => onReusePrompt(item)}
                      title="Reuse settings in Generate"
                    >
                      <Sparkles size={13} /> Reuse
                    </button>
                    <button
                      className="btn-secondary btn-sm"
                      onClick={() => onEditImage(item)}
                      title="Open in Image Editor"
                    >
                      <Wand2 size={13} />
                    </button>
                    <button
                      className="btn-secondary btn-sm"
                      onClick={() => onVariation(item)}
                      title="Variation"
                    >
                      <Repeat2 size={13} />
                    </button>
                    <button
                      className="btn-danger btn-sm"
                      style={{ marginLeft: "auto" }}
                      onClick={() => setPendingDelete(item)}
                      title="Delete"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete image from Gallery?"
          description="This permanently removes the image file and its metadata from your local Gallery."
          busy={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}
