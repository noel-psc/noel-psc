import { Suspense, useLayoutEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router";
import { LockKeyhole, Search } from "lucide-react";
import { CommandPalette } from "./CommandPalette";
import { JournalHeader } from "./JournalHeader";
import { Modal } from "./Modal";
import { ThemePopover } from "./ThemePopover";
import { ToastProvider } from "./ToastContext";
import { useWorkspace } from "../access/WorkspaceSession";
import { ApiError } from "../lib/api";
import { useTheme } from "../lib/theme";
import "../styles/pages.css";

const isApplePlatform = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
const shortcutHint = isApplePlatform ? "⌘K" : "Ctrl K";

function ShellContent() {
  const { pathname, state, key } = useLocation();
  const surveyEditor = /^\/tools\/survey\/[^/]+\/?$/i.test(pathname);
  const { theme, setTheme, toggleTheme, palette, setPalette, resetPalette } = useTheme(surveyEditor ? "survey" : "site");
  const draftRoute = pathname.startsWith("/workspace/notes/") || pathname.startsWith("/tools/survey/");
  const pageKey = draftRoute ? state?.draftKey ?? key : pathname;
  const navigation = useNavigationType();
  const previousPath = useRef(pathname);
  useLayoutEffect(() => {
    // A tab or filter can push a search param without leaving the page.
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    if (navigation === "PUSH") {
      window.scrollTo({ left: 0, top: 0, behavior: "instant" });
      document.getElementById("main-content")?.focus({ preventScroll: true });
    }
  }, [navigation, pathname]);
  const { status, lock } = useWorkspace();
  const [dirty, setDirty] = useState(false);
  const [confirmLock, setConfirmLock] = useState(false);
  const [locking, setLocking] = useState(false);
  const [lockError, setLockError] = useState("");
  const [cmdOpen, setCmdOpen] = useState(false);
  const section = pathname.split("/")[1].toLowerCase();
  const reading = !section || section === "notes" || section === "submit";
  const active = reading ? "/" : `/${section}`;
  const standaloneJournal = reading || section === "guestbook" || section === "works";
  const surveyWorkspace = status?.unlocked && surveyEditor;
  const wideTool = section === "tools" && !["/tools", "/tools/gantt", "/tools/survey"].includes(pathname);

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

  const requestLock = () => {
    if (dirty) setConfirmLock(true);
    else void lockWorkspace();
  };

  if (lockError && status?.unlocked === false) setLockError("");
  if (confirmLock && !dirty) setConfirmLock(false);
  const content = (
    <Suspense key={pageKey} fallback={<p role="status" className="text-[var(--ink-muted)]">正在加载…</p>}>
      <div className="route-stage">
        <Outlet context={{ setDirty, lockPending: confirmLock || locking, requestLock, theme, toggleTheme }} />
      </div>
    </Suspense>
  );

  return (
    <div className={surveyWorkspace ? "survey-surface survey-host" : "journal"}>
      <a href="#main-content" className="skip-link">跳至正文</a>
      {!surveyWorkspace && <JournalHeader active={active}>
        {(status?.unlocked || locking || lockError) && (
          <button
            type="button"
            className="site-control"
            aria-label="锁定工作台"
            title="锁定工作台"
            onClick={requestLock}
            disabled={locking}
          >
            <LockKeyhole size={18} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="cmd-trigger"
          aria-label="快捷命令"
          title={`快捷命令 (${shortcutHint})`}
          onClick={() => setCmdOpen(true)}
        >
          <Search size={17} aria-hidden />
          <span className="cmd-trigger-kbd" aria-hidden>{shortcutHint}</span>
        </button>
        <ThemePopover
          theme={theme}
          setTheme={setTheme}
          palette={palette}
          setPalette={setPalette}
          resetPalette={resetPalette}
        />
      </JournalHeader>}
      {lockError && (
        <div className="journal-main">
          <p role="alert" className="mb-4 rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-sm">{lockError}</p>
        </div>
      )}
      <main id="main-content" tabIndex={-1} className={surveyWorkspace ? "outline-none" : "journal-main outline-none"}>
        {surveyWorkspace || standaloneJournal ? content : (
          <div className={wideTool ? "journal-wide" : "journal-content"}>{content}</div>
        )}
      </main>

      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        theme={theme}
        setTheme={setTheme}
        palette={surveyEditor ? null : palette}
        setPalette={setPalette}
        resetPalette={resetPalette}
        onRequestLock={status?.unlocked ? requestLock : undefined}
      />

      {confirmLock && dirty && status?.unlocked && (
        <Modal title="还有未保存的文字" onClose={() => setConfirmLock(false)}>
          <p>锁定工作台后，这些修改会丢失。你可以先返回编辑页保存草稿。</p>
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button className="site-btn-secondary" onClick={() => setConfirmLock(false)}>继续编辑</button>
            <button className="workspace-primary" onClick={lockWorkspace}>放弃修改并锁定</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function AppShell() {
  return (
    <ToastProvider>
      <ShellContent />
    </ToastProvider>
  );
}
