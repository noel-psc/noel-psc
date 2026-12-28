import { useCallback, useEffect, useId, useRef, useState, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { MessageSquare } from "lucide-react";
import { DeskSketch } from "../components/DeskSketch";
import { ApiError, messagesApi, type MessageThread, type PublicMessage } from "../lib/api";
import { NoteDate } from "../notes/NoteArticle";
import "./reader-messages.css";

// The API counts Unicode code points, while HTML maxlength counts UTF-16 units.
function characterCount(value: string) {
  let count = 0;
  for (const _ of value) count++;
  return count;
}

function submissionError(cause: unknown) {
  if (cause instanceof ApiError) {
    switch (cause.status) {
      case 400: return "请检查留言内容、昵称和邮箱格式。";
      case 403: return cause.code === "NOT_CONFIGURED"
        ? "暂时无法接收留言，请稍后再试。" : "无法从当前页面发送留言，请在本站打开此页再试。";
      case 409: return "留言状态有变，请稍后重试。";
      case 429: return "留言太频繁了，请稍后再试。";
    }
  }
  return "暂时无法确认留言是否送达，请检查网络后再试。";
}

type WriterState = "idle" | "sending" | "rejected";

interface WriterProps {
  code?: string;
  firstComment: boolean;
  state: WriterState;
  onState: (state: WriterState) => void;
}

function MessageWriter({ code, firstComment, state, onState }: WriterProps) {
  const id = useId();
  const article = code !== undefined;
  const sending = state === "sending";
  const rejected = state === "rejected";
  const [expanded, setExpanded] = useState(!article);
  const invite = firstComment && !expanded;
  const [body, setBody] = useState("");
  const [nickname, setNickname] = useState("");
  const [email, setEmail] = useState("");
  const [privateOnly, setPrivateOnly] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const writing = useRef<HTMLTextAreaElement>(null);
  const nicknameRef = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const length = characterCount(body);
  const nickLength = characterCount(nickname.trim());

  function toggle() {
    flushSync(() => setExpanded(!expanded));
    if (!expanded) writing.current?.focus();
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || rejected) return;
    if (!body.trim() || length > 1000) {
      setError(length > 1000 ? "留言最多写 1000 字。" : "请先写下留言内容。");
      writing.current?.focus();
      return;
    }
    if (nickLength > 32) {
      setError("昵称最多写 32 字。");
      nicknameRef.current?.focus();
      return;
    }
    pending.current = true;
    onState("sending");
    setError("");
    try {
      await messagesApi.submit({ body: body.trim(), nickname: nickname.trim(), email: email.trim(), private: privateOnly }, code);
      setBody("");
      setNickname("");
      setEmail("");
      const msg = privateOnly ? "私密留言已送达，只有 Noel 能看到。" : "留言已送达，等待 Noel 审核。";
      setReceipt(msg);
    } catch (cause) {
      if (article && cause instanceof ApiError && cause.status === 404) {
        onState("rejected");
        return;
      }
      setError(submissionError(cause));
    } finally {
      pending.current = false;
    }
    onState("idle");
  }

  return (
    <>
      {rejected ? (
        <p role="alert">这篇小记已停止接收留言。留言没有发出，你可以复制下面的文字。</p>
      ) : article ? (
        <header className="reader-messages-heading">
          {!invite && <h2>留言</h2>}
          <button type="button" className={invite ? "note-link" : "site-control"} aria-controls={id}
            aria-expanded={expanded} disabled={sending} onClick={toggle}>
            {invite ? <><MessageSquare size={18} aria-hidden />写下第一条留言</> : expanded ? "收起" : "写留言"}
          </button>
        </header>
      ) : <h1 className="site-title">留言板<DeskSketch kind="letter" /></h1>}
      <form id={id} hidden={!expanded} autoComplete="off" noValidate onSubmit={submit} aria-busy={sending}
        onChange={() => { setError(""); setReceipt(""); }}>
        <fieldset disabled={sending}>
          <div className="reader-message-caption">
            <label htmlFor={`${id}-body`}>留言内容</label>
            <span id={`${id}-length`} className={length > 1000 ? "reader-message-error" : ""}>{length} / 1000</span>
          </div>
          <textarea id={`${id}-body`} ref={writing} readOnly={rejected} required={!rejected} rows={4}
            aria-invalid={length > 1000} aria-describedby={`${id}-length`}
            placeholder={article ? "读到这里，想说点什么？" : "近来好吗？"}
            value={body} onChange={(event) => setBody(event.target.value)} />
          <div className="reader-message-contact">
            <label>昵称<span>（选填）</span>
              <input ref={nicknameRef} type="text" readOnly={rejected} aria-invalid={nickLength > 32}
                placeholder="留空为匿名" value={nickname} onChange={(event) => setNickname(event.target.value)} />
            </label>
            <label>邮箱<span>（选填）</span>
              <input type="email" readOnly={rejected} maxLength={254} aria-describedby={rejected ? undefined : `${id}-email`}
                value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
          </div>
          {!rejected && <>
            <p id={`${id}-email`}>邮箱不公开，仅供 Noel 手动回信。</p>
            <div className="reader-message-actions">
              <label>
                <input type="checkbox" checked={privateOnly} aria-describedby={`${id}-privacy`}
                  onChange={(event) => setPrivateOnly(event.target.checked)} />
                只给 Noel 看
              </label>
              <button type="submit" className="workspace-primary">{sending ? "发送中…" : "发送留言"}</button>
            </div>
            <p id={`${id}-privacy`} role="status" className={receipt ? "reader-message-receipt-ok" : undefined}>
              {receipt || (privateOnly ? "私密留言不会公开。" : "留言通过审核后才会公开。")}
              {!receipt && privateOnly && !email.trim() && "想收到回信，请留下邮箱。"}
            </p>
          </>}
          {error && <p role="alert" className="reader-message-error">{error}</p>}
        </fieldset>
      </form>
    </>
  );
}

function PublicMessages({ items }: { items: PublicMessage[] }) {
  if (!items.length) return <p className="reader-messages-status">还没有公开留言。</p>;
  return (
    <ul className="reader-message-list" aria-label="公开留言">
      {items.map((item) => (
        <li key={item.id}>
          <header><bdi>{item.nickname || "匿名"}</bdi><NoteDate value={item.createdAt} /></header>
          <p dir="auto">{item.body}</p>
          {item.reply && (
            <div className="reader-message-reply">
              <strong>Noel 回复</strong>
              <p dir="auto">{item.reply}</p>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function Conversation({ code }: { code?: string }) {
  const [thread, setThread] = useState<MessageThread | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed" | "closed">("loading");
  const [writer, setWriter] = useState<WriterState>("idle");
  const rejected = writer === "rejected";
  const generation = useRef(0);

  const load = useCallback((before?: number) => {
    const request = ++generation.current;
    return messagesApi.thread(code, before).then((page) => {
      if (request !== generation.current) return;
      if (!page.enabled) {
        setThread(null);
        setStatus("closed");
        return;
      }
      setThread((previous) => before && previous ? { ...page, items: previous.items.concat(page.items) } : page);
      setStatus("ready");
    }, (cause) => {
      if (request !== generation.current) return;
      if (code !== undefined && cause instanceof ApiError && cause.status === 404) {
        setThread(null);
        setStatus("closed");
      } else {
        setStatus("failed");
      }
    });
  }, [code]);

  useEffect(() => {
    if (rejected) return;
    function invalidate() { generation.current++; }
    function visibility() {
      // Stale-while-revalidate: keep loaded messages visible while rechecking publication/moderation.
      if (document.hidden) invalidate();
      else void load();
    }
    void load();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      invalidate();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [load, rejected]);

  function changeWriter(state: WriterState) {
    if (state === "rejected") {
      generation.current++;
      setThread(null);
      setStatus("closed");
    }
    setWriter(state);
  }

  function loadPage() {
    setStatus("loading");
    void load(thread?.nextBefore);
  }

  // A concurrent read may discover closure before the submission resolves.
  if (status === "closed" && writer === "idle") return null;
  const article = code !== undefined;
  const showWriter = !article || thread !== null || rejected;
  const firstComment = article && thread?.items.length === 0;
  const loading = status === "loading";
  return (
    <section className={`reader-messages ${article ? "reader-comments" : "reader-guestbook"}`}
      hidden={!showWriter && status !== "failed"}>
      <div hidden={!showWriter}>
        <MessageWriter code={code} firstComment={firstComment} state={writer} onState={changeWriter} />
      </div>
      {thread && !firstComment && <PublicMessages items={thread.items} />}
      {status === "failed" ? (
        <div className="reader-messages-status">
          <p role="alert">留言加载失败，请检查网络后重试。</p>
          <button type="button" className="site-btn-secondary mt-2" onClick={loadPage}>重试</button>
        </div>
      ) : thread?.nextBefore ? (
        <button type="button" className="site-control" disabled={loading} onClick={loadPage}>
          {loading ? "正在加载…" : "加载更多"}
        </button>
      ) : loading && !thread && <p role="status" className="reader-messages-status">正在加载留言…</p>}
    </section>
  );
}

export function ReaderMessages({ code }: { code?: string }) {
  const [suspended, setSuspended] = useState(false);
  useEffect(() => {
    // Drop the writer before a back/forward cache snapshot can retain a private draft.
    function leave(event: PageTransitionEvent) {
      if (event.persisted) flushSync(() => setSuspended(true));
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) setSuspended(false);
    }
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  return suspended ? null : <Conversation key={code} code={code} />;
}
