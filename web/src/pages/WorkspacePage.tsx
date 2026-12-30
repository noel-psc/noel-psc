import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, LockKeyhole, NotebookPen, Plus } from "lucide-react";
import { Link, Outlet, useLocation, useNavigate, useOutletContext, useSearchParams } from "react-router";
import { useWorkspace } from "../access/WorkspaceSession";
import { ACCESS_LABELS, ApiError, workspaceApi, type WorkspaceItem } from "../lib/api";
import { TOOL_REGISTRY } from "../tools/registry";
import type { CreateGanttModal as GanttCreator } from "../tools/gantt/CreateGanttModal";

const TOOLS = new Map(TOOL_REGISTRY.map((tool) => [tool.id, tool]));
const ganttCreation = import.meta.glob<typeof GanttCreator>("../tools/gantt/CreateGanttModal.tsx", { import: "CreateGanttModal" });
const CreateGanttModal = lazy(async () => ({ default: await ganttCreation["../tools/gantt/CreateGanttModal.tsx"]() }));
const CREATIONS = [
  { label: "写小记", icon: NotebookPen, to: "/workspace/notes/new" },
  { label: "新建问卷", icon: TOOLS.get("survey")!.icon, to: "/tools/survey/new" },
  { label: "新建甘特图", icon: TOOLS.get("gantt")!.icon, to: null },
  { label: "发起抽签", icon: TOOLS.get("draw")!.icon, to: "/workspace/draw/new" },
  { label: "发起约时间", icon: TOOLS.get("schedule")!.icon, to: "/workspace/schedule/new" },
];
const TABS = [
  { id: "notes", label: "小记" },
  { id: "projects", label: "协作项目" },
  { id: "messages", label: "留言" },
  { id: "submissions", label: "投稿" },
] as const;
const OPENED_AT = new Intl.DateTimeFormat("zh-CN", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});
const FILTERS = [
  { id: "recent", name: "最近使用", empty: "暂无使用中的项目。点「新建」选择工具，创建一个项目。" },
  { id: "created", name: "我的创建", empty: "还没有自己创建的项目。点「新建」开始。" },
  { id: "archived", name: "已归档", empty: "暂无归档项目。打开项目后可以将它归档。" },
] as const;

function UnlockForm() {
  const { unlock } = useWorkspace();
  const [passphrase, setPassphrase] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const length = [...passphrase].length;
    if (length < 12 || length > 128 || passphrase !== passphrase.trim()) {
      setError("站长口令应为 12 至 128 个字符，首尾不能有空白。");
      return;
    }
    setPending(true);
    setError("");
    try {
      await unlock(passphrase);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) {
        setError("站长口令不正确，请重试。");
      } else if (cause instanceof ApiError && cause.status === 429) {
        setError("尝试次数过多，请稍后再试。");
      } else {
        setError("无法解锁工作台，请检查网络后重试。");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div className="space-y-2">
        <label htmlFor="workspace-passphrase" className="block text-sm font-medium">站长口令</label>
        <input
          id="workspace-passphrase"
          type="password"
          autoComplete="off"
          required
          disabled={pending}
          aria-describedby="workspace-hint workspace-error"
          aria-invalid={!!error}
          className="site-input min-h-12"
          value={passphrase}
          onChange={(event) => {
            setPassphrase(event.target.value);
            setError("");
          }}
        />
        <p className="text-sm text-[var(--ink-muted)]" id="workspace-hint">
          12 至 128 个字符，解锁后 12 小时自动锁定。
        </p>
        <p id="workspace-error" role="alert" className="workspace-error empty:hidden">{error}</p>
      </div>
      <button type="submit" className="workspace-primary w-full" disabled={pending}>
        {pending ? "验证中…" : "解锁工作台"}
      </button>
    </form>
  );
}

function Retry({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="space-y-3">
      <p role="alert" className="workspace-error">{message}</p>
      <button type="button" className="site-control bg-[var(--surface-high)] px-5" onClick={retry}>
        重试
      </button>
    </div>
  );
}

function ProjectList({ items }: { items: WorkspaceItem[] }) {
  return (
    <div>
      <div className="workspace-columns workspace-heading" aria-hidden="true">
        <span>名称</span><span>工具</span><span>访问范围</span><span>上次打开</span>
      </div>
      <ul className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
        {items.map((item) => {
          const tool = TOOLS.get(item.tool)!;
          return (
            <li key={`${item.tool}/${item.code}`}>
              <Link
                to={`${tool.path}/${encodeURIComponent(item.code)}`}
                className="workspace-columns workspace-project group"
              >
                <span className="w-full text-base font-semibold text-[var(--ink)] [overflow-wrap:anywhere] group-hover:text-[var(--primary)]">
                  {item.tool === "survey" && !item.title.trim() ? "未命名问卷" : item.title}
                </span>
                <span>{tool.name}</span>
                <span>{ACCESS_LABELS[item.mode]}</span>
                <time dateTime={item.openedAt}>
                  <span className="sr-only">上次打开</span>
                  {OPENED_AT.format(new Date(item.openedAt))}
                </time>
                <ChevronRight className="size-4" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function WorkspaceProjects() {
  const { refresh } = useWorkspace();
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const filter = FILTERS.find(({ id }) => id === state?.filter) ?? FILTERS[0];
  const [items, setItems] = useState<WorkspaceItem[] | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    workspaceApi.items().then((result) => {
      if (active) setItems(result);
    }, (cause) => {
      if (!active) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) void refresh();
      setItems("error");
    });
    return () => { active = false; };
  }, [attempt, refresh]);

  const visible = Array.isArray(items) ? items.filter((item) => {
    if (filter.id === "archived") return item.archived;
    return !item.archived && (filter.id === "recent" || item.ownership === "created");
  }) : null;

  return (
    <div className="space-y-5 sm:space-y-7">
      <div role="group" aria-label="项目筛选" className="workspace-filters">
        {FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={filter.id === option.id}
            onClick={() => setParams(params, { replace: true, state: { filter: option.id } })}
          >
            {option.name}
          </button>
        ))}
      </div>
      {items === "error" ? (
        <Retry message="项目加载失败，请重试。" retry={() => {
          setItems(null);
          setAttempt((value) => value + 1);
        }} />
      ) : !visible ? (
        <p role="status" className="text-sm text-[var(--ink-muted)]">正在加载项目…</p>
      ) : visible.length === 0 ? (
        <p role="status" className="py-6 text-[15px] text-[var(--ink-muted)]">{filter.empty}</p>
      ) : (
        <ProjectList items={visible} />
      )}
    </div>
  );
}

function moveFocus(event: KeyboardEvent<HTMLButtonElement>, groupRole: "menu" | "tablist") {
  const vertical = groupRole === "menu";
  const button = event.currentTarget;
  const group = button.parentElement;
  if (!group) return;
  const selector = vertical ? '[role="menuitem"]' : '[role="tab"]';
  const items = Array.from(group.querySelectorAll<HTMLButtonElement>(selector));
  const idx = items.indexOf(button);
  if (idx < 0 || items.length === 0) return;
  let nextIdx = -1;
  switch (event.key) {
    case "Home": nextIdx = 0; break;
    case "End": nextIdx = items.length - 1; break;
    case vertical ? "ArrowUp" : "ArrowLeft": nextIdx = (idx - 1 + items.length) % items.length; break;
    case vertical ? "ArrowDown" : "ArrowRight": nextIdx = (idx + 1) % items.length; break;
    default: return;
  }
  event.preventDefault();
  const next = items[nextIdx];
  next.focus();
  if (!vertical) next.click();
}

function CreateMenu() {
  const navigate = useNavigate();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<"first" | "last" | "gantt" | null>(null);
  const open = panel === "first" || panel === "last";

  useEffect(() => {
    if (panel !== "first" && panel !== "last") return;
    const list = menu.current!;
    const item = panel === "first" ? list.firstElementChild : list.lastElementChild;
    if (item instanceof HTMLButtonElement) item.focus();
    function outside(event: MouseEvent) {
      if (list.parentElement?.contains(event.target as Node)) return;
      setPanel(null);
      const active = document.activeElement;
      if (!active || active === document.body || active.id === "main-content") trigger.current?.focus();
    }
    document.addEventListener("click", outside, true);
    return () => document.removeEventListener("click", outside, true);
  }, [panel]);

  return (
    <div className="workspace-create" onKeyDown={(event) => {
      if (!open || (event.key !== "Escape" && event.key !== "Tab")) return;
      if (event.key === "Escape") event.preventDefault();
      setPanel(null);
      trigger.current?.focus();
    }}>
      <button ref={trigger} type="button" className="workspace-primary" aria-haspopup="menu"
        aria-expanded={open} aria-controls={open ? "workspace-create" : undefined}
        onClick={() => setPanel(open ? null : "first")}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          setPanel(event.key === "ArrowDown" ? "first" : "last");
        }}>
        <Plus className="size-4" aria-hidden="true" />新建
      </button>
      {open && (
        <div ref={menu} id="workspace-create" className="workspace-menu" role="menu" aria-label="新建">
          {CREATIONS.map(({ label, icon: Icon, to }) => (
            <button key={label} type="button" role="menuitem" tabIndex={-1}
              onKeyDown={(event) => moveFocus(event, "menu")}
              onClick={() => {
                trigger.current?.focus();
                setPanel(to ? null : "gantt");
                if (to) void navigate(to);
              }}>
              <Icon className="size-4" aria-hidden="true" />{label}
            </button>
          ))}
        </div>
      )}
      {panel === "gantt" && (
        <div className="gantt-workspace">
          <Suspense fallback={<p role="status" className="text-sm text-[var(--ink-muted)]">正在加载…</p>}>
            <CreateGanttModal mode="new" onClose={() => setPanel(null)} />
          </Suspense>
        </div>
      )}
    </div>
  );
}

export function WorkspaceHome({ notes, messages, submissions }: { notes: ReactNode; messages: ReactNode; submissions: ReactNode }) {
  const { concealed, error } = useWorkspace();
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const active = TABS.find(({ id }) => id === params.get("tab"))?.id ?? "notes";
  const [counts, setCounts] = useState<{ pendingMessages: number; pendingSubmissions: number } | null>(null);
  const tablistRef = useRef<HTMLDivElement>(null);
  const tabIndicatorRef = useRef<HTMLSpanElement>(null);
  const panelArea = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (concealed || error) return;
    let mounted = true;
    const refreshCounts = () => {
      workspaceApi.counts().then((data) => {
        if (mounted) setCounts(data);
      }).catch(() => {});
    };
    refreshCounts();
    window.addEventListener("noel:workspace-counts", refreshCounts);
    return () => {
      mounted = false;
      window.removeEventListener("noel:workspace-counts", refreshCounts);
    };
  }, [active, concealed, error]);

  useLayoutEffect(() => {
    const list = tablistRef.current;
    const indicator = tabIndicatorRef.current;
    if (!list || !indicator) return;
    const place = () => {
      const current = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!current) return;
      indicator.style.width = `${current.offsetWidth}px`;
      indicator.style.transform = `translateX(${current.offsetLeft}px)`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(list);
    return () => observer.disconnect();
  }, [active, counts]);

  function selectTab(id: (typeof TABS)[number]["id"]) {
    if (id === active) return;
    // During a refetch the new panel may be only one line tall. Retain just
    // the part needed to keep the viewport from clamping back to the top.
    const area = panelArea.current!;
    if (window.scrollY > 0) {
      const root = document.documentElement;
      const below = root.scrollHeight - root.clientHeight - window.scrollY;
      area.style.minHeight = `${Math.max(0, Math.ceil(area.getBoundingClientRect().height - below))}px`;
    } else {
      area.style.removeProperty("min-height");
    }
    // A rapid reverse key must see the new active tab, not discard the return as a no-op.
    setParams(id === "notes" ? {} : { tab: id }, { state, flushSync: true });
  }

  const panels = { notes, projects: <WorkspaceProjects />, messages, submissions };
  const badgeFor = (id: (typeof TABS)[number]["id"]) => {
    if (!counts) return 0;
    if (id === "messages") return counts.pendingMessages;
    if (id === "submissions") return counts.pendingSubmissions;
    return 0;
  };
  return (
    <div className="space-y-5 sm:space-y-7 sm:pt-3">
      <title>工作台 · Noel</title>
      <div className="flex items-center justify-between gap-2">
        <h1 className="site-title">工作台</h1>
        {!error && <CreateMenu />}
      </div>
      <div ref={tablistRef} className="workspace-tabs" role="tablist" aria-label="工作台">
        {TABS.map(({ id, label }) => {
          const count = badgeFor(id);
          return (
            <button key={id} type="button" role="tab" id={`tab-${id}`} aria-controls={`panel-${id}`}
              aria-selected={active === id} tabIndex={active === id ? 0 : -1}
              aria-label={label}
              onKeyDown={(event) => moveFocus(event, "tablist")}
              onClick={() => selectTab(id)}>
              <span>{label}</span>
              {count > 0 && (
                <span
                  aria-hidden="true"
                  className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-[var(--primary-soft)] px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none text-[var(--primary)] tabular-nums"
                >
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </button>
          );
        })}
        <span ref={tabIndicatorRef} className="workspace-tab-indicator" aria-hidden="true" />
      </div>
      <div ref={panelArea}>
        {TABS.map(({ id }) => (
          <div key={id} role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={active !== id} tabIndex={0}>
            {/* Inbox hides private rows itself, retaining a reply in progress until re-verification. */}
            {active === id && (id === "messages" || id === "submissions" || (!concealed && !error)) && (
              <Suspense fallback={<p role="status" className="text-sm text-[var(--ink-muted)]">正在加载…</p>}>
                {panels[id]}
              </Suspense>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function WorkspacePage() {
  const { status, error, refresh, concealed } = useWorkspace();
  const editor = useOutletContext();
  if (status?.unlocked) {
    return <>
      {error ? <Retry message={error} retry={refresh} /> : concealed && (
        <p role="status" className="text-sm text-[var(--ink-muted)]">正在确认工作台状态…</p>
      )}
      <div hidden={concealed || !!error}>
        <Outlet key={status.expiresAt} context={editor} />
      </div>
    </>;
  }

  return (
    <div className="mx-auto mt-4 max-w-md space-y-6 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-low)] p-5 sm:mt-12 sm:p-8">
      <title>工作台 · Noel</title>
      <h1 className="site-title flex items-center gap-3">
        <LockKeyhole className="size-6 text-[var(--primary)]" aria-hidden="true" />工作台
      </h1>
      {error ? (
        <Retry message={error} retry={refresh} />
      ) : !status ? (
        <p role="status" className="text-sm text-[var(--ink-muted)]">正在确认工作台状态…</p>
      ) : !status.configured ? (
        <div className="space-y-2">
          <p>工作台尚未配置站长口令。</p>
          <Link to="/tools" className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--primary)] hover:underline">
            前往工具箱
          </Link>
        </div>
      ) : (
        <UnlockForm />
      )}
    </div>
  );
}
