import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { Archive, ArrowLeft, ChevronDown, Copy, Download, Ellipsis, Files, Pencil, Plus, Share2, Trash2, Upload, UserRound } from "lucide-react";
import { ProjectActions } from "../../access/ProjectAccess";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/ToastContext";
import type { GanttBoard, UpdateGanttBoardRequest } from "../../lib/api";
import { BoardDetails, TaskDetails } from "./BoardDetails";
import { JsonImportModal, TaskEditorDrawer } from "./GanttDialogs";
import { ConfirmAction, errorText } from "./GanttAccess";
import { CreateGanttModal } from "./CreateGanttModal";
import { GanttTimeline } from "./GanttTimeline";
import {
  collectBoardOwners, computeTimelineRange, formatProgressBroadcast, getTodayDateKey,
  matchesOwnerFilter, STATUS_LABEL, STATUS_ORDER, type GanttBoardData, type GanttTask, type GanttTaskStatus,
} from "./engine";

type Source = {
  kind: "local";
  revision: number;
  archived: boolean;
  update: (body: UpdateGanttBoardRequest) => Promise<void>;
  remove: (revision: number) => Promise<void>;
} | {
  kind: "online";
  snapshot: GanttBoard;
  live: ReactNode;
  update: (body: UpdateGanttBoardRequest) => Promise<void>;
  remove?: (revision: number) => Promise<void>;
};

type BoardAction = {
  panel: "edit" | "info" | "import" | "archive" | "delete" | "copy" | "publish";
  task: GanttTask | null;
  data: GanttBoardData;
  revision: number;
};

export function downloadJson(text: string, title = "甘特图") {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  const name = Array.from(title).slice(0, 52).join("").replace(/[\\/:*?"<>|]/g, "_");
  a.download = `${name}-${getTodayDateKey()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function GanttWorkspace({ board, source, notice }: { board: GanttBoardData; source: Source; notice: string }) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const online = source.kind === "online" ? source : null;
  const { archived, revision } = source.kind === "online" ? source.snapshot : source;
  const { remove } = source;
  const manager = !online || online.snapshot.canManage;
  const editable = manager && !archived;
  const expires = online?.snapshot.expiresAt;
  const listPath = archived ? "/tools/gantt?archived=1" : "/tools/gantt";
  const [panel, setPanel] = useState<"more" | BoardAction | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [filter, setFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | GanttTaskStatus>("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [today, setToday] = useState(getTodayDateKey);
  const selected = board.tasks.find((item) => item.id === selectedId);
  const owners = collectBoardOwners(board.tasks);
  const owner = owners.includes(filter) ? filter : "";
  const query = search.trim().toLowerCase();
  const tasks = board.tasks.filter((item) => {
    if (owner && !matchesOwnerFilter(item, owner)) return false;
    if (statusFilter && item.status !== statusFilter) return false;
    if (query && !item.task.toLowerCase().includes(query) && !item.id.toLowerCase().includes(query) && !(item.owner?.toLowerCase().includes(query))) return false;
    return true;
  });
  const timeline = computeTimelineRange(board.tasks, today);
  const done = tasks.filter((t) => t.status === "done").length;
  const editor = typeof panel === "object" ? panel : null;

  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const update = () => setToday(getTodayDateKey());
    const timer = window.setTimeout(update, midnight.getTime() - Date.now());
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [today]);

  function close() {
    setPanel(null);
    setSelectedId("");
  }

  function edit(mode: BoardAction["panel"], task: GanttTask | null = null) {
    setPanel({ panel: mode, task, data: board, revision });
    setSelectedId("");
  }

  async function save(data: GanttBoardData) {
    setBusy(true);
    try {
      await source.update({ revision: editor?.revision ?? revision, data });
      if (editor?.panel === "import" || !collectBoardOwners(data.tasks).includes(owner)) setFilter("");
      close();
    } finally {
      setBusy(false);
    }
  }

  function changeStatus(task: GanttTask, status: GanttTaskStatus) {
    const next = board.tasks.map((t) => t.id === task.id ? { ...t, status } : t);
    void save({ ...board, tasks: next }).then(
      () => notify(`已将 ${task.id} 设为「${STATUS_LABEL[status]}」`),
      (error) => notify(errorText(error), "error"),
    );
  }

  async function copy(format: "text" | "markdown") {
    close();
    try {
      await navigator.clipboard.writeText(formatProgressBroadcast(board, format));
      notify("已复制整板进度");
    } catch {
      notify("复制失败，请允许浏览器访问剪贴板", "error");
    }
  }

  async function copyJson() {
    close();
    try {
      await navigator.clipboard.writeText(JSON.stringify(board, null, 2));
      notify("已复制看板 JSON");
    } catch {
      notify("复制失败，请允许浏览器访问剪贴板", "error");
    }
  }

  return (
    <section className="gantt-workspace">
      <title>{`${board.title} · 项目进度`}</title>
      <Link to={listPath} className="site-control mb-2 -ml-2 px-2 text-[var(--primary)]"><ArrowLeft size={16} aria-hidden />全部甘特图</Link>
      <header className="gantt-heading">
        <div className="min-w-0">
          <h1>{board.title}</h1>
          {board.note && <p className="gantt-note">{board.note}</p>}
        </div>
        <div className="gantt-actions">
          {editable && <button className="gantt-btn primary" disabled={busy} onClick={() => edit("edit")}><Plus size={17} aria-hidden />新建任务</button>}
          {online ? <ProjectActions /> : (
            <button className="gantt-btn" onClick={() => edit("publish")} disabled={busy}><Share2 size={16} aria-hidden />创建线上看板</button>
          )}
          {manager && <button className="gantt-icon" aria-label="更多操作" disabled={busy} onClick={() => setPanel("more")}><Ellipsis size={20} aria-hidden /></button>}
        </div>
      </header>
      {notice && <p role="alert" className="gantt-error">{notice}</p>}
      <div className="gantt-bar">
        <div className="gantt-context">
          <span>{archived ? "已归档" : !online ? "本机草稿" : manager ? "管理中" : "只读"}</span>
          {manager && online && <span>{expires ? `${new Date(expires).toLocaleDateString("zh-CN")} 到期` : "长期保存"}</span>}
          {online?.live}
          {tasks.length > 0 && <span>{done}/{tasks.length} 已完成</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {board.tasks.length > 3 && (
            <>
              <input
                type="search"
                aria-label="搜索任务"
                placeholder="搜索任务…"
                className="gantt-field w-40 min-h-10 py-1.5 text-sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                aria-label="按状态筛选"
                className="gantt-field w-auto min-h-10 py-1.5 text-sm"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as "" | GanttTaskStatus)}
              >
                <option value="">全部状态</option>
                {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
            </>
          )}
          {owners.length > 0 && <label className="gantt-owner">
            <UserRound size={15} aria-hidden />
            <select aria-label="按负责人筛选" value={owner} onChange={(e) => setFilter(e.target.value)}>
              <option value="">全部负责人</option>
              {owners.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
            <ChevronDown size={15} aria-hidden />
          </label>}
        </div>
      </div>
      <GanttTimeline tasks={tasks} allTasks={board.tasks} timeline={timeline} disabled={busy}
        onSelectTask={(item) => setSelectedId(item.id)} onChangeStatus={editable ? changeStatus : undefined} />

      {selected && <TaskDetails key={selected.id} task={selected} board={board} onClose={close}
        onSelect={(item) => setSelectedId(item.id)} onEdit={editable ? () => edit("edit", selected) : undefined}
        onChangeStatus={editable ? changeStatus : undefined} />}
      {editor?.panel === "info" && <BoardDetails board={editor.data} onClose={close} onSave={save} />}
      {editor?.panel === "edit" && <TaskEditorDrawer board={editor.data} editingTask={editor.task} onClose={close} onSave={save} />}
      {editor?.panel === "import" && <JsonImportModal board={editor.data} onClose={close} onImport={save} />}
      {panel === "more" && <Modal title="更多操作" onClose={close}>
        <div className="gantt-menu">
          {editable && <button onClick={() => edit("info")}><Pencil aria-hidden />重命名与备注</button>}
          <button onClick={() => edit("copy")}><Files aria-hidden />复制甘特图</button>
          <button onClick={() => { downloadJson(JSON.stringify(board, null, 2), board.title); notify("已导出 JSON 文件"); close(); }}><Download aria-hidden />导出 JSON</button>
          <button onClick={() => void copyJson()}><Copy aria-hidden />复制 JSON</button>
          {editable && <button onClick={() => edit("import")}><Upload aria-hidden />更新当前排期</button>}
          <button onClick={() => void copy("text")}><Copy aria-hidden />复制纯文本播报</button>
          <button onClick={() => void copy("markdown")}><Copy aria-hidden />复制 Markdown 播报</button>
          {editable && <button onClick={() => edit("archive")}><Archive aria-hidden />归档看板</button>}
          {remove && <button className="danger" onClick={() => edit("delete")}><Trash2 aria-hidden />删除甘特图</button>}
        </div>
      </Modal>}
      {(editor?.panel === "copy" || editor?.panel === "publish") && (
        <CreateGanttModal mode={editor.panel} source={editor.data} onClose={close} />
      )}
      {editor?.panel === "archive" && <ConfirmAction title="归档看板" onClose={close} onConfirm={async () => {
        await source.update({ revision: editor.revision, archived: true });
        notify("看板已归档");
        close();
      }}>
        「{editor.data.title}」归档后不能继续编辑，可复制为新项目。
        {!online ? "原稿仍在本机。" : expires ? "访客看板将在归档 90 天后自动删除。" : "工作台将长期保留这张甘特图。"}
      </ConfirmAction>}
      {editor?.panel === "delete" && remove && <ConfirmAction title="删除甘特图" onClose={close} onConfirm={async () => {
        await remove(editor.revision);
        notify("看板已删除");
        await navigate(listPath, { replace: true });
      }}>
        将永久删除「{editor.data.title}」和其中的 {editor.data.tasks.length} 项任务，无法恢复。
        {online ? "原分享链接和管理链接会立即失效。" : "仅删除本机这一份，不影响线上项目。"}
      </ConfirmAction>}
    </section>
  );
}
