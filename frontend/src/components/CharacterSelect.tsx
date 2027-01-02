import { UserRound } from "lucide-react";
import type { LoraOption } from "../types";

type CharacterSelectProps = {
  id?: string;
  options: LoraOption[];
  selectedLora: string;
  strength: number;
  onSelectLora: (loraName: string, option: LoraOption | null) => void;
  onChangeStrength: (strength: number) => void;
};

export function CharacterSelect({
  id = "lora-select",
  options,
  selectedLora,
  strength,
  onSelectLora,
  onChangeStrength,
}: CharacterSelectProps) {
  const selected = options.find((opt) => opt.lora_name === selectedLora) ?? null;

  return (
    <div>
      <label className="field-label" htmlFor={id}>
        <span>Character / LoRA</span>
        <span className="val">{options.length} available</span>
      </label>
      <select
        id={id}
        value={selectedLora}
        onChange={(e) => {
          const val = e.target.value;
          const opt = options.find((o) => o.lora_name === val) ?? null;
          onSelectLora(val, opt);
        }}
      >
        <option value="">None — Base model only</option>
        {options.map((opt) => (
          <option key={opt.lora_name} value={opt.lora_name}>
            {opt.label}
            {opt.trigger_word ? ` (${opt.trigger_word})` : ""}
          </option>
        ))}
      </select>

      {selected && (
        <>
          <div className="lora-picker-card">
            {selected.thumbnail_url ? (
              <img src={selected.thumbnail_url} alt={selected.label} />
            ) : (
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 7,
                  background: "var(--surface-pill)",
                  display: "grid",
                  placeItems: "center",
                  color: "var(--accent-violet)",
                }}
              >
                <UserRound size={18} />
              </div>
            )}
            <div className="lora-picker-meta">
              <b>{selected.label}</b>
              <small title={selected.lora_name}>{selected.lora_name}</small>
            </div>
            {selected.trigger_word && (
              <span className="trigger-pill">{selected.trigger_word}</span>
            )}
          </div>

          <label className="field-label" htmlFor={`${id}-strength`}>
            <span>LoRA Strength</span>
            <span className="val">{strength.toFixed(2)}</span>
          </label>
          <input
            id={`${id}-strength`}
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={strength}
            onChange={(e) => onChangeStrength(parseFloat(e.target.value))}
          />
          <div className="slider-meta">
            <span>0.0 (Off)</span>
            <span>0.75 (Balanced)</span>
            <span>2.0 (Strong)</span>
          </div>
        </>
      )}
    </div>
  );
}
