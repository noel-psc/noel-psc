import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Link2, Rss } from "lucide-react";
import { Link, useParams } from "react-router";
import { ApiError, notesApi, type NoteFeed, type PublishedNote } from "../lib/api";
import { ArticleSkeleton } from "../components/Skeleton";
import { useToast } from "../components/ToastContext";
import { NoteArticle, NoteDate } from "../notes/NoteArticle";
import type { ReaderMessages } from "../messages/ReaderMessages";

type ArchiveEntry = NoteFeed["archive"][number];

const thread = import.meta.glob<typeof ReaderMessages>("../messages/ReaderMessages.tsx", { import: "ReaderMessages" });
const Comments = lazy(async () => ({ default: await thread["../messages/ReaderMessages.tsx"]() }));

const yearFormatter = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric" });

function groupArchiveByYear(items: ArchiveEntry[]) {
  const groups: Array<{ year: string; items: ArchiveEntry[] }> = [];
  for (const item of items) {
    const year = yearFormatter.format(new Date(item.publishedAt));
    const last = groups.at(-1);
    if (last && last.year === year) last.items.push(item);
    else groups.push({ year, items: [item] });
  }
  return groups;
}

type ReadingResult = NoteFeed | PublishedNote | "missing" | "failed" | null;

function initialReading(code?: string): ReadingResult {
  // This data block lives inside #root. React replaces it on the first commit;
  // a later visit (including Back) must never reuse the previous publication.
  const source = document.getElementById("public-reading")?.textContent;
  if (!source) return null;
  // History can recreate the document from cached HTML without revalidating
  // its ETag. A publication may have been withdrawn in the meantime.
  const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type === "back_forward") return null;
  const initial: NoteFeed | PublishedNote | null = JSON.parse(source);
  if (!initial) return "missing";
  if ("code" in initial) return initial.code === code ? initial : null;
  return code ? null : initial;
}

function opening(text: string, count: number) {
  let end = 0;
  for (const character of text) {
    if (count-- === 0) break;
    end += character.length;
  }
  return text.slice(0, end);
}

function NotePager({ older, newer }: Pick<PublishedNote, "older" | "newer">) {
  if (!older && !newer) return null;
  return (
    <nav className="note-pager" aria-label="相邻小记">
      {older && <Link to={`/notes/${older.code}`} rel="prev">
        <small>上一篇</small>
        <span><ArrowLeft size={18} aria-hidden /><bdi>{older.label}</bdi></span>
      </Link>}
      {newer && <Link to={`/notes/${newer.code}`} rel="next">
        <small>下一篇</small>
        <span><bdi>{newer.label}</bdi><ArrowRight size={18} aria-hidden /></span>
      </Link>}
    </nav>
  );
}

function ReadingPage({ code }: { code?: string }) {
  const { notify } = useToast();
  const [content, setContent] = useState(() => initialReading(code));
  const [attempt, setAttempt] = useState(content === null ? 1 : 0);

  useEffect(() => {
    let generation = 0;
    async function load() {
      const current = ++generation;
      try {
        const data = code ? await notesApi.published(code) : await notesApi.feed();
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
    if (attempt > 0) void load();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", restore);
    return () => {
      generation++;
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", restore);
    };
  }, [code, attempt]);

  const result = typeof content === "object" ? content : null;
  const article = result && "code" in result ? result : null;
  const feed = result && "archive" in result ? result : null;
  const note = article ?? feed?.featured;
  const yearGroups = feed ? groupArchiveByYear(feed.archive) : [];
  const title = article?.title || (article && opening(article.body.trim(), 40)) || "小记";
  const description = article ? opening(article.body, 140).trim().replace(/\s+/g, " ") : "Noel 的随笔、作品和日常工具。";
  const canonical = `https://noel-psc.cn/${article ? `notes/${article.code}` : ""}`;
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
    <div className="journal-reading" data-initial={attempt === 0 || undefined}>
      <title>{`${content === "missing" ? "找不到这篇小记" : title} · Noel`}</title>
      {content === "missing" && <meta name="robots" content="noindex" />}
      {result && <>
        <link rel="canonical" href={canonical} />
        <meta name="description" content={description} />
        <meta property="og:site_name" content="Noel" />
        <meta property="og:title" content={article ? title : "小记 · Noel"} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content={article ? "article" : "website"} />
        <meta property="og:url" content={canonical} />
        <meta property="og:image" content="https://noel-psc.cn/noel-card.png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:image:alt" content="Noel 的签名与黑胶唱片" />
        <meta name="twitter:card" content="summary_large_image" />
      </>}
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
      ) : !note && yearGroups.length === 0 ? (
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
          {note && <NoteArticle code={note.code} title={note.title} font={note.font} author={note.author} body={note.body} document={note.document}
            publishedAt={note.publishedAt} permalink={code ? undefined : `/notes/${note.code}`} truncated={feed?.truncated} />}
          {article ? (
            <footer className="after-article">
              <div className="after-article-links article-utilities">
                <Link to="/" className="note-link"><ArrowLeft size={16} aria-hidden />返回小记</Link>
                <button type="button" className="note-link" onClick={() => void copyPermalink()}>
                  <Link2 size={16} aria-hidden />复制链接
                </button>
              </div>
              <NotePager older={article.older} newer={article.newer} />
              {commentsSlot}
            </footer>
          ) : yearGroups.length === 0 && (
            <div className="after-article">
              <div className="after-article-links">
                <Link to="/submit" className="note-link">向小记投稿</Link>
                <a href="/rss.xml" className="note-rss-link"><Rss size={14} aria-hidden />RSS</a>
              </div>
            </div>
          )}
          {yearGroups.length > 0 && <section className={note ? "note-archive" : "note-archive note-archive-standalone"} aria-labelledby="note-index">
            <div className="note-archive-heading">
              {note ? <h2 id="note-index">其他小记</h2> : <h1 id="note-index" className="site-title">小记</h1>}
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
