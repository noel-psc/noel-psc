import { useCallback, useState } from "react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/ToastContext";
import { ApiError } from "../../lib/api";
import { surveyApi, type SaveSurveyCheck, type SurveyCheckReport, type SurveyDefinition, type SurveyDraft, type SurveyQuestion } from "./api";
import type { TrialRecord } from "./previewAnswers";
import { allQuestions, blockLabel, editionFor } from "./surveyModel";
import { useSurveyReport } from "./useSurveyReport";
import "./survey-checks.css";

interface CheckProps {
  draft: SurveyDraft;
  onUnauthorized: () => void;
  close: () => void;
}

// Work from the redacted projection, never from the form's text inputs.
function capture(record: TrialRecord, name: string, revision: number): SaveSurveyCheck {
  const answers: SaveSurveyCheck["answers"] = Object.create(null);
  for (const [key, field] of Object.entries(record.fields)) {
    if (field.status === "answered") answers[key] = field.value ?? true;
  }
  return { id: crypto.randomUUID(), name, revision, language: record.language, variant: record.variant, answers };
}

function pathLabel(info: Pick<TrialRecord, "language" | "variant">) {
  return (info.language === "en" ? "英文" : "中文") + (info.variant ? ` · 材料 ${info.variant}` : "");
}

export function SaveCheckDialog({ draft, record, close, onUnauthorized }: CheckProps & { record: TrialRecord }) {
  const { notify } = useToast();
  const { concealed, error } = useWorkspace();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState<SaveSurveyCheck>();
  const trimmed = name.trim();
  const tooLong = trimmed.length > 60 && Array.from(trimmed).length > 60;

  async function save() {
    if (busy || !trimmed || tooLong) return;
    const request = retry ?? capture(record, trimmed, draft.revision);
    setBusy(true);
    setFailure("");
    try {
      await surveyApi.saveCheck(draft.code, request);
      close();
      notify("已保存，可在「问卷操作 → 路径检查」重跑。");
    } catch (cause) {
      setBusy(false);
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) onUnauthorized();
      else if (cause instanceof ApiError && cause.status === 409) setFailure("当前稿已变化，请重新打开问卷，核对后再试填。");
      else if (cause instanceof ApiError && cause.status < 500) setFailure(cause.message);
      else {
        setRetry(request);
        setFailure("尚未确认保存结果。请联网后原样重试，不会多存一条。");
      }
    }
  }

  if (concealed || error) return null;
  return <Modal title="保存为路径检查" busy={busy} onClose={close}>
    <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="block">检查名称
        <input className="site-input mt-1" value={name} required autoComplete="off" readOnly={busy || !!retry}
          placeholder="例如：3 分不追问" aria-invalid={tooLong} onChange={event => setName(event.target.value)}/>
      </label>
      {tooLong && <p className="workspace-error" role="alert">检查名称最多 60 字。</p>}
      <p className="check-note">{pathLabel(record)} · 修订 {draft.revision}。改稿后用这次选择核对原来的路径和得分。文字题只记是否填过，不保存原话。</p>
      {failure && <p className="workspace-error" role="alert">{failure}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <button className="site-btn-secondary" type="button" onClick={close} disabled={busy}>取消</button>
        <button className="workspace-primary" type="submit" disabled={busy || !trimmed || tooLong}>
          {busy ? "正在保存…" : retry ? "重试保存检查" : "保存检查"}
        </button>
      </div>
    </form>
  </Modal>;
}

type Result = SurveyCheckReport["items"][number];

function fieldTitle(questions: SurveyQuestion[], key: string) {
  const [id, row] = key.split(".");
  const at = questions.findIndex(q => q.id === id);
  const question = questions[at];
  if (!question) return key;
  const title = row ? question.rows?.find(r => r.id === row)?.title ?? row : question.title;
  return `${blockLabel(questions, at)}　${title}`;
}

function CheckOutcome({ definition, item }: { definition: SurveyDefinition; item: Result }) {
  if (item.issue) return <p>无法检查：{item.issue}</p>;
  if (!item.changes.length) return <p className="check-match">与预期一致</p>;
  const questions = allQuestions(editionFor(definition, item.language));
  return <ul className="check-changes">
    {item.changes.map(({ field, message }, index) => <li key={index}>
      {field && <bdi>{fieldTitle(questions, field)}</bdi>}<span>{message}</span>
    </li>)}
  </ul>;
}

export function RevisionChecks({ definition, report }: { definition: SurveyDefinition; report: SurveyCheckReport }) {
  const changed = report.items.filter(item => item.issue || item.changes.length);
  return <section className="revision-checks" aria-label="路径检查结果" tabIndex={-1}>
    <h3>试填路径</h3>
    <p role="status" className="check-note">{!report.items.length ? "原卷没有保存过试填路径。" : changed.length ?
      `已重跑 ${report.items.length} 条路径。以下对照原先的预期与本次结果。` :
      `${report.items.length} 条已保存的路径都与预期一致。`}</p>
    {changed.length > 0 && <ul className="check-results">{changed.map(item => <li key={item.id}>
      <h4>检查「<bdi>{item.name}</bdi>」 · {pathLabel(item)}</h4>
      <CheckOutcome definition={definition} item={item}/>
    </li>)}</ul>}
  </section>;
}

interface ChecksProps extends CheckProps {
  open: boolean;
  show: () => void;
}

export function SurveyChecks({ draft, open, show, close, onUnauthorized }: ChecksProps) {
  const { code, revision } = draft;
  const load = useCallback(() => surveyApi.checks(code), [code]);
  const { value, error, reload } = useSurveyReport(load, onUnauthorized, "找不到这份问卷，请返回问卷目录。");
  const [removing, setRemoving] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const changed = value?.items.reduce((sum, item) => item.issue || item.changes.length ? sum + 1 : sum, 0);
  const stale = value && value.revision !== revision;
  const status = error || (stale ? "问卷已在别处修改，请重新打开后核对。" : !value ? "正在检查试填路径…" :
    !value.items.length ? "还没有路径检查。完成一次试填后，可以把这次选择保存为检查。" :
    changed ? `${changed} 条路径需要核对` : `${value.items.length} 条路径与预期一致`);

  async function remove(id: string) {
    setBusy(true);
    setFailure("");
    try {
      await surveyApi.deleteCheck(code, id);
      setRemoving(undefined);
      reload();
    } catch (cause) {
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) onUnauthorized();
      else setFailure("尚未确认移除结果，请重试或重新检查。");
    } finally {
      setBusy(false);
    }
  }

  // Without saved expectations, ordinary publishing needs no extra controls.
  if (!open) return value?.items.length || error || stale ? <div className="check-notice" role="status">
    <span>{status}</span><button type="button" className="sq-action" onClick={show}>查看路径检查</button>
  </div> : null;
  return <Modal title="路径检查" wide busy={busy} onClose={() => { setRemoving(undefined); close(); }}>
    <div className="check-row check-overview">
      <p role="status">{status}</p>
      {!stale && <button type="button" className="site-btn-secondary" disabled={busy || (!value && !error)}
        onClick={() => { setRemoving(undefined); reload(); }}>重新检查</button>}
    </div>
    {!stale && value && value.items.length > 0 && <>
      <p className="check-note">按修订 {revision} 核对了 {value.items.length} 条已保存的路径。</p>
      <ul className="check-results">{value.items.map(item => <li key={item.id}>
        <div className="check-row">
          <div>
            <h3><bdi>{item.name}</bdi></h3>
            <p className="check-note">{pathLabel(item)} · 保存于修订 {item.revision}</p>
          </div>
          {removing !== item.id && <button type="button" className="sq-action" disabled={busy} aria-label={`移除检查：${item.name}`}
            onClick={() => { setFailure(""); setRemoving(item.id); }}>移除</button>}
        </div>
        <CheckOutcome definition={draft.definition} item={item}/>
        {removing === item.id && <div className="check-row check-confirm">
          <span>移除后无法恢复这条预期。</span>
          <button type="button" className="sq-action" disabled={busy} onClick={() => setRemoving(undefined)}>取消</button>
          <button type="button" className="site-btn-danger" disabled={busy} onClick={() => void remove(item.id)}>确认移除</button>
          {failure && <p role="alert" className="workspace-error">{failure}</p>}
        </div>}
      </li>)}</ul>
    </>}
  </Modal>;
}
