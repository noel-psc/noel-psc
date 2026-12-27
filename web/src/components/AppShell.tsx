import { Suspense, useLayoutEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigationType } from "react-router";
import { BookOpen, BriefcaseBusiness, FolderOpen, LayoutGrid, LockKeyhole, Moon, Sun } from "lucide-react";
import { Modal } from "./Modal";
import { JournalHeader } from "./JournalHeader";
import { useWorkspace } from "../access/WorkspaceSession";
import { ApiError } from "../lib/api";
import { useTheme } from "../lib/theme";
import "../styles/site.css";

const NAV_ITEMS = [
  { to: "/", label: "小记", icon: BookOpen },
  { to: "/works", label: "作品", icon: FolderOpen },
  { to: "/tools", label: "工具箱", icon: LayoutGrid },
  { to: "/workspace", label: "工作台", icon: BriefcaseBusiness },
];

export function AppShell() {
  const { theme, toggleTheme } = useTheme();
  const { pathname, state, key } = useLocation();
  const pageKey = pathname.startsWith("/workspace/notes/") ? state?.draftKey ?? key : pathname;
  const navigation = useNavigationType();
  useLayoutEffect(() => {
    if (navigation === "PUSH") window.scrollTo({ left: 0, top: 0, behavior: "instant" });
  }, [navigation, pathname]);
  const { status, lock } = useWorkspace();
  const [dirty, setDirty] = useState(false);
  const [confirmLock, setConfirmLock] = useState(false);
  const [locking, setLocking] = useState(false);
  const [lockError, setLockError] = useState("");
  const isDark = theme === "dark";
  const section = pathname.split("/")[1].toLowerCase();
  const reading = !section || section === "notes" || section === "submit";
  const active = reading ? "/" : `/${section}`;
  const journal = reading || section === "guestbook" || section === "works";
  const wideTool = section === "tools" && !["/tools", "/tools/schedule", "/tools/gantt"].includes(pathname);
  const shellWidth = wideTool ? "max-w-[1160px]" : "max-w-[820px]";

  async function lockWorkspace() {
    setConfirmLock(false);
    setLocking(true);
    setLockError("");
    try {
      await lock();
    } catch (cause) {
      setLockError(cause instanceof ApiError && cause.status === 429
        ? "操作过于频繁，请稍后再锁定工作台。"
        : "未能确认工作台已锁定，请检查网络后重试。");
    } finally {
      setLocking(false);
    }
  }

  if (lockError && status?.unlocked === false) setLockError("");
  if (confirmLock && !dirty) setConfirmLock(false);
  const toggleLabel = isDark ? "切换为白昼主题" : "切换为夜幕主题";
  const controls = <>
    {(status?.unlocked || locking || lockError) && (
      <button type="button" className="site-control px-2.5" aria-label="锁定工作台" title="锁定工作台"
        onClick={() => dirty ? setConfirmLock(true) : void lockWorkspace()} disabled={locking}>
        <LockKeyhole size={journal ? 18 : 16} aria-hidden />
        {!journal && (locking ? "锁定中…" : "锁定工作台")}
      </button>
    )}
    <button type="button" onClick={toggleTheme} aria-label={toggleLabel} title={toggleLabel}
      className={journal ? "site-control" : "site-control w-11 bg-[var(--surface-high)]"}>
      {isDark ? <Sun size={19} aria-hidden /> : <Moon size={19} aria-hidden />}
    </button>
  </>;
  return (
    <div className={journal ? "journal" : "flex min-h-dvh flex-col"}>
      {journal ? <JournalHeader active={active}>{controls}</JournalHeader> : (
      <header className="sticky top-0 z-40 px-4 pt-3 sm:px-6">
        <div className={`site-bar mx-auto ${shellWidth}`}>
          <Link
            to="/"
            className="inline-flex min-h-11 items-center justify-self-start rounded-full px-2 text-lg font-bold tracking-tight hover:text-[var(--primary)]"
          >
            Noel
          </Link>
          <nav aria-label="主导航" className="site-nav">
            {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <Link key={to} to={to} aria-current={active === to ? "page" : undefined}>
                <Icon className="size-4 md:hidden" aria-hidden="true" />
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center justify-self-end gap-1">{controls}</div>
        </div>
      </header>
      )}
      {lockError && <p role="alert" className={`mx-auto mt-2 ${shellWidth} rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-sm`}>{lockError}</p>}
      <main className={journal ? "journal-main" : `mx-auto w-full ${shellWidth} flex-1 px-4 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 md:pt-8 md:pb-14`}>
        <Suspense key={pageKey} fallback={<p role="status" className="text-[var(--ink-muted)]">正在加载…</p>}>
          <Outlet context={{ setDirty, lockPending: confirmLock || locking }} />
        </Suspense>
      </main>

      {confirmLock && dirty && status?.unlocked && (
        <Modal title="还有未保存的文字" onClose={() => setConfirmLock(false)}>
          <p>锁定工作台后，这些修改会丢失。你可以先返回编辑页保存草稿。</p>
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button className="site-control px-3" onClick={() => setConfirmLock(false)}>继续编辑</button>
            <button className="workspace-primary" onClick={lockWorkspace}>放弃修改并锁定</button>
          </div>
        </Modal>
      )}
      {!journal && (
        <footer className={`mx-auto hidden w-full ${shellWidth} items-center justify-between border-t border-[var(--border-subtle)] px-6 py-4 text-xs text-[var(--ink-muted)] md:flex`}>
          <span>noel-psc.cn</span>
          <a
            href="https://github.com/noel-psc"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center hover:underline"
          >
            GitHub
          </a>
        </footer>
      )}
    </div>
  );
}
