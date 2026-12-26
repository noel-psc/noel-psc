import { useLayoutEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigationType } from "react-router";
import { BriefcaseBusiness, House, LayoutGrid, LockKeyhole, Moon, Sun } from "lucide-react";
import { useWorkspace } from "../access/WorkspaceSession";
import { ApiError } from "../lib/api";
import { useTheme } from "../lib/theme";
import "../styles/site.css";

const NAV_ITEMS = [
  { to: "/", label: "首页", icon: House },
  { to: "/tools", label: "工具箱", icon: LayoutGrid },
  { to: "/workspace", label: "工作台", icon: BriefcaseBusiness },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { theme, toggleTheme } = useTheme();
  const { pathname } = useLocation();
  const navigation = useNavigationType();
  useLayoutEffect(() => {
    if (navigation === "PUSH") window.scrollTo({ left: 0, top: 0, behavior: "instant" });
  }, [navigation, pathname]);
  const { status, lock } = useWorkspace();
  const [locking, setLocking] = useState(false);
  const [lockError, setLockError] = useState("");
  const isDark = theme === "dark";
  const shellWidth = ["/", "/tools", "/workspace", "/tools/schedule"].includes(pathname)
    ? "max-w-[820px]"
    : "max-w-[1160px]";

  async function lockWorkspace() {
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
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 px-4 pt-3 sm:px-6">
        <div className={`site-bar mx-auto ${shellWidth}`}>
          <Link
            to="/"
            className="inline-flex min-h-11 items-center justify-self-start rounded-full px-2 text-sm font-bold tracking-tight hover:text-[var(--primary)]"
          >
            noel-psc
          </Link>
          <nav aria-label="主导航" className="site-nav">
            {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} end={to === "/"}>
                <Icon className="size-4 md:hidden" aria-hidden="true" />
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center justify-self-end gap-1">
            {(status?.unlocked || locking || lockError) && (
              <button type="button" className="site-control px-2.5" onClick={lockWorkspace} disabled={locking}>
                <LockKeyhole className="size-4" aria-hidden="true" />
                {locking ? "锁定中…" : "锁定工作台"}
              </button>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? "切换为白昼主题" : "切换为 DMS 夜幕主题"}
              className="site-control w-11 bg-[var(--surface-high)]"
            >
              {isDark ? (
                <Sun className="size-[18px] text-[var(--gold)]" aria-hidden="true" />
              ) : (
                <Moon className="size-[18px] text-[var(--primary)]" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
        {lockError && (
          <p role="alert" className={`mx-auto mt-2 ${shellWidth} rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-sm`}>
            {lockError}
          </p>
        )}
      </header>

      <main className={`mx-auto w-full ${shellWidth} flex-1 px-4 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 md:pt-8 md:pb-14`}>
        {children}
      </main>

      {pathname !== "/" && (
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
