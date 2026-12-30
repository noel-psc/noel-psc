import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ChevronRight, Globe2, HardDrive, KeyRound, LockKeyhole, Plus, Upload } from "lucide-react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { ACCESS_LABELS, ApiError, ganttApi, type GanttSummary } from "../../lib/api";
import { managerKey, readManageToken } from "../../lib/storage";
import { CreateGanttModal } from "./CreateGanttModal";
import { GanttInstructions } from "./GanttInstructions";
import { isLocalBoardKey, listLocalBoards, type LocalEntry } from "./localBoards";
import "./library.css";

const capabilityPrefix = managerKey("gantt", "");
const scopeIcon = { private: LockKeyhole, password: KeyRound, link: Globe2 };
const expiryDate = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "numeric", day: "numeric" });

function readBrowserIndex() {
  try {
    const credentials: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(capabilityPrefix)) continue;
      const code = key.slice(capabilityPrefix.length);
      if (/^[a-z0-9]{10}$/.test(code)) credentials.push(code);
    }
    return { local: listLocalBoards(), credentials, unavailable: false };
  } catch {
    return { local: [], credentials: [], unavailable: true };
  }
}

// The browser stores management capabilities, never a second copy of online
// titles or tasks. Only a live server grant can put an item in this list.
async function resolveManaged(code: string) {
  const token = readManageToken("gantt", code);
  if (!token) return;
  try {
    return await ganttApi.summary(code, token);
  } catch (error) {
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return;
    throw error;
  }
}

type LibraryEntry = LocalEntry | GanttSummary;

function BoardRow({ item, sameName }: { item: LibraryEntry; sameName: boolean }) {
  const local = "id" in item;
  const Icon = local ? HardDrive : scopeIcon[item.mode];
  const href = local ? `/tools/gantt/local/${item.id}` : `/tools/gantt/${item.code}`;
  const expiry = !local && item.expiresAt;
  return (
    <li>
      <Link className="board-row" to={href}>
        <div className="board-identity">
          <span>{item.title}</span>
          <small>
            {local ? "本机草稿" : expiry ? `访客看板 · ${expiryDate.format(Date.parse(expiry))} 到期` : "工作台 · 长期保存"}
            {sameName && <span className="ml-2 font-mono">{local ? item.id.slice(0, 8) : item.code}</span>}
          </small>
        </div>
        <div className="board-progress">
          {local && item.damaged ? <span className="gantt-error">需要恢复</span> : item.total ? <>
            <progress value={item.completed} max={item.total} aria-label="已完成任务" />
            <span>{item.completed}/{item.total}</span>
          </> : <span>暂无任务</span>}
        </div>
        <span className="board-scope"><Icon size={15} aria-hidden />{local ? "仅本机" : ACCESS_LABELS[item.mode]}</span>
        <ChevronRight className="board-arrow" size={18} aria-hidden />
      </Link>
    </li>
  );
}

function BoardIndex({ owner, archived }: { owner: boolean; archived: boolean }) {
  const { refresh } = useWorkspace();
  const [browserIndex, setBrowserIndex] = useState(readBrowserIndex);
  const [online, setOnline] = useState<{ rows: GanttSummary[]; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let generation = 0;
    async function load(codes: string[]) {
      const request = ++generation;
      let boards: GanttSummary[] = [];
      let failed = false;
      if (owner) {
        try {
          boards = await ganttApi.list();
        } catch (error) {
          if (request !== generation) return;
          if (error instanceof ApiError && error.status === 401) {
            await refresh();
            return;
          }
          failed = true;
        }
      }
      if (request !== generation) return;
      if (codes.length) {
        const existing = new Set(boards.map((b) => b.code));
        const others = await Promise.allSettled(codes.filter((code) => !existing.has(code)).map(resolveManaged));
        if (request !== generation) return;
        for (const result of others) {
          if (result.status === "rejected") failed = true;
          else if (result.value) boards.push(result.value);
        }
      }
      setOnline({ rows: boards, failed });
    }
    function resync() {
      generation++;
      setOnline(null);
      setBrowserIndex(readBrowserIndex());
    }
    function storageChanged(event: StorageEvent) {
      if (!document.hidden && (event.key === null || isLocalBoardKey(event.key) || event.key.startsWith(capabilityPrefix))) resync();
    }
    function visibilityChanged() {
      if (document.hidden) {
        generation++;
        setOnline(null);
      } else resync();
    }
    function restore(event: PageTransitionEvent) { if (event.persisted) resync(); }
    if (!document.hidden) void load(browserIndex.credentials);
    window.addEventListener("storage", storageChanged);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      generation++;
      window.removeEventListener("storage", storageChanged);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [owner, refresh, attempt, browserIndex.credentials]);

  const visible: LibraryEntry[] = [];
  const names = new Map<string, number>();
  for (const entries of [online?.rows ?? [], browserIndex.local]) {
    for (const item of entries) {
      if (item.archived !== archived) continue;
      visible.push(item);
      names.set(item.title, (names.get(item.title) ?? 0) + 1);
    }
  }
  return (
    <>
      {browserIndex.unavailable && <p role="alert" className="gantt-error">无法读取本机草稿，请检查浏览器的存储权限。</p>}
      {online?.failed && <p role="alert" className="gantt-error">部分线上项目加载失败。<button className="site-control px-3" onClick={() => setAttempt(attempt + 1)}>重试</button></p>}
      {!online && <p className="board-message" role="status">正在读取甘特图…</p>}
      {visible.length ? (
        <div className="board-catalog">
          <div className="board-columns" aria-hidden="true"><span>项目名称</span><span>完成进度</span><span>访问范围</span></div>
          <ul aria-label="甘特图列表">
            {visible.map((item) => (
              <BoardRow key={"id" in item ? `local:${item.id}` : item.code} item={item} sameName={(names.get(item.title) ?? 0) > 1} />
            ))}
          </ul>
        </div>
      ) : online && !online.failed && !browserIndex.unavailable && (
        <div className="board-empty" role="status">
          <strong>{archived ? "暂无已归档的甘特图" : "暂无进行中的甘特图"}</strong>
          {!archived && <p>新建一张空白甘特图，或导入已有排期。</p>}
        </div>
      )}
    </>
  );
}

export function GanttLibrary() {
  const { status, error, refresh, concealed } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const archived = params.get("archived") === "1";
  const [creating, setCreating] = useState<"new" | "import" | null>(null);
  const owner = Boolean(status?.unlocked && !error);
  return (
    <section className="gantt-workspace board-library">
      <title>项目进度 · Noel</title>
      <header className="gantt-heading">
        <h1>项目进度</h1>
        <div className="gantt-actions">
          <button className="gantt-btn primary" onClick={() => setCreating("new")}><Plus size={17} aria-hidden />新建甘特图</button>
          <button className="gantt-btn" onClick={() => setCreating("import")}><Upload size={16} aria-hidden />导入 JSON</button>
          <GanttInstructions />
        </div>
      </header>
      <div className="board-toolbar">
        <div role="group" aria-label="甘特图筛选" className="workspace-filters">
          <button aria-pressed={!archived} onClick={() => setParams({}, { replace: true })}>进行中</button>
          <button aria-pressed={archived} onClick={() => setParams({ archived: "1" }, { replace: true })}>已归档</button>
        </div>
        {!error && status?.configured && !owner && <Link className="site-control px-2" to="/workspace">解锁工作台</Link>}
      </div>
      {error && <p role="alert" className="gantt-error">{error}<button className="site-control px-3" onClick={refresh}>重试</button></p>}
      {concealed || (!status && !error) ? <p role="status" className="board-message">正在确认工作台状态…</p>
        : <BoardIndex key={owner ? status?.expiresAt : "browser"} owner={owner} archived={archived} />}
      {creating && <CreateGanttModal mode={creating} onClose={() => setCreating(null)} />}
    </section>
  );
}
