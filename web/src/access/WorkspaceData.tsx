import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useWorkspace } from "./WorkspaceSession";
import { ApiError } from "../lib/api";

interface WorkspaceDataProps<T> {
  subject: string;
  read: () => Promise<T>;
  exit?: ReactNode;
  children: (data: T, checkAccess: (cause: unknown) => boolean, deny: () => void) => ReactNode;
}

export function WorkspaceData<T>({ subject, read, exit, children }: WorkspaceDataProps<T>) {
  const { refresh } = useWorkspace();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ data: T } | { error: string; missing?: boolean } | null>(null);

  const deny = useCallback(() => {
    // Drop the editor and preview before waiting for the session check.
    setResult({ error: `无法访问${subject}，请重新验证工作台。` });
    void refresh();
  }, [refresh, subject]);

  const checkAccess = useCallback((cause: unknown) => {
    if (!(cause instanceof ApiError) || (cause.status !== 401 && cause.status !== 403)) return false;
    deny();
    return true;
  }, [deny]);

  useEffect(() => {
    let active = true;
    read().then((data) => {
      if (active) setResult({ data });
    }, (cause) => {
      if (!active || checkAccess(cause)) return;
      const missing = cause instanceof ApiError && cause.status === 404;
      setResult({ missing, error: missing ? `${subject}不存在或已被删除。` : `${subject}加载失败，请检查网络后重试。` });
    });
    return () => { active = false; };
  }, [attempt, checkAccess, read, subject]);

  if (!result) return <p role="status" className="text-sm text-[var(--ink-muted)]">正在加载{subject}…</p>;
  if ("data" in result) return children(result.data, checkAccess, deny);
  return (
    <div className="workspace-load-error space-y-3">
      <p role="alert" className="workspace-error">{result.error}</p>
      <div className="flex flex-wrap items-center gap-3">
        {exit}
        {(!exit || !result.missing) && <button type="button" className="site-control bg-[var(--surface-high)] px-5" onClick={() => {
          setResult(null);
          setAttempt((value) => value + 1);
        }}>重试</button>}
      </div>
    </div>
  );
}
