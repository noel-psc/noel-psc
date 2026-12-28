import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { MarginOrnament } from "./MarginOrnament";
import "./guide.css";

export interface NoteHeading {
  id: string;
  text: string;
  parent?: string;
}

interface GuideProps {
  code: string;
  metadata: ReactNode;
  headings: NoteHeading[];
}

/** One scroll sample drives the record, line art and current chapter together.
 * Heading offsets are stable between reflows, even when the article has many sections. */
function useReadingPosition(headings: NoteHeading[]) {
  const guide = useRef<HTMLElement>(null);
  const [active, setActive] = useState(-1);

  useLayoutEffect(() => {
    const margin = guide.current!;
    const article = margin.closest("article")!;
    const prose = article.querySelector<HTMLElement>(".note-text")!;
    const targets = headings.map(({ id }) => document.getElementById(id)!);
    let offsets: number[] = [];
    let finish = 0;
    let previous: number | undefined;
    let lastFraction = -1;
    let frame = 0;

    function paint() {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      const fraction = finish > 0 ? Math.min(1, y / finish) : 0;
      if (fraction !== lastFraction) {
        margin.style.setProperty("--read", String(fraction));
        lastFraction = fraction;
      }
      if (offsets.length < 2) return;

      // The reading line sits just below an anchor's scroll margin. Near the end
      // the last headings cannot always reach it, so include the visible tail.
      const atBottom = y > 0 && y + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const line = y + Math.max(64, window.innerHeight * 0.18);
      let low = -1;
      let high = offsets.length;
      while (low + 1 < high) {
        const mid = (low + high) >>> 1;
        if (offsets[mid] <= line) low = mid;
        else high = mid;
      }
      if (atBottom) {
        // Several short closing sections can share a single scroll position.
        const target = targets.findIndex((node) => node.matches(":target"));
        low = target >= 0 && offsets[target] >= y ? target : offsets.length - 1;
      }
      if (low !== previous) {
        previous = low;
        setActive(low);
      }
    }
    function requestPaint() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    function measure() {
      const y = window.scrollY;
      offsets = targets.map((node) => node.getBoundingClientRect().top + y);
      // The archive, adjacent articles and comments do not count towards reading time.
      finish = prose.getBoundingClientRect().bottom + y - window.innerHeight;
      requestPaint();
    }

    const observer = new ResizeObserver(measure);
    observer.observe(article);
    observer.observe(prose);
    window.addEventListener("scroll", requestPaint, { passive: true });
    window.addEventListener("hashchange", requestPaint);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", requestPaint);
      window.removeEventListener("hashchange", requestPaint);
      window.removeEventListener("resize", measure);
    };
  }, [headings]);

  return { guide, active };
}

export function ReadingGuide({ code, metadata, headings }: GuideProps) {
  const { guide, active } = useReadingPosition(headings);
  const current = headings[active];
  const chapter = current?.parent ?? current?.id;
  const [open, setOpen] = useState(() => !!document.querySelector(".reading-toc details[open]"));
  const contents = useRef<HTMLDivElement>(null);
  const listId = useId();

  // Browsers may process an incoming fragment before the asynchronous article exists.
  useEffect(() => {
    if (!window.location.hash) return;
    const target = document.getElementById(window.location.hash.slice(1));
    if (target?.matches(".reading-spread .note-text :is(h2, h3)")) target.scrollIntoView();
  }, []);

  useLayoutEffect(() => {
    const list = contents.current;
    const selected = list?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!list || !selected || list.scrollHeight <= list.clientHeight) return;
    const { top, bottom } = selected.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (top < bounds.top) list.scrollTop += top - bounds.top;
    else if (bottom > bounds.bottom) list.scrollTop += bottom - bounds.bottom;
  }, [current, open]);

  return (
    <aside className="reading-guide" aria-label="文章导览" ref={guide}>
      <div className="reading-imprint">
        <div className="mini-record" aria-hidden="true"><span /></div>
        {metadata}
      </div>
      {headings.length >= 2 && (
        <nav aria-label="本文目录" className="reading-toc">
          <button type="button" className="toc-toggle" aria-controls={listId} aria-expanded={open}
            onClick={() => setOpen(!open)}>
            本文目录 <ChevronDown size={16} aria-hidden />
          </button>
          <div className="toc-sections" ref={contents} id={listId}>
            {headings.map(({ id, text, parent }) => (!parent || parent === chapter) && (
              <a key={id} href={`#${id}`} className={parent ? "toc-subsection" : undefined}
                aria-current={id === current?.id ? "location" : undefined}
                onClick={() => setOpen(false)}>{text}</a>
            ))}
          </div>
        </nav>
      )}
      <MarginOrnament code={code} />
    </aside>
  );
}
