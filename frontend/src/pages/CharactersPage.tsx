import { useState } from "react";
import {
  Info,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { api, apiUrl, formatDate } from "../api";
import { ConfirmModal } from "../components/ConfirmModal";
import type { Character } from "../types";

type CharactersPageProps = {
  characters: Character[];
  loading: boolean;
  onGenerateWithCharacter: (char: Character) => void;
  onEditWithCharacter: (char: Character) => void;
  onGoTrain: () => void;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string, type?: "success" | "error" | "info") => void;
};

export function CharactersPage({
  characters,
  loading,
  onGenerateWithCharacter,
  onEditWithCharacter,
  onGoTrain,
  onRefreshAll,
  onToast,
}: CharactersPageProps) {
  const [infoChar, setInfoChar] = useState<Character | null>(null);
  const [deleteChar, setDeleteChar] = useState<Character | null>(null);
  const [deleteLoraFile, setDeleteLoraFile] = useState(true);
  const [deleting, setDeleting] = useState(false);

  async function confirmDelete() {
    if (!deleteChar) return;
    setDeleting(true);
    try {
      await api.deleteCharacter(deleteChar.id, deleteLoraFile);
      onToast(`Deleted "${deleteChar.name}".`, "success");
      setDeleteChar(null);
      await onRefreshAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to delete character.", "error");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <span className="eyebrow">Persistent Character Library</span>
          <h2>Characters</h2>
          <p>
            Trained LoRAs are saved locally and reloaded automatically across restarts.
          </p>
        </div>
        <button className="btn-primary" onClick={onGoTrain}>
          Train new character
        </button>
      </div>

      {loading && characters.length === 0 ? (
        <div className="empty-state">
          <p>Loading characters...</p>
        </div>
      ) : characters.length === 0 ? (
        <div className="empty-state">
          <Users size={34} color="#7e66bf" />
          <h3>No characters yet</h3>
          <p>
            Train your first custom character LoRA and it will automatically appear here
            with its thumbnail, trigger word, and one-click generation actions.
          </p>
          <button className="btn-primary" onClick={onGoTrain}>
            Go to Train Character
          </button>
        </div>
      ) : (
        <div className="card-grid">
          {characters.map((char) => (
            <div key={char.id} className="entity-card">
              <div className="entity-thumb">
                {char.thumbnail_url ? (
                  <img
                    src={apiUrl(char.thumbnail_url)}
                    alt={char.name}
                    onClick={() => setInfoChar(char)}
                  />
                ) : (
                  <Users size={38} />
                )}
                <span className={`badge badge-overlay ${char.status}`}>
                  {char.status}
                </span>
              </div>

              <div className="entity-body">
                <h4>{char.name}</h4>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  {char.trigger_word ? (
                    <span className="trigger-pill">{char.trigger_word}</span>
                  ) : (
                    <span className="muted">No trigger word</span>
                  )}
                </div>

                <div className="entity-meta">
                  <div className="entity-meta-row">
                    <span>LoRA</span>
                    <code title={char.lora_name || ""}>
                      {char.lora_name || "Not trained yet"}
                    </code>
                  </div>
                  <div className="entity-meta-row">
                    <span>Training</span>
                    <span>
                      {char.epochs ? `${char.epochs} ep` : "—"}
                      {char.total_steps ? ` · ${char.total_steps} steps` : ""}
                      {char.image_count ? ` · ${char.image_count} imgs` : ""}
                    </span>
                  </div>
                  <div className="entity-meta-row">
                    <span>Trained</span>
                    <span>{formatDate(char.trained_at || char.created_at)}</span>
                  </div>
                </div>

                <div className="entity-actions">
                  <button
                    className="btn-primary btn-sm"
                    style={{ flex: 1 }}
                    disabled={!char.lora_available}
                    onClick={() => onGenerateWithCharacter(char)}
                  >
                    <Sparkles size={13} /> Generate
                  </button>
                  <button
                    className="btn-secondary btn-sm"
                    disabled={!char.lora_available}
                    onClick={() => onEditWithCharacter(char)}
                    title="Edit image using this character"
                  >
                    <Wand2 size={13} />
                  </button>
                  <button
                    className="btn-secondary btn-sm"
                    onClick={() => setInfoChar(char)}
                    title="View details"
                  >
                    <Info size={13} />
                  </button>
                  <button
                    className="btn-danger btn-sm"
                    onClick={() => {
                      setDeleteLoraFile(true);
                      setDeleteChar(char);
                    }}
                    title="Delete character"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {infoChar && (
        <div className="modal-backdrop" onClick={() => setInfoChar(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{infoChar.name}</h3>
              <button className="btn-secondary btn-sm" onClick={() => setInfoChar(null)}>
                <X size={14} />
              </button>
            </div>
            {infoChar.thumbnail_url && (
              <img
                src={apiUrl(infoChar.thumbnail_url)}
                alt={infoChar.name}
                style={{
                  width: "100%",
                  maxHeight: 240,
                  objectFit: "cover",
                  borderRadius: 10,
                  marginBottom: 14,
                }}
              />
            )}
            <div className="connection-row">
              <span>Status</span>
              <span className={`badge ${infoChar.status}`}>{infoChar.status}</span>
            </div>
            <div className="connection-row">
              <span>Trigger Word</span>
              <span className="trigger-pill">{infoChar.trigger_word || "—"}</span>
            </div>
            <div className="connection-row">
              <span>LoRA Filename</span>
              <code>{infoChar.lora_name || "—"}</code>
            </div>
            <div className="connection-row">
              <span>LoRA File Present</span>
              <b>{infoChar.lora_available ? "Yes (ComfyUI loras folder)" : "Missing"}</b>
            </div>
            <div className="connection-row">
              <span>Reference Images</span>
              <b>{infoChar.image_count ?? "—"}</b>
            </div>
            <div className="connection-row">
              <span>Epochs / Repeats</span>
              <b>
                {infoChar.epochs ?? "—"} / {infoChar.repeats ?? "—"}
              </b>
            </div>
            <div className="connection-row">
              <span>Total Steps</span>
              <b>{infoChar.total_steps ?? "—"}</b>
            </div>
            <div className="connection-row">
              <span>Final Avg Loss</span>
              <b>{infoChar.final_loss?.toFixed(3) ?? "—"}</b>
            </div>
            <div className="connection-row">
              <span>Date Trained</span>
              <b>{formatDate(infoChar.trained_at || infoChar.created_at)}</b>
            </div>

            <div className="image-actions" style={{ marginTop: 18 }}>
              <button
                className="btn-primary"
                style={{ flex: 1 }}
                disabled={!infoChar.lora_available}
                onClick={() => {
                  const target = infoChar;
                  setInfoChar(null);
                  onGenerateWithCharacter(target);
                }}
              >
                <Sparkles size={14} /> Generate with {infoChar.name}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteChar && (
        <ConfirmModal
          title={`Delete "${deleteChar.name}"?`}
          description="This removes the character from your Characters library and deletes its uploaded training dataset."
          checkboxLabel="Also delete the trained LoRA (.safetensors) file from ComfyUI"
          checked={deleteLoraFile}
          onToggleChecked={setDeleteLoraFile}
          busy={deleting}
          onCancel={() => setDeleteChar(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}
