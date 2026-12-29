import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { ApiError } from "../../lib/api";
import { surveyApi, type StudyInvitation, type SurveyProgress, type SurveyProgressRequest, type SurveyReceipt } from "./api";
import type { AnswerPath } from "./core/answers";
import {
  failed, initialStage, pageRequest, pending, received, retry, savedStage, savePage, startRequest, studyHeader,
  type Quote, type SavedStudy, type Stage, type Transfer,
} from "./core/progress";
import { Consent, Remember, ResponseForm } from "./ResponseForm";
import { SurveyMasthead } from "./SurveyLook";

interface Props {
  batchId: string;
  source: StudyInvitation | SavedStudy;
  remember: boolean;
  storageError: boolean;
  offline: boolean;
  save: (value: SavedStudy | "off" | null) => boolean;
  finish: (result: SurveyReceipt | 400 | 403 | 404 | 410) => void;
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
      <SurveyMasthead title={title} language={language} cover={invitation.cover}/>
      <div className="respondent-notice">
        <p>{notice}</p>
        <p>{english ? <>This survey is anonymous. {invitation.individual
          ? "The organizer can review and export each response, including written answers, for the stated purpose only. Taking part does not grant permission to quote you."
          : "The researcher can see your answers, including your written responses."} Please leave out identifying details.</>
          : <>匿名填写。{invitation.individual ? "组织者可为本次用途逐份查看和导出回答，包括文字原文。参与不代表同意公开引用。" :
            "研究者可查看你的各项回答，包括文字原文。"}请勿填写个人身份信息。</>}</p>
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
  const [study] = useState(() => studyHeader(source));
  const [stage, setStage] = useState(() => initialStage(source));
  const [restored, setRestored] = useState(() => "study" in source && source.request.action === "resume");
  const english = study.language === "en";
  const transfer = pending(stage);
  const imagesReady = useRef(false);
  const scheduleDisplay = useRef<(() => void) | null>(null);
  const imagesChanged = useCallback((ready: boolean) => {
    imagesReady.current = ready;
    if (ready) scheduleDisplay.current?.();
  }, []);

  function persist(next: Stage) {
    // Save an immutable operation before dispatch, even for the initial start.
    if (remember && !save(savedStage(study, next))) return;
    setStage(next);
  }

  // Read the latest edits and storage preference without resending a display
  // confirmation each time either one changes.
  const settle = useEffectEvent((attempt: Transfer, result: SurveyProgress | number) => {
    const next = typeof result === "number" ? failed(stage, attempt, result) : received(study, stage, attempt, result);
    if (next === stage) return;
    if (next.kind === "finish") return finish(next.result);
    if ((next.kind === "waiting" && next.transfer.request === attempt.request) ||
      (stage.kind === "page" && next.kind === "page" && next.step === stage.step)) setStage(next);
    else persist(next);
  });

  useEffect(() => {
    if (!transfer || transfer.failure) return;
    const attempt = transfer;
    let active = true;
    let frame = 0;
    function send() {
      surveyApi.progress(batchId, attempt.request).then(result => {
        if (active) settle(attempt, result);
      }, error => {
        if (active) settle(attempt, error instanceof ApiError ? error.status : 0);
      });
    }
    function visible() {
      cancelAnimationFrame(frame);
      if (document.visibilityState !== "visible") return;
      frame = requestAnimationFrame(() => {
        if (!imagesReady.current || document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", visible);
        scheduleDisplay.current = null;
        send();
      });
    }
    if (attempt.request.action === "shown") {
      // Recheck at paint: a local answer can reveal more images while we wait.
      scheduleDisplay.current = visible;
      document.addEventListener("visibilitychange", visible);
      visible();
    } else send();
    return () => {
      active = false;
      scheduleDisplay.current = null;
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [batchId, transfer]);

  function issue(request: SurveyProgressRequest) {
    setRestored(false);
    persist({ kind: "waiting", transfer: { request } });
  }
  if (stage.kind === "invitation") return <Introduction invitation={stage.invitation} remember={remember}
    offline={offline} storageError={storageError} save={save}
    begin={() => issue(startRequest(crypto.randomUUID(), "web", stage.invitation.individual))} />;
  if (stage.kind === "waiting") return <Waiting transfer={stage.transfer} english={english} offline={offline} remember={remember}
    retry={() => setStage(retry)} forget={() => save("off")} />;

  const { step, sessionId, path, quote, position } = stage;
  const display = transfer;
  const last = step.pageIndex === study.pageCount - 1;
  function edit(next: AnswerPath, choice?: Quote) {
    if (remember && !save(savePage(study, sessionId, step.revision, next.answers, choice, position))) return;
    // A display reply may already be queued. Merge edits into its page state.
    setStage(current => current.kind === "page" && current.step === step ? { ...current, path: next, quote: choice } : current);
  }
  const device = storageError ? <p role="alert">{english
    ? "Your browser cannot update saved answers. Finish the survey in this tab."
    : "浏览器无法更新本机暂存，请在本页完成填写。"}</p> : restored && <div className="respondent-confirm">
    {remember ? <button className="respondent-clear" type="button" onClick={() => save("off")}>
      {english ? "Clear saved answers" : "清除本机暂存"}
    </button> : <p role="status">{english ? "Saved answers cleared. Stay in this tab to finish." : "已清除本机暂存，请在本页完成填写。"}</p>}
  </div>;
  const status = display && (display.failure ? <div className="respondent-confirm">
    <p role="alert">{display.failure === "limit" ? english ? "Too many requests. Wait a moment and try again." : "操作过于频繁，请稍后重试。"
      : english ? "We could not confirm the passage was displayed. Your answers are still here." : "未能确认材料已显示。你可以继续作答，翻页前请重试。"}</p>
    <button className="respondent-clear" type="button" disabled={offline}
      onClick={() => setStage(retry)}>{english ? "Retry confirmation" : "重试确认"}</button>
  </div> : <p className="respondent-empty" role="status">{english ? "Confirming that the passage was displayed…" : "正在确认材料已显示…"}</p>);
  return <ResponseForm key={step.revision} title={study.title} language={study.language} look={study.style} page={step.page} path={path}
    errors={stage.errors} offline={offline} error={stage.rejected ? english ? "Check your answers and try again." : "请检查本页答案后重试。" : undefined}
    pages={{
      pageIndex: step.pageIndex, pageCount: study.pageCount, confirming: !!display, status: <>{status}{device}</>, position,
      onTurn: (position, errors) => {
        setRestored(false);
        persist({ ...stage, position, errors, rejected: false });
      },
      onImagesChange: display ? imagesChanged : undefined,
      onBack: step.canBack ? () => issue(pageRequest(sessionId, step, "back", path.answers, crypto.randomUUID())) : undefined,
      quoteTitles: step.quoteTitles, quote, onQuote: choice => edit(path, choice),
    }} onAnswer={next => edit(next, quote)}
    onInvalid={() => setStage(current => current.kind === "page" && current.step === step ? { ...current, errors: true } : current)}
    onSubmit={() => issue(pageRequest(sessionId, step, last ? "submit" : "next", path.answers, crypto.randomUUID(), quote))} />;
}
