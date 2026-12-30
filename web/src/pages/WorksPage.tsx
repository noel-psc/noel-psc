import { ArrowUpRight } from "lucide-react";
import { DeskSketch } from "../components/DeskSketch";
import { SHOWCASE_PROJECTS, type ShowcaseProject } from "../data/projects";

function WorkRow({ project }: { project: ShowcaseProject }) {
  const details = (
    <>
      <span className="work-row-category">{project.category}</span>
      <div className="work-row-main">
        <header className="work-row-heading">
          <h2 className="work-row-title">{project.name}</h2>
          {!project.url && <span className="work-row-visibility">私有仓库</span>}
        </header>
        <p className="work-row-summary">{project.summary}</p>
        <div className="work-row-stack">
          {project.stack.map((tech) => (
            <span key={tech} className="work-stack-chip">{tech}</span>
          ))}
        </div>
      </div>
    </>
  );

  if (!project.url) return <div className="work-row">{details}</div>;
  return (
    <a href={project.url} target="_blank" rel="noreferrer" className="work-row">
      {details}
      <span className="work-row-arrow" aria-hidden="true">
        <ArrowUpRight size={17} />
      </span>
    </a>
  );
}

export function WorksPage() {
  return (
    <section className="works-page" aria-labelledby="works-title">
      <title>作品 · Noel</title>
      <header className="works-header">
        <h1 id="works-title" className="site-title">作品<DeskSketch kind="board" /></h1>
        <a href="https://github.com/noel-psc" target="_blank" rel="noreferrer" className="works-github">
          GitHub <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </header>
      <ul className="works-list">
        {SHOWCASE_PROJECTS.map((project) => (
          <li key={project.name}>
            <WorkRow project={project} />
          </li>
        ))}
      </ul>
    </section>
  );
}
