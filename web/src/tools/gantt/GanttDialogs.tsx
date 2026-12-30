import { useMemo, useState } from "react";
import { Trash2, Upload } from "lucide-react";
import {
  diffDays,
  getTodayDateKey,
  isValidDateKey,
  nextTaskId,
  prepareBoardImport,
  removeBoardTask,
  shiftDateKey,
  STATUS_LABEL,
  STATUS_ORDER,
  validateBoardData,
  type GanttBoardData,
  type GanttTask,
  type GanttTaskStatus,
} from "./engine";
import { Modal } from "../../components/Modal";
import { GanttInstructions, type ImportMode } from "./GanttInstructions";
import "./Editor.css";

type SaveBoard = (data: GanttBoardData) => Promise<void>;

function useBoardSave(onSave: SaveBoard) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(data: GanttBoardData) {
    if (busy) return;
    const problem = validateBoardData(data);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setBusy(true);
    try {
      await onSave(data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存失败，请重试");
      setBusy(false);
    }
  }

  return { busy, error, setError, save };
}

interface TaskEditorDrawerProps {
  board: GanttBoardData;
  editingTask: GanttTask | null;
  onClose: () => void;
  onSave: SaveBoard;
}

export function TaskEditorDrawer({ board, editingTask, onClose, onSave }: TaskEditorDrawerProps) {
  const { busy, error, setError, save } = useBoardSave(onSave);
  const [deleting, setDeleting] = useState(false);
  const [step, setStep] = useState("1");
  const [draft, setDraft] = useState<GanttTask>(() => {
    if (editingTask) return editingTask;
    const today = getTodayDateKey();
    return {
      id: nextTaskId(board.tasks),
      task: "",
      owner: "",
      start: today,
      end: today,
      status: "pending",
      milestone: false,
      dependsOn: [],
      deliverable: "",
    };
  });

  function update(fields: Partial<GanttTask>) {
    setDraft({ ...draft, ...fields });
    setError("");
  }

  function shift(direction: number) {
    if (!/^\d+$/.test(step) || Number(step) < 1) {
      setError("移动天数请填写正整数");
      return;
    }
    if (!isValidDateKey(draft.start) || !isValidDateKey(draft.end)) {
      setError("请先填写有效的开始和结束日期");
      return;
    }
    const days = direction * Number(step);
    const start = shiftDateKey(draft.start, days);
    const end = shiftDateKey(draft.end, days);
    if (!isValidDateKey(start) || !isValidDateKey(end)) {
      setError("移动后的日期超出范围，请减少移动天数");
      return;
    }
    update({ start, end });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const task = {
      ...draft,
      task: draft.task.trim(),
      owner: draft.owner.trim(),
      deliverable: draft.deliverable.trim(),
    };
    const tasks = editingTask
      ? board.tasks.map((item) => item.id === editingTask.id ? task : item)
      : [...board.tasks, task];
    void save({ ...board, tasks });
  }

  if (deleting && editingTask) {
    const affected = board.tasks.filter((task) => task.dependsOn.includes(editingTask.id));
    return (
      <Modal title="删除任务" onClose={onClose} busy={busy}>
        <fieldset className="gantt-editor" disabled={busy}>
          <p role="alert">确定删除「{editingTask.task}」？删除后无法撤销。</p>
          {affected.length > 0 && (
            <div>
              <p>以下 {affected.length} 项任务会解除对它的依赖，排期不变。</p>
              <ul className="gantt-editor-list">
                {affected.map((task) => <li key={task.id}>{task.id}　{task.task}</li>)}
              </ul>
            </div>
          )}
          {error && <p className="gantt-error" role="alert">{error}</p>}
          <div className="gantt-editor-actions">
            <button type="button" className="gantt-btn" onClick={() => {
              setDeleting(false);
              setError("");
            }}>返回编辑</button>
            <button type="button" className="gantt-btn danger"
              onClick={() => save(removeBoardTask(board, editingTask.id))}>
              {busy ? "删除中…" : "确认删除"}
            </button>
          </div>
        </fieldset>
      </Modal>
    );
  }

  const duration = diffDays(draft.start, draft.end) + 1;
  const others = board.tasks.filter((item) => item.id !== editingTask?.id);
  return (
    <Modal title={editingTask ? "编辑任务" : "新建任务"} onClose={onClose} busy={busy} wide>
      <form onSubmit={submit}>
        <fieldset className="gantt-editor" disabled={busy}>
          <div className="gantt-editor-title">
            <label className="gantt-editor-field">
              任务标题
              <input className="gantt-field" required value={draft.task}
                onChange={(e) => update({ task: e.target.value })} />
            </label>
            <label className="gantt-editor-choice">
              <input type="checkbox" checked={draft.milestone}
                onChange={(e) => update({ milestone: e.target.checked })} />
              设为里程碑
            </label>
          </div>
          <div className="gantt-editor-people">
            <label className="gantt-editor-field">
              负责人
              <input className="gantt-field" value={draft.owner} placeholder="多人用顿号分隔，或填全员"
                onChange={(e) => update({ owner: e.target.value })} />
            </label>
            <label className="gantt-editor-field">
              状态
              <select className="gantt-field" value={draft.status}
                onChange={(e) => update({ status: e.target.value as GanttTaskStatus })}>
                {STATUS_ORDER.map((status) => (
                  <option key={status} value={status}>{STATUS_LABEL[status]}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="gantt-editor-dates">
            <label className="gantt-editor-field">
              开始日期
              <input className="gantt-field" type="date" required value={draft.start}
                onChange={(e) => update({ start: e.target.value })} />
            </label>
            <label className="gantt-editor-field">
              结束日期
              <input className="gantt-field" type="date" required value={draft.end}
                onChange={(e) => update({ end: e.target.value })} />
            </label>
          </div>
          <div className="gantt-editor-shift">
            <span aria-live="polite">{duration > 0 && `共 ${duration} 天`}</span>
            <button type="button" className="gantt-btn" onClick={() => shift(-1)}>提前</button>
            <label>
              <input className="gantt-field" inputMode="numeric" value={step} aria-label="移动天数"
                onChange={(e) => { setStep(e.target.value); setError(""); }} />
              天
            </label>
            <button type="button" className="gantt-btn" onClick={() => shift(1)}>推迟</button>
          </div>
          {others.length > 0 && (
            <fieldset className="gantt-editor-deps">
              <legend>前置依赖{draft.dependsOn.length > 0 && `（已选 ${draft.dependsOn.length} 项）`}</legend>
              <div className="gantt-editor-options">
                {others.map((item) => (
                  <label key={item.id} className="gantt-editor-choice">
                    <input type="checkbox" checked={draft.dependsOn.includes(item.id)}
                      onChange={(e) => update({
                        dependsOn: e.target.checked
                          ? [...draft.dependsOn, item.id]
                          : draft.dependsOn.filter((id) => id !== item.id),
                      })} />
                    <span>{item.task} <small>{item.id}</small></span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <label className="gantt-editor-field">
            交付物 / 备注
            <textarea className="gantt-field" rows={2} value={draft.deliverable}
              onChange={(e) => update({ deliverable: e.target.value })} />
          </label>
          {error && <p className="gantt-error" role="alert">{error}</p>}
          <div className="gantt-editor-actions">
            {editingTask && (
              <button type="button" className="gantt-btn danger gantt-editor-remove" onClick={() => {
                setError("");
                setDeleting(true);
              }}>
                <Trash2 size={15} aria-hidden />删除任务
              </button>
            )}
            <button type="button" className="gantt-btn" onClick={onClose}>取消</button>
            <button type="submit" className="gantt-btn primary">{busy ? "保存中…" : "保存"}</button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

interface PreparedImport {
  data: GanttBoardData;
  incoming: GanttTask[];
}

interface JsonImportDraft {
  raw: string;
  edit: (value: string) => void;
  reading: boolean;
  readFile: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  setPreviewing: (active: boolean) => void;
  preview: PreparedImport | null;
  problem: string;
}

export function useJsonImport(mergeInto?: GanttBoardData): JsonImportDraft {
  const [reading, setReading] = useState(false);
  const [raw, setRaw] = useState("");
  const [readError, setReadError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const result = useMemo(
    () => previewing ? prepareBoardImport(raw, mergeInto) : null,
    [previewing, raw, mergeInto],
  );

  function edit(value: string) {
    setRaw(value);
    setReadError("");
    setPreviewing(false);
  }

  async function readFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || reading) return;
    event.target.value = "";
    setReading(true);
    setPreviewing(false);
    setReadError("");
    try {
      setRaw(await file.text());
    } catch {
      setReadError("文件读取失败，请重新选择文件或粘贴 JSON 内容。");
    } finally {
      setReading(false);
    }
  }

  return {
    raw, edit, reading, readFile, setPreviewing,
    preview: result?.ok ? result : null,
    problem: result && !result.ok ? result.error : readError,
  };
}

export function JsonImportSource({ draft, mode, onClose }: {
  draft: JsonImportDraft;
  mode?: ImportMode;
  onClose: () => void;
}) {
  return (
    <>
      <div>
        <div className="gantt-editor-source">
          <span>粘贴排期 JSON</span>
          <GanttInstructions mode={mode} />
          <label className="gantt-btn gantt-editor-upload">
            <Upload size={15} aria-hidden />
            {draft.reading ? "读取中…" : "选择 JSON 文件"}
            <input className="sr-only" type="file" accept=".json,application/json" onChange={draft.readFile} />
          </label>
        </div>
        <textarea className="gantt-field gantt-editor-json" rows={9} aria-label="排期 JSON 内容"
          spellCheck={false} placeholder={'{\n  "title": "校园影展筹备",\n  "tasks": []\n}'}
          value={draft.raw} onChange={(e) => draft.edit(e.target.value)} />
      </div>
      {draft.problem && <p className="gantt-error" role="alert">{draft.problem}</p>}
      <div className="gantt-editor-actions">
        <button type="button" className="gantt-btn" onClick={onClose}>取消</button>
        <button type="button" className="gantt-btn primary" disabled={!draft.raw.trim()}
          onClick={() => draft.setPreviewing(true)}>预览导入</button>
      </div>
    </>
  );
}

interface JsonImportModalProps {
  board: GanttBoardData;
  onClose: () => void;
  onImport: SaveBoard;
}

export function JsonImportModal({ board, onClose, onImport }: JsonImportModalProps) {
  const { busy: saving, error, setError, save } = useBoardSave(onImport);
  const [merge, setMerge] = useState(true);
  const draft = useJsonImport(merge ? board : undefined);
  const { preview } = draft;
  const busy = saving || draft.reading;

  return (
    <Modal title="更新当前排期" onClose={onClose} busy={busy} wide>
      <fieldset className="gantt-editor" disabled={busy}>
        <div className="gantt-editor-modes" role="radiogroup" aria-label="导入方式">
          <label className="gantt-editor-choice">
            <input type="radio" name="import-mode" checked={merge}
              onChange={() => { setMerge(true); setError(""); }} />
            按 ID 合并
          </label>
          <label className="gantt-editor-choice">
            <input type="radio" name="import-mode" checked={!merge}
              onChange={() => { setMerge(false); setError(""); }} />
            覆盖看板
          </label>
        </div>
        <p className="gantt-editor-hint">
          {merge
            ? `保留「${board.title}」的名称、备注和其他任务。同 ID 的任务会被整项替换，新任务追加在末尾。`
            : `替换「${board.title}」的名称、备注和全部任务。文件中没有的任务将被删除。`}
        </p>
        {preview ? (
          <>
            <ImportPreview preview={preview} board={board} merge={merge} />
            <p className="gantt-error">更新后无法撤销。</p>
            {error && <p className="gantt-error" role="alert">{error}</p>}
            <div className="gantt-editor-actions">
              <button type="button" className="gantt-btn" onClick={() => {
                draft.setPreviewing(false);
                setError("");
              }}>返回修改</button>
              <button type="button" className="gantt-btn danger" onClick={() => save(preview.data)}>
                {saving ? "更新中…" : merge ? "确认合并" : "确认覆盖"}
              </button>
            </div>
          </>
        ) : <JsonImportSource draft={draft} mode={merge ? "merge" : "replace"} onClose={onClose} />}
      </fieldset>
    </Modal>
  );
}

interface ImportPreviewProps {
  preview: PreparedImport;
  board?: GanttBoardData;
  merge?: boolean;
}

export function ImportPreview({ board, preview: { data, incoming }, merge }: ImportPreviewProps) {
  const current = board && new Map(board.tasks.map((task) => [task.id, task]));
  const conflicts = current ? incoming.reduce((n, task) => n + Number(current.has(task.id)), 0) : 0;
  const unchanged = board && board.tasks.length - conflicts;
  const replacing = board && !merge && unchanged ? new Set(incoming.map((task) => task.id)) : null;
  const removed = replacing && board ? board.tasks.filter((task) => !replacing.has(task.id)) : [];
  return (
    <div>
      <div role="status">
        <strong>{board && `更新后「${data.title}」`}共 {data.tasks.length} 项任务</strong>
        {board && (
          <p>
            新增 {incoming.length - conflicts} 项，替换 {conflicts} 项
            {merge ? `，保留 ${unchanged} 项。` : `，删除 ${removed.length} 项。`}
          </p>
        )}
      </div>
      {(incoming.length > 0 || removed.length > 0) && (
        <ul className="gantt-editor-list" aria-label="导入任务" tabIndex={0}>
          {incoming.map((task) => {
            const previous = current?.get(task.id);
            return (
              <li key={task.id}>
                {board && <span className={previous ? "gantt-editor-operation danger" : "gantt-editor-operation"}>
                  {previous ? "替换" : "新增"}
                </span>}
                <div>
                  {previous && <del>{previous.task}　{previous.start} 至 {previous.end}　{STATUS_LABEL[previous.status]}　{previous.owner}</del>}
                  {task.task} <small>{task.id}</small>
                  <p>{task.start}{task.start !== task.end && ` 至 ${task.end}`}　{STATUS_LABEL[task.status]}　{task.owner}</p>
                </div>
              </li>
            );
          })}
          {removed.map((task) => (
            <li key={task.id}>
              <span className="gantt-editor-operation danger">删除</span>
              <del>{task.task}　{task.id}</del>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
