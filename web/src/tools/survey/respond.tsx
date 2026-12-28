import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../styles/theme.css";
import { ApiError } from "../../lib/api";
import { surveyApi, type PublicSurvey, type SurveyReceipt, type SurveySubmission } from "./api";
import { decodeResponse, submission, type ResponseDraft, type SavedResponse } from "./answers";
import { Respondent } from "./Respondent";

const batchId = location.pathname.slice(1);
const key = `noel_psc:survey:${batchId}`;

type Screen =
  | { kind: "loading"; draft?: ResponseDraft; error?: string }
  | { kind: "form"; form: PublicSurvey; draft?: ResponseDraft; error?: string }
  | { kind: "pending"; body: SurveySubmission; expiresAt: string; error?: string }
  | { kind: "done"; receipt: SurveyReceipt }
  | { kind: "stop"; title: string; reason: string; reload?: boolean };

const unknownResult = "未收到回执，暂时无法确认是否提交成功。请重试同一份答卷，不会重复收集。";

function store(value: SavedResponse | "off" | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value === "off" ? value : JSON.stringify(value));
    return true;
  } catch {
    // A full storage area must not leave a superseded branch available for recovery.
    if (value !== null) store(null);
    return false;
  }
}

function resume(): { screen: Screen; remember: boolean; storageError: boolean } {
  const start = { screen: { kind: "loading" } as Screen, remember: true, storageError: false };
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return start;
    if (raw === "off") return { ...start, remember: false };
    const saved = decodeResponse(raw, Date.now());
    if (saved) {
      const { response, expiresAt } = saved;
      // A lost receipt can still be recovered when a closed batch no longer serves its form.
      start.screen = "submissionId" in response
        ? { kind: "pending", body: response, expiresAt, error: unknownResult }
        : { kind: "loading", draft: response };
      return start;
    }
  } catch {
    // Invalid or inaccessible storage should never prevent anonymous participation.
  }
  if (!store(null)) return { ...start, remember: false, storageError: true };
  return start;
}

const initial = resume();

function unavailable(error: unknown): Screen | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 410) return { kind: "stop", title: "问卷已停止收集", reason: "本次收集已结束，不能再提交新答卷。" };
  if (error.status === 404) return { kind: "stop", title: "问卷链接已失效", reason: "请向发放者确认链接和收集时间。" };
  return null;
}

function Invitation() {
  const [screen, setScreen] = useState(initial.screen);
  const [remember, setRemember] = useState(initial.remember);
  const [storageError, setStorageError] = useState(initial.storageError);
  const [offline, setOffline] = useState(!navigator.onLine);
  const message = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (screen.kind !== "loading") message.current?.focus();
  }, [screen]);

  useEffect(() => {
    function connection() { setOffline(!navigator.onLine); }
    function restored(event: PageTransitionEvent) {
      // Back/forward cache can restore the whole form even after local saving was disabled.
      if (event.persisted && !remember) location.reload();
    }
    function changed(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return;
      setScreen(current => current.kind === "done" ? current : {
        kind: "stop", title: "本机暂存已变更", reason: "请刷新后继续，以免覆盖其他页面的填写进度。", reload: true,
      });
    }
    window.addEventListener("pageshow", restored);
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
      window.removeEventListener("storage", changed);
    };
  }, [remember]);

  useEffect(() => {
    if (screen.kind !== "loading") return;
    let active = true;
    surveyApi.form(batchId).then(form => {
      if (!active) return;
      setScreen({ ...screen, kind: "form", form });
    }, error => {
      if (!active) return;
      const stopped = unavailable(error);
      if (stopped && remember) store(null);
      setScreen(stopped ?? { kind: "stop", title: "无法打开问卷", reason: "请检查网络后重试。", reload: true });
    });
    return () => { active = false; };
  }, [screen, remember]);

  function save(value: SavedResponse | "off") {
    const ok = store(value);
    setRemember(ok && value !== "off");
    setStorageError(!ok);
  }

  async function send(body: SurveySubmission, expiresAt: string) {
    const pending = { kind: "pending", body, expiresAt } as const;
    setScreen(pending);
    try {
      const receipt = await surveyApi.submit(batchId, body);
      if (remember) store(null);
      setScreen({ kind: "done", receipt });
    } catch (error) {
      const stopped = unavailable(error);
      const status = error instanceof ApiError ? error.status : 0;
      if (stopped || status === 403 || status === 409) {
        if (remember) store(null);
        setScreen(stopped ?? { kind: "stop", title: "提交被拒绝", reason: status === 409
          ? "这份答卷已提交，无法用其他答案覆盖。" : "请从发放者提供的原始链接打开问卷。" });
      } else if (status === 400) {
        const draft = { consented: true, answers: body.answers };
        if (remember) save({ expiresAt, response: draft });
        setScreen({ kind: "loading", draft, error: "提交未通过，请检查答案后重新提交。" });
      } else {
        setScreen({ ...pending, error: status === 429 ? "提交过于频繁，请稍后重试。" : unknownResult });
      }
    }
  }

  if (screen.kind === "form") {
    const { definition, notice, expiresAt } = screen.form;
    return <Respondent definition={definition} live={{
      notice, expiresAt, draft: screen.draft, error: screen.error, remember, storageError, offline,
      save: draft => save(draft ? { expiresAt, response: draft } : "off"),
      submit: answers => {
        const body = submission(answers);
        if (remember) save({ expiresAt, response: body });
        void send(body, expiresAt);
      },
    }} />;
  }

  return (
    <div className="respondent respondent-message" ref={message} role="status" tabIndex={-1}>
      {screen.kind === "loading" && <p>正在打开问卷…</p>}
      {screen.kind === "stop" && <>
        <h1 className="respondent-title">{screen.title}</h1>
        <p>{screen.reason}</p>
        {screen.reload && <button className="respondent-submit" onClick={() => location.reload()}>重新加载</button>}
      </>}
      {screen.kind === "pending" && (screen.error ? <>
        <h1 className="respondent-title">等待确认</h1>
        <p>{screen.error}</p>
        {offline && <p>网络已断开，请联网后重试。</p>}
        <button className="respondent-submit" disabled={offline} onClick={() => void send(screen.body, screen.expiresAt)}>重试提交</button>
        {remember ? <button className="respondent-clear" onClick={() => save("off")}>清除本机暂存</button>
          : <p>本机未暂存，请留在此页重试。离开后无法找回回执。</p>}
      </> : <p>正在提交，请稍候…</p>)}
      {screen.kind === "done" && <>
        <h1 className="respondent-title">提交成功</h1>
        <p>回执号 <strong>{screen.receipt.receipt}</strong></p>
        <time dateTime={screen.receipt.submittedAt}>{new Date(screen.receipt.submittedAt).toLocaleString("zh-CN")}</time>
      </>}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <div className="survey-surface respondent-page"><Invitation /></div>,
);
