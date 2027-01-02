import { AlertTriangle, X } from "lucide-react";

type ConfirmModalProps = {
  title: string;
  description: string;
  confirmLabel?: string;
  checkboxLabel?: string;
  checked?: boolean;
  onToggleChecked?: (val: boolean) => void;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmModal({
  title,
  description,
  confirmLabel = "Delete",
  checkboxLabel,
  checked = false,
  onToggleChecked,
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmModalProps) {
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <AlertTriangle size={18} color="var(--accent-rose)" />
            <h3>{title}</h3>
          </div>
          <button className="btn-secondary btn-sm" onClick={onCancel} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <p className="muted" style={{ lineHeight: 1.6, margin: 0 }}>
          {description}
        </p>

        {checkboxLabel && onToggleChecked && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => onToggleChecked(e.target.checked)}
            />
            <span>{checkboxLabel}</span>
          </label>
        )}

        <div className="image-actions" style={{ justifyContent: "flex-end", marginTop: 18 }}>
          <button className="btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button className="btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? "Working..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
