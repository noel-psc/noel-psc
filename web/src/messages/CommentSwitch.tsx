import { useCallback, useEffect, useState } from "react";
import { ApiError, messagesApi, type CommentSettings } from "../lib/api";

interface Props {
  code: string;
  checkAccess: (error: unknown) => boolean;
}

export function CommentSwitch({ code, checkAccess }: Props) {
  const [policy, setPolicy] = useState<CommentSettings>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [attempt, setAttempt] = useState(0);
  const handleError = useCallback((error: unknown) => {
    if (checkAccess(error)) return;
    setIssue(error instanceof ApiError && error.status === 409
      ? "其他设备改过留言设置，请重新读取。" : "无法确认留言设置，请重试。");
  }, [checkAccess]);

  useEffect(() => {
    let active = true;
    messagesApi.settings(code).then((result) => {
      if (active) setPolicy(result);
    }, (error) => { if (active) handleError(error); });
    return () => { active = false; };
  }, [code, handleError, attempt]);

  async function toggle() {
    if (!policy || busy) return;
    setBusy(true);
    try {
      setPolicy(await messagesApi.setSettings(code, { enabled: !policy.enabled, revision: policy.revision }));
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(false);
    }
  }

  if (issue) return <p className="workspace-error" role="alert">{issue}
    <button type="button" className="site-control px-3" onClick={() => {
      setIssue("");
      setPolicy(undefined);
      setAttempt((value) => value + 1);
    }}>重新读取</button>
  </p>;
  if (!policy) return <p role="status" className="text-sm text-[var(--ink-muted)]">正在读取留言设置…</p>;
  return (
    <label className="flex min-h-11 items-center gap-2 pb-2 text-sm text-[var(--ink-muted)] cursor-pointer">
      <input className="size-4 shrink-0 accent-[var(--primary)]" type="checkbox" aria-label="允许文章留言"
        checked={busy ? !policy.enabled : policy.enabled} disabled={busy} onChange={toggle} />
      <span>允许文章留言</span>
      <span className="text-xs">{busy ? "正在保存…" : policy.enabled ? "审核后公开" : "已关闭，已有留言不展示"}</span>
    </label>
  );
}
