import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { BriefcaseBusiness } from "lucide-react";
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
        <svg viewBox="0 0 154 70" aria-hidden="true" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path strokeWidth="4.6" d="M5 48 C18 51 32 13 30 12 Q26 9 17 38 T12 57 Q16 54 30 15 C36 6 29 57 41 54 C45 53 46 40 52 28 C63 -1 73 7 70 12 C66 21 54 43 58 47 C60 50 69 39 72 35" />
          <path strokeWidth="5.2" d="M81 32 C75 26 62 50 71 50 C83 50 89 29 81 30 C73 32 89 49 103 35 C113 22 93 27 91 43 C90 58 119 41 129 24 C144 -2 130 3 124 15 C118 24 106 51 118 49 Q127 49 142 33" />
          <path strokeWidth="2.1" d="M24 64 Q78 51 145 53 Q158 54 136 56" />
        </svg>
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
