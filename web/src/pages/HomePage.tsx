import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { SHOWCASE_PROJECTS } from "../data/projects";
import { TOOL_REGISTRY } from "../tools/registry";

const FAVORITES = TOOL_REGISTRY.slice(0, 3);

export function HomePage() {
  return (
    <div className="space-y-7 sm:space-y-10">
      <header className="space-y-2 sm:pt-3">
        <h1 className="site-title">我是 Noel</h1>
        <div className="space-y-3 text-[15px] leading-7 text-[var(--ink-muted)] sm:text-base sm:leading-7">
          <p>
            我用好几种编程语言，<span className="inline-block">断断续续写着同一本日记。</span>
            <br />
            有一页记着宿舍的电费。再翻一页，
            <span className="inline-block">笔记本里的两只风扇还在嗡嗡地过夏天。</span>
          </p>
          <p>
            还有一页，写着“改天一起吃饭”。
            <br />
            把几个人的日历叠起来，举到窗前。
            <span className="inline-block">透亮的那一小格，就是“改天”。</span>
          </p>
          <figure className="flex flex-wrap items-baseline gap-x-3">
            <blockquote className="text-[var(--ink)]">晚来天欲雪，能饮一杯无？</blockquote>
            <figcaption className="text-sm">白居易《问刘十九》</figcaption>
          </figure>
        </div>
      </header>

      <section aria-labelledby="tools-heading" className="space-y-3">
        <h2 className="text-lg font-semibold" id="tools-heading">常用工具</h2>
        <ul className="grid grid-cols-3 gap-1 rounded-[20px] bg-[var(--surface-low)] p-1.5">
          {FAVORITES.map(({ id, path, name, icon: Icon }) => (
            <li key={id}>
              <Link
                to={path}
                className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-[14px] py-3 text-sm font-medium transition-colors hover:bg-[var(--surface-high)] sm:flex-row sm:gap-2 sm:text-base"
              >
                <Icon className="size-5 text-[var(--primary)]" aria-hidden="true" />
                {name}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="projects-heading">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 id="projects-heading" className="text-lg font-semibold">公开项目</h2>
          <a
            href="https://github.com/noel-psc"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[var(--primary)] hover:underline"
          >
            GitHub <ArrowUpRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
          {SHOWCASE_PROJECTS.map((project) => (
            <li key={project.id}>
              <a
                href={project.url}
                target="_blank"
                rel="noreferrer"
                className="group -mx-2 flex items-start justify-between gap-2 rounded-xl px-2 py-4 transition-colors hover:bg-[var(--surface-low)] sm:-mx-3 sm:px-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h3 className="font-semibold [overflow-wrap:anywhere] group-hover:text-[var(--primary)]">
                      {project.name}
                    </h3>
                    <span className="font-mono text-xs text-[var(--ink-muted)]">
                      {project.stack.join(" · ")}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed text-[var(--ink-muted)]">{project.summary}</p>
                </div>
                <ArrowUpRight
                  className="mt-1 size-4 shrink-0 text-[var(--ink-muted)] group-hover:text-[var(--primary)]"
                  aria-hidden="true"
                />
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
