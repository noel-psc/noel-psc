import { useState } from "react";
import { Pencil } from "lucide-react";
import { STATUS_LABEL, validateBoardData, type GanttBoardData, type GanttTask } from "./engine";
import { GanttModal } from "./GanttModal";
import { errorText } from "./GanttAccess";

export function TaskDetails({ task, board, onClose, onSelect, onEdit }: {
  task: GanttTask;
  board: GanttBoardData;
  onClose: () => void;
  onSelect: (task: GanttTask) => void;
  onEdit?: () => void;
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
    <GanttModal title={task.task} onClose={onClose}>
      <dl className="gantt-details">
        <div><dt>状态</dt><dd>{STATUS_LABEL[task.status]}{task.milestone && " · 里程碑"}</dd></div>
        <div><dt>负责人</dt><dd>{task.owner || "未分配"}</dd></div>
        <div><dt>排期</dt><dd>{task.start}{task.end !== task.start && ` 至 ${task.end}`}</dd></div>
        {task.deliverable && <div><dt>交付物</dt><dd className="whitespace-pre-wrap">{task.deliverable}</dd></div>}
        {related("前置任务", board.tasks.filter((item) => task.dependsOn.includes(item.id)))}
        {related("后续任务", board.tasks.filter((item) => item.dependsOn.includes(task.id)))}
      </dl>
      {onEdit && <div className="mt-5 flex justify-end">
        <button className="gantt-btn primary" onClick={onEdit}><Pencil size={15} />编辑任务</button>
      </div>}
    </GanttModal>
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
    <GanttModal title="编辑看板" busy={busy} onClose={onClose}>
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
        <label>看板标题<input className="gantt-field" name="title" defaultValue={board.title} required /></label>
        <label>看板备注<textarea className="gantt-field" name="note" rows={3} defaultValue={board.note} /></label>
        {error && <p role="alert" className="gantt-error">{error}</p>}
        <button className="gantt-btn primary" disabled={busy}>{busy ? "正在保存…" : "保存"}</button>
      </form>
    </GanttModal>
  );
}
