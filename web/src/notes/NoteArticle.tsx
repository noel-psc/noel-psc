import { Fragment, lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { Link } from "react-router";
import type { NoteDocument, NoteFont, NoteMark, NoteNode } from "../lib/api";
import { useToast } from "../components/ToastContext";
import { isNoteImage, safeNoteLink } from "./document";
import { ReadingGuide, type NoteHeading } from "./ReadingGuide";
import "./reading.css";

const NoteCode = lazy(() => import("./NoteCode"));
const NoteMath = lazy(() => import("./NoteMath"));

const publicationDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric",
});

export function NoteDate({ value }: { value: string }) {
  return <time dateTime={value}>{publicationDate.format(new Date(value))}</time>;
}

function nodeText(node: NoteNode): string {
  if (node.type === "inlineMath" && typeof node.attrs?.latex === "string") return node.attrs.latex;
  return node.text ?? node.content?.map(nodeText).join("") ?? "";
}

function outline(document?: NoteDocument) {
  const headings: NoteHeading[] = [];
  const ids = new Map<NoteNode, string>();
  let parent: string | undefined;
  // A title inside a quotation, table or list is not an article section.
  for (const node of document?.content ?? []) {
    if (node.type !== "heading") continue;
    const text = nodeText(node).trim();
    if (!text) continue;
    const id = `sec-${headings.length + 1}`;
    const subheading = node.attrs?.level === 3;
    headings.push({ id, text, parent: subheading ? parent : undefined });
    if (!subheading) parent = id;
    ids.set(node, id);
  }
  return { headings, ids };
}

function CodeBlock({ code, language }: { code: string; language?: string }) {
  const { notify } = useToast();
  const [copied, setCopied] = useState(false);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      notify("已复制代码");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      notify("复制失败，请手动选中复制", "error");
    }
  }

  return (
    <div className="note-code-wrap">
      {(language || code) && (
        <div className="note-code-bar">
          <span className="note-code-lang">{language && language !== "plaintext" ? language : "代码"}</span>
          {code && (
            <button type="button" className="note-code-copy" onClick={() => void copyCode()} aria-label="复制代码">
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              <span>{copied ? "已复制" : "复制"}</span>
            </button>
          )}
        </div>
      )}
      <pre tabIndex={0}><code>{!code || language === "plaintext" ? code : (
        <Suspense fallback={code}><NoteCode code={code} language={language} /></Suspense>
      )}</code></pre>
    </div>
  );
}

function applyMark(children: ReactNode, { type, attrs }: NoteMark): ReactNode {
  switch (type) {
    case "bold": return <strong>{children}</strong>;
    case "italic": return <em>{children}</em>;
    case "underline": return <u>{children}</u>;
    case "strike": return <s>{children}</s>;
    case "highlight": return <mark>{children}</mark>;
    case "code": return <code>{children}</code>;
    case "link": {
      const href = attrs?.href;
      if (typeof href === "string" && safeNoteLink(href)) {
        return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
      }
    }
  }
  return children;
}

function math(latex: unknown, block: boolean) {
  if (typeof latex !== "string") return null;
  return <Suspense fallback={latex}><NoteMath latex={latex} block={block} /></Suspense>;
}

function renderNode(node: NoteNode, key: number, id?: string): ReactNode {
  const { type, text, attrs, marks, content } = node;
  switch (type) {
    case "text":
    case "hardBreak":
    case "inlineMath": {
      if (type === "text" && !marks?.length) return text;
      const inline = type === "text" ? text : type === "hardBreak" ? <br />
        : <span data-type="inline-math">{math(attrs?.latex, false)}</span>;
      return <Fragment key={key}>{marks ? marks.reduceRight<ReactNode>(applyMark, inline) : inline}</Fragment>;
    }
    case "paragraph": return <p key={key}>{content?.length ? content.map(renderChild) : <br />}</p>;
    case "heading": {
      const Heading = attrs?.level === 3 ? "h3" : "h2";
      return <Heading key={key} id={id} tabIndex={id ? -1 : undefined}>{content?.map(renderChild)}</Heading>;
    }
    case "blockquote": return <blockquote key={key}>{content?.map(renderChild)}</blockquote>;
    case "horizontalRule": return <hr key={key} />;
    case "bulletList": return <ul key={key}>{content?.map(renderChild)}</ul>;
    case "orderedList": {
      const start = typeof attrs?.start === "number" ? attrs.start : undefined;
      return <ol key={key} start={start}>{content?.map(renderChild)}</ol>;
    }
    case "listItem": return <li key={key}>{content?.map(renderChild)}</li>;
    case "taskList": return <ul key={key} data-type="taskList">{content?.map(renderChild)}</ul>;
    case "taskItem": {
      const checked = attrs?.checked === true;
      return (
        <li key={key} data-checked={checked}>
          <label><input type="checkbox" disabled checked={checked} aria-label={checked ? "已完成" : "未完成"} /></label>
          <div>{content?.map(renderChild)}</div>
        </li>
      );
    }
    case "codeBlock": {
      const code = content?.reduce((source, part) => source + (part.text ?? ""), "") ?? "";
      const language = typeof attrs?.language === "string" ? attrs.language : undefined;
      return <CodeBlock key={key} code={code} language={language} />;
    }
    case "blockMath": return <div key={key} data-type="block-math">{math(attrs?.latex, true)}</div>;
    case "table": {
      const rows = content ?? [];
      const firstIsHeader = rows.length > 0 && rows[0].content?.every((cell) => cell.type === "tableHeader");
      return (
        <div key={key} className="tableWrapper" tabIndex={0}>
          <table>
            {firstIsHeader && <thead>{renderNode(rows[0], 0)}</thead>}
            <tbody>{(firstIsHeader ? rows.slice(1) : rows).map(renderChild)}</tbody>
          </table>
        </div>
      );
    }
    case "tableRow": return <tr key={key}>{content?.map(renderChild)}</tr>;
    case "tableHeader":
    case "tableCell": {
      const Cell = type === "tableHeader" ? "th" : "td";
      const colSpan = typeof attrs?.colspan === "number" ? attrs.colspan : undefined;
      const rowSpan = typeof attrs?.rowspan === "number" ? attrs.rowspan : undefined;
      return <Cell key={key} colSpan={colSpan} rowSpan={rowSpan}>{content?.map(renderChild)}</Cell>;
    }
    case "image": {
      if (typeof attrs?.src !== "string" || !isNoteImage(attrs.src)) return null;
      const alt = typeof attrs.alt === "string" ? attrs.alt : "";
      const width = typeof attrs.width === "number" && attrs.width >= 25 && attrs.width <= 100 ? attrs.width : 100;
      return (
        <figure key={key} style={{ width: `${width}%` }}>
          <img src={attrs.src} alt={alt} loading="lazy" decoding="async" />
          {typeof attrs.title === "string" && attrs.title && <figcaption>{attrs.title}</figcaption>}
        </figure>
      );
    }
    default: return null;
  }
}

function renderChild(node: NoteNode, index: number) {
  return renderNode(node, index);
}

// Isolate stylesheet loading so a slow font never suspends the article or editor.
export function NoteFontStyle({ font }: { font: NoteFont }) {
  return font === "default" ? null : (
    <Suspense fallback={null}>
      <link key={font} rel="stylesheet" href={`/fonts/${font}.css`} precedence="note-font" />
    </Suspense>
  );
}

interface ArticleProps {
  code?: string;
  font?: NoteFont;
  title: string;
  author?: string;
  body: string;
  document?: NoteDocument;
  publishedAt: string;
  permalink?: string;
  truncated?: boolean;
  homePreview?: boolean;
  onContinue?: () => void;
}

export function NoteArticle({ code, font = "default", title, author, body, document, publishedAt, permalink, truncated, homePreview, onContinue }: ArticleProps) {
  const date = <NoteDate value={publishedAt} />;
  const heading = title || date;
  const guide = !!code || !!homePreview;
  const { headings, ids } = useMemo(() => outline(guide ? document : undefined), [guide, document]);
  const length = useMemo(() => {
    if (truncated) return 0;
    const text = body || document?.content.map(nodeText).join("") || "";
    return text.replace(/\s+/g, "").length;
  }, [body, document, truncated]);
  const minutes = !permalink && !homePreview && length >= 180 ? Math.max(1, Math.round(length / 350)) : 0;
  const short = !title && length > 0 && length <= 120 && (!document || document.content.every((node) => node.type === "paragraph"));
  const metadata = (title || author || minutes > 0) && (
    <div className="note-meta">
      {title && date}
      {author && <span className="note-byline">投稿 · <bdi>{author}</bdi></span>}
      {minutes > 0 && <span className="note-reading-time">约 {minutes} 分钟</span>}
    </div>
  );
  return (
    <article className={guide ? "note-article reading-spread" : "note-article"} data-font={font}>
      <NoteFontStyle font={font} />
      <header>
        <h1 className={title ? undefined : "untitled"}>
          {permalink ? <Link to={permalink}>{heading}</Link> : heading}
        </h1>
        {!guide && metadata}
      </header>
      {guide && <ReadingGuide key={code} code={code ?? ""} metadata={metadata} headings={headings} />}
      <div className={short ? "note-text short-quote" : "note-text"} data-complete={guide && !truncated ? true : undefined}>
        {document ? document.content.map((node, index) => renderNode(node, index, ids.get(node))) :
          body.split(/\r?\n(?:[ \t]*\r?\n)+/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      </div>
      {truncated && permalink && <Link className="note-link" to={permalink}>继续阅读</Link>}
      {truncated && onContinue && <button type="button" className="note-link" onClick={onContinue}>继续阅读</button>}
    </article>
  );
}
