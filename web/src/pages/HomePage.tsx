import { Link } from "react-router";
import { ArrowRight, ArrowUpRight, CalendarClock, ChartGantt, Dices } from "lucide-react";
import { SHOWCASE_PROJECTS } from "../data/projects";
import { TOOL_REGISTRY } from "../tools/registry";

const TOOL_ICONS = {
  draw: Dices,
  schedule: CalendarClock,
  gantt: ChartGantt,
};

export function HomePage() {
  return (
    <div className="space-y-7 pt-0 sm:space-y-9 sm:pt-2">
      <h1 className="sr-only">noel-psc</h1>

      <section aria-labelledby="tools-heading" className="space-y-3">
        <h2
          id="tools-heading"
          className="text-xs font-semibold tracking-wide text-[var(--ink-muted)]"
        >
          工具
        </h2>

        <div className="grid gap-3 sm:grid-cols-3">
          {TOOL_REGISTRY.map((tool) => {
            const Icon = TOOL_ICONS[tool.id];
            return (
              <Link
                key={tool.id}
                to={tool.path}
                className="group spring-ease flex items-center justify-between gap-4 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-low)] p-4 transition-colors hover:bg-[var(--surface-hover)] sm:p-5"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Icon
                      className="h-4 w-4 shrink-0 text-[var(--primary)]"
                      aria-hidden="true"
                    />
                    <span className="text-base font-semibold text-[var(--ink)]">
                      {tool.name}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--ink-muted)]">
                    {tool.tagline}
                  </p>
                </div>

                <ArrowRight
                  className="spring-ease h-4 w-4 shrink-0 text-[var(--ink-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--ink)]"
                  aria-hidden="true"
                />
              </Link>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="projects-heading" className="space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <h2
            id="projects-heading"
            className="text-xs font-semibold tracking-wide text-[var(--ink-muted)]"
          >
            项目
          </h2>

          <a
            href="https://github.com/noel-psc"
            target="_blank"
            rel="noreferrer"
            className="group spring-ease inline-flex items-center gap-1.5 font-mono text-xs text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)]"
          >
            <span>github.com/noel-psc</span>
            <ArrowUpRight
              className="spring-ease h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              aria-hidden="true"
            />
          </a>
        </div>

        <ol className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
          {SHOWCASE_PROJECTS.map((project) => (
            <li key={project.id}>
              <a
                href={project.url}
                target="_blank"
                rel="noreferrer"
                className="group spring-ease -mx-3 flex items-start justify-between gap-4 rounded-xl px-3 py-3 transition-colors hover:bg-[var(--surface-low)] sm:py-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <h3 className="text-[15px] font-semibold text-[var(--ink)] transition-colors group-hover:text-[var(--primary)]">
                      {project.name}
                    </h3>
                    <span className="font-mono text-xs text-[var(--ink-muted)]">
                      {project.stack.join(" · ")}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed text-[var(--ink-muted)]">
                    {project.summary}
                  </p>
                </div>

                <ArrowUpRight
                  className="spring-ease mt-1 h-4 w-4 shrink-0 text-[var(--ink-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--ink)]"
                  aria-hidden="true"
                />
              </a>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
