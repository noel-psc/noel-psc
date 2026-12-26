import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { TOOL_REGISTRY } from "../tools/registry";

export function ToolsPage() {
  return (
    <div className="space-y-7 sm:space-y-10 sm:pt-3">
      <h1 className="site-title">工具箱</h1>
      <section aria-labelledby="collaboration-heading" className="space-y-3">
        <h2 className="text-lg font-semibold" id="collaboration-heading">团队协作</h2>
        <ul className="divide-y divide-[var(--border-subtle)] rounded-[20px] bg-[var(--surface-low)]">
          {TOOL_REGISTRY.map(({ id, name, icon: Icon, tagline, path }) => (
            <li key={id}>
              <Link
                to={path}
                className="group flex items-center gap-3 rounded-[20px] px-4 py-5 transition-colors hover:bg-[var(--surface-high)] sm:gap-5 sm:p-6"
              >
                <Icon className="size-6 shrink-0 text-[var(--primary)]" aria-hidden="true" />
                <div className="flex-1 space-y-1">
                  <h3 className="font-semibold group-hover:text-[var(--primary)]">{name}</h3>
                  <p className="text-sm leading-relaxed text-[var(--ink-muted)]">{tagline}</p>
                </div>
                <ChevronRight className="size-4 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
