import { useId, useMemo, useRef, useState, type SubmitEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router";
import { ApiError, submissionsApi } from "../lib/api";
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

export default function SubmitNotePage() {
  const id = useId();
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [author, setAuthor] = useState("");
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [previewDate, setPreviewDate] = useState(() => new Date().toISOString());
  const pending = useRef(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const titleLength = characterCount(title.trim());
  const bodyLength = characterCount(body);
  const authorLength = characterCount(author.trim());
  const previewDoc = useMemo(() => parseSubmissionMarkdown(body), [body]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    if (titleLength > 120) {
      setError("标题最多 120 字。");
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
        email: email.trim() || undefined,
      });
      setTitle("");
      setBody("");
      setAuthor("");
      setEmail("");
      setMode("write");
      setReceipt("已收到，审核通过后会出现在小记中。");
    } catch (cause) {
      setError(submitError(cause));
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  return (
    <div className="journal-page submit-note">
      <title>向小记投稿 · Noel</title>
      <Link to="/" className="note-link note-back"><ArrowLeft size={16} aria-hidden />返回小记列表</Link>
      <header className="submit-note-header">
        <h1 className="site-title">向小记投稿</h1>
        <div className="submit-mode" role="group" aria-label="视图切换">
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
          <button type="button" className="site-control px-4" onClick={() => setMode("write")}>继续修改</button>
          <span className="submit-hint">预览仅供核对排版，审核通过前不会公开。</span>
        </div>
      </div>

      <form className="submit-form" hidden={mode !== "write"} autoComplete="off" noValidate onSubmit={submit}
        aria-busy={sending} onChange={() => { setError(""); setReceipt(""); }}>
        <fieldset disabled={sending}>
          <div className="submit-field">
            <label htmlFor={`${id}-title`}>标题 <span>（选填）</span></label>
            <input
              id={`${id}-title`}
              type="text"
              placeholder="给文章起个标题；若只写短句，可留空"
              value={title}
              aria-invalid={titleLength > 120}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="submit-field">
            <div className="submit-caption">
              <label htmlFor={`${id}-body`}>正文</label>
              <span id={`${id}-length`} className={bodyLength > 10000 ? "submit-error" : ""}>
                {bodyLength} / 10000
              </span>
            </div>
            <textarea
              id={`${id}-body`}
              ref={bodyRef}
              rows={8}
              required
              aria-describedby={`${id}-length ${id}-format`}
              aria-invalid={bodyLength > 10000}
              placeholder="写下一句话，或一段小文章…"
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
            <p id={`${id}-format`} className="submit-hint">
              支持纯文本与基础 Markdown（分段、换行、二三级标题、引用、列表、分割线、代码块、粗体、斜体、删除线、行内代码、链接），不支持上传图片或 HTML。
            </p>
          </div>

          <div className="submit-contact">
            <div className="submit-field">
              <label htmlFor={`${id}-author`}>署名 <span>（选填）</span></label>
              <input
                id={`${id}-author`}
                type="text"
                placeholder="留空为匿名"
                value={author}
                aria-invalid={authorLength > 32}
                onChange={(event) => setAuthor(event.target.value)}
              />
            </div>
            <div className="submit-field">
              <label htmlFor={`${id}-email`}>回信邮箱 <span>（选填）</span></label>
              <input
                id={`${id}-email`}
                type="email"
                maxLength={254}
                aria-describedby={`${id}-email-hint`}
                placeholder="name@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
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
            <p role="status" className="submit-receipt">
              {receipt || "审核通过后才会公开。"}
            </p>
          </div>
          {error && <p role="alert" className="submit-error">{error}</p>}
        </fieldset>
      </form>
    </div>
  );
}
