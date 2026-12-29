import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyCheckReport, type SurveyDefinition, type SurveySource } from "./api";
import { RevisionChecks } from "./SurveyChecks";
import { compareRevision } from "./revisionDiff";
import { SurveyRevisionDiff } from "./SurveyRevisionDiff";
import "./survey-revision.css";

export interface RevisionTarget {
  draft: SurveySource & { code: string };
  saving: boolean;
  apply: (base: SurveySource, candidate: SurveyDefinition) => Promise<void>;
  onUnauthorized: () => void;
}

type ReviewProps = RevisionTarget & {
  candidate: SurveyDefinition;
  onLatest: (latest: SurveySource) => void;
  back: () => void;
  children: ReactNode;
};
type Failure = { message: string; retry?: "reload" | "check" | "save" };

function failure(cause: unknown, retry: Failure["retry"], deny: () => void): Failure | undefined {
  if (cause instanceof ApiError) {
    if (cause.status === 401 || cause.status === 403) {
      deny();
      return;
    }
    if (cause.status === 404) return { message: "原卷已删除。可以返回修改，复制文稿后另行导入。" };
    if (cause.status === 409) return { message: "原卷已在别处更新。请先对照最新的草稿，再决定是否应用。", retry: "reload" };
    if (cause.status === 400 || cause.status === 413) return { message: cause.message };
  }
  if (retry === "save") return { message: "还不能确认是否保存成功。请重试同一份修订稿，不会重复保存。", retry };
  return { message: retry === "reload" ? "未能读取最新稿，请重试。" : "没有取得路径检查结果，草稿未修改。", retry };
}

export function RevisionReview({ draft, candidate, saving, apply, back, children, onUnauthorized, onLatest }: ReviewProps) {
  const [report, setReport] = useState<SurveyCheckReport>();
  const [problem, setProblem] = useState<Failure>();
  const [attempt, setAttempt] = useState(0);
  const [reloading, setReloading] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [whole, setWhole] = useState(false);
  const changes = useRef<HTMLDivElement>(null);
  const { code, revision } = draft;
  const diff = useMemo(() => compareRevision(draft.definition, candidate), [draft.definition, candidate]);

  useLayoutEffect(() => { changes.current?.focus(); }, [whole, revision]);
  useEffect(() => {
    if (!diff.changed) return;
    let active = true;
    surveyApi.previewChecks(code, { revision, definition: candidate }).then(result => {
      if (!active) return;
      if (result.revision === revision) setReport(result);
      else setProblem({ message: "检查结果与当前修订号不一致。", retry: "reload" });
    }, cause => {
      if (active) setProblem(failure(cause, "check", onUnauthorized));
    });
    return () => { active = false; };
  }, [code, revision, candidate, diff.changed, attempt, onUnauthorized]);

  async function reload() {
    setReloading(true);
    try {
      // Only the comparison base changes. Nothing in the editor is replaced until confirmation.
      const latest = await surveyApi.source(code);
      onLatest(latest);
      setWhole(false);
      setConfirmed(false);
      setReport(undefined);
      setProblem(undefined);
      setAttempt(n => n + 1);
    } catch (cause) {
      setProblem(failure(cause, "reload", onUnauthorized));
    } finally {
      setReloading(false);
    }
  }

  const approved = !diff.requiresConfirmation || confirmed;
  const canSave = diff.changed && report && approved && !saving && !reloading && (!problem || problem.retry === "save");
  async function save() {
    if (!canSave) return;
    try {
      await apply(draft, candidate);
    } catch (cause) {
      setProblem(failure(cause, "save", onUnauthorized));
    }
  }

  function showChecks() {
    const section = changes.current?.querySelector<HTMLElement>(".revision-checks");
    section?.focus({ preventScroll: true });
    section?.scrollIntoView({ block: "start" });
  }

  const issueCount = report?.items.filter(item => item.issue || item.changes.length).length ?? 0;
  const loading = diff.changed && !report && !problem;
  return <div className="survey-file survey-revision">
    <div className="revision-bar">
      <p><bdi>{draft.definition.title || "未命名问卷"}</bdi> · 修订 {revision}</p>
      <div className="site-segmented" role="group" aria-label="核对内容">
        <button type="button" aria-pressed={!whole} onClick={() => setWhole(false)}>改动与检查</button>
        <button type="button" aria-pressed={whole} onClick={() => setWhole(true)}>修订后整卷</button>
      </div>
    </div>
    {whole ? children : <div className="revision-scroll" tabIndex={0} ref={changes} role="region" aria-label="修订对照">
      <SurveyRevisionDiff diff={diff}/>
      {report && <RevisionChecks definition={candidate} report={report}/>}
    </div>}
    {problem && <div role="alert" className="workspace-error revision-error">
      <span>{problem.message}</span>
      {problem.retry === "reload" && <button type="button" disabled={reloading} className="site-btn-secondary"
        onClick={() => void reload()}>{reloading ? "正在读取…" : "读取最新稿并核对"}</button>}
      {problem.retry === "check" && <button type="button" className="site-btn-secondary"
        onClick={() => { setProblem(undefined); setAttempt(n => n + 1); }}>重试核对</button>}
    </div>}
    {loading && <p role="status" className="survey-file-note">正在用修订稿核对已保存的试填路径…</p>}
    {report && (!problem || problem.retry === "save") && <div className="revision-decision">
      <div className="survey-file-note">
        <span>已发链接和答卷不变。</span>
        {issueCount > 0 && (whole ? <span>{issueCount} 条路径需要核对</span> :
          <button type="button" className="sq-action" onClick={showChecks}>核对 {issueCount} 条路径</button>)}
      </div>
      {diff.requiresConfirmation && <label><input type="checkbox" disabled={saving || problem?.retry === "save"}
        checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>我已核对风险，确认替换整份草稿</label>}
    </div>}
    <footer>
      <button className="site-control px-3" type="button" disabled={saving} onClick={back}>返回修改</button>
      <button className="workspace-primary" type="button" disabled={!canSave} onClick={() => void save()}>
        {saving ? "正在保存…" : problem?.retry === "save" ? "重试保存" : "应用修订稿"}
      </button>
    </footer>
  </div>;
}
