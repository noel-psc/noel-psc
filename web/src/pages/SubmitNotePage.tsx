import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type SubmitEvent } from "react";
import { ArrowLeft, Bold, Code, Italic, Link2, Quote, RotateCcw } from "lucide-react";
import { Link } from "react-router";
import { useToast } from "../components/ToastContext";
import { ApiError, submissionsApi } from "../lib/api";
import { readSubmitDraft, saveSubmitDraft } from "../lib/storage";
import { NoteArticle } from "../notes/NoteArticle";
import { parseSubmissionMarkdown } from "../notes/submissionMarkdown";
import "../notes/submit.css";

function characterCount(value: string) {
  let count = 0;
  for (const _ of value) count++;
  return count;
}

function submitError(cause: unknown) {
  if (cause instanceof ApiError) {
    switch (cause.status) {
      case 400: return cause.message || "请检查标题、正文、署名和邮箱格式。";
      case 403: return cause.code === "NOT_CONFIGURED"
        ? "暂时无法接收投稿，请稍后再试。"
        : "无法从当前页面发送投稿，请在本站打开此页再试。";
      case 429: return "投稿太频繁了，请稍后再试。";
    }
  }
  return "暂时无法确认投稿是否送达，请检查网络后重试。";
}

function looksLikeEmail(value: string) {
  return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export default function SubmitNotePage() {
  const id = useId();
  const { notify } = useToast();
  const [initial] = useState(() => readSubmitDraft());
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [author, setAuthor] = useState(initial?.author ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [restoredNotice, setRestoredNotice] = useState(() =>
    Boolean(initial && (initial.title || initial.body || initial.author || initial.email)),
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [previewDate, setPreviewDate] = useState(() => new Date().toISOString());
  const pending = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const authorRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  const titleLength = characterCount(title.trim());
  const bodyLength = characterCount(body);
  const authorLength = characterCount(author.trim());
  const emailTrimmed = email.trim();
  const emailInvalid = !looksLikeEmail(emailTrimmed);
  const previewDoc = useMemo(() => parseSubmissionMarkdown(body), [body]);
  const hasContent = Boolean(title.trim() || body.trim() || author.trim() || emailTrimmed);

  // Auto-save draft locally (debounced) so accidental reloads never lose reader text.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      saveSubmitDraft({ title, body, author, email });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [author, body, email, title]);

  useEffect(() => {
    if (!body.trim()) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [body]);

  function insertWrap(prefix: string, suffix: string, fallback: string) {
    const el = bodyRef.current;
    if (!el) return;
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const selected = body.slice(start, end) || fallback;
    const next = body.slice(0, start) + prefix + selected + suffix + body.slice(end);
    setBody(next);
    setRestoredNotice(false);
    setError("");
    setReceipt("");
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    });
  }

  function clearDraft() {
    setTitle("");
    setBody("");
    setAuthor("");
    setEmail("");
    setError("");
    setReceipt("");
    setRestoredNotice(false);
    saveSubmitDraft(null);
    notify("已清空暂存草稿");
  }

  async function doSubmit() {
    if (pending.current) return;
    if (titleLength > 120) {
      setError("标题最多 120 字。");
      setMode("write");
      titleRef.current?.focus();
      return;
    }
    if (!body.trim()) {
      setError("请先写下投稿正文。");
      setMode("write");
      bodyRef.current?.focus();
      return;
    }
    if (bodyLength > 10000) {
      setError("正文最多 10,000 字。");
      setMode("write");
      bodyRef.current?.focus();
      return;
    }
    if (authorLength > 32) {
      setError("署名最多 32 字。");
      setMode("write");
      authorRef.current?.focus();
      return;
    }
    if (emailInvalid) {
      setError("回信邮箱格式有误，请检查后重试。");
      setMode("write");
      emailRef.current?.focus();
      return;
    }

    pending.current = true;
    setSending(true);
    setError("");
    setReceipt("");
    try {
      await submissionsApi.submit({
        title: title.trim() || undefined,
        body: body.trim(),
        author: author.trim() || undefined,
        email: emailTrimmed || undefined,
      });
      setTitle("");
      setBody("");
      setAuthor("");
      setEmail("");
      setRestoredNotice(false);
      saveSubmitDraft(null);
      setMode("write");
      setReceipt("已收到，审核通过后会出现在小记中。");
      notify("投稿已送达，等待审核");
    } catch (cause) {
      setError(submitError(cause));
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    void doSubmit();
  }

  function onTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void doSubmit();
    }
  }

  return (
    <div className="journal-page submit-note">
      <title>向小记投稿 · Noel</title>
      <Link to="/" className="note-link note-back"><ArrowLeft size={16} aria-hidden />返回小记列表</Link>
      <header className="submit-note-header">
        <h1 className="site-title">向小记投稿</h1>
        <div className="site-segmented" role="group" aria-label="视图切换">
          <button type="button" aria-pressed={mode === "write"} onClick={() => setMode("write")}>写作</button>
          <button
            type="button"
            aria-pressed={mode === "preview"}
            onClick={() => {
              setPreviewDate(new Date().toISOString());
              setMode("preview");
            }}
          >
            预览
          </button>
        </div>
      </header>
      <p className="submit-intro">
        一句想留下的话，或一篇短短的文章都可以。审核通过后，会以「投稿 · 署名」的形式出现在小记里。
      </p>

      {restoredNotice && hasContent && (
        <div className="submit-draft-bar" role="status">
          <span>已恢复本地暂存的草稿，提交前不会发送。</span>
          <button type="button" className="note-link text-sm" onClick={clearDraft}>
            <RotateCcw size={14} aria-hidden />清空
          </button>
        </div>
      )}

      <div hidden={mode !== "preview"}>
        <div className="submit-preview">
          {body.trim() ? (
            <NoteArticle
              title={title.trim()}
              author={author.trim() || "匿名"}
              body=""
              document={previewDoc}
              publishedAt={previewDate}
            />
          ) : (
            <p className="submit-preview-empty">还没有写正文，切回「写作」写下内容后再预览。</p>
          )}
        </div>
        <div className="submit-preview-actions">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="site-btn-secondary" onClick={() => setMode("write")}>继续修改</button>
            <button type="button" className="workspace-primary" disabled={sending || !body.trim()} onClick={() => void doSubmit()}>
              {sending ? "提交中…" : "提交投稿"}
            </button>
          </div>
          <span className="submit-hint">预览仅供核对排版，审核通过前不会公开。</span>
        </div>
        {error && <p role="alert" className="submit-error mt-3">{error}</p>}
      </div>

      <form ref={formRef} className="submit-form" hidden={mode !== "write"} autoComplete="off" noValidate onSubmit={submit}
        aria-busy={sending} onChange={() => { setError(""); setReceipt(""); }}>
        <fieldset disabled={sending}>
          <div className="submit-field">
            <div className="submit-caption">
              <label htmlFor={`${id}-title`}>标题 <span>（选填）</span></label>
              {titleLength > 80 && (
                <span className={titleLength > 120 ? "submit-error" : ""}>{titleLength} / 120</span>
              )}
            </div>
            <input
              className="site-input"
              id={`${id}-title`}
              ref={titleRef}
              type="text"
              placeholder="写个标题，或直接写正文"
              value={title}
              aria-invalid={titleLength > 120}
              onChange={(event) => { setTitle(event.target.value); setRestoredNotice(false); }}
            />
          </div>

          <div className="submit-field">
            <div className="submit-caption">
              <label htmlFor={`${id}-body`}>正文</label>
              <span id={`${id}-length`} className={bodyLength > 10000 ? "submit-error" : ""}>
                {bodyLength} / 10000
              </span>
            </div>
            <div className="submit-toolbar" role="toolbar" aria-label="Markdown 快捷格式">
              <button type="button" title="加粗" aria-label="加粗" onClick={() => insertWrap("**", "**", "重点文字")}>
                <Bold size={15} aria-hidden />
              </button>
              <button type="button" title="斜体" aria-label="斜体" onClick={() => insertWrap("*", "*", "斜体文字")}>
                <Italic size={15} aria-hidden />
              </button>
              <button type="button" title="引用" aria-label="引用" onClick={() => insertWrap("> ", "", "引用内容")}>
                <Quote size={15} aria-hidden />
              </button>
              <button type="button" title="行内代码" aria-label="行内代码" onClick={() => insertWrap("`", "`", "code")}>
                <Code size={15} aria-hidden />
              </button>
              <button type="button" title="链接" aria-label="链接" onClick={() => insertWrap("[", "](https://)", "链接文字")}>
                <Link2 size={15} aria-hidden />
              </button>
              <span className="submit-toolbar-hint">自动暂存草稿</span>
            </div>
            <textarea
              className="site-input"
              id={`${id}-body`}
              ref={bodyRef}
              rows={8}
              required
              aria-describedby={`${id}-length ${id}-format`}
              aria-invalid={bodyLength > 10000}
              placeholder="写下一句话，或一段小文章…"
              value={body}
              onKeyDown={onTextareaKeyDown}
              onChange={(event) => { setBody(event.target.value); setRestoredNotice(false); }}
            />
            <details className="submit-md-help">
              <summary>Markdown 排版语法说明</summary>
              <p id={`${id}-format`} className="submit-hint">
                支持分段、换行、<code>## 二级标题</code>、<code>### 三级标题</code>、<code>&gt; 引用</code>、<code>- 列表</code>、<code>---</code> 分割线、<code>```</code> 代码块、<code>**粗体**</code>、<code>*斜体*</code>、<code>~~删除线~~</code>、<code>`行内代码`</code> 和 <code>[文字](https://...)</code>。不支持上传图片或 HTML。
              </p>
            </details>
          </div>

          <div className="submit-contact">
            <div className="submit-field">
              <div className="submit-caption">
                <label htmlFor={`${id}-author`}>署名 <span>（选填）</span></label>
                {authorLength > 20 && (
                  <span className={authorLength > 32 ? "submit-error" : ""}>{authorLength} / 32</span>
                )}
              </div>
              <input
                className="site-input"
                id={`${id}-author`}
                ref={authorRef}
                type="text"
                placeholder="留空为匿名"
                value={author}
                aria-invalid={authorLength > 32}
                onChange={(event) => { setAuthor(event.target.value); setRestoredNotice(false); }}
              />
            </div>
            <div className="submit-field">
              <label htmlFor={`${id}-email`}>回信邮箱 <span>（选填）</span></label>
              <input
                className="site-input"
                id={`${id}-email`}
                ref={emailRef}
                type="email"
                maxLength={254}
                aria-invalid={emailInvalid}
                aria-describedby={`${id}-email-hint`}
                placeholder="name@example.com"
                value={email}
                onChange={(event) => { setEmail(event.target.value); setRestoredNotice(false); }}
              />
            </div>
          </div>
          <p id={`${id}-email-hint`} className="submit-hint">
            邮箱不公开，仅供 Noel 手动回信，不会发送自动通知。
          </p>

          <div className="submit-actions">
            <button type="submit" className="workspace-primary">
              {sending ? "提交中…" : "提交投稿"}
            </button>
            <p role="status" className={receipt ? "submit-receipt submit-receipt-ok" : "submit-receipt"}>
              {receipt || "审核通过后才会公开。"}
            </p>
          </div>
          {error && <p role="alert" className="submit-error">{error}</p>}
        </fieldset>
      </form>
    </div>
  );
}
