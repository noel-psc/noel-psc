import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { TOOL_REGISTRY } from "../tools/registry";

export function ToolsPage() {
  return (
    <div className="tools-page">
      <title>工具箱 · Noel</title>
      <header className="tools-header">
        <h1 className="site-title">工具箱</h1>
        <p className="tools-subtitle">打开即用，免登录协作</p>
      </header>
      <section aria-labelledby="collaboration-heading">
        <h2 className="tools-section-label" id="collaboration-heading">团队协作</h2>
        <div className="tools-index">
          {TOOL_REGISTRY.map(({ id, name, icon: Icon, tagline, path, highlights }, index) => (
            <Link key={id} to={path} className="tool-entry">
              <div className="tool-entry-top">
                <span className="tool-entry-icon" aria-hidden="true">
                  <Icon size={24} strokeWidth={1.75} />
                </span>
                <span className="tool-entry-index" aria-hidden="true">
                  0{index + 1}
                </span>
              </div>
              <div className="tool-entry-body">
                <h3 className="tool-entry-title">
                  <span>{name}</span>
                  <ArrowUpRight size={18} className="tool-entry-arrow" aria-hidden="true" />
                </h3>
                <p className="tool-entry-desc">{tagline}</p>
              </div>
              <p className="tool-entry-meta">{highlights.join(" · ")}</p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
