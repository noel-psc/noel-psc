import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router";
import { ApiError, notesApi, type NoteFeed } from "../lib/api";
import { NoteArticle, NoteDate } from "../notes/NoteArticle";
import { Vinyl } from "../notes/Vinyl";
import type { ReaderMessages } from "../messages/ReaderMessages";

const thread = import.meta.glob<typeof ReaderMessages>("../messages/ReaderMessages.tsx", { import: "ReaderMessages" });
const Comments = lazy(async () => ({ default: await thread["../messages/ReaderMessages.tsx"]() }));

function ReadingPage({ code }: { code?: string }) {
  const [content, setContent] = useState<NoteFeed | "missing" | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let generation = 0;
    async function load() {
      const current = ++generation;
      try {
        const data = code ? { latest: await notesApi.published(code), earlier: [] } : await notesApi.feed();
        if (generation === current) setContent(data);
      } catch (error) {
        if (generation !== current) return;
        setContent(code && error instanceof ApiError && error.status === 404 ? "missing" : "failed");
      }
    }
    function resume() {
      if (!document.hidden) void load();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void load();
    }
    void load();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", restore);
    return () => {
      generation++;
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", restore);
    };
  }, [code, attempt]);

  const note = content && typeof content === "object" ? content.latest : undefined;
  const pageTitle = code && note?.title ? note.title : "小记";
  useEffect(() => {
    const previous = document.title;
    document.title = `${pageTitle} · Noel`;
    return () => { document.title = previous; };
  }, [pageTitle]);

  return (
    <div className="journal-reading">
      {code && (content === "missing" || content === "failed") &&
        <Link to="/" className="note-link note-back"><ArrowLeft size={16} aria-hidden />返回小记列表</Link>}
      {content === null ? (
        <p role="status" className="text-[var(--ink-muted)]">正在读取小记…</p>
      ) : content === "failed" ? (
        <section className="note-message">
          <h1 className="site-title">小记加载失败</h1>
          <button className="note-link" onClick={() => { setContent(null); setAttempt(attempt + 1); }}>重新加载</button>
        </section>
      ) : content === "missing" ? (
        <section className="note-message">
          <h1 className="site-title">找不到这篇小记</h1>
          <p>链接有误，或这篇小记已撤回。</p>
        </section>
      ) : !note ? (
        <section className="record-layout">
          <Vinyl />
          <div className="note-message"><h1 className="site-title">小记</h1>
            <p>还没有公开的小记。</p>
            <div className="after-article-links">
              <Link className="note-link" to="/submit">向小记投稿</Link>
              <Link className="note-link" to="/guestbook">去留言板</Link>
            </div>
          </div>
        </section>
      ) : (
        <>
          <NoteArticle title={note.title} author={note.author} body={note.body} document={note.document} publishedAt={note.publishedAt}
            cover={<Vinyl />} permalink={code ? undefined : `/notes/${note.code}`} truncated={content.truncated} />
          {code ? (
            <div className="after-article">
              <div className="after-article-links">
                <Link to="/" className="note-link note-back"><ArrowLeft size={16} aria-hidden />返回小记列表</Link>
                <Link to="/submit" className="note-link">向小记投稿</Link>
              </div>
              <Suspense fallback={null}><Comments code={code} /></Suspense>
            </div>
          ) : content.earlier.length === 0 && (
            <div className="after-article">
              <Link to="/submit" className="note-link">向小记投稿</Link>
            </div>
          )}
          {content.earlier.length > 0 && <section className="note-archive" aria-labelledby="earlier-notes">
            <div className="note-archive-heading">
              <h2 id="earlier-notes">更早的小记</h2>
              <Link to="/submit" className="note-link text-sm">向小记投稿</Link>
            </div>
            <ul>
              {content.earlier.map((item) => (
                <li key={item.code}>
                  <Link className="note-archive-entry" to={`/notes/${item.code}`}>
                    <span>{item.label}</span>
                    <span className="note-archive-meta">
                      {item.author && <span className="note-byline">投稿 · <bdi>{item.author}</bdi></span>}
                      <NoteDate value={item.publishedAt} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>}
        </>
      )}
    </div>
  );
}

export function HomePage() {
  const { code } = useParams();
  return <ReadingPage key={code ?? ""} code={code} />;
}
