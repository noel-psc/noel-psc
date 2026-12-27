import { Suspense, useLayoutEffect, useState } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router";
import { LockKeyhole, Moon, Sun } from "lucide-react";
import { Modal } from "./Modal";
import { JournalHeader } from "./JournalHeader";
import { useWorkspace } from "../access/WorkspaceSession";
import { ApiError } from "../lib/api";
import { useTheme } from "../lib/theme";
import "../styles/site.css";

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
  const standaloneJournal = reading || section === "guestbook" || section === "works";
  const wideTool = section === "tools" && !["/tools", "/tools/schedule", "/tools/gantt"].includes(pathname);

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
  const content = (
    <Suspense key={pageKey} fallback={<p role="status" className="text-[var(--ink-muted)]">正在加载…</p>}>
      <Outlet context={{ setDirty, lockPending: confirmLock || locking }} />
    </Suspense>
  );

  return (
    <div className="journal">
      <JournalHeader active={active}>
        {(status?.unlocked || locking || lockError) && (
          <button
            type="button"
            className="site-control"
            aria-label="锁定工作台"
            title="锁定工作台"
            onClick={() => dirty ? setConfirmLock(true) : void lockWorkspace()}
            disabled={locking}
          >
            <LockKeyhole size={18} aria-hidden />
          </button>
        )}
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={toggleLabel}
          title={toggleLabel}
          className="site-control"
        >
          {isDark ? <Sun size={19} aria-hidden /> : <Moon size={19} aria-hidden />}
        </button>
      </JournalHeader>
      {lockError && (
        <div className="journal-main">
          <p role="alert" className="mb-4 rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-sm">{lockError}</p>
        </div>
      )}
      <main className="journal-main">
        {standaloneJournal ? content : (
          <div className={wideTool ? "journal-wide" : "journal-content"}>{content}</div>
        )}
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
    </div>
  );
}
