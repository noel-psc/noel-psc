import { useState } from "react";
import { Pencil } from "lucide-react";
import { STATUS_LABEL, STATUS_ORDER, validateBoardData, type GanttBoardData, type GanttTask, type GanttTaskStatus } from "./engine";
import { Modal } from "../../components/Modal";
import { errorText } from "./GanttAccess";

export function TaskDetails({ task, board, onClose, onSelect, onEdit, onChangeStatus }: {
  task: GanttTask;
  board: GanttBoardData;
  onClose: () => void;
  onSelect: (task: GanttTask) => void;
  onEdit?: () => void;
  onChangeStatus?: (task: GanttTask, status: GanttTaskStatus) => void;
}) {
  const related = (label: string, items: GanttTask[]) => items.length > 0 && <div>
    <dt>{label}</dt>
    <dd>{items.map((item) => (
      <button className="gantt-related" key={item.id} onClick={() => onSelect(item)}>
        <span>{item.task}</span><small>{STATUS_LABEL[item.status]}</small>
      </button>
    ))}</dd>
  </div>;
  return (
    <Modal title={task.task} onClose={onClose}>
      <dl className="gantt-details">
        <div>
          <dt>状态</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {onChangeStatus ? (
              <select
                className="gantt-field max-w-40"
                aria-label="快捷切换状态"
                value={task.status}
                onChange={(e) => onChangeStatus(task, e.currentTarget.value as GanttTaskStatus)}
              >
                {STATUS_ORDER.map((status) => (
                  <option value={status} key={status}>{STATUS_LABEL[status]}</option>
                ))}
              </select>
            ) : (
              <span>{STATUS_LABEL[task.status]}</span>
            )}
            {task.milestone && <span className="text-xs text-[var(--gold-ink)] font-semibold">· 里程碑</span>}
          </dd>
        </div>
        <div><dt>负责人</dt><dd>{task.owner || "未分配"}</dd></div>
        <div><dt>排期</dt><dd>{task.start}{task.end !== task.start && ` 至 ${task.end}`}</dd></div>
        {task.deliverable && <div><dt>交付物</dt><dd className="whitespace-pre-wrap">{task.deliverable}</dd></div>}
        {related("前置任务", board.tasks.filter((item) => task.dependsOn.includes(item.id)))}
        {related("后续任务", board.tasks.filter((item) => item.dependsOn.includes(task.id)))}
      </dl>
      {onEdit && <div className="mt-5 flex justify-end">
        <button className="gantt-btn primary" onClick={onEdit}><Pencil size={15} aria-hidden />编辑任务</button>
      </div>}
    </Modal>
  );
}

export function BoardDetails({ board, onClose, onSave }: {
  board: GanttBoardData;
  onClose: () => void;
  onSave: (data: GanttBoardData) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="重命名与备注" busy={busy} onClose={onClose}>
      <form className="gantt-form" onSubmit={async (e) => {
        e.preventDefault();
        const raw = new FormData(e.currentTarget);
        const next = { ...board, title: String(raw.get("title")).trim(), note: String(raw.get("note")).trim() };
        const issue = validateBoardData(next);
        if (issue) return setError(issue);
        setBusy(true);
        try {
          await onSave(next);
        } catch (err) {
          setError(errorText(err));
        } finally {
          setBusy(false);
        }
      }}>
        <label>甘特图名称<input className="gantt-field" name="title" defaultValue={board.title} required /></label>
        <label>看板备注<textarea className="gantt-field" name="note" rows={3} defaultValue={board.note} /></label>
        {error && <p role="alert" className="gantt-error">{error}</p>}
        <button className="gantt-btn primary" disabled={busy}>{busy ? "正在保存…" : "保存"}</button>
      </form>
    </Modal>
  );
}
