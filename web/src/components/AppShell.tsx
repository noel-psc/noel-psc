import type { ReactNode } from "react";
import { NavLink, Link, useLocation } from "react-router";
import { Moon, Sun, Dices, CalendarClock, ChartGantt, Compass } from "lucide-react";
import { useTheme } from "../lib/theme";

interface AppShellProps {
  children: ReactNode;
}

const NAV_ITEMS = [
  { to: "/", label: "首页", icon: Compass, end: true },
  { to: "/tools/draw", label: "团队抽签", icon: Dices, end: false },
  { to: "/tools/schedule", label: "约时间", icon: CalendarClock, end: false },
  { to: "/tools/gantt", label: "项目进度", icon: ChartGantt, end: false },
];

export function AppShell({ children }: AppShellProps) {
  const { theme, toggleTheme } = useTheme();
  const { pathname } = useLocation();
  const isDark = theme === "dark";
  const shellWidth =
    pathname === "/" || pathname === "/tools/schedule"
      ? "max-w-[820px]"
      : "max-w-[1160px]";

  return (
    <div className="min-h-dvh flex flex-col">
      <header className="sticky top-0 z-40 px-4 pt-3 sm:px-6">
        <div
          className={`mx-auto flex ${shellWidth} items-center justify-between gap-3 rounded-full border px-3 py-2 sm:px-4`}
          style={{
            backgroundColor: "color-mix(in oklab, var(--surface-low) 90%, transparent)",
            backdropFilter: "blur(12px)",
            borderColor: "var(--border-subtle)",
            boxShadow: "var(--shadow-capsule)",
          }}
        >
          <Link
            to="/"
            className="rounded-full px-2.5 py-1 text-sm font-bold tracking-tight text-[var(--ink)] transition-colors hover:text-[var(--primary)]"
          >
            noel-psc
          </Link>

          <nav
            aria-label="主导航"
            className="hidden items-center gap-1 rounded-full p-1 md:flex"
            style={{ backgroundColor: "var(--surface-high)" }}
          >
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className="spring-ease rounded-full px-4 py-1.5 text-sm font-medium transition-colors hover:text-[var(--ink)]"
                style={({ isActive }) => ({
                  backgroundColor: isActive ? "var(--primary-soft)" : "transparent",
                  color: isActive ? "var(--primary)" : "var(--ink-muted)",
                })}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "切换为白昼主题" : "切换为 DMS 夜幕主题"}
            className="spring-ease inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            {isDark ? (
              <>
                <Sun className="h-3.5 w-3.5" style={{ color: "var(--gold)" }} aria-hidden="true" />
                <span className="hidden sm:inline">白昼</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5" style={{ color: "var(--primary)" }} aria-hidden="true" />
                <span className="hidden sm:inline">夜幕</span>
              </>
            )}
          </button>
        </div>
      </header>

      <main className={`mx-auto w-full ${shellWidth} flex-1 px-4 pb-24 pt-6 sm:px-6 md:pb-14 md:pt-8`}>
        {children}
      </main>

      <footer
        className={`mx-auto hidden w-full ${shellWidth} items-center justify-between border-t px-6 py-6 text-xs md:flex`}
        style={{
          borderColor: "var(--border-subtle)",
          color: "var(--ink-muted)",
        }}
      >
        <span>noel-psc.cn</span>
        <a
          href="https://github.com/noel-psc"
          target="_blank"
          rel="noreferrer"
          className="hover:underline"
        >
          GitHub
        </a>
      </footer>

      <nav
        aria-label="移动端底部导航"
        className="fixed inset-x-4 bottom-3 z-40 flex items-center justify-around rounded-full border p-1.5 md:hidden"
        style={{
          backgroundColor: "color-mix(in oklab, var(--surface-low) 94%, transparent)",
          backdropFilter: "blur(12px)",
          borderColor: "var(--border-subtle)",
          boxShadow: "var(--shadow-capsule)",
        }}
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className="flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-full px-1 py-2 text-xs font-medium transition-colors"
              style={({ isActive }) => ({
                backgroundColor: isActive ? "var(--primary-soft)" : "transparent",
                color: isActive ? "var(--primary)" : "var(--ink-muted)",
              })}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
