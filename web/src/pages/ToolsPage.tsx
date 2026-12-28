import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { useWorkspace } from "../access/WorkspaceSession";
import { ToolboxArt } from "../tools/ToolboxArt";
import { TOOL_REGISTRY } from "../tools/registry";

export function ToolsPage() {
  const { status, concealed, error } = useWorkspace();
  const owner = status?.unlocked && !concealed && !error;
  return (
    <div className="tools-page">
      <title>工具箱 · Noel</title>
      <h1 className="site-title">工具箱</h1>
      <div className="tools-catalogue">
        <ToolboxArt />
        <ul className="tools-index">
          {TOOL_REGISTRY.filter((tool) => !tool.ownerOnly || owner).map(({ id, name, tagline, path }) => (
            <li key={id}>
              <Link to={path} className="tool-entry" data-tool={id}
                aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}>
                <h2 id={`${id}-title`}>{name}</h2>
                <p id={`${id}-description`}>{tagline}</p>
                <ArrowRight size={23} strokeWidth={1.6} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
