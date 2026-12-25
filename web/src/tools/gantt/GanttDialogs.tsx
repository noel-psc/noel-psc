import { useEffect, useState } from "react";
import { Trash2, Upload, X } from "lucide-react";
import {
  getTodayDateKey,
  MAX_DELIVERABLE_LEN,
  MAX_OWNER_LEN,
  MAX_TASK_ID_LEN,
  MAX_TITLE_LEN,
  nextTaskId,
  parseBoardJson,
  STATUS_LABEL,
  STATUS_ORDER,
  validateBoardData,
  type GanttBoardData,
  type GanttTask,
  type GanttTaskStatus,
} from "./engine";

interface TaskEditorDrawerProps {
  board: GanttBoardData;
  editingTask: GanttTask | null;
  onClose: () => void;
  onSave: (task: GanttTask, originalId: string | null) => void;
  onDelete: (taskId: string) => void;
}

export function TaskEditorDrawer({
  board,
  editingTask,
  onClose,
  onSave,
  onDelete,
}: TaskEditorDrawerProps) {
  const isEditing = editingTask !== null;
  const defaultDate = getTodayDateKey();

  const [id, setId] = useState(() => editingTask?.id ?? nextTaskId(board.tasks));
  const [task, setTask] = useState(() => editingTask?.task ?? "");
  const [owner, setOwner] = useState(() => editingTask?.owner ?? "");
  const [start, setStart] = useState(() => editingTask?.start ?? defaultDate);
  const [end, setEnd] = useState(() => editingTask?.end ?? defaultDate);
  const [status, setStatus] = useState<GanttTaskStatus>(
    () => editingTask?.status ?? "pending",
  );
  const [milestone, setMilestone] = useState(() => editingTask?.milestone ?? false);
  const [dependsOn, setDependsOn] = useState<string[]>(
    () => editingTask?.dependsOn ?? [],
  );
  const [deliverable, setDeliverable] = useState(
    () => editingTask?.deliverable ?? "",
  );
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const otherTasks = board.tasks.filter((t) => t.id !== editingTask?.id);

  const toggleDependency = (depId: string) => {
    setDependsOn((prev) =>
      prev.includes(depId) ? prev.filter((item) => item !== depId) : [...prev, depId],
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const candidate: GanttTask = {
      id: id.trim(),
      task: task.trim(),
      owner: owner.trim(),
      start: start.trim(),
      end: end.trim(),
      status,
      milestone,
      dependsOn: dependsOn.filter((d) => d !== id.trim()),
      deliverable: deliverable.trim(),
    };

    const nextTasks = isEditing
      ? board.tasks.map((item) => {
          if (item.id === editingTask.id) return candidate;
          if (editingTask.id !== candidate.id) {
            return {
              ...item,
              dependsOn: item.dependsOn.map((d) =>
                d === editingTask.id ? candidate.id : d,
              ),
            };
          }
          return item;
        })
      : [...board.tasks, candidate];

    const validationError = validateBoardData({ ...board, tasks: nextTasks });
    if (validationError) {
      setError(validationError);
      return;
    }
    onSave(candidate, isEditing ? editingTask.id : null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-editor-title"
    >
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="relative flex h-full w-full max-w-md flex-col border-l border-[var(--border-subtle)] bg-[var(--surface-low)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <h2 id="task-editor-title" className="text-base font-bold text-[var(--ink)]">
            {isEditing ? `编辑任务 ${editingTask.id}` : "新建任务"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-high)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div
              role="alert"
              className="rounded-xl border px-3.5 py-2.5 text-xs font-medium"
              style={{
                backgroundColor: "var(--danger-soft)",
                borderColor: "color-mix(in oklab, var(--danger) 40%, transparent)",
                color: "var(--danger)",
              }}
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1 text-xs font-medium text-[var(--ink-muted)]">
              <span>编号</span>
              <input
                type="text"
                value={id}
                onChange={(e) => setId(e.target.value)}
                maxLength={MAX_TASK_ID_LEN}
                required
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)]"
              />
            </label>
            <label className="col-span-2 space-y-1 text-xs font-medium text-[var(--ink-muted)]">
              <span>状态</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as GanttTaskStatus)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
              >
                {STATUS_ORDER.map((item) => (
                  <option key={item} value={item}>
                    {STATUS_LABEL[item]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1 text-xs font-medium text-[var(--ink-muted)]">
            <span>任务标题</span>
            <input
              type="text"
              value={task}
              onChange={(e) => setTask(e.target.value)}
              maxLength={MAX_TITLE_LEN}
              placeholder="例如：问卷初稿设计并评审"
              required
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
            />
          </label>

          <label className="block space-y-1 text-xs font-medium text-[var(--ink-muted)]">
            <span>负责人（多人用顿号或逗号分隔）</span>
            <input
              type="text"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              maxLength={MAX_OWNER_LEN}
              placeholder="例如：成员A（主改）、成员B"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs font-medium text-[var(--ink-muted)]">
              <span>开始日期</span>
              <input
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                required
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)]"
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-[var(--ink-muted)]">
              <span>结束日期</span>
              <input
                type="date"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                required
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 font-mono text-sm text-[var(--ink)]"
              />
            </label>
          </div>

          <label className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3.5 py-2.5 text-sm text-[var(--ink)]">
            <input
              type="checkbox"
              checked={milestone}
              onChange={(e) => setMilestone(e.target.checked)}
              className="h-4 w-4 accent-[var(--gold)]"
            />
            <span>设为关键里程碑</span>
            <span aria-hidden="true" style={{ color: "var(--gold)" }}>
              ✦
            </span>
          </label>

          {otherTasks.length > 0 && (
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[var(--ink-muted)]">
                前置依赖（可多选）
              </span>
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-2.5">
                {otherTasks.map((opt) => {
                  const active = dependsOn.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleDependency(opt.id)}
                      className="spring-ease rounded-full border px-2.5 py-1 text-xs font-medium"
                      style={{
                        backgroundColor: active
                          ? "var(--primary-soft)"
                          : "var(--surface-low)",
                        borderColor: active
                          ? "var(--primary)"
                          : "var(--border-subtle)",
                        color: active ? "var(--primary)" : "var(--ink-muted)",
                      }}
                    >
                      <span className="font-mono">{opt.id}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <label className="block space-y-1 text-xs font-medium text-[var(--ink-muted)]">
            <span>交付物 / 备注</span>
            <textarea
              value={deliverable}
              onChange={(e) => setDeliverable(e.target.value)}
              maxLength={MAX_DELIVERABLE_LEN}
              rows={3}
              placeholder="简要说明验收物或关键风险"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)]"
            />
          </label>

          <div className="flex items-center justify-between gap-3 pt-2">
            {isEditing ? (
              <button
                type="button"
                onClick={() => onDelete(editingTask.id)}
                className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold"
                style={{
                  borderColor: "color-mix(in oklab, var(--danger) 40%, transparent)",
                  backgroundColor: "var(--danger-soft)",
                  color: "var(--danger)",
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                删除
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-4 py-2 text-xs font-semibold text-[var(--ink)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-full px-5 py-2 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--primary)",
                  color: "var(--primary-ink)",
                }}
              >
                保存
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

interface JsonImportModalProps {
  onClose: () => void;
  onImport: (data: GanttBoardData, mode: "replace" | "merge") => string | null;
}

export function JsonImportModal({ onClose, onImport }: JsonImportModalProps) {
  const [rawText, setRawText] = useState("");
  const [mode, setMode] = useState<"replace" | "merge">("replace");
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setRawText(reader.result);
        setError("");
      }
    };
    reader.readAsText(file, "utf-8");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseBoardJson(rawText);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    const importError = onImport(parsed.data, mode);
    if (importError) {
      setError(importError);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="json-import-title"
    >
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-xl rounded-[24px] border border-[var(--border-subtle)] bg-[var(--surface-low)] p-5 shadow-2xl sm:p-6">
        <div className="flex items-center justify-between gap-4">
          <h2 id="json-import-title" className="text-base font-bold text-[var(--ink)]">
            导入 JSON 排期
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-high)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="radiogroup"
              aria-label="导入方式"
              className="inline-flex rounded-full bg-[var(--surface-high)] p-1"
            >
              <button
                type="button"
                role="radio"
                aria-checked={mode === "replace"}
                onClick={() => setMode("replace")}
                className="rounded-full px-3 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: mode === "replace" ? "var(--primary-soft)" : "transparent",
                  color: mode === "replace" ? "var(--primary)" : "var(--ink-muted)",
                }}
              >
                覆盖当前看板
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === "merge"}
                onClick={() => setMode("merge")}
                className="rounded-full px-3 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: mode === "merge" ? "var(--primary-soft)" : "transparent",
                  color: mode === "merge" ? "var(--primary)" : "var(--ink-muted)",
                }}
              >
                按 ID 合并任务
              </button>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>选择 .json 文件</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
          </div>

          <textarea
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              if (error) setError("");
            }}
            rows={10}
            aria-label="排期 JSON 内容"
            placeholder={'{\n  "title": "项目排期",\n  "note": "",\n  "tasks": []\n}'}
            className="w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-3 font-mono text-xs text-[var(--ink)]"
          />

          {error && (
            <div
              role="alert"
              className="rounded-xl border px-3.5 py-2.5 text-xs font-medium"
              style={{
                backgroundColor: "var(--danger-soft)",
                borderColor: "color-mix(in oklab, var(--danger) 40%, transparent)",
                color: "var(--danger)",
              }}
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-4 py-2 text-xs font-semibold text-[var(--ink)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!rawText.trim()}
              className="rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-45"
              style={{
                backgroundColor: "var(--primary)",
                color: "var(--primary-ink)",
              }}
            >
              确认导入
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
