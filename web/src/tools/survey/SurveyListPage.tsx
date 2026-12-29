import { useState } from "react";
import { ChevronRight, Upload } from "lucide-react";
import { Link } from "react-router";
import { WorkspaceData } from "../../access/WorkspaceData";
import { surveyApi } from "./api";
import { SurveyImport } from "./SurveyImport";
import { CopyInstructions } from "./SurveyInstructions";

const edited = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

export default function SurveyListPage() {
  const [importing, setImporting] = useState(false);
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
      <WorkspaceData subject="问卷" read={surveyApi.list}>
        {(items) => items.length ? <div>
          <div className="workspace-columns workspace-heading" aria-hidden="true">
            <span>问卷标题</span><span>收集状态</span><span>已回收</span><span>最近编辑</span>
          </div>
          <ul className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
            {items.map(item => <li key={item.code}>
              <Link className="workspace-columns workspace-project group" to={`/tools/survey/${item.code}`}>
                <span className="w-full text-base font-semibold text-[var(--ink)] [overflow-wrap:anywhere] group-hover:text-[var(--primary)]">
                  {item.title.trim() || "未命名问卷"}
                </span>
                <span>{item.collecting ? "收集中" : "未在收集"}</span>
                <span>{item.total} 份</span>
                <time dateTime={item.updatedAt}>{edited.format(new Date(item.updatedAt))}</time>
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            </li>)}
          </ul>
        </div> : <p className="text-[var(--ink-muted)]">还没有问卷。可以直接粘贴 Markdown 或 JSON 文稿，也可以选择文件导入。</p>}
      </WorkspaceData>
    </section>
  );
}
