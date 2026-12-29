import { useState } from "react";
import { ChevronRight, Upload } from "lucide-react";
import { Link } from "react-router";
import { WorkspaceData } from "../../access/WorkspaceData";
import { surveyApi, type SurveySummary } from "./api";
import { CopySurvey, DeleteSurvey } from "./SurveyActions";
import { SurveyImport } from "./SurveyImport";
import { CopyInstructions } from "./SurveyInstructions";

const edited = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

interface LibraryProps {
  initial: SurveySummary[];
  checkAccess: (cause: unknown) => boolean;
  refresh: () => void;
}

function SurveyLibrary({ initial, checkAccess, refresh }: LibraryProps) {
  const [items, setItems] = useState(initial);
  const [action, setAction] = useState<{ kind: "copy" | "delete"; item: SurveySummary }>();
  const close = () => setAction(undefined);
  if (!items.length) return <p className="text-[var(--ink-muted)]">还没有问卷。可以直接粘贴 Markdown 或 JSON 文稿，也可以选择文件导入。</p>;
  return <div className="survey-library">
    <div className="workspace-columns workspace-heading" aria-hidden="true">
      <span>问卷标题</span><span>收集状态</span><span>已回收</span><span>最近编辑</span>
    </div>
    <ul className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
      {items.map(item => {
        const title = item.title.trim() || "未命名问卷";
        return <li key={item.code} className="survey-library-row">
          <Link className="workspace-columns workspace-project group" to={`/tools/survey/${item.code}`}>
            <span className="w-full text-base font-semibold text-[var(--ink)] [overflow-wrap:anywhere] group-hover:text-[var(--primary)]">
              {title}
            </span>
            <span>{item.collecting ? "收集中" : "未在收集"}</span>
            <span>{item.total} 份</span>
            <time dateTime={item.updatedAt}>{edited.format(new Date(item.updatedAt))}</time>
            <ChevronRight className="size-4" aria-hidden />
          </Link>
          <button type="button" aria-label={`复制《${title}》`} aria-haspopup="dialog" onClick={() => setAction({ kind: "copy", item })}>复制</button>
          <button type="button" className="survey-library-delete" aria-label={`删除《${title}》`} aria-haspopup="dialog"
            onClick={() => setAction({ kind: "delete", item })}>删除</button>
        </li>;
      })}
    </ul>
    {action?.kind === "copy" && <CopySurvey survey={action.item} close={close} checkAccess={checkAccess} refresh={refresh}/>}
    {action?.kind === "delete" && <DeleteSurvey survey={action.item} title={action.item.title.trim() || "未命名问卷"}
      close={close} checkAccess={checkAccess} refresh={refresh} onDeleted={() => {
        setItems(current => current.filter(item => item.code !== action.item.code));
        close();
      }}/>}
  </div>;
}

export default function SurveyListPage() {
  const [importing, setImporting] = useState(false);
  const [version, setVersion] = useState(0);
  return (
    <section className="space-y-7 pt-3">
      <title>问卷 · Noel</title>
      <header className="survey-library-head">
        <div className="survey-library-title">
          <h1 className="site-title">问卷</h1>
          <Link to="/tools/survey/new">空白创建</Link>
          <Link to="/tools/survey/example">示例问卷</Link>
        </div>
        <CopyInstructions />
        <button type="button" className="workspace-primary" aria-haspopup="dialog" onClick={() => setImporting(true)}>
          <Upload size={16} aria-hidden />导入问卷
        </button>
      </header>
      {importing && <SurveyImport close={() => setImporting(false)}/>}
      <WorkspaceData key={version} subject="问卷" read={surveyApi.list}>
        {(items, checkAccess) => <SurveyLibrary initial={items} checkAccess={checkAccess} refresh={() => setVersion(value => value + 1)}/>}
      </WorkspaceData>
    </section>
  );
}
