import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Copy, QrCode } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { Modal } from "../../components/Modal";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/ToastContext";
import { ApiError } from "../../lib/api";
import { surveyApi, surveyUrl, type PublishSurvey, type SurveyBatch, type SurveyDraft, type SurveyEdition, type SurveyPurpose } from "./api";
import { SurveyBatchResults } from "./SurveyBatchResults";
import "./survey-batches.css";
import { publishIssue } from "./definition";
import { allQuestions, noticeLimit, surveySize } from "./surveyModel";
import { purposeNames } from "./studyData";
import { saveSurveyFile } from "./saveSurveyFile";

interface Props {
  draft: SurveyDraft;
  view: "publish" | "results";
  onChange: (batches: SurveyBatch[]) => void;
  onUnauthorized: () => void;
}

const DATE = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const OPENED = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function EditionSummary({ edition, label }: { edition: SurveyEdition; label: string }) {
  const questions = allQuestions(edition);
  const locks = edition.pages.flatMap((p, i) => p.lockAfter ? [i + 1] : []);
  const assigned = edition.pages.findIndex(page => page.questions.some(q => q.alternative !== undefined));
  const keys = questions.filter(q => q.correct).length;
  const quotes = questions.filter(q => q.quote).length;
  const groups = new Set<string>();
  let choices = 0;
  let reversed = 0;
  for (const q of questions) {
    if (q.reverse) reversed++;
    if (q.type === "scale") for (const row of q.rows!) if (row.reverse) reversed++;
    if (q.shuffleGroup) groups.add(q.shuffleGroup);
    if (q.shuffleOptions) choices++;
  }
  return <div className="survey-edition-summary">
    <p><strong>{label}</strong>　<bdi>{edition.title}</bdi></p>
    <p className="survey-batch-note">{edition.pages.length} 页，{surveySize(questions)}。
      {locks.length > 0 && `第 ${locks.join("、")} 页后锁答。`}
      {assigned !== -1 && `进入第 ${assigned + 1} 页时按 1∶1 分配材料。`}
      {keys > 0 && `客观题共 ${keys} 分。`}{quotes > 0 && `${quotes} 道文字题征求摘引许可。`}
      {reversed > 0 && `${reversed} 项反向计分。`}{edition.dimensions && `${edition.dimensions.length} 个计分维度。`}
      {groups.size > 0 && `${groups.size} 组题目随机换位。`}{choices > 0 && `${choices} 道题随机排列选项。`}
    </p>
  </div>;
}

function InvitationCode({ batch, url, title, close }: {
  batch: SurveyBatch; url: string; title: string; close: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failure, setFailure] = useState(false);
  const suffix = batch.id.slice(-5);
  function download() {
    canvas.current!.toBlob(file => {
      if (!canvas.current) return;
      setFailure(!file);
      if (file) saveSurveyFile(`${title}-${suffix}-${batch.title}`, "png", file);
    }, "image/png");
  }
  return <Modal title={title} onClose={close}>
    <div className="survey-qr">
      <p><bdi>{batch.title}</bdi></p>
      <p className="survey-batch-note">{batch.purpose && `${purposeNames[batch.purpose]} · `}批次 {suffix}　{DATE.format(new Date(batch.expiresAt))} 到期</p>
      <QRCodeCanvas ref={canvas} value={url} size={512} level="M" marginSize={4} role="img" aria-label={title}
        style={{ width: "min(100%, 17rem)", height: "auto" }}/>
      {new URL(url).hostname === "q.localhost" && <p className="survey-batch-note">本机预览地址，其他设备扫码无法打开。</p>}
      {failure && <p role="alert" className="workspace-error">未能生成图片，请重试或复制填写链接。</p>}
      <button type="button" className="workspace-primary" onClick={download}>下载 PNG</button>
    </div>
  </Modal>;
}

function Invitation({ batch, id, language = "" }: { batch: SurveyBatch; id: string; language?: string }) {
  const { notify } = useToast();
  const { concealed, error } = useWorkspace();
  const [showCode, setShowCode] = useState(false);
  const codeTitle = `${language}填写二维码`;
  const field = useRef<HTMLInputElement>(null);
  const [native, setNative] = useState(false);
  const label = language + (native ? "小程序路径" : "填写链接");
  const url = native ? `pages/survey/index?batch=${id}` : surveyUrl(id);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      if (field.current) notify(`已复制${label}`);
    } catch {
      if (!field.current) return;
      field.current.focus();
      field.current.select();
      notify(`复制失败，请手动复制选中的${label}。`, "error");
    }
  }

  return <div className="survey-access">
    <div className="survey-batch-row">
      <strong>{language ? `${language}入口` : "填写入口"}</strong>
      <div className="site-segmented" role="group" aria-label={`${language}填写载体`}>
        <button type="button" aria-pressed={!native} onClick={() => setNative(false)}>网页</button>
        <button type="button" aria-pressed={native} onClick={() => setNative(true)}>心纹小程序</button>
      </div>
    </div>
    <div className="survey-invitation">
      <input className="site-input" aria-label={label} readOnly ref={field} value={url}
        onFocus={event => event.currentTarget.select()} />
      <div className="survey-link-actions">
        <button className="site-btn-secondary" type="button" onClick={copy}>
          <Copy size={16} aria-hidden />复制{label}
        </button>
        {!native && <button className="site-btn-secondary" type="button" aria-label={codeTitle} aria-haspopup="dialog" onClick={() => setShowCode(true)}>
          <QrCode size={17} aria-hidden/>二维码
        </button>}
      </div>
    </div>
    {showCode && !native && !concealed && !error && <InvitationCode batch={batch} url={url} title={codeTitle} close={() => setShowCode(false)}/>}
    {native && <p className="survey-batch-note">用于配置心纹小程序的打开页面，不能当作网页链接转发。发布小程序时须已包含问卷分包。</p>}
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
  const [issue] = useState(() => publishIssue(definition));
  const [selected, select] = useState("");
  const [again, setAgain] = useState(false);
  const [notice, setNotice] = useState("");
  const [englishNotice, setEnglishNotice] = useState("");
  const [purpose, setPurpose] = useState<SurveyPurpose>("pilot");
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
  const study = definition.format === "noel-survey/3";
  const trimmed = notice.trim();
  const en = englishNotice.trim();
  const tooLong = trimmed.length > noticeLimit && Array.from(trimmed).length > noticeLimit;
  const englishTooLong = en.length > noticeLimit && Array.from(en).length > noticeLimit;

  async function publish() {
    if (busy || issue || tooLong || englishTooLong) return;
    if (!trimmed || (definition.english && !en)) {
      setFailure(!trimmed ? "请填写收集用途与联系方式。" : "请填写英文版的收集用途与联系方式。");
      return;
    }
    if (typeof crypto.randomUUID !== "function") {
      setFailure("请通过 HTTPS 或本机地址打开问卷后发布。");
      return;
    }
    const request = retry ?? {
      revision, notice: trimmed, retentionDays: Number(days), requestId: crypto.randomUUID(), individual: true as const,
      purpose: study ? purpose : undefined, englishNotice: definition.english ? en : undefined,
    };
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
          {study ? <p className="survey-batch-note">修订号 {revision}</p>
            : <p className="survey-batch-note"><bdi>{definition.title.trim() || "未命名问卷"}</bdi>（共 {surveySize(definition.pages[0].questions)}，修订号 {revision}）</p>}
        </div>
        {!showForm && <button type="button" className="site-btn-secondary" onClick={() => setAgain(true)}>再发一批</button>}
      </div>
      {showForm && (issue ? <p className="workspace-error" role="alert">{issue}</p> :
        <form onSubmit={(event) => { event.preventDefault(); void publish(); }}>
          {study && <>
            {definition.appearance?.layout === "focus" && <p className="survey-batch-note">页内逐题填写。换题不锁答，翻页才保存整页。</p>}
            <EditionSummary edition={definition} label="中文版"/>
            {definition.english && <EditionSummary edition={definition.english} label="英文版"/>}
            {(definition.appearance?.cover || definition.appearance?.englishCover) && <p className="survey-batch-note">
              持邀请者在同意参与前就能看到{definition.appearance.cover && definition.appearance.englishCover ? "各自语言的" : definition.appearance.cover ? "中文" : "英文"}封面。请勿在封面放入实验材料或个人信息。
            </p>}
            <div className="survey-batch-picker">
              <label htmlFor="survey-purpose">批次用途</label>
              <select id="survey-purpose" className="site-input" disabled={busy || !!retry} value={purpose}
                onChange={event => setPurpose(event.currentTarget.value as SurveyPurpose)}>
                {Object.entries(purposeNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <p className="survey-batch-note">每批单独分组和回收，发布后不能更改用途。</p>
            </div>
          </>}
          <div className="survey-release-fields">
            <div>
              <label htmlFor="survey-notice">{definition.english && "中文"}用途与联系方式</label>
              <textarea id="survey-notice" required className="site-input" rows={3} autoComplete="off"
                placeholder="说明收集人、反馈用途和联系方式。"
                aria-invalid={tooLong} value={notice} readOnly={busy || !!retry}
                onChange={(event) => { setNotice(event.target.value); setFailure(""); }} />
              {tooLong && <p role="alert" className="workspace-error">用途与联系方式最多 {noticeLimit} 字。</p>}
              {definition.english && <>
                <label htmlFor="survey-english-notice">英文用途与联系方式</label>
                <textarea id="survey-english-notice" required lang="en" className="site-input" rows={3} autoComplete="off"
                  placeholder="Who is collecting responses, why and how to get in touch."
                  aria-invalid={englishTooLong} value={englishNotice} readOnly={busy || !!retry}
                  onChange={event => { setEnglishNotice(event.currentTarget.value); setFailure(""); }}/>
                {englishTooLong && <p role="alert" className="workspace-error">英文用途与联系方式最多 {noticeLimit} 字。</p>}
              </>}
            </div>
            <div>
              <label htmlFor="survey-retention">保留天数</label>
              <input id="survey-retention" required className="site-input" type="number" inputMode="numeric"
                min={1} max={365} step={1} value={days} readOnly={busy || !!retry} aria-describedby="survey-retention-note"
                onChange={(event) => { setDays(event.target.value); setFailure(""); }} />
              <p className="survey-batch-note" id="survey-retention-note">自发布起 1 至 365 天，到期自动删除本批次和答卷。</p>
            </div>
          </div>
          <p className="survey-batch-note">参与前将告知填写者：组织者可为本次用途逐份查看和导出回答，包括文字原文。公开摘引须另获许可。</p>
          <p className="survey-batch-note">停收或到期前，任何拿到链接的人都能匿名填写。{batches.length > 0 && "新链接单独收卷，已有批次不变。"}</p>
          {!study && definition.pages[0].questions.some(q => q.type === "material") &&
            <p className="survey-batch-note">填写者的浏览器会收到卷内全部材料。显示条件不能保密，请勿放入其他组的材料或答案。</p>}
          {failure && <p role="alert" className="workspace-error">{failure}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="workspace-primary" disabled={busy || tooLong || englishTooLong} type="submit">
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
            {item.purpose ? purposeNames[item.purpose] : item.closed ? "已停收" : "收集中"} {item.id.slice(-5)} {OPENED.format(new Date(item.createdAt))}
          </option>)}
        </select>
      </div>
      <div>
        {(view === "results" || batch.revision !== revision) && <h2 className="survey-batch-heading"><bdi>{batch.title}</bdi></h2>}
        <div className="survey-batch-row survey-batch-note">
          <p>修订号 {batch.revision}（{batch.revision === revision ? "与当前草稿相同" : "与当前草稿不同"}）</p>
          <p role="status">{batch.closed ? "已停收" : "收集中"}</p>
        </div>
        <div className="survey-batch-row survey-batch-note">
          <p>{DATE.format(new Date(batch.createdAt))} 发布</p>
          <p>{DATE.format(new Date(batch.expiresAt))} 到期删除</p>
        </div>
      </div>
      {view === "publish" ? <>
        {!batch.closed && <Invitation key={batch.id} batch={batch} id={batch.id} language={batch.englishId ? "中文" : ""}/>}
        <p className="survey-batch-note whitespace-pre-wrap" dir="auto">{batch.notice}</p>
        {!batch.closed && batch.englishId && <Invitation key={batch.englishId} batch={batch} id={batch.englishId} language="英文"/>}
        {batch.englishNotice && <p className="survey-batch-note whitespace-pre-wrap" lang="en">{batch.englishNotice}</p>}
        <div className="survey-batch-row">
          {!batch.closed && <button type="button" className="site-control survey-stop" disabled={busy}
            onClick={() => { setClosing(batch); setCloseError(""); }}>停止收集</button>}
        </div>
      </> : <SurveyBatchResults key={batch.id} code={code} batch={batch} onUnauthorized={onUnauthorized} />}
    </> : view === "results" && <p>还没有发放批次。请先在「发放管理」发布问卷。</p>}
    {closing && <ConfirmDialog title="停止收集这批问卷？" busy={busy} danger
      confirmLabel={busy ? "正在停收…" : "确认停收"} onConfirm={close} onClose={() => setClosing(undefined)}>
      <p>《<bdi>{closing.title}</bdi>》批次 {closing.id.slice(-5)}，于 {DATE.format(new Date(closing.createdAt))} 发布（修订号 {closing.revision}）。</p>
      <p>{closing.englishId && "中英文入口将同时关闭。"}停收后无法恢复，正在填写的人也不能再交卷。已收答卷保留至 {DATE.format(new Date(closing.expiresAt))}。</p>
      {closeError && <p role="alert" className="workspace-error">{closeError}</p>}
    </ConfirmDialog>}
  </section>;
}
