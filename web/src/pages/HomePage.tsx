import { Link } from "react-router";
import { ArrowUpRight, CalendarClock, Dices } from "lucide-react";
import { SHOWCASE_PROJECTS } from "../data/projects";
import { TOOL_REGISTRY } from "../tools/registry";

const TOOL_ICONS = {
  draw: Dices,
  schedule: CalendarClock,
};

export function HomePage() {
  return (
    <div className="mx-auto max-w-[720px] space-y-10 pt-2 sm:pt-6">
      <header className="flex flex-wrap items-baseline justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--ink)] sm:text-4xl">
          Noel
        </h1>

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
      </header>

      <section aria-labelledby="tools-heading" className="space-y-3">
        <h2
          id="tools-heading"
          className="font-mono text-xs font-medium tracking-wider text-[var(--ink-muted)]"
        >
          工具
        </h2>

        <div className="grid gap-3 sm:grid-cols-2">
          {TOOL_REGISTRY.map((tool) => {
            const Icon = TOOL_ICONS[tool.id];
            return (
              <Link
                key={tool.id}
                to={tool.path}
                className="group spring-ease flex items-center justify-between gap-4 rounded-[20px] border border-[var(--border-subtle)] bg-[var(--surface-low)] p-4 transition-colors hover:bg-[var(--surface-hover)] sm:p-5"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--primary-soft)] text-[var(--primary)]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="text-base font-semibold text-[var(--ink)]">
                      {tool.name}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--ink-muted)]">
                    {tool.tagline}
                  </p>
                </div>

                <ArrowUpRight
                  className="spring-ease h-4 w-4 shrink-0 text-[var(--ink-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--ink)]"
                  aria-hidden="true"
                />
              </Link>
            );
          })}
        </div>
      </section>

      <div className="celestial-rule" aria-hidden="true">
        <span className="text-sm leading-none">✦</span>
      </div>

      <section aria-labelledby="projects-heading" className="space-y-3">
        <h2
          id="projects-heading"
          className="font-mono text-xs font-medium tracking-wider text-[var(--ink-muted)]"
        >
          项目
        </h2>

        <ol className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
          {SHOWCASE_PROJECTS.map((project) => (
            <li key={project.id}>
              <a
                href={project.url}
                target="_blank"
                rel="noreferrer"
                className="group spring-ease flex items-start justify-between gap-4 py-4 transition-colors"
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
