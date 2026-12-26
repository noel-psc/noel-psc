import { useState, type ReactNode } from "react";
import { AccessFields, useCreateAccess } from "../../access/CreateAccess";
import { Modal } from "../../components/Modal";
import { ganttApi } from "../../lib/api";
import type { GanttBoardData } from "./engine";

export function errorText(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : "连接失败，请检查网络后重试";
}

export function PublishBoard({ data, onClose }: { data: GanttBoardData; onClose: () => void }) {
  const creation = useCreateAccess("gantt");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !creation.ready) return;
    setBusy(true);
    setError("");
    try {
      const created = await ganttApi.create({ data, access: creation.options });
      creation.complete(created.board.code, created.manageToken);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Modal title="创建线上看板" onClose={onClose} busy={busy}>
      <form onSubmit={submit} onChange={() => setError("")}>
        <fieldset className="gantt-form" disabled={busy}>
          <p>上传当前排期，保留本机草稿。</p>
          <AccessFields creation={creation} />
          {error && <p role="alert" className="gantt-error">{error}</p>}
          <button type="submit" className="gantt-btn primary" disabled={busy || !creation.ready}>
            {busy ? "正在创建…" : creation.options.mode === "private" ? "创建看板" : "创建并分享"}
          </button>
        </fieldset>
      </form>
    </Modal>
  );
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
