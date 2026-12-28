import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LockKeyhole, Mail } from "lucide-react";
import { useBlocker } from "react-router";
import { useWorkspace } from "../access/WorkspaceSession";
import { Modal } from "../components/Modal";
import { useToast } from "../components/ToastContext";
import { ApiError, messagesApi, type InboxMessage, type MessageInbox as Page, type MessageStatus } from "../lib/api";
import "./inbox.css";

const FILTERS = [
  { status: "pending", label: "待审核", empty: "没有待审核的留言。" },
  { status: "published", label: "已公开", empty: "还没有公开的留言。" },
  { status: "hidden", label: "已隐藏", empty: "没有隐藏的留言。" },
] as const;
const RECEIVED = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

type Reply = { kind: "reply"; id: number; revision: number; text: string };
type Dialog = Reply | { kind: "delete"; id: number };
type Failure = { id: number; text: string; conflict: boolean };
type Action = "published" | "hidden" | "delete";

function Message({ item }: { item: InboxMessage }) {
  const { email, noteCode, noteTitle } = item;
  return <>
    <header className="inbox-meta">
      <strong><bdi>{item.nickname || "匿名"}</bdi></strong>
      {item.private && <span className="inbox-private"><LockKeyhole size={14} aria-hidden />只给 Noel 看</span>}
      <time dateTime={item.createdAt}>{RECEIVED.format(new Date(item.createdAt))}</time>
      <span className="inbox-source">{!noteCode ? "留言板" : noteTitle ? <>小记《<bdi>{noteTitle}</bdi>》</>
        : `${item.noteOpen ? "无题小记" : "小记"} ${noteCode}`}</span>
    </header>
    {noteCode && !item.noteOpen && <p className="inbox-hint">
      这篇小记暂不展示留言。{!item.private && "重新开放后，已公开的留言和回复会一起显示。"}
    </p>}
    <p className="inbox-body" dir="auto">{item.body}</p>
    {!item.private && item.reply && <div className="inbox-response">
      <strong>Noel 回复</strong>
      <p className="inbox-body" dir="auto">{item.reply}</p>
    </div>}
    {email && <a className="inbox-email" href={`mailto:${encodeURIComponent(email).replace("%40", "@")}`}>
      <Mail size={16} aria-hidden /><span><span className="sr-only">写邮件给</span><bdi>{email}</bdi></span>
    </a>}
  </>;
}

interface ReplyProps {
  initial: Reply;
  item?: InboxMessage;
  visible: boolean;
  loaded: boolean;
  busy: boolean;
  failure: Failure | null;
  reload: () => void;
  close: () => void;
  save: (item: InboxMessage, action: Action, reply: string) => void;
}

function ReplyDialog({ initial, item, visible, loaded, busy, failure, reload, close, save }: ReplyProps) {
  const [text, setText] = useState(initial.text);
  const [discard, setDiscard] = useState(false);
  const dirty = text !== initial.text;
  const blocker = useBlocker(dirty);
  const field = useRef<HTMLTextAreaElement>(null);
  const confirming = discard || blocker.state === "blocked";
  const reply = text.trim();
  const tooLong = reply.length > 1000 && Array.from(reply).length > 1000;
  const changed = item && item.revision !== initial.revision;
  const clearing = item?.reply && !reply;

  useLayoutEffect(() => {
    if (visible && loaded && !confirming) field.current?.focus();
  }, [visible, loaded, confirming]);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Keep the draft in memory while the session is rechecked, never in a hidden dialog or browser storage.
  if (!visible) return null;
  if (confirming) {
    function cancel() {
      setDiscard(false);
      blocker.reset?.();
    }
    return <Modal key="discard" title="放弃回复？" onClose={cancel}>
      <p>这段回复还没有保存。</p>
      <div className="inbox-actions">
        <button type="button" className="site-control" onClick={cancel}>继续编辑</button>
        <button type="button" className="workspace-primary" onClick={blocker.proceed ?? close}>放弃回复</button>
      </div>
    </Modal>;
  }

  if (!loaded) return null;
  function cancel() {
    if (dirty) setDiscard(true);
    else close();
  }
  const submit = item?.status === "pending" ? "回复并公开" : clearing ? "清除回复" : "保存回复";
  return <Modal title={initial.text ? "编辑回复" : "回复留言"} busy={busy} onClose={cancel}>
    {item && <p className="inbox-quote" dir="auto">{item.body}</p>}
    {changed && <div role="alert" className="inbox-hint">
      <p>留言已在别处修改，请核对后再保存。</p>
      {item.reply ? <><strong>当前回复</strong><p className="inbox-body" dir="auto">{item.reply}</p></> : <p>当前没有回复。</p>}
    </div>}
    <form onSubmit={(event) => {
      event.preventDefault();
      if (item && !busy && !failure?.conflict && !tooLong && reply !== item.reply) {
        save(item, item.status === "hidden" ? "hidden" : "published", reply);
      }
    }}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor="inbox-reply" className="font-medium">作者回复</label>
        <span className={`font-mono text-xs tabular-nums ${tooLong ? "workspace-error" : "text-[var(--ink-muted)]"}`}>
          {Array.from(reply).length} / 1000
        </span>
      </div>
      <textarea ref={field} id="inbox-reply" className="inbox-field" aria-describedby="inbox-reply-hint"
        rows={5} autoComplete="off" value={text} aria-invalid={tooLong} readOnly={busy}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && item && !busy && !failure?.conflict && !tooLong && reply !== item.reply) {
            event.preventDefault();
            save(item, item.status === "hidden" ? "hidden" : "published", reply);
          }
        }}
        onChange={(event) => setText(event.target.value)} />
      <p className="inbox-hint" id="inbox-reply-hint">
        {!item ? "留言已不在本页。请先复制回复，关闭后再查找原留言。"
          : item.status === "hidden" ? "留言和回复将保持隐藏。"
          : item.noteCode && !item.noteOpen ? "小记重新开放留言后，读者才能看到这条回复。"
          : "回复会和留言一起公开。"}
        {item?.reply && "清空文字可移除原回复。"}
      </p>
      {tooLong && <p role="alert" className="workspace-error">回复最多 1000 字。</p>}
      {failure && <p role="alert" className="workspace-error">{failure.text}</p>}
      <div className="inbox-actions">
        <button type="button" className="site-control" disabled={busy} onClick={cancel}>取消</button>
        {failure?.conflict ? <button type="button" className="workspace-primary" disabled={busy} onClick={reload}>重新读取</button>
          : item && <button type="submit" className="workspace-primary" disabled={busy || tooLong || reply === item.reply}>
            {busy ? "保存中…" : submit}
          </button>}
      </div>
    </form>
  </Modal>;
}

export default function MessageInbox() {
  const { notify } = useToast();
  const { status, concealed, error, refresh } = useWorkspace();
  const visible = !!status?.unlocked && !concealed && !error;
  const [filter, setFilter] = useState<MessageStatus>("pending");
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1);
  const [page, setPage] = useState<Page | null>(null);
  const [read, setRead] = useState<"loading" | "ready" | "failed" | "denied">("loading");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const focusIndex = useRef<number | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Drop stale rows before rendering a concealed workspace. Only an unfinished
  // reply stays mounted, without its dialog, until a fresh session check.
  if (!visible && (page || read !== "loading" || failure || dialog?.kind === "delete")) {
    setPage(null);
    if (dialog?.kind === "delete") setDialog(null);
    setFailure(null);
    setRead("loading");
  }

  const denied = useCallback((cause: unknown) => {
    if (!(cause instanceof ApiError) || (cause.status !== 401 && cause.status !== 403)) return false;
    setPage(null);
    setDialog(null);
    setFailure(null);
    setRead("denied");
    void refresh();
    return true;
  }, [refresh]);

  useEffect(() => {
    if (!visible || saving || read !== "loading") return;
    let active = true;
    messagesApi.inbox(filter, before).then((result) => {
      if (!active) return;
      if (!result.items.length && before !== undefined) {
        setCursors((current) => current.slice(0, -1));
        return;
      }
      setPage(result);
      setRead("ready");
      setFailure(null);
    }, (cause) => {
      if (!active || denied(cause)) return;
      setPage(null);
      setRead("failed");
    });
    return () => { active = false; };
  }, [before, denied, filter, read, saving, visible]);

  useLayoutEffect(() => {
    if (!visible || !page || read !== "ready" || focusIndex.current === null) return;
    const row = list.current?.children.item(Math.min(focusIndex.current, page.items.length - 1));
    (row instanceof HTMLElement ? row : selected.current)?.focus();
    focusIndex.current = null;
  }, [visible, page, read]);

  function changePage(next: MessageStatus, history: number[]) {
    focusIndex.current = next === filter ? 0 : null;
    setFilter(next);
    setCursors(history);
    setFailure(null);
    setPage(null);
    setRead("loading");
  }

  function close() {
    setDialog(null);
    setFailure(null);
  }

  async function apply(item: InboxMessage, action: Action, reply = item.reply) {
    if (!visible || saving || read !== "ready" || !page) return;
    const { id, revision } = item;
    setSaving(true);
    setFailure(null);
    try {
      if (action === "delete") await messagesApi.remove(id, revision);
      else await messagesApi.moderate(id, { status: action, reply: item.private ? "" : reply, revision });
      if (!mounted.current) return;
      focusIndex.current = page.items.indexOf(item);
      close();
      window.dispatchEvent(new Event("noel:workspace-counts"));
      notify(action === "delete" ? "留言已删除" : action === "published" ? "留言已公开" : "已更新留言状态");
      // A reply edit returns no new revision. Re-read it before allowing another change.
      if (action === filter || page.items.length === 1) setRead("loading");
      if (action !== filter) {
        setPage((current) => current && { ...current, items: current.items.filter((row) => row.id !== id) });
      }
    } catch (cause) {
      if (!mounted.current || denied(cause)) return;
      const status = cause instanceof ApiError ? cause.status : 0;
      const conflict = status === 409 || status === 404;
      if (conflict && dialog?.kind === "delete") setDialog(null);
      setFailure({ id, conflict, text: status === 409 ? "留言已在别处修改，请重新读取后再操作。"
        : status === 404 ? "留言已被删除，请重新读取。"
        : status === 429 ? "操作过于频繁，请稍后重试。"
        : status === 400 ? "无法保存，请检查回复内容后重试。" : "操作失败，请检查网络后重试。" });
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const item = dialog ? page?.items.find((row) => row.id === dialog.id) : undefined;
  const next = page?.nextBefore;
  const busy = saving || read === "loading";
  const reload = () => setRead("loading");
  return <div className="message-inbox space-y-5 sm:space-y-7">
    {visible && <>
      <div role="group" aria-label="留言筛选" className="workspace-filters">
        {FILTERS.map((option) => <button type="button" key={option.status} ref={option.status === filter ? selected : undefined}
          aria-pressed={option.status === filter} disabled={saving || !!dialog}
          onClick={() => { if (filter !== option.status) changePage(option.status, []); }}>{option.label}</button>)}
      </div>
      {read === "denied" || read === "failed" ? <div>
        <p role="alert" className="workspace-error">{read === "denied" ? "无法访问留言，请重新验证工作台。" : "留言加载失败，请检查网络后重试。"}</p>
        <button className="site-control mt-3 bg-[var(--surface-high)] px-5" type="button" onClick={reload}>重试</button>
      </div> : !page ? <p role="status" className="inbox-hint">正在加载留言…</p>
        : !page.items.length ? <p role="status" className="py-6 text-[15px] text-[var(--ink-muted)]">
          {busy ? "正在加载留言…" : FILTERS.find((option) => option.status === filter)?.empty}
        </p> : <>
          <ul ref={list} className="inbox-list" aria-busy={busy}>
            {page.items.map((row) => {
              const problem = !dialog && failure?.id === row.id ? failure : null;
              return <li key={row.id} tabIndex={-1}>
                <Message item={row} />
                <div className="inbox-actions">
                  {problem?.conflict ? <button type="button" className="site-control" disabled={busy} onClick={reload}>重新读取</button>
                    : <>
                      {!row.private && row.status !== "published" && <button type="button" className="site-control inbox-promote"
                        disabled={busy} onClick={() => apply(row, "published")}>公开</button>}
                      {!row.private && <button type="button" className="site-control" disabled={busy} onClick={() => {
                        setFailure(null);
                        setDialog({ kind: "reply", id: row.id, revision: row.revision, text: row.reply });
                      }}>{row.reply ? "编辑回复" : "回复"}</button>}
                      {row.private && row.status === "pending" && <span className="inbox-hint">已读后归入「已隐藏」</span>}
                      {row.status !== "hidden" && <button type="button" className="site-control" disabled={busy}
                        onClick={() => apply(row, "hidden")}>{row.private ? "标为已读" : "隐藏"}</button>}
                      <button type="button" className="site-control inbox-remove" disabled={busy} onClick={() => {
                        setFailure(null);
                        setDialog({ kind: "delete", id: row.id });
                      }}>删除</button>
                    </>}
                </div>
                {problem && <p role="alert" className="workspace-error">{problem.text}</p>}
              </li>;
            })}
          </ul>
          {(before !== undefined || next !== undefined) && <div className="inbox-actions">
            {before !== undefined && <button type="button" className="site-control" disabled={busy}
              onClick={() => changePage(filter, cursors.slice(0, -1))}>上一页</button>}
            {next !== undefined && <button type="button" className="site-control" disabled={busy}
              onClick={() => changePage(filter, [...cursors, next])}>下一页</button>}
          </div>}
        </>}
    </>}
    {dialog?.kind === "reply" && <ReplyDialog initial={dialog} item={item} visible={visible} loaded={!!page}
      busy={busy} failure={failure} reload={reload} close={close} save={apply} />}
    {visible && dialog?.kind === "delete" && item && <Modal title="删除留言？" busy={busy} onClose={close}>
      <p className="inbox-quote" dir="auto">{item.body}</p>
      <p>留言、回信邮箱和回复都会永久删除，无法恢复。</p>
      {failure && <p role="alert" className="workspace-error">{failure.text}</p>}
      <div className="inbox-actions">
        <button type="button" className="site-control" disabled={busy} onClick={close}>取消</button>
        <button type="button" className="site-control inbox-remove" disabled={busy} onClick={() => apply(item, "delete")}>
          {busy ? "删除中…" : "永久删除"}
        </button>
      </div>
    </Modal>}
  </div>;
}
