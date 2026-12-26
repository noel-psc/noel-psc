import { Link } from "react-router";
import type { NoteText } from "../lib/api";
import "./reading.css";

const publicationDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric",
});

export function NoteDate({ value }: { value: string }) {
  return <time dateTime={value}>{publicationDate.format(new Date(value))}</time>;
}

interface ArticleProps extends NoteText {
  publishedAt: string;
  permalink?: string;
  truncated?: boolean;
}

export function NoteArticle({ title, body, publishedAt, permalink, truncated }: ArticleProps) {
  const date = <NoteDate value={publishedAt} />;
  const heading = title || date;
  const paragraphs = body.split(/\r?\n(?:[ \t]*\r?\n)+/);
  return (
    <article className="note-article">
      <header>
        {title && date}
        <h1>
          {permalink ? <Link to={permalink}>{heading}</Link> : heading}
        </h1>
      </header>
      <div className="note-text">
        {paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      </div>
      {truncated && permalink && <Link className="note-link" to={permalink}>继续阅读</Link>}
    </article>
  );
}
