import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useWorkspace } from "../access/WorkspaceSession";
import { ApiError, type NoteState } from "../lib/api";

export const NOTE_STATES: Record<NoteState, string> = {
  draft: "草稿", published: "已发布", revised: "有未发布修改",
};

interface NoteDataProps<T> {
  read: () => Promise<T>;
  children: (data: T, checkAccess: (cause: unknown) => boolean) => ReactNode;
}

export function NoteData<T>({ read, children }: NoteDataProps<T>) {
  const { refresh } = useWorkspace();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ data: T } | { error: string } | null>(null);

  const checkAccess = useCallback((cause: unknown) => {
    if (!(cause instanceof ApiError) || (cause.status !== 401 && cause.status !== 403)) return false;
    // Drop the editor and preview before waiting for the session check.
    setResult({ error: "无法访问小记，请重新验证工作台。" });
    void refresh();
    return true;
  }, [refresh]);

  useEffect(() => {
    let active = true;
    read().then((data) => {
      if (active) setResult({ data });
    }, (cause) => {
      if (!active || checkAccess(cause)) return;
      setResult({ error: cause instanceof ApiError && cause.status === 404
        ? "这篇小记不存在或已被删除。"
        : "小记加载失败，请检查网络后重试。" });
    });
    return () => { active = false; };
  }, [attempt, checkAccess, read]);

  if (!result) return <p role="status" className="text-sm text-[var(--ink-muted)]">正在加载小记…</p>;
  if ("data" in result) return children(result.data, checkAccess);
  return (
    <div className="space-y-3">
      <p role="alert" className="workspace-error">{result.error}</p>
      <button type="button" className="site-control bg-[var(--surface-high)] px-5" onClick={() => {
        setResult(null);
        setAttempt((value) => value + 1);
      }}>重试</button>
    </div>
  );
}
