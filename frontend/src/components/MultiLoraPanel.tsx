import { useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  Plus,
  Trash2,
  UserRound,
} from "lucide-react";
import type {
  CompatibilityResult,
  LoraOption,
  LoraPreset,
  SelectedLora,
} from "../types";

type MultiLoraPanelProps = {
  options: LoraOption[];
  selected: SelectedLora[];
  compatibility: CompatibilityResult | null;
  presets: LoraPreset[];
  onChange: (next: SelectedLora[]) => void;
  onInsertTrigger: (triggerWord: string) => void;
  onSavePreset: (name: string, loras: SelectedLora[]) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
};

export function MultiLoraPanel({
  options,
  selected,
  compatibility,
  presets,
  onChange,
  onInsertTrigger,
  onSavePreset,
  onDeletePreset,
}: MultiLoraPanelProps) {
  const [addValue, setAddValue] = useState("");
  const [presetName, setPresetName] = useState("");
  const [savingPreset, setSavingPreset] = useState(false);

  const usedNames = new Set(selected.map((s) => s.lora_name));
  const availableToAdd = options.filter((o) => !usedNames.has(o.lora_name));

  function handleAdd(loraName: string) {
    if (!loraName || usedNames.has(loraName)) return;
    const opt = options.find((o) => o.lora_name === loraName);
    const next: SelectedLora[] = [
      ...selected,
      {
        lora_name: loraName,
        strength_model: 0.75,
        strength_clip: 0.75,
        enabled: true,
        character_id: opt?.character_id ?? null,
        character_name: opt?.label ?? loraName,
      },
    ];
    onChange(next);
    setAddValue("");
    if (opt?.trigger_word) {
      onInsertTrigger(opt.trigger_word);
    }
  }

  function updateItem(idx: number, patch: Partial<SelectedLora>) {
    onChange(selected.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  }

  function removeItem(idx: number) {
    onChange(selected.filter((_, i) => i !== idx));
  }

  async function handleSavePreset() {
    const clean = presetName.trim();
    if (!clean || selected.length === 0) return;
    setSavingPreset(true);
    try {
      await onSavePreset(clean, selected);
      setPresetName("");
    } finally {
      setSavingPreset(false);
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <label className="field-label">
        <span>LoRA Stack ({selected.filter((s) => s.enabled).length} enabled)</span>
        <span className="val">{options.length} installed</span>
      </label>

      <div className="inline-input-btn">
        <select
          value={addValue}
          onChange={(e) => {
            const val = e.target.value;
            setAddValue(val);
            if (val) handleAdd(val);
          }}
        >
          <option value="">+ Add LoRA (optional)...</option>
          {availableToAdd.map((opt) => (
            <option key={opt.lora_name} value={opt.lora_name}>
              {opt.label}
              {opt.trigger_word ? ` (${opt.trigger_word})` : ""}
              {opt.family_label ? ` · ${opt.family_label}` : ""}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn-secondary btn-sm"
          disabled={!addValue}
          onClick={() => handleAdd(addValue)}
          title="Add LoRA"
        >
          <Plus size={14} />
        </button>
      </div>

      {selected.length === 0 ? (
        <div className="prompt-hint">No LoRAs selected — generating with base checkpoint only.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
          {selected.map((item, idx) => {
            const opt = options.find((o) => o.lora_name === item.lora_name);
            const compat = compatibility?.loras.find((c) => c.lora_name === item.lora_name);
            const borderColor =
              compat?.status === "incompatible"
                ? "var(--accent-rose)"
                : compat?.status === "warning"
                ? "var(--accent-amber)"
                : item.enabled
                ? "var(--border-accent)"
                : "var(--border-glass)";

            return (
              <div
                key={item.lora_name}
                style={{
                  background: item.enabled ? "var(--surface-input)" : "var(--surface-subtle)",
                  border: `1px solid ${borderColor}`,
                  borderRadius: 12,
                  padding: 10,
                  opacity: item.enabled ? 1 : 0.6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={item.enabled}
                    onChange={(e) => updateItem(idx, { enabled: e.target.checked })}
                    title="Enable or disable LoRA"
                    style={{ width: "auto", accentColor: "var(--accent-violet)" }}
                  />
                  {opt?.thumbnail_url ? (
                    <img
                      src={opt.thumbnail_url}
                      alt={opt.label}
                      style={{ width: 28, height: 28, borderRadius: 6, objectFit: "cover" }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 6,
                        background: "var(--surface-pill)",
                        display: "grid",
                        placeItems: "center",
                        color: "var(--accent-violet)",
                      }}
                    >
                      <UserRound size={14} />
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b
                      style={{
                        display: "block",
                        fontSize: 12,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {opt?.label || item.lora_name}
                    </b>
                    <small className="muted" style={{ fontSize: 10 }}>
                      {opt?.family_label || "Unknown"}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="btn-danger btn-sm"
                    style={{ padding: "5px 7px" }}
                    onClick={() => removeItem(idx)}
                    title="Remove LoRA"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>

                {opt?.trigger_word && (
                  <div style={{ marginTop: 7, display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      className="trigger-pill"
                      style={{ cursor: "pointer" }}
                      onClick={() => onInsertTrigger(opt.trigger_word)}
                      title="Click to insert trigger word into prompt"
                    >
                      + {opt.trigger_word}
                    </button>
                  </div>
                )}

                {compat && compat.status !== "compatible" && (
                  <div
                    style={{
                      marginTop: 6,
                      fontSize: 10.5,
                      color: compat.status === "incompatible" ? "var(--accent-rose)" : "var(--accent-amber)",
                      display: "flex",
                      gap: 5,
                      alignItems: "flex-start",
                    }}
                  >
                    <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{compat.message}</span>
                  </div>
                )}

                <div className="controls-row" style={{ marginTop: 8, gap: 8 }}>
                  <div>
                    <div className="slider-meta" style={{ marginTop: 0 }}>
                      <span>Model Str</span>
                      <b style={{ color: "var(--accent-violet)" }}>{item.strength_model.toFixed(2)}</b>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={2}
                      step={0.05}
                      value={item.strength_model}
                      onChange={(e) =>
                        updateItem(idx, { strength_model: parseFloat(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <div className="slider-meta" style={{ marginTop: 0 }}>
                      <span>CLIP Str</span>
                      <b style={{ color: "var(--accent-violet)" }}>{item.strength_clip.toFixed(2)}</b>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={2}
                      step={0.05}
                      value={item.strength_clip}
                      onChange={(e) =>
                        updateItem(idx, { strength_clip: parseFloat(e.target.value) })
                      }
                    />
                  </div>
                </div>
              </div>
            );
          })}

          <div className="inline-input-btn" style={{ marginTop: 4 }}>
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Save combo name..."
              style={{ padding: "7px 10px", fontSize: 11.5 }}
            />
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={!presetName.trim() || savingPreset}
              onClick={handleSavePreset}
              title="Save favourite LoRA combination"
            >
              <BookmarkPlus size={13} /> Save
            </button>
          </div>
        </div>
      )}

      {presets.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <span className="subtle" style={{ fontSize: 9.5 }}>Saved Combos</span>
          <div className="chip-row">
            {presets.map((p) => (
              <div key={p.id} style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                <button
                  type="button"
                  className="chip"
                  onClick={() => onChange(p.loras)}
                  title={`Load ${p.loras.length} LoRA(s)`}
                >
                  {p.name} ({p.loras.length})
                </button>
                <button
                  type="button"
                  className="chip"
                  style={{ padding: "6px 6px", color: "var(--accent-rose)" }}
                  onClick={() => onDeletePreset(p.id)}
                  title="Delete combo"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
