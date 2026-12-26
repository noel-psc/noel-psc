import { ArrowUpRight } from "lucide-react";
import { SHOWCASE_PROJECTS } from "../data/projects";

export function WorksPage() {
  return (
    <section className="sm:pt-3" aria-labelledby="works-title">
      <header className="mb-6 flex items-center justify-between gap-3">
        <h1 id="works-title" className="site-title">作品</h1>
        <a href="https://github.com/noel-psc" target="_blank" rel="noreferrer"
          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[var(--primary)] hover:underline">
          GitHub <ArrowUpRight className="size-4" aria-hidden="true" />
        </a>
      </header>
      <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
        {SHOWCASE_PROJECTS.map((project) => (
          <li key={project.id}>
            <a href={project.url} target="_blank" rel="noreferrer"
              className="group -mx-2 flex items-baseline justify-between gap-3 rounded-xl px-2 py-6 hover:bg-[var(--surface-low)] sm:-mx-3 sm:px-3">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <h2 className="text-lg font-semibold wrap-anywhere group-hover:text-[var(--primary)]">
                    {project.name}
                  </h2>
                  <span className="text-sm text-[var(--ink-muted)]">{project.stack.join(" · ")}</span>
                </div>
                <p className="text-[15px] leading-relaxed text-[var(--ink-muted)]">{project.summary}</p>
              </div>
              <ArrowUpRight className="size-4 shrink-0 text-[var(--ink-muted)] group-hover:text-[var(--primary)]" aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
