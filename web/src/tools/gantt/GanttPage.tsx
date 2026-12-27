import { useParams } from "react-router";
import { GanttLibrary } from "./GanttLibrary";
import { LocalBoard } from "./LocalBoard";
import { OnlineBoard } from "./OnlineBoard";
import "./gantt.css";

export default function GanttPage() {
  const { code, id } = useParams();
  if (code) return <OnlineBoard code={code} />;
  if (id) return <LocalBoard id={id} />;
  return <GanttLibrary />;
}
