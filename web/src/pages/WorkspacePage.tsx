import { useEffect, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { ChevronRight, LockKeyhole, NotebookPen, Plus } from "lucide-react";
import { Link, Outlet, useOutletContext } from "react-router";
import { useWorkspace } from "../access/WorkspaceSession";
import { ACCESS_LABELS, ApiError, workspaceApi, type WorkspaceItem } from "../lib/api";
import { TOOL_REGISTRY } from "../tools/registry";

const TOOLS = new Map(TOOL_REGISTRY.map((tool) => [tool.id, tool]));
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
          className="min-h-12 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 text-base"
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
                  {item.title}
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

export function WorkspaceProjects() {
  const { refresh } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>(FILTERS[0]);
  const [items, setItems] = useState<WorkspaceItem[] | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let revision = 0;
    async function load() {
      const request = ++revision;
      try {
        const result = await workspaceApi.items();
        if (request === revision) setItems(result);
      } catch (cause) {
        if (request !== revision) return;
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
          await refresh();
        }
        if (request === revision) setItems("error");
      }
    }
    function onVisibilityChange() {
      if (document.hidden) {
        ++revision;
        flushSync(() => setItems(null));
      } else {
        void load();
      }
    }
    if (!document.hidden) void load();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      ++revision;
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [attempt, refresh]);

  const visible = Array.isArray(items) ? items.filter((item) => {
    if (filter.id === "archived") return item.archived;
    return !item.archived && (filter.id === "recent" || item.ownership === "created");
  }) : null;

  return (
    <div className="space-y-5 sm:space-y-7 sm:pt-3">
      <div className="flex items-center justify-between gap-2">
        <h1 className="site-title shrink-0">工作台</h1>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link to="/workspace/notes" className="site-control px-2 text-[var(--primary)]">
            <NotebookPen className="size-4" aria-hidden="true" />我的小记
          </Link>
          <button
            type="button"
            className="workspace-primary"
            aria-expanded={creating}
            aria-controls="workspace-create"
            onClick={() => setCreating(!creating)}
          >
            <Plus className="size-4" aria-hidden="true" />新建
          </button>
        </div>
      </div>
      <ul id="workspace-create" hidden={!creating} className="grid grid-cols-3 gap-1 rounded-[20px] bg-[var(--surface-low)] p-1.5">
        {TOOL_REGISTRY.map(({ id, path, name, icon: Icon }) => (
          <li key={id}>
            <Link to={path} className="site-control w-full">
              <Icon className="size-4 text-[var(--primary)]" aria-hidden="true" />{name}
            </Link>
          </li>
        ))}
      </ul>
      <div role="group" aria-label="项目筛选" className="workspace-filters">
        {FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={filter.id === option.id}
            onClick={() => setFilter(option)}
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
    <div className="mx-auto mt-4 max-w-md space-y-6 rounded-[24px] bg-[var(--surface-low)] p-5 sm:mt-12 sm:p-8">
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
