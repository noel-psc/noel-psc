import { useState, type ReactNode } from "react";
import { Modal } from "../../components/Modal";

export function errorText(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : "连接失败，请检查网络后重试";
}

export function ConfirmAction({ title, children, onConfirm, onClose }: {
  title: string;
  children: ReactNode;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <div className="gantt-form">
        <p>{children}</p>
        {error && <p className="gantt-error" role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="gantt-btn" disabled={busy} onClick={onClose}>取消</button>
          <button className="gantt-btn danger" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } catch (err) {
              setError(errorText(err));
            } finally {
              setBusy(false);
            }
          }}>{busy ? "正在处理…" : `确认${title}`}</button>
        </div>
      </div>
    </Modal>
  );
}
