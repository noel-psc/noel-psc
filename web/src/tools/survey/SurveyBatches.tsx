import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/ToastContext";
import { ApiError } from "../../lib/api";
import { surveyApi, surveyUrl, type PublishSurvey, type SurveyBatch, type SurveyDraft } from "./api";
import { SurveyBatchResults } from "./SurveyBatchResults";
import "./survey-batches.css";

interface Props {
  draft: SurveyDraft;
  view: "publish" | "results";
  onChange: (batches: SurveyBatch[]) => void;
  onUnauthorized: () => void;
}

const DATE = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

function publishIssue({ definition }: SurveyDraft) {
  const [page] = definition.pages;
  if (!definition.title.trim()) return "填写问卷标题";
  if (!page.title.trim()) return "填写页标题";
  if (!page.questions.length) return "添加至少一道题";
  for (const [index, question] of page.questions.entries()) {
    const number = index + 1;
    if (!question.title.trim()) return `填写第 ${number} 题的题干`;
    if (question.type !== "single" && question.type !== "multiple") continue;
    if (!question.options || question.options.length < 2) return `为第 ${number} 题补足两个选项`;
    const titles = new Map<string, number>();
    for (const [position, option] of question.options.entries()) {
      const title = option.title.trim();
      if (!title) return `填写第 ${number} 题的第 ${position + 1} 个选项`;
      const first = titles.get(title);
      if (first !== undefined) return `修改第 ${number} 题的重复选项（第 ${first}、${position + 1} 项）`;
      titles.set(title, position + 1);
    }
  }
}

function Invitation({ id }: { id: string }) {
  const { notify } = useToast();
  const field = useRef<HTMLInputElement>(null);
  const url = surveyUrl(id);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      if (field.current) notify("已复制填写链接");
    } catch {
      if (!field.current) return;
      field.current.focus();
      field.current.select();
      notify("复制失败，请手动复制选中的填写链接。", "error");
    }
  }

  return <div className="survey-invitation">
    <input className="site-input" aria-label="填写链接" readOnly ref={field} value={url}
      onFocus={(event) => event.currentTarget.select()} />
    <button className="site-btn-secondary" type="button" onClick={copy}>
      <Copy size={16} aria-hidden />复制填写链接
    </button>
  </div>;
}

export function SurveyBatches(props: Props) {
  const { code, revision } = props.draft;
  // Publication intent belongs to the saved version the author reviewed.
  return <BatchManager key={`${code}:${revision}`} {...props} />;
}

function BatchManager(props: Props) {
  const { draft, view } = props;
  const { code, revision, batches, definition } = draft;
  const [issue] = useState(() => publishIssue(draft));
  const [selected, select] = useState("");
  const [again, setAgain] = useState(false);
  const [notice, setNotice] = useState("");
  const [days, setDays] = useState("30");
  const [retry, setRetry] = useState<PublishSurvey>();
  const [failure, setFailure] = useState("");
  const [closing, setClosing] = useState<SurveyBatch>();
  const [closeError, setCloseError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef<Props | null>(props);
  useLayoutEffect(() => {
    current.current = props;
    return () => { current.current = null; };
  });
  const onUnauthorized = useCallback(() => current.current?.onUnauthorized(), []);

  const batch = batches.find((item) => item.id === selected) ?? batches[0];
  const published = batches.some((item) => item.revision === revision);
  const showForm = !published || again || !!retry;
  const trimmed = notice.trim();
  const tooLong = trimmed.length > 600 && Array.from(trimmed).length > 600;

  async function publish() {
    if (busy || issue || tooLong) return;
    if (!trimmed) {
      setFailure("请填写收集用途与联系方式。");
      return;
    }
    if (typeof crypto.randomUUID !== "function") {
      setFailure("请通过 HTTPS 或本机地址打开问卷后发布。");
      return;
    }
    const request = retry ?? { revision, notice: trimmed, retentionDays: Number(days), requestId: crypto.randomUUID() };
    setBusy(true);
    setFailure("");
    try {
      const opened = await surveyApi.publish(code, request);
      const latest = current.current;
      if (!latest) return;
      latest.onChange([opened, ...latest.draft.batches.filter((item) => item.id !== opened.id)]);
      if (latest.view === "publish") select(opened.id);
      else if (batch) select((id) => id || batch.id);
      setRetry(undefined);
      setAgain(false);
    } catch (cause) {
      if (!current.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        onUnauthorized();
      } else if (cause instanceof ApiError && cause.status === 409) {
        setFailure("问卷版本已变更，请刷新页面，核对最新草稿后再发布。");
      } else if (cause instanceof ApiError && cause.status === 400) {
        setFailure(cause.message);
      } else if (cause instanceof ApiError && cause.status === 404) {
        setFailure("找不到这份问卷，请返回问卷列表。");
      } else {
        // An unacknowledged write may already have opened the batch. Replay the identical body.
        setRetry(request);
        setFailure(cause instanceof ApiError && cause.status === 429
          ? "发布过于频繁，请稍后重试。" : "尚未确认发布结果，请联网后按原设置重试。重试不会多发一批。");
      }
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    if (!closing || busy) return;
    setBusy(true);
    setCloseError("");
    try {
      await surveyApi.close(code, closing.id);
      const latest = current.current;
      if (!latest) return;
      latest.onChange(latest.draft.batches.map((item) => item.id === closing.id ? { ...item, closed: true } : item));
      setClosing(undefined);
    } catch (cause) {
      if (!current.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) onUnauthorized();
      else setCloseError(cause instanceof ApiError ? cause.message : "尚未确认停收结果，请检查网络后重试。");
    } finally {
      setBusy(false);
    }
  }

  return <section className="survey-batches">
    {view === "publish" && <div className="survey-release">
      <div className="survey-batch-row">
        <div>
          <h2 className="survey-batch-heading" aria-live="polite">{again ? "再发一批" : published ? "当前草稿已发布" : "发布当前草稿"}</h2>
          <p className="survey-batch-note"><bdi>{definition.title.trim() || "未命名问卷"}</bdi>（共 {definition.pages[0].questions.length} 题，修订号 {revision}）</p>
        </div>
        {!showForm && <button type="button" className="site-btn-secondary" onClick={() => setAgain(true)}>再发一批</button>}
      </div>
      {showForm && (issue ? <p className="workspace-error" role="alert">请先回到「设计问卷」{issue}。</p> :
        <form onSubmit={(event) => { event.preventDefault(); void publish(); }}>
          <div className="survey-release-fields">
            <div>
              <label htmlFor="survey-notice">用途与联系方式</label>
              <textarea id="survey-notice" required className="site-input" rows={3} autoComplete="off"
                placeholder="说明收集人、反馈用途和联系方式。"
                aria-invalid={tooLong} value={notice} readOnly={busy || !!retry}
                onChange={(event) => { setNotice(event.target.value); setFailure(""); }} />
              {tooLong && <p role="alert" className="workspace-error">用途与联系方式最多 600 字。</p>}
            </div>
            <div>
              <label htmlFor="survey-retention">保留天数</label>
              <input id="survey-retention" required className="site-input" type="number" inputMode="numeric"
                min={1} max={365} step={1} value={days} readOnly={busy || !!retry} aria-describedby="survey-retention-note"
                onChange={(event) => { setDays(event.target.value); setFailure(""); }} />
              <p className="survey-batch-note" id="survey-retention-note">自发布起 1 至 365 天，到期自动删除本批次和答卷。</p>
            </div>
          </div>
          <p className="survey-batch-note">停收或到期前，任何拿到链接的人都能匿名填写。{batches.length > 0 && "新链接单独收卷，已有批次不变。"}</p>
          {failure && <p role="alert" className="workspace-error">{failure}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="workspace-primary" disabled={busy || tooLong} type="submit">
              {busy && !closing ? "正在发布…" : retry ? "重试发布" : "确认发布"}
            </button>
            {again && !retry && <button type="button" className="site-control px-3" disabled={busy}
              onClick={() => { setAgain(false); setFailure(""); }}>取消</button>}
          </div>
        </form>)}
    </div>}
    {batch ? <>
      <div className="survey-batch-picker">
        <label htmlFor="survey-batch">发放批次</label>
        <select id="survey-batch" className="site-input" value={batch.id} disabled={busy && view === "publish"}
          onChange={(event) => select(event.target.value)}>
          {batches.map((item) => <option key={item.id} value={item.id}>
            {item.id.slice(-5)} {item.closed ? "已停收" : "收集中"} {DATE.format(new Date(item.createdAt))}
          </option>)}
        </select>
      </div>
      <div>
        {(view === "results" || batch.revision !== revision) && <h2 className="survey-batch-heading"><bdi>{batch.title}</bdi></h2>}
        <div className="survey-batch-row survey-batch-note">
          <p>修订号 {batch.revision}（{batch.revision === revision ? "与当前草稿相同" : "与当前草稿不同"}）</p>
          <p role="status">{batch.closed ? "已停收" : "收集中"}，{DATE.format(new Date(batch.expiresAt))} 到期删除</p>
        </div>
      </div>
      {view === "publish" ? <>
        {!batch.closed && <Invitation key={batch.id} id={batch.id} />}
        <div className="survey-batch-row">
          <p className="survey-batch-note whitespace-pre-wrap" dir="auto">{batch.notice}</p>
          {!batch.closed && <button type="button" className="site-control survey-stop" disabled={busy}
            onClick={() => { setClosing(batch); setCloseError(""); }}>停止收集</button>}
        </div>
      </> : <SurveyBatchResults key={batch.id} code={code} batchId={batch.id} onUnauthorized={onUnauthorized} />}
    </> : view === "results" && <p>还没有发放批次。请先在「发放管理」发布问卷。</p>}
    {closing && <ConfirmDialog title="停止收集这批问卷？" busy={busy} danger
      confirmLabel={busy ? "正在停收…" : "确认停收"} onConfirm={close} onClose={() => setClosing(undefined)}>
      <p>《<bdi>{closing.title}</bdi>》批次 {closing.id.slice(-5)}，于 {DATE.format(new Date(closing.createdAt))} 发布（修订号 {closing.revision}）。</p>
      <p>停收后无法恢复，正在填写的人也不能再交卷。已收答卷保留至 {DATE.format(new Date(closing.expiresAt))}。</p>
      {closeError && <p role="alert" className="workspace-error">{closeError}</p>}
    </ConfirmDialog>}
  </section>;
}
