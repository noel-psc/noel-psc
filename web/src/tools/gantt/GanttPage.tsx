import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  LayoutList,
  Pencil,
  Plus,
  RotateCcw,
  Upload,
  ChartGantt,
} from "lucide-react";
import { Toast, type ToastMessage } from "../../components/Toast";
import {
  readLocalGanttJson,
  saveLocalGanttJson,
} from "../../lib/storage";
import {
  collectBoardOwners,
  computeTimelineRange,
  createDemoBoard,
  formatProgressBroadcast,
  getNextStatus,
  matchesOwnerFilter,
  mergeBoardTasks,
  parseBoardJson,
  shiftDateKey,
  STATUS_LABEL,
  STATUS_ORDER,
  type GanttBoardData,
  type GanttTask,
  type GanttTaskStatus,
} from "./engine";
import { JsonImportModal, TaskEditorDrawer } from "./GanttDialogs";
import { GanttTimeline, type GanttViewMode } from "./GanttTimeline";

function loadInitialBoard(): GanttBoardData {
  const stored = readLocalGanttJson();
  if (stored) {
    const parsed = parseBoardJson(stored);
    if (parsed.ok) return parsed.data;
  }
  return createDemoBoard();
}

function getInitialViewMode(): GanttViewMode {
  if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) {
    return "cards";
  }
  return "timeline";
}

export function GanttPage() {
  const [board, setBoard] = useState<GanttBoardData>(loadInitialBoard);
  const [viewMode, setViewMode] = useState<GanttViewMode>(getInitialViewMode);
  const [statusFilter, setStatusFilter] = useState<GanttTaskStatus | "all">("all");
  const [ownerFilter, setOwnerFilter] = useState<string>("");
  const [includeAllTeam, setIncludeAllTeam] = useState(true);
  const [broadcastGroupBy, setBroadcastGroupBy] = useState<"status" | "owner">("status");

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
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [toast]);

  useEffect(() => {
    saveLocalGanttJson(JSON.stringify(board));
  }, [board]);

  const owners = useMemo(() => collectBoardOwners(board.tasks), [board.tasks]);

  const filteredTasks = useMemo(() => {
    return board.tasks.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (!matchesOwnerFilter(item, ownerFilter, includeAllTeam)) return false;
      return true;
    });
  }, [board.tasks, statusFilter, ownerFilter, includeAllTeam]);

  const timeline = useMemo(() => computeTimelineRange(board.tasks), [board.tasks]);

  const stats = useMemo(() => {
    const total = board.tasks.length;
    const done = board.tasks.filter((t) => t.status === "done").length;
    const inProgress = board.tasks.filter((t) => t.status === "in_progress").length;
    const blocked = board.tasks.filter((t) => t.status === "blocked").length;
    const milestones = board.tasks.filter((t) => t.milestone).length;
    const pct = total === 0 ? 0 : Math.round((done / total) * 100);
    return { total, done, inProgress, blocked, milestones, pct };
  }, [board.tasks]);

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
    pushToast("success", "看板信息已更新");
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
      pushToast("success", `${taskId} 已切换为「${nextLabel}」`);
    }
  };

  const handleShiftTask = (taskId: string, deltaDays: number) => {
    setBoard((prev) => ({
      ...prev,
      tasks: prev.tasks.map((item) => {
        if (item.id !== taskId) return item;
        return {
          ...item,
          start: shiftDateKey(item.start, deltaDays),
          end: shiftDateKey(item.end, deltaDays),
        };
      }),
    }));
  };

  const handleSaveTask = (task: GanttTask, originalId: string | null) => {
    setBoard((prev) => {
      if (originalId === null) {
        return { ...prev, tasks: [...prev.tasks, task] };
      }
      return {
        ...prev,
        tasks: prev.tasks.map((item) => {
          if (item.id === originalId) return task;
          if (originalId !== task.id) {
            return {
              ...item,
              dependsOn: item.dependsOn.map((d) => (d === originalId ? task.id : d)),
            };
          }
          return item;
        }),
      };
    });
    setDrawerOpen(false);
    setEditingTask(null);
    pushToast("success", originalId ? `已更新 ${task.id}` : `已新建 ${task.id}`);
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
    pushToast("success", `已删除 ${taskId}`);
  };

  const handleImport = (
    incoming: GanttBoardData,
    mode: "replace" | "merge",
  ): string | null => {
    if (mode === "replace") {
      setBoard(incoming);
      setOwnerFilter("");
      setStatusFilter("all");
      setImportOpen(false);
      pushToast("success", `已导入 ${incoming.tasks.length} 条任务`);
      return null;
    }
    const merged = mergeBoardTasks(board, incoming);
    if (!merged.ok) return merged.error;
    setBoard(merged.data);
    setImportOpen(false);
    pushToast("success", `合并完成：新增 ${merged.added} 条，更新 ${merged.updated} 条`);
    return null;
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
    pushToast("success", "已导出 JSON 文件");
  };

  const handleCopyBroadcast = async () => {
    const text = formatProgressBroadcast(board, broadcastGroupBy);
    try {
      await navigator.clipboard.writeText(text);
      pushToast(
        "success",
        broadcastGroupBy === "status" ? "已复制按状态汇总播报" : "已复制按负责人汇总播报",
      );
    } catch {
      pushToast("error", "剪贴板权限受限，请检查浏览器设置");
    }
  };

  const handleResetDemo = () => {
    const demo = createDemoBoard();
    setBoard(demo);
    setOwnerFilter("");
    setStatusFilter("all");
    pushToast("success", "已恢复默认示例排期");
  };

  return (
    <div className="space-y-5">
      {/* Header & Summary Card */}
      <section className="rounded-[24px] border border-[var(--border-subtle)] bg-[var(--surface-low)] p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            {editingMeta ? (
              <form onSubmit={handleSaveMeta} className="space-y-2.5">
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  maxLength={80}
                  aria-label="看板标题"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-1.5 text-lg font-bold text-[var(--ink)]"
                />
                <input
                  type="text"
                  value={draftNote}
                  onChange={(e) => setDraftNote(e.target.value)}
                  maxLength={500}
                  aria-label="看板备注"
                  placeholder="可选备注说明"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--ink-muted)]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold"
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
                    className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-3.5 py-1.5 text-xs font-medium text-[var(--ink)]"
                  >
                    取消
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-bold tracking-tight text-[var(--ink)] sm:text-2xl">
                    {board.title}
                  </h1>
                  <button
                    type="button"
                    onClick={handleOpenMetaEditor}
                    aria-label="编辑看板标题与备注"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-high)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <span className="rounded-full bg-[var(--surface-high)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                    本地草稿
                  </span>
                </div>
                {board.note && (
                  <p className="max-w-[70ch] text-sm text-[var(--ink-muted)]">{board.note}</p>
                )}
              </>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs">
              <div className="flex items-center gap-2">
                <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--surface-high)]">
                  <div
                    className="spring-ease h-full rounded-full"
                    style={{ width: `${stats.pct}%`, backgroundColor: "var(--success)" }}
                  />
                </div>
                <span className="font-mono font-semibold text-[var(--ink)]">
                  {stats.done}/{stats.total}
                </span>
                <span className="text-[var(--ink-muted)]">已完成</span>
              </div>
              <span className="text-[var(--ink-muted)]">
                进行中 <span className="font-mono font-semibold text-[var(--primary)]">{stats.inProgress}</span>
              </span>
              {stats.blocked > 0 && (
                <span className="text-[var(--ink-muted)]">
                  阻塞 <span className="font-mono font-semibold text-[var(--danger)]">{stats.blocked}</span>
                </span>
              )}
              <span className="text-[var(--ink-muted)]">
                里程碑 <span className="font-mono font-semibold" style={{ color: "var(--gold-ink)" }}>{stats.milestones}</span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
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
              新建任务
            </button>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="spring-ease inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              导入 JSON
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="spring-ease inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              导出 JSON
            </button>
            <div className="inline-flex items-center overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)]">
              <button
                type="button"
                onClick={handleCopyBroadcast}
                className="spring-ease inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)]"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                复制播报
              </button>
              <button
                type="button"
                onClick={() =>
                  setBroadcastGroupBy((prev) => (prev === "status" ? "owner" : "status"))
                }
                aria-label="切换播报分组维度"
                className="border-l border-[var(--border-subtle)] px-2.5 py-2 text-[11px] font-medium text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
              >
                {broadcastGroupBy === "status" ? "按状态" : "按人"}
              </button>
            </div>
            <button
              type="button"
              onClick={handleResetDemo}
              aria-label="重置为示例排期"
              title="重置为示例排期"
              className="spring-ease inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* Filter & View Controls */}
      <section className="flex flex-col gap-3 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-low)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按状态筛选">
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className="spring-ease rounded-full px-3 py-1 text-xs font-semibold"
              style={{
                backgroundColor: statusFilter === "all" ? "var(--primary-soft)" : "var(--surface-high)",
                color: statusFilter === "all" ? "var(--primary)" : "var(--ink-muted)",
              }}
            >
              全部
            </button>
            {STATUS_ORDER.map((st) => {
              const active = statusFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className="spring-ease rounded-full px-3 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: active ? "var(--primary-soft)" : "var(--surface-high)",
                    color: active ? "var(--primary)" : "var(--ink-muted)",
                  }}
                >
                  {STATUS_LABEL[st]}
                </button>
              );
            })}
          </div>

          <div
            role="tablist"
            aria-label="切换视图"
            className="inline-flex rounded-full bg-[var(--surface-high)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "timeline"}
              onClick={() => setViewMode("timeline")}
              className="spring-ease inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
              style={{
                backgroundColor: viewMode === "timeline" ? "var(--primary-soft)" : "transparent",
                color: viewMode === "timeline" ? "var(--primary)" : "var(--ink-muted)",
              }}
            >
              <ChartGantt className="h-3.5 w-3.5" aria-hidden="true" />
              时间轴
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "cards"}
              onClick={() => setViewMode("cards")}
              className="spring-ease inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
              style={{
                backgroundColor: viewMode === "cards" ? "var(--primary-soft)" : "transparent",
                color: viewMode === "cards" ? "var(--primary)" : "var(--ink-muted)",
              }}
            >
              <LayoutList className="h-3.5 w-3.5" aria-hidden="true" />
              卡片
            </button>
          </div>
        </div>

        {owners.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-3" role="group" aria-label="按负责人筛选">
            <span className="mr-1 text-xs font-medium text-[var(--ink-muted)]">负责人</span>
            <button
              type="button"
              onClick={() => setOwnerFilter("")}
              className="spring-ease rounded-full px-2.5 py-1 text-xs font-medium"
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
                  className="spring-ease rounded-full px-2.5 py-1 text-xs font-medium"
                  style={{
                    backgroundColor: active ? "var(--primary-soft)" : "var(--surface-high)",
                    color: active ? "var(--primary)" : "var(--ink-muted)",
                  }}
                >
                  {name}
                </button>
              );
            })}
            {ownerFilter && ownerFilter !== "全员" && owners.includes("全员") && (
              <label className="ml-2 inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ink-muted)]">
                <input
                  type="checkbox"
                  checked={includeAllTeam}
                  onChange={(e) => setIncludeAllTeam(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--primary)]"
                />
                <span>含全员任务</span>
              </label>
            )}
          </div>
        )}
      </section>

      {/* Gantt Timeline / Cards */}
      <GanttTimeline
        tasks={filteredTasks}
        allTasks={board.tasks}
        timeline={timeline}
        viewMode={viewMode}
        onSelectTask={(item) => {
          setEditingTask(item);
          setDrawerOpen(true);
        }}
        onCycleStatus={handleCycleStatus}
        onShiftTask={handleShiftTask}
      />

      {/* Compact Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-xs text-[var(--ink-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm border border-[var(--border-subtle)] bg-[var(--surface-high)]" />
          待办
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-[var(--primary)]" />
          进行中
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-[var(--success)]" />
          已完成
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="blocked-hatch h-2.5 w-4 rounded-sm border border-[var(--danger)] bg-[var(--danger-soft)]" />
          阻塞
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rotate-45 rounded-[2px] bg-[var(--gold)]" />
          里程碑
        </span>
        <span className="ml-auto hidden sm:inline">悬停或点击任务可高亮依赖与查看交付物</span>
      </div>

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
