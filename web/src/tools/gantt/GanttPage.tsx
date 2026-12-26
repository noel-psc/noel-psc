import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Pencil, Plus, Upload } from "lucide-react";
import { Toast, type ToastMessage } from "../../components/Toast";
import { readLocalGanttJson, saveLocalGanttJson } from "../../lib/storage";
import {
  collectBoardOwners,
  computeTimelineRange,
  createDemoBoard,
  formatProgressBroadcast,
  getNextStatus,
  matchesOwnerFilter,
  parseBoardJson,
  STATUS_LABEL,
  type GanttBoardData,
  type GanttTask,
} from "./engine";
import { JsonImportModal, TaskEditorDrawer } from "./GanttDialogs";
import { GanttTimeline } from "./GanttTimeline";

function loadInitialBoard(): GanttBoardData {
  const stored = readLocalGanttJson();
  if (stored) {
    const parsed = parseBoardJson(stored);
    if (parsed.ok) return parsed.data;
  }
  return createDemoBoard();
}

export function GanttPage() {
  const [board, setBoard] = useState<GanttBoardData>(loadInitialBoard);
  const [ownerFilter, setOwnerFilter] = useState<string>("");

  const [editingMeta, setEditingMeta] = useState(false);
  const [draftTitle, setDraftTitle] = useState(board.title);
  const [draftNote, setDraftNote] = useState(board.note);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<GanttTask | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const pushToast = useCallback((kind: "success" | "error", text: string) => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3000);
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [toast]);

  useEffect(() => {
    saveLocalGanttJson(JSON.stringify(board));
  }, [board]);

  const owners = useMemo(() => collectBoardOwners(board.tasks), [board.tasks]);

  const filteredTasks = useMemo(
    () => board.tasks.filter((item) => matchesOwnerFilter(item, ownerFilter)),
    [board.tasks, ownerFilter],
  );

  const timeline = useMemo(() => computeTimelineRange(board.tasks), [board.tasks]);

  const handleOpenMetaEditor = () => {
    setDraftTitle(board.title);
    setDraftNote(board.note);
    setEditingMeta(true);
  };

  const handleSaveMeta = (e: React.FormEvent) => {
    e.preventDefault();
    const nextTitle = draftTitle.trim();
    if (!nextTitle) {
      pushToast("error", "看板标题不能为空");
      return;
    }
    setBoard((prev) => ({
      ...prev,
      title: nextTitle.slice(0, 80),
      note: draftNote.trim().slice(0, 500),
    }));
    setEditingMeta(false);
  };

  const handleCycleStatus = (taskId: string) => {
    let nextLabel = "";
    setBoard((prev) => ({
      ...prev,
      tasks: prev.tasks.map((item) => {
        if (item.id !== taskId) return item;
        const nextStatus = getNextStatus(item.status);
        nextLabel = STATUS_LABEL[nextStatus];
        return { ...item, status: nextStatus };
      }),
    }));
    if (nextLabel) {
      pushToast("success", `${taskId}：${nextLabel}`);
    }
  };

  const handleSaveTask = (task: GanttTask, originalId: string | null) => {
    setBoard((prev) => {
      if (originalId === null) {
        return { ...prev, tasks: [...prev.tasks, task] };
      }
      return {
        ...prev,
        tasks: prev.tasks.map((item) => (item.id === originalId ? task : item)),
      };
    });
    setDrawerOpen(false);
    setEditingTask(null);
  };

  const handleDeleteTask = (taskId: string) => {
    setBoard((prev) => ({
      ...prev,
      tasks: prev.tasks
        .filter((item) => item.id !== taskId)
        .map((item) => ({
          ...item,
          dependsOn: item.dependsOn.filter((dep) => dep !== taskId),
        })),
    }));
    setDrawerOpen(false);
    setEditingTask(null);
  };

  const handleImport = (incoming: GanttBoardData) => {
    setBoard(incoming);
    setOwnerFilter("");
    setImportOpen(false);
    pushToast("success", `已导入 ${incoming.tasks.length} 条任务`);
  };

  const handleExportJson = () => {
    const content = JSON.stringify(board, null, 2);
    const blob = new Blob([content], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gantt-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyBroadcast = async () => {
    try {
      await navigator.clipboard.writeText(formatProgressBroadcast(board));
      pushToast("success", "已复制播报");
    } catch {
      pushToast("error", "复制失败");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          {editingMeta ? (
            <form onSubmit={handleSaveMeta} className="space-y-2">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                maxLength={80}
                aria-label="看板标题"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 py-1.5 text-lg font-bold text-[var(--ink)]"
              />
              <input
                type="text"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                maxLength={500}
                aria-label="看板备注"
                placeholder="备注（可选）"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3 py-1.5 text-sm text-[var(--ink-muted)]"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: "var(--primary)",
                    color: "var(--primary-ink)",
                  }}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setEditingMeta(false)}
                  className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-3 py-1 text-xs font-medium text-[var(--ink)]"
                >
                  取消
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <h1 className="truncate text-xl font-bold tracking-tight text-[var(--ink)] sm:text-2xl">
                  {board.title}
                </h1>
                <button
                  type="button"
                  onClick={handleOpenMetaEditor}
                  aria-label="编辑标题"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-muted)] hover:bg-[var(--surface-high)] hover:text-[var(--ink)]"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              {board.note && (
                <p className="max-w-[70ch] text-sm text-[var(--ink-muted)]">{board.note}</p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingTask(null);
              setDrawerOpen(true);
            }}
            className="spring-ease inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold hover:brightness-95"
            style={{
              backgroundColor: "var(--primary)",
              color: "var(--primary-ink)",
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            新建
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="spring-ease inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            导入 JSON
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="spring-ease inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            导出 JSON
          </button>
          <button
            type="button"
            onClick={handleCopyBroadcast}
            className="spring-ease inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-low)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            复制播报
          </button>
        </div>
      </div>

      {owners.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="按负责人筛选"
        >
          <button
            type="button"
            onClick={() => setOwnerFilter("")}
            className="spring-ease rounded-full px-3 py-1 text-xs font-medium"
            style={{
              backgroundColor: ownerFilter === "" ? "var(--primary-soft)" : "var(--surface-high)",
              color: ownerFilter === "" ? "var(--primary)" : "var(--ink-muted)",
            }}
          >
            全部
          </button>
          {owners.map((name) => {
            const active = ownerFilter === name;
            return (
              <button
                key={name}
                type="button"
                onClick={() => setOwnerFilter(name)}
                className="spring-ease rounded-full px-3 py-1 text-xs font-medium"
                style={{
                  backgroundColor: active ? "var(--primary-soft)" : "var(--surface-high)",
                  color: active ? "var(--primary)" : "var(--ink-muted)",
                }}
              >
                {name}
              </button>
            );
          })}
        </div>
      )}

      <GanttTimeline
        tasks={filteredTasks}
        allTasks={board.tasks}
        timeline={timeline}
        onSelectTask={(item) => {
          setEditingTask(item);
          setDrawerOpen(true);
        }}
        onCycleStatus={handleCycleStatus}
      />

      {drawerOpen && (
        <TaskEditorDrawer
          board={board}
          editingTask={editingTask}
          onClose={() => {
            setDrawerOpen(false);
            setEditingTask(null);
          }}
          onSave={handleSaveTask}
          onDelete={handleDeleteTask}
        />
      )}

      {importOpen && (
        <JsonImportModal
          onClose={() => setImportOpen(false)}
          onImport={handleImport}
        />
      )}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
