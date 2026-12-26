import { useEffect, useState, type ReactNode } from "react";
import { Archive, ChevronDown, Copy, Download, Ellipsis, LogOut, Pencil, Plus, Share2, Trash2, Upload, UserRound } from "lucide-react";
import type { GanttBoard, UpdateGanttBoardRequest } from "../../lib/api";
import { Toast, type ToastMessage } from "../../components/Toast";
import { BoardDetails, TaskDetails } from "./BoardDetails";
import { GanttModal } from "./GanttModal";
import { JsonImportModal, TaskEditorDrawer } from "./GanttDialogs";
import { ConfirmAction, PassphraseForm, ShareDialog, errorText } from "./GanttAccess";
import { GanttTimeline } from "./GanttTimeline";
import {
  collectBoardOwners, computeTimelineRange, formatProgressBroadcast, getTodayDateKey,
  matchesOwnerFilter, type GanttBoardData, type GanttTask, type GanttTaskStatus,
} from "./engine";

type Source = {
  kind: "local";
  save: (data: GanttBoardData) => Promise<void>;
  clear: () => Promise<void>;
  publish: (data: GanttBoardData, passphrase: string) => Promise<void>;
} | {
  kind: "online";
  snapshot: GanttBoard;
  token: string;
  published: boolean;
  live: ReactNode;
  update: (body: UpdateGanttBoardRequest) => Promise<void>;
  leave: () => Promise<void>;
};

type Panel = "more" | "share" | "publish" | "rotate" | "archive" | "clear" | "leave" | "info" | "edit" | "import";
type Editor = { panel: "edit" | "info" | "import"; task: GanttTask | null; data: GanttBoardData; revision: number };

export function downloadJson(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `gantt-${getTodayDateKey()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function GanttWorkspace({ board, source, notice }: { board: GanttBoardData; source: Source; notice: string }) {
  const online = source.kind === "online" ? source : null;
  const archived = online?.snapshot.archived ?? false;
  const manager = online?.snapshot.canManage ?? false;
  const editable = !online || (manager && !archived);
  const revision = online?.snapshot.revision ?? 0;
  const [panel, setPanel] = useState<Exclude<Panel, Editor["panel"]> | Editor | null>(
    manager && online?.published ? "share" : null,
  );
  const [selectedId, setSelectedId] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [today, setToday] = useState(getTodayDateKey);
  const selected = board.tasks.find((item) => item.id === selectedId);
  const owners = collectBoardOwners(board.tasks);
  const owner = owners.includes(filter) ? filter : "";
  const tasks = owner ? board.tasks.filter((item) => matchesOwnerFilter(item, owner)) : board.tasks;
  const timeline = computeTimelineRange(board.tasks, today);
  const done = tasks.filter((t) => t.status === "done").length;
  const editor = typeof panel === "object" ? panel : null;

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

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

  function edit(mode: Editor["panel"], task: GanttTask | null = null) {
    // Keep the original revision with the draft even if SSE replaces the visible snapshot.
    setPanel({ panel: mode, task, data: board, revision });
    setSelectedId("");
  }

  async function save(data: GanttBoardData) {
    setBusy(true);
    try {
      if (source.kind === "local") await source.save(data);
      else await source.update({ revision: editor?.revision ?? revision, data });
      if (editor?.panel === "import" || !collectBoardOwners(data.tasks).includes(owner)) setFilter("");
      close();
    } finally {
      setBusy(false);
    }
  }

  function changeStatus(task: GanttTask, status: GanttTaskStatus) {
    const next = board.tasks.map((t) => t.id === task.id ? { ...t, status } : t);
    void save({ ...board, tasks: next }).catch((error) => {
      setToast({ id: Date.now(), kind: "error", text: errorText(error) });
    });
  }

  async function copy(format: "text" | "markdown") {
    close();
    try {
      await navigator.clipboard.writeText(formatProgressBroadcast(board, format));
      setToast({ id: Date.now(), kind: "success", text: "已复制整板进度" });
    } catch {
      setToast({ id: Date.now(), kind: "error", text: "复制失败，请允许浏览器访问剪贴板" });
    }
  }

  async function leave() {
    try {
      await online?.leave();
    } catch (error) {
      setToast({ id: Date.now(), kind: "error", text: errorText(error) });
    }
  }

  return (
    <section className="gantt-workspace">
      <header className="gantt-heading">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h1>{board.title}</h1>
            {editable && <button className="gantt-icon" aria-label="编辑看板" disabled={busy} onClick={() => edit("info")}><Pencil size={16} /></button>}
          </div>
          {board.note && <p className="gantt-note">{board.note}</p>}
        </div>
        <div className="gantt-actions">
          {editable && <button className="gantt-btn primary" disabled={busy} onClick={() => edit("edit")}><Plus size={17} />新建任务</button>}
          {!online ? <button className="gantt-btn" onClick={() => setPanel("publish")}><Share2 size={16} />创建线上看板</button>
            : manager ? <button className="gantt-btn" disabled={busy} onClick={() => setPanel("share")}><Share2 size={16} />分享与管理</button>
            : <button className="gantt-btn" onClick={leave}><LogOut size={16} />退出看板</button>}
          {(editable || manager) && <button className="gantt-icon" aria-label="更多操作" disabled={busy} onClick={() => setPanel("more")}><Ellipsis size={20} /></button>}
        </div>
      </header>
      {notice && <p role="alert" className="gantt-error">{notice}</p>}
      <div className="gantt-bar">
        <div className="gantt-context">
          <span>{online ? archived ? "已归档" : manager ? "管理中" : "只读" : "本机草稿"}</span>
          {online?.live}
          <span>{done}/{tasks.length} 已完成</span>
        </div>
        {owners.length > 0 && <label className="gantt-owner">
          <UserRound size={15} aria-hidden />
          <select aria-label="按负责人筛选" value={owner} onChange={(e) => setFilter(e.target.value)}>
            <option value="">全部负责人</option>
            {owners.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          <ChevronDown size={15} aria-hidden />
        </label>}
      </div>
      <GanttTimeline tasks={tasks} allTasks={board.tasks} timeline={timeline} disabled={busy}
        onSelectTask={(item) => setSelectedId(item.id)} onChangeStatus={editable ? changeStatus : undefined} />

      {selected && <TaskDetails key={selected.id} task={selected} board={board} onClose={close}
        onSelect={(item) => setSelectedId(item.id)} onEdit={editable ? () => edit("edit", selected) : undefined} />}
      {editor?.panel === "info" && <BoardDetails board={editor.data} onClose={close} onSave={save} />}
      {editor?.panel === "edit" && <TaskEditorDrawer board={editor.data} editingTask={editor.task} onClose={close} onSave={save} />}
      {editor?.panel === "import" && <JsonImportModal board={editor.data} onClose={close} onImport={save} />}
      {panel === "more" && <GanttModal title="更多操作" onClose={close}>
        <div className="gantt-menu">
          {editable && <button onClick={() => edit("import")}><Upload />导入 JSON</button>}
          <button onClick={() => { downloadJson(JSON.stringify(board, null, 2)); close(); }}><Download />导出 JSON</button>
          <button onClick={() => copy("text")}><Copy />复制纯文本播报</button>
          <button onClick={() => copy("markdown")}><Copy />复制 Markdown 播报</button>
          {online && <button onClick={() => setPanel("leave")}><LogOut />退出看板</button>}
          {online && !archived && <button className="danger" onClick={() => setPanel("archive")}><Archive />归档看板</button>}
          {!online && <button className="danger" onClick={() => setPanel("clear")}><Trash2 />清除本机草稿</button>}
        </div>
      </GanttModal>}
      {panel === "publish" && source.kind === "local" && <PassphraseForm mode="publish" onClose={close} onSubmit={(passphrase) => source.publish(board, passphrase)} />}
      {panel === "share" && online && <ShareDialog code={online.snapshot.code} token={online.token} onClose={close}
        onRotate={!archived ? () => setPanel("rotate") : undefined} />}
      {panel === "rotate" && online && <PassphraseForm mode="rotate" onClose={close} onSubmit={async (passphrase) => {
        await online.update({ revision, passphrase });
        close();
        setToast({ id: Date.now(), kind: "success", text: "口令已更换，成员需重新进入" });
      }} />}
      {panel === "archive" && online && <ConfirmAction title="归档看板" onClose={close} onConfirm={async () => {
        await online.update({ revision, archived: true });
        close();
      }}>归档后无法编辑或更换口令。成员仍可凭原口令查看，90 天后看板将自动删除。</ConfirmAction>}
      {panel === "leave" && online && <ConfirmAction title="退出看板" onClose={close} onConfirm={online.leave}>
        本机将移除管理权限。请先备份管理链接，否则无法恢复编辑权限。
      </ConfirmAction>}
      {panel === "clear" && source.kind === "local" && <ConfirmAction title="清除草稿" onClose={close} onConfirm={async () => {
        await source.clear();
        setFilter("");
        close();
      }}>这会删除本机的整份排期，无法撤销。已创建的线上看板不受影响。</ConfirmAction>}
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </section>
  );
}
