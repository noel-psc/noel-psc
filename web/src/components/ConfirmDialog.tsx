import type { ReactNode } from "react";
import { Modal } from "./Modal";

interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  children: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  title,
  confirmLabel,
  cancelLabel = "取消",
  danger = false,
  busy = false,
  children,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  return (
    <Modal title={title} busy={busy} onClose={onClose}>
      <div className="space-y-3 text-sm leading-relaxed text-[var(--reader-body)]">
        {children}
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-3">
        <button type="button" className="site-btn-secondary" disabled={busy} onClick={onClose}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={danger ? "site-btn-danger" : "workspace-primary"}
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
