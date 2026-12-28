import { ChevronRight, Plus, Upload } from "lucide-react";
import { Link } from "react-router";
import { WorkspaceData } from "../../access/WorkspaceData";
import { surveyApi } from "./api";
import "./survey-import.css";
import { useState } from "react";
import { SurveyImport } from "./SurveyImport";

const edited = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

export default function SurveyListPage() {
  const [importing, setImporting] = useState(false);
  return (
    <section className="space-y-7 pt-3">
      <title>问卷 · Noel</title>
      <header className="survey-library-head">
        <h1 className="site-title">问卷</h1>
        <Link aria-label="示例问卷" to="/tools/survey/example"><span>示例<span className="full-label">问卷</span></span></Link>
        <button type="button" className="site-control" aria-label="导入文件" aria-haspopup="dialog" onClick={() => setImporting(true)}>
          <Upload size={16} aria-hidden/><span>导入<span className="full-label">文件</span></span>
        </button>
        <Link className="workspace-primary" to="/tools/survey/new"><Plus size={17} aria-hidden />新建问卷</Link>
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
        </div> : <p className="text-[var(--ink-muted)]">还没有问卷。可以从空白稿开始，也可以导入已有文稿。</p>}
      </WorkspaceData>
    </section>
  );
}
