import type { ReactNode } from "react";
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
  return (
    <header className="journal-header">
      <Link to="/" className="noel-wordmark" aria-label="Noel">
        <NoelSignature />
      </Link>
      <nav aria-label="主导航">
        {sections.map(([to, name]) => (
          <Link key={to} to={to} aria-current={active === to ? "page" : undefined}>{name}</Link>
        ))}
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
    </header>
  );
}
