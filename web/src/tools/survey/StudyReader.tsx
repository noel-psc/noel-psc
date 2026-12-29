import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ApiError } from "../../lib/api";
import { surveyApi, type StudyInvitation, type SurveyProgressRequest, type SurveyReceipt, type SurveyStep } from "./api";
import type { AnswerPath } from "./answers";
import { Consent, Remember, ResponseForm } from "./ResponseForm";
import { pageRequest, restorePage, savePage, type PageDraft, type Quote, type SavedStudy, type StudyHeader } from "./studyProgress";

type Transfer = {
  request: SurveyProgressRequest;
  draft?: PageDraft;
  failure?: "unknown" | "limit" | "stale";
  rejected?: boolean;
};
type Stage =
  | { kind: "invitation"; invitation: StudyInvitation }
  | { kind: "waiting"; transfer: Transfer }
  | { kind: "page"; step: SurveyStep; sessionId: string; path: AnswerPath; quote?: Quote; errors: boolean; rejected?: boolean; display?: Transfer };

interface Props {
  batchId: string;
  source: StudyInvitation | SavedStudy;
  remember: boolean;
  storageError: boolean;
  offline: boolean;
  save: (value: SavedStudy | "off" | null) => boolean;
  finish: (result: SurveyReceipt | 400 | 403 | 404 | 410) => void;
}

function initialStage(source: Props["source"]): Stage {
  if (!("study" in source)) return { kind: "invitation", invitation: source };
  const { request, draft } = source;
  return { kind: "waiting", transfer: { request, draft, failure: request.action === "resume" ? undefined : "unknown" } };
}

function Introduction({ invitation, remember, storageError, offline, save, begin }: Pick<Props, "remember" | "storageError" | "offline" | "save"> & {
  invitation: StudyInvitation; begin: () => void;
}) {
  const [consented, setConsented] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const id = useId();
  const { title, notice, language, expiresAt, pageCount } = invitation;
  const english = language === "en";
  const expiry = <time dateTime={expiresAt}>{new Date(expiresAt).toLocaleString(english ? "en" : "zh-CN", { dateStyle: "long", timeStyle: "short" })}</time>;
  return <form className="respondent" autoComplete="off" noValidate onSubmit={event => {
    event.preventDefault();
    if (offline) return;
    if (consented) begin();
    else {
      setInvalid(true);
      document.getElementById(id)?.focus();
    }
  }}>
    <div className="respondent-body">
      <h1 className="respondent-title">{title}</h1>
      <div className="respondent-notice">
        <p>{notice}</p>
        <p>{english ? <>This survey is anonymous. The researcher can see your answers, including your written responses. Please leave out identifying details.</>
          : <>匿名填写。研究者可查看你的各项回答，包括文字原文。请勿填写个人身份信息。</>}</p>
        <p>{english ? <>Your progress is saved on the server as you change pages. Responses and unfinished surveys are kept until {expiry}. You can leave before submitting. Once submitted, you cannot withdraw your response yourself.</>
          : <>翻页时进度会保存在服务器。已交答卷和未完成的进度保留至{expiry}。提交前可直接退出，提交后无法自行撤回。</>}</p>
        <Consent english={english} id={id} checked={consented} invalid={invalid && !consented} onChange={setConsented} />
        <Remember english={english} remember={remember} storageError={storageError} onChange={checked => save(checked ? null : "off")} />
      </div>
      {offline && <p role="alert">{english ? "You are offline. Reconnect to start." : "网络已断开，请联网后开始填写。"}</p>}
      <div className="respondent-progress">
        <button className="respondent-submit" type="submit" disabled={offline}>{english ? "Start survey" : "开始填写"}</button>
        <p>{english ? `${pageCount} ${pageCount === 1 ? "page" : "pages"}` : `共 ${pageCount} 页`}</p>
      </div>
    </div>
  </form>;
}

function Waiting({ transfer, english, offline, remember, retry, forget }: {
  transfer: Transfer; english: boolean; offline: boolean; remember: boolean; retry: () => void; forget: () => void;
}) {
  const { request, failure } = transfer;
  const submit = request.action === "submit";
  const move = request.action === "next" || request.action === "back";
  const message = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { message.current?.focus(); }, [failure]);
  const waiting = submit ? english ? "Submitting your response…" : "正在提交，请稍候…"
    : request.action === "start" ? english ? "Starting survey…" : "正在开始填写…"
    : request.action === "resume" ? english ? "Restoring your progress…" : "正在恢复填写进度…"
    : english ? "Saving this page…" : "正在保存本页…";
  const reason = failure === "stale" ? english ? "Your progress has changed. Resume from the latest saved page." : "填写进度已更新，请从最新保存的页面继续。"
    : failure === "limit" ? english ? "Too many requests. Wait a moment and try again." : "操作过于频繁，请稍后重试。"
    : submit ? english ? "No receipt yet. Retry the same submission. It will only be counted once." : "未收到回执，请重试同一份答卷，不会重复收集。"
    : english ? "We could not confirm your progress. Retry to continue where you left off." : "暂时无法确认进度，请重试同一次操作。";
  return <div className="respondent respondent-message" role="status" ref={message} tabIndex={-1}>
    {failure ? <>
      <h1 className="respondent-title">{english ? "Awaiting confirmation" : "等待确认"}</h1>
      <p>{reason}</p>
      {offline && <p>{english ? "You are offline. Reconnect to retry." : "网络已断开，请联网后重试。"}</p>}
      <button className="respondent-submit" disabled={offline} onClick={retry}>
        {submit ? english ? "Retry submission" : "重试提交" : move ? english ? "Retry confirmation" : "重试确认" : english ? "Retry" : "重试"}
      </button>
      {remember ? <button className="respondent-clear" onClick={forget}>{english ? "Clear saved answers" : "清除本机暂存"}</button>
        : <p>{english ? "Keep this tab open to retry. Your progress is not saved on this device." : "本机未暂存，请留在此页重试。"}</p>}
    </> : <p>{waiting}</p>}
  </div>;
}

export function StudyReader({ batchId, source, offline, remember, storageError, save, finish }: Props) {
  const [study] = useState<StudyHeader>(() => {
    if ("study" in source) return source.study;
    const { title, language, expiresAt, pageCount } = source;
    return { title, language, expiresAt, pageCount };
  });
  const [stage, setStage] = useState(() => initialStage(source));
  const english = study.language === "en";
  const transfer = stage.kind === "waiting" ? stage.transfer : stage.kind === "page" ? stage.display : undefined;
  // Editing a visible passage or changing the storage preference must not
  // reissue its display confirmation or replace newer edits with its reply.
  const saveResult = remember && transfer?.request.action !== "shown";
  useEffect(() => {
    if (!transfer || transfer.failure) return;
    const { request, draft, rejected } = transfer;
    const { sessionId, action } = request;
    let active = true;
    let frame = 0;
    function send() {
      surveyApi.progress(batchId, request).then(result => {
        if (!active) return;
        if ("receipt" in result) return finish(result);
        if (action === "shown" && result.revision === request.revision) {
          setStage(current => current.kind === "page" ? { ...current, display: undefined } : current);
          return;
        }
        const { path, quote } = restorePage(study, result, draft);
        if (saveResult && !save(savePage(study, sessionId, result.revision, path.answers, quote))) return;
        const display: Transfer | undefined = result.confirmDisplay && path.visible.some(block => block.question.type === "material")
          ? { request: { sessionId, action: "shown", revision: result.revision } } : undefined;
        const correct = rejected && draft?.revision === result.revision;
        setStage({ kind: "page", step: result, sessionId, path, quote, errors: !!correct, rejected: correct, display });
      }, error => {
        if (!active) return;
        const status = error instanceof ApiError ? error.status : 0;
        if (status === 403 || status === 404 || status === 410) return finish(status);
        if (status === 409 || (status === 400 && request.answers && request.revision)) {
          // A rejected page can be corrected only while its revision is current.
          // A stale page must never overlay the server's latest answers.
          const resume: SurveyProgressRequest = { action: "resume", sessionId };
          const recovery = status === 400 ? { revision: request.revision!, answers: request.answers!, quote: request.quote } : undefined;
          if (saveResult && !save({ study, request: resume, draft: recovery })) return;
          setStage({ kind: "waiting", transfer: { request: resume, draft: recovery, rejected: !!recovery, failure: recovery ? undefined : "stale" } });
          return;
        }
        if (status === 400 && action !== "shown") return finish(400);
        const failed: Transfer = { request, draft, rejected, failure: status === 429 ? "limit" : "unknown" };
        setStage(current => current.kind === "page" ? { ...current, display: failed } : { kind: "waiting", transfer: failed });
      });
    }
    function visible() {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", visible);
      frame = requestAnimationFrame(send);
    }
    if (action === "shown") {
      // This effect runs after the actual material has mounted. A background
      // tab that has not yet painted the passage must not count as displayed.
      document.addEventListener("visibilitychange", visible);
      visible();
    } else send();
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [batchId, transfer, study, saveResult, save, finish]);

  function issue(request: SurveyProgressRequest) {
    // Persist the immutable request before dispatch, including a pending start.
    if (remember && !save({ study, request })) return;
    setStage({ kind: "waiting", transfer: { request } });
  }
  if (stage.kind === "invitation") return <Introduction invitation={stage.invitation} remember={remember}
    offline={offline} storageError={storageError} save={save}
    begin={() => issue({ sessionId: crypto.randomUUID(), action: "start", consented: true })} />;
  if (stage.kind === "waiting") return <Waiting transfer={stage.transfer} english={english} offline={offline} remember={remember}
    retry={() => setStage({ kind: "waiting", transfer: { ...stage.transfer, failure: undefined } })} forget={() => save("off")} />;

  const { step, sessionId, path, quote, display } = stage;
  const last = step.pageIndex === study.pageCount - 1;
  function edit(next: AnswerPath, choice?: Quote) {
    if (remember && !save(savePage(study, sessionId, step.revision, next.answers, choice))) return;
    setStage(current => current.kind === "page" ? { ...current, path: next, quote: choice } : current);
  }
  const status = display && (display.failure ? <div className="respondent-confirm">
    <p role="alert">{display.failure === "limit" ? english ? "Too many requests. Wait a moment and try again." : "操作过于频繁，请稍后重试。"
      : english ? "We could not confirm the passage was displayed. Your answers are still here." : "未能确认材料已显示。你可以继续作答，翻页前请重试。"}</p>
    <button className="respondent-clear" type="button" disabled={offline}
      onClick={() => setStage({ ...stage, display: { request: display.request } })}>{english ? "Retry confirmation" : "重试确认"}</button>
  </div> : <p className="respondent-empty" role="status">{english ? "Confirming that the passage was displayed…" : "正在确认材料已显示…"}</p>);
  return <ResponseForm key={step.revision} title={study.title} language={study.language} page={step.page} path={path}
    errors={stage.errors} offline={offline} error={stage.rejected ? english ? "Check your answers and try again." : "请检查本页答案后重试。" : undefined}
    pages={{
      pageIndex: step.pageIndex, pageCount: study.pageCount, confirming: !!display, status,
      onBack: step.canBack ? () => issue(pageRequest(sessionId, step, "back", path.answers)) : undefined,
      quoteTitles: step.quoteTitles, quote, onQuote: choice => edit(path, choice),
      storage: <div className="respondent-notice respondent-storage">
        <Remember english={english} remember={remember} storageError={storageError}
          onChange={checked => save(checked ? savePage(study, sessionId, step.revision, path.answers, quote) : "off")} />
      </div>,
    }} onAnswer={next => edit(next, quote)} onInvalid={() => setStage({ ...stage, errors: true })}
    onSubmit={() => issue(pageRequest(sessionId, step, last ? "submit" : "next", path.answers, quote))} />;
}
