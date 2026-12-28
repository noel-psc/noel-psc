import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Mail } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { useWorkspace } from "../access/WorkspaceSession";
import { Modal } from "../components/Modal";
import { useToast } from "../components/ToastContext";
import {
  ApiError,
  submissionsApi,
  type SubmissionInbox as Page,
  type SubmissionNoteState,
  type SubmissionStatus,
  type WorkspaceSubmission,
} from "../lib/api";
import { NoteArticle } from "./NoteArticle";
import { parseSubmissionMarkdown } from "./submissionMarkdown";
import "../messages/inbox.css";

const FILTERS = [
  { status: "pending", label: "待审核", empty: "没有待审核的投稿。" },
  { status: "accepted", label: "已采纳", empty: "还没有已采纳的投稿。" },
  { status: "archived", label: "已归档", empty: "没有已归档的投稿。" },
] as const;

const NOTE_STATE_LABELS: Record<SubmissionNoteState, string> = {
  draft: "草稿",
  published: "已发布",
  revised: "有未发布修改",
  deleted: "小记已删除",
};

const RECEIVED = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

type Dialog =
  | { kind: "publish"; item: WorkspaceSubmission }
  | { kind: "delete"; item: WorkspaceSubmission };

function SubmissionCard({ item }: { item: WorkspaceSubmission }) {
  const { email, author, title, status, noteCode, noteState } = item;
  const [preview, setPreview] = useState(false);
  return (
    <>
      <header className="inbox-meta">
        <strong><bdi>{title || "无题"}</bdi></strong>
        <span>投稿 · <bdi>{author || "匿名"}</bdi></span>
        <time dateTime={item.createdAt}>{RECEIVED.format(new Date(item.createdAt))}</time>
        {status === "accepted" && noteState && (
          <span className="inbox-source">{NOTE_STATE_LABELS[noteState]}</span>
        )}
        <button
          type="button"
          className="ml-auto text-xs font-medium text-[var(--primary)] hover:underline"
          onClick={() => setPreview((prev) => !prev)}
        >
          {preview ? "看原文" : "排版预览"}
        </button>
      </header>
      {preview ? (
        <div className="my-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-low)] p-4">
          <NoteArticle
            title={title}
            author={author || "匿名"}
            body=""
            document={parseSubmissionMarkdown(item.body)}
            publishedAt={item.createdAt}
          />
        </div>
      ) : (
        <p className="inbox-body" dir="auto">{item.body}</p>
      )}
      {status === "accepted" && noteCode && (
        <div className="inbox-hint flex flex-wrap gap-x-4 gap-y-1">
          <Link className="note-link text-sm" to={`/workspace/notes/${noteCode}`}>编辑小记</Link>
          {(noteState === "published" || noteState === "revised") && (
            <Link className="note-link text-sm" to={`/notes/${noteCode}`}>查看公开稿</Link>
          )}
        </div>
      )}
      {email && (
        <a className="inbox-email" href={`mailto:${encodeURIComponent(email).replace("%40", "@")}`}>
          <Mail size={16} aria-hidden />
          <span><span className="sr-only">写邮件给</span><bdi>{email}</bdi></span>
        </a>
      )}
    </>
  );
}

export default function SubmissionInbox() {
  const navigate = useNavigate();
  const { notify } = useToast();
  const { status, concealed, error, refresh } = useWorkspace();
  const visible = !!status?.unlocked && !concealed && !error;
  const [filter, setFilter] = useState<SubmissionStatus>("pending");
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1);
  const [page, setPage] = useState<Page | null>(null);
  const [read, setRead] = useState<"loading" | "ready" | "failed" | "denied">("loading");
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; link?: string; error?: boolean } | null>(null);
  const mounted = useRef(false);
  const busy = busyId !== null;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const checkAccess = useCallback((cause: unknown) => {
    if (cause instanceof ApiError && cause.status === 401) {
      setPage(null);
      setDialog(null);
      setRead("denied");
      void refresh();
      return true;
    }
    return false;
  }, [refresh]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    submissionsApi.inbox(filter, before).then((data) => {
      if (!active) return;
      if (!data.items.length && before !== undefined) {
        setCursors((current) => current.slice(0, -1));
        return;
      }
      setPage(data);
      setRead("ready");
    }, (cause) => {
      if (!active || checkAccess(cause)) return;
      setRead("failed");
    });
    return () => { active = false; };
  }, [visible, filter, before, attempt, checkAccess]);

  function changeFilter(next: SubmissionStatus) {
    if (next === filter) return;
    setFilter(next);
    setCursors([]);
    setPage(null);
    setRead("loading");
    setDialog(null);
    setFeedback(null);
  }

  function reload() {
    setRead("loading");
    setAttempt((value) => value + 1);
  }

  function actionError(cause: unknown): { text: string; error: boolean } {
    if (cause instanceof ApiError) {
      if (cause.status === 409) {
        return { text: "投稿状态已在别处变化，请重新读取后再操作。", error: true };
      }
      if (cause.status === 404) {
        return { text: "投稿已不存在，请重新读取。", error: true };
      }
      if (cause.status === 429) {
        return { text: "操作过于频繁，请稍后重试。", error: true };
      }
    }
    return { text: "操作失败，请检查网络后重试。", error: true };
  }

  async function publishNow(item: WorkspaceSubmission) {
    if (busy) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      const note = await submissionsApi.accept(item.id, { revision: item.revision, publish: true });
      if (!mounted.current) return;
      setDialog(null);
      setFeedback({ text: "投稿已发布为小记。", link: `/notes/${note.code}` });
      notify("投稿已发布为小记");
      window.dispatchEvent(new Event("noel:workspace-counts"));
      reload();
    } catch (cause) {
      if (!mounted.current || checkAccess(cause)) return;
      setDialog(null);
      setFeedback(actionError(cause));
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) reload();
    } finally {
      if (mounted.current) setBusyId(null);
    }
  }

  async function importToDraft(item: WorkspaceSubmission) {
    if (busy) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      const note = await submissionsApi.accept(item.id, { revision: item.revision, publish: false });
      if (!mounted.current) return;
      void navigate(`/workspace/notes/${note.code}`);
    } catch (cause) {
      if (!mounted.current || checkAccess(cause)) return;
      setFeedback(actionError(cause));
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) reload();
    } finally {
      if (mounted.current) setBusyId(null);
    }
  }

  async function archiveItem(item: WorkspaceSubmission) {
    if (busy) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      await submissionsApi.archive(item.id, item.revision);
      if (!mounted.current) return;
      setFeedback({ text: "已移入归档。" });
      notify("投稿已移入归档");
      window.dispatchEvent(new Event("noel:workspace-counts"));
      reload();
    } catch (cause) {
      if (!mounted.current || checkAccess(cause)) return;
      setFeedback(actionError(cause));
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) reload();
    } finally {
      if (mounted.current) setBusyId(null);
    }
  }

  async function deleteItem(item: WorkspaceSubmission) {
    if (busy) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      await submissionsApi.remove(item.id, item.revision);
      if (!mounted.current) return;
      setDialog(null);
      const msg = item.status === "accepted" ? "投稿记录已删除，已生成的小记不受影响。" : "投稿已永久删除。";
      setFeedback({ text: msg });
      notify(msg);
      window.dispatchEvent(new Event("noel:workspace-counts"));
      reload();
    } catch (cause) {
      if (!mounted.current || checkAccess(cause)) return;
      setDialog(null);
      setFeedback(actionError(cause));
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) reload();
    } finally {
      if (mounted.current) setBusyId(null);
    }
  }

  if (!visible) return null;

  const activeFilter = FILTERS.find((item) => item.status === filter)!;
  const items = page?.items ?? [];

  return (
    <div className="message-inbox space-y-5 sm:space-y-6">
      <div role="group" aria-label="投稿状态" className="workspace-filters">
        {FILTERS.map((option) => (
          <button
            key={option.status}
            type="button"
            aria-pressed={filter === option.status}
            onClick={() => changeFilter(option.status)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div role={feedback.error ? "alert" : "status"} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className={feedback.error ? "workspace-error" : "text-[var(--ink-muted)]"}>{feedback.text}</span>
          {feedback.link && <Link className="note-link text-sm" to={feedback.link}>查看公开稿</Link>}
        </div>
      )}

      {read === "denied" ? (
        <p role="alert" className="workspace-error">工作台会话已失效，请重新解锁。</p>
      ) : read === "failed" ? (
        <div className="space-y-3">
          <p role="alert" className="workspace-error">投稿加载失败，请重试。</p>
          <button type="button" className="site-control bg-[var(--surface-high)] px-5" onClick={reload}>重试</button>
        </div>
      ) : read === "loading" && !page ? (
        <p role="status" className="text-sm text-[var(--ink-muted)]">正在加载投稿…</p>
      ) : items.length === 0 ? (
        <p role="status" className="py-6 text-[15px] text-[var(--ink-muted)]">{activeFilter.empty}</p>
      ) : (
        <>
          <ul className="inbox-list" aria-label={`${activeFilter.label}投稿`}>
            {items.map((item) => (
              <li key={item.id}>
                <SubmissionCard item={item} />
                <div className="inbox-actions">
                  {item.status !== "accepted" && (
                    <>
                      <button
                        type="button"
                        className="site-control inbox-promote"
                        disabled={busy}
                        onClick={() => setDialog({ kind: "publish", item })}
                      >
                        一键发布
                      </button>
                      <button
                        type="button"
                        className="site-control"
                        disabled={busy}
                        onClick={() => void importToDraft(item)}
                      >
                        {busyId === item.id ? "转换中…" : "转入草稿"}
                      </button>
                    </>
                  )}
                  {item.status === "pending" && (
                    <button
                      type="button"
                      className="site-control"
                      disabled={busy}
                      onClick={() => void archiveItem(item)}
                    >
                      归档
                    </button>
                  )}
                  <button
                    type="button"
                    className="site-control inbox-remove"
                    disabled={busy}
                    onClick={() => setDialog({ kind: "delete", item })}
                  >
                    {item.status === "accepted" ? "删除记录" : "删除"}
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {(cursors.length > 0 || page?.nextBefore) && (
            <div className="flex flex-wrap items-center gap-3 pt-2">
              {cursors.length > 0 && (
                <button
                  type="button"
                  className="site-control px-4"
                  disabled={busy}
                  onClick={() => { setRead("loading"); setCursors(cursors.slice(0, -1)); }}
                >
                  上一页
                </button>
              )}
              {page?.nextBefore && (
                <button
                  type="button"
                  className="site-control px-4"
                  disabled={busy}
                  onClick={() => { setRead("loading"); setCursors([...cursors, page.nextBefore!]); }}
                >
                  下一页
                </button>
              )}
            </div>
          )}
        </>
      )}

      {dialog?.kind === "publish" && (
        <Modal title="发布这篇投稿？" busy={busy} onClose={() => setDialog(null)}>
          <p>
            将直接把内容转换为小记并发布，署名为「投稿 · <bdi>{dialog.item.author || "匿名"}</bdi>」。任何人都可以阅读。回信邮箱不会公开。
          </p>
          <div className="inbox-actions">
            <button type="button" className="site-control" disabled={busy} onClick={() => setDialog(null)}>取消</button>
            <button
              type="button"
              className="workspace-primary"
              disabled={busy}
              onClick={() => void publishNow(dialog.item)}
            >
              {busy ? "发布中…" : "确认发布"}
            </button>
          </div>
        </Modal>
      )}

      {dialog?.kind === "delete" && (
        <Modal
          title={dialog.item.status === "accepted" ? "删除投稿记录？" : "永久删除投稿？"}
          busy={busy}
          onClose={() => setDialog(null)}
        >
          <p>
            {dialog.item.status === "accepted"
              ? "将永久删除这条投稿记录和回信邮箱，不会删除已经生成的小记。"
              : "将永久删除这条投稿和回信邮箱，无法恢复。"}
          </p>
          <div className="inbox-actions">
            <button type="button" className="site-control" disabled={busy} onClick={() => setDialog(null)}>取消</button>
            <button
              type="button"
              className="site-control inbox-remove"
              disabled={busy}
              onClick={() => void deleteItem(dialog.item)}
            >
              {busy ? "删除中…" : "确认删除"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
