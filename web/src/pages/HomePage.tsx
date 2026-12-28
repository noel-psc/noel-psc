import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Link2, Rss } from "lucide-react";
import { Link, useParams } from "react-router";
import { ApiError, notesApi, type NoteFeed } from "../lib/api";
import { ArticleSkeleton } from "../components/Skeleton";
import { useToast } from "../components/ToastContext";
import { NoteArticle, NoteDate } from "../notes/NoteArticle";
import type { ReaderMessages } from "../messages/ReaderMessages";

type EarlierNote = NoteFeed["earlier"][number];

const thread = import.meta.glob<typeof ReaderMessages>("../messages/ReaderMessages.tsx", { import: "ReaderMessages" });
const Comments = lazy(async () => ({ default: await thread["../messages/ReaderMessages.tsx"]() }));

const yearFormatter = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric" });

function groupEarlierByYear(items: EarlierNote[]): Array<{ year: string; items: EarlierNote[] }> {
  const groups: Array<{ year: string; items: EarlierNote[] }> = [];
  for (const item of items) {
    const year = yearFormatter.format(new Date(item.publishedAt));
    const last = groups.at(-1);
    if (last && last.year === year) last.items.push(item);
    else groups.push({ year, items: [item] });
  }
  return groups;
}

interface Neighbours {
  older?: Pick<EarlierNote, "code" | "label">;
  newer?: Pick<EarlierNote, "code" | "label">;
}

function neighbours({ latest, earlier }: NoteFeed, code: string): Neighbours | null {
  if (!latest) return null;
  if (latest.code === code) return earlier.length ? { older: earlier[0] } : null;
  const index = earlier.findIndex((item) => item.code === code);
  if (index === -1) return null;
  const newer = index > 0 ? earlier[index - 1] : {
    code: latest.code,
    label: latest.title || Array.from(latest.body.trim().split("\n", 1)[0]).slice(0, 60).join(""),
  };
  return { older: earlier[index + 1], newer };
}

function NotePager({ older, newer }: Neighbours) {
  return (
    <nav className="note-pager" aria-label="相邻小记">
      {older && <Link to={`/notes/${older.code}`}>
        <span><ArrowLeft size={14} aria-hidden />更早一篇</span>{older.label}
      </Link>}
      {newer && <Link to={`/notes/${newer.code}`} data-newer>
        <span>更新一篇<ArrowRight size={14} aria-hidden /></span>{newer.label}
      </Link>}
    </nav>
  );
}

function ReadingPage({ code }: { code?: string }) {
  const { notify } = useToast();
  const [content, setContent] = useState<NoteFeed | "missing" | "failed" | null>(null);
  const [adjacent, setAdjacent] = useState<Neighbours | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let generation = 0;
    async function load() {
      const current = ++generation;
      try {
        const data = code ? { latest: await notesApi.published(code), earlier: [] } : await notesApi.feed();
        if (generation !== current) return;
        setContent(data);
        // A slow or unavailable archive must never block reading the requested article.
        if (code) {
          const links = await notesApi.feed().then((feed) => neighbours(feed, code), () => null);
          if (generation === current) setAdjacent(links);
        }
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
  const pageTitle = code && note?.title ? `${note.title} · Noel` : "小记 · Noel";
  const yearGroups = content && typeof content === "object" ? groupEarlierByYear(content.earlier) : [];
  const commentsSlot = code ? <Suspense fallback={null}><Comments code={code} /></Suspense> : null;

  async function copyPermalink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      notify("已复制文章链接");
    } catch {
      notify("复制失败，请手动复制地址栏链接", "error");
    }
  }

  return (
    <div className="journal-reading">
      <title>{pageTitle}</title>
      {code && (content === "missing" || content === "failed") &&
        <Link to="/" className="note-link note-back"><ArrowLeft size={16} aria-hidden />返回小记列表</Link>}
      {content === null ? (
        <ArticleSkeleton />
      ) : content === "failed" ? (
        <section className="note-message" role="alert">
          <h1 className="site-title">小记加载失败</h1>
          <button className="site-btn-secondary mt-4" onClick={() => { setContent(null); setAttempt(attempt + 1); }}>重新加载</button>
        </section>
      ) : content === "missing" ? (
        <section className="note-message">
          <h1 className="site-title">找不到这篇小记</h1>
          <p>链接有误，或这篇小记已撤回。</p>
        </section>
      ) : !note ? (
        <section className="note-message">
          <h1 className="site-title">小记</h1>
          <p>还没有公开的小记。</p>
          <div className="after-article-links">
            <Link className="note-link" to="/submit">向小记投稿</Link>
            <Link className="note-link" to="/guestbook">去留言板</Link>
          </div>
        </section>
      ) : (
        <>
          <NoteArticle code={note.code} title={note.title} author={note.author} body={note.body} document={note.document}
            publishedAt={note.publishedAt} permalink={code ? undefined : `/notes/${note.code}`} truncated={content.truncated} />
          {code && adjacent && <NotePager {...adjacent} />}
          {code ? (
            <div className="after-article">
              <div className="after-article-links">
                <Link to="/" className="note-link note-back"><ArrowLeft size={16} aria-hidden />返回小记列表</Link>
                <div className="flex flex-wrap items-center gap-4">
                  <button type="button" className="note-link" onClick={() => void copyPermalink()}>
                    <Link2 size={16} aria-hidden />复制链接
                  </button>
                  <Link to="/submit" className="note-link">向小记投稿</Link>
                </div>
              </div>
              {commentsSlot}
            </div>
          ) : content.earlier.length === 0 && (
            <div className="after-article">
              <div className="after-article-links">
                <Link to="/submit" className="note-link">向小记投稿</Link>
                <a href="/rss.xml" className="note-rss-link"><Rss size={14} aria-hidden />RSS</a>
              </div>
            </div>
          )}
          {content.earlier.length > 0 && <section className="note-archive" aria-labelledby="earlier-notes">
            <div className="note-archive-heading">
              <h2 id="earlier-notes">更早的小记</h2>
              <Link to="/submit" className="note-link text-sm">向小记投稿</Link>
            </div>
            {yearGroups.map((group) => (
              <div key={group.year}>
                {yearGroups.length > 1 && <h3 className="note-archive-year">{group.year}</h3>}
                <ul>
                  {group.items.map((item) => (
                    <li key={item.code}>
                      <Link className="note-archive-entry" to={`/notes/${item.code}`}>
                        <span className="note-archive-label">{item.label}</span>
                        <span className="note-archive-leader" aria-hidden="true" />
                        <span className="note-archive-meta">
                          {item.author && <span className="note-byline">投稿 · <bdi>{item.author}</bdi></span>}
                          <NoteDate value={item.publishedAt} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="note-archive-footer">
              <a href="/rss.xml" className="note-rss-link"><Rss size={14} aria-hidden />RSS 订阅</a>
            </div>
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
