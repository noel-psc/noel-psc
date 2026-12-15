import { Link } from "react-router";
import { ArrowUpRight, CalendarClock, Dices, ExternalLink } from "lucide-react";
import { SHOWCASE_PROJECTS } from "../data/projects";
import { TOOL_REGISTRY } from "../tools/registry";

const TOOL_ICONS = {
  draw: Dices,
  schedule: CalendarClock,
};

export function HomePage() {
  return (
    <div className="space-y-10">
      <section className="grid gap-5 lg:grid-cols-12">
        <div
          className="flex flex-col justify-between gap-6 rounded-[24px] p-6 sm:p-8 lg:col-span-7"
          style={{
            backgroundColor: "var(--surface-low)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div className="space-y-4">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl" style={{ color: "var(--ink)" }}>
              Noel
            </h1>

            <div className="max-w-[60ch] space-y-2 text-[15px] leading-relaxed sm:text-base" style={{ color: "var(--ink-muted)" }}>
              <p>
                上海工程技术大学在读。平时在 Linux 下写 Go 和 TypeScript，偶尔改改内核驱动和单片机。
              </p>
              <p>
                这里放了我做过的一些项目，还有几个给团队和朋友顺手用的联机小工具。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <a
              href="https://github.com/noel-psc"
              target="_blank"
              rel="noreferrer"
              className="spring-ease inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-90"
              style={{
                backgroundColor: "var(--primary)",
                color: "var(--primary-ink)",
              }}
            >
              <span>GitHub</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>

            <a
              href="https://camp.noel-psc.cn"
              target="_blank"
              rel="noreferrer"
              className="spring-ease inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition-colors"
              style={{
                backgroundColor: "var(--surface-high)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink)",
              }}
            >
              <span>创想空间</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-5 lg:grid-cols-1">
          {TOOL_REGISTRY.map((tool) => {
            const Icon = TOOL_ICONS[tool.id];
            return (
              <Link
                key={tool.id}
                to={tool.path}
                className="spring-ease group flex flex-col justify-between gap-4 rounded-[22px] border p-5 transition-colors"
                style={{
                  backgroundColor: "var(--surface-low)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-flex h-8 w-8 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: "var(--primary-soft)",
                          color: "var(--primary)",
                        }}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <h2 className="text-lg font-semibold" style={{ color: "var(--ink)" }}>
                        {tool.name}
                      </h2>
                    </div>
                    <p className="text-sm" style={{ color: "var(--ink-muted)" }}>
                      {tool.tagline}
                    </p>
                  </div>

                  <span
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors"
                    style={{
                      backgroundColor: "var(--surface-high)",
                      color: "var(--primary)",
                    }}
                  >
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {tool.highlights.map((item) => (
                    <span
                      key={item}
                      className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                      style={{
                        backgroundColor: "var(--surface-high)",
                        color: "var(--ink-muted)",
                      }}
                    >
                      {item}
                    </span>
                  ))}
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      <div className="celestial-rule" aria-hidden="true">
        <span className="text-sm leading-none">✦</span>
      </div>

      <section aria-labelledby="projects-heading" className="space-y-5">
        <h2 id="projects-heading" className="text-xl font-semibold tracking-tight" style={{ color: "var(--ink)" }}>
          做过的一些东西
        </h2>

        <div className="grid gap-4 md:grid-cols-2">
          {SHOWCASE_PROJECTS.map((project) => (
            <article
              key={project.id}
              className="flex flex-col justify-between gap-4 rounded-[20px] border p-5 sm:p-6"
              style={{
                backgroundColor: "var(--surface-low)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base font-semibold sm:text-lg" style={{ color: "var(--ink)" }}>
                    {project.name}
                  </h3>
                  <span
                    className="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium"
                    style={{
                      backgroundColor: "var(--primary-soft)",
                      color: "var(--primary)",
                    }}
                  >
                    {project.category}
                  </span>
                </div>

                <p className="text-sm leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                  {project.summary}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {project.stack.map((tech) => (
                    <span
                      key={tech}
                      className="rounded-lg px-2 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: "var(--surface-high)",
                        color: "var(--ink-muted)",
                      }}
                    >
                      {tech}
                    </span>
                  ))}
                </div>

                <a
                  href={project.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold transition-opacity hover:opacity-80"
                  style={{ color: "var(--primary)" }}
                >
                  <span>{project.urlLabel}</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
