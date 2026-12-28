import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { BriefcaseBusiness } from "lucide-react";
import { NoelSignature } from "./NoelSignature";
import "../styles/journal.css";

const sections = [
  ["/", "小记"],
  ["/works", "作品"],
  ["/tools", "工具箱"],
  ["/guestbook", "留言板"],
];

export function JournalHeader({ active, children }: { active: string; children: ReactNode }) {
  const navRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const indicator = indicatorRef.current;
    if (!nav || !indicator) return;

    const place = () => {
      const current = nav.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!current) {
        indicator.style.opacity = "0";
        return;
      }
      indicator.style.opacity = "1";
      indicator.style.width = `${current.offsetWidth}px`;
      indicator.style.transform = `translateX(${current.offsetLeft}px)`;
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(nav);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) place();
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [active]);

  return (
    <header className="journal-header">
      <Link to="/" className="noel-wordmark" aria-label="Noel">
        <NoelSignature />
      </Link>
      <div className="journal-bar">
        <nav ref={navRef} aria-label="主导航">
          {sections.map(([to, name]) => (
            <Link key={to} to={to} aria-current={active === to ? "page" : undefined}>{name}</Link>
          ))}
          <span ref={indicatorRef} className="journal-nav-indicator" aria-hidden="true" />
        </nav>
        <div className="journal-utils">
          {children}
          <Link
            to="/workspace"
            title="工作台"
            aria-label="工作台"
            aria-current={active === "/workspace" ? "page" : undefined}
          >
            <BriefcaseBusiness size={19} aria-hidden />
          </Link>
        </div>
      </div>
    </header>
  );
}
