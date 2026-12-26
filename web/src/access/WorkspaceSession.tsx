import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { useLocation } from "react-router";
import { ApiError, workspaceApi, type WorkspaceStatus } from "../lib/api";

interface Session {
  status: WorkspaceStatus | null;
  error: string;
}

interface Workspace extends Session {
  concealed: boolean;
  refresh: () => Promise<void>;
  unlock: (passphrase: string) => Promise<void>;
  lock: () => Promise<void>;
}

const WorkspaceContext = createContext<Workspace | null>(null);
const LOADING: Session = { status: null, error: "" };
const LOCKED: WorkspaceStatus = { configured: true, unlocked: false };

function sessionFor(status: WorkspaceStatus) {
  const expired = status.unlocked && status.expiresAt && Date.parse(status.expiresAt) <= Date.now();
  return { status: expired ? LOCKED : status, error: "" };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [session, setSession] = useState(LOADING);
  const [concealed, setConcealed] = useState(false);
  const revision = useRef(0);
  const mutation = useRef<Promise<WorkspaceStatus> | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(async () => {
    const request = ++revision.current;
    // A read started during a cookie change must observe its outcome.
    if (mutation.current) {
      await mutation.current.catch(() => null);
      if (revision.current !== request) return;
    }
    return workspaceApi.status().then((result) => {
      const { status } = sessionFor(result);
      if (revision.current !== request) return;
      if (!document.hidden) setConcealed(false);
      setSession((current) => {
        const previous = current.status;
        if (!current.error && previous?.configured === status.configured && previous.unlocked === status.unlocked &&
            previous.expiresAt === status.expiresAt) return current;
        return { status, error: "" };
      });
    }, () => {
      if (revision.current === request) {
        // Keep the editor mounted but out of view until the session can be checked.
        setSession((current) => ({ status: current.status?.unlocked ? current.status : null,
          error: "无法确认工作台状态，请检查网络后重试。" }));
      }
    });
  }, []);

  const change = useCallback(async (action: "lock" | "unlock", passphrase = "") => {
    if (mutation.current) return;
    const request = ++revision.current;
    if (action === "lock") setSession(LOADING);
    mutation.current = action === "lock"
      ? workspaceApi.lock().then(() => LOCKED)
      : workspaceApi.unlock(passphrase);
    try {
      const status = await mutation.current;
      if (revision.current === request) {
        setSession(sessionFor(status));
        setConcealed(false);
      }
      channel.current?.postMessage(action);
    } catch (cause) {
      if (revision.current === request) {
        if (action === "lock") void refresh();
        else if (cause instanceof ApiError && cause.status === 503) {
          setSession(sessionFor({ configured: false, unlocked: false }));
        }
      }
      throw cause;
    } finally {
      mutation.current = null;
    }
  }, [refresh]);

  const unlock = useCallback((passphrase: string) => change("unlock", passphrase), [change]);
  const lock = useCallback(() => change("lock"), [change]);

  useEffect(() => {
    void refresh();
  }, [pathname, refresh]);

  useEffect(() => {
    const updates = new BroadcastChannel("noel_psc:workspace");
    channel.current = updates;
    updates.onmessage = ({ data }) => {
      if (data === "lock") flushSync(() => setSession(sessionFor(LOCKED)));
      // Notifications may invalidate privileges, but only the server grants them.
      void refresh();
    };
    function invalidate() { revision.current++; }
    function suspend(event: PageTransitionEvent) {
      if (!event.persisted) return;
      invalidate();
      flushSync(() => setSession(LOADING));
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void refresh();
    }
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", restore);
    return () => {
      invalidate();
      updates.close();
      channel.current = null;
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", restore);
    };
  }, [refresh]);

  const expiresAt = session.status?.expiresAt;
  useEffect(() => {
    const deadline = expiresAt ? Date.parse(expiresAt) : null;
    function resume() {
      if (mutation.current) return;
      // Background tabs can resume before a throttled expiry timer runs.
      if (deadline !== null && Date.now() >= deadline) {
        flushSync(() => setSession(sessionFor(LOCKED)));
      }
      if (document.hidden) {
        if (deadline !== null) flushSync(() => setConcealed(true));
      } else {
        void refresh();
      }
    }
    const timer = deadline === null ? undefined : window.setTimeout(resume, Math.max(0, deadline - Date.now()));
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [expiresAt, refresh]);

  return (
    <WorkspaceContext.Provider value={{ ...session, concealed, refresh, unlock, lock }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useWorkspace requires WorkspaceProvider");
  return workspace;
}
