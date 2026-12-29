import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../styles/theme.css";
import { ApiError } from "../../lib/api";
import { surveyApi, type PublicSurvey, type StudyInvitation, type SurveyLanguage, type SurveyReceipt, type SurveyStyle, type SurveySubmission } from "./api";
import { surveyLook } from "./SurveyLook";
import { decodeResponse, submission, type ResponseDraft, type SavedResponse } from "./core/answers";
import { Respondent } from "./ResponseForm";
import { StudyReader } from "./StudyReader";
import { decodeStudy, type SavedStudy } from "./core/progress";
import { Sun, Moon } from "lucide-react";
import { saveStoredTheme } from "../../lib/storage";

const batchId = location.pathname.slice(1);
const key = `noel_psc:survey:${batchId}`;

type Screen =
  | { kind: "loading"; draft?: ResponseDraft; error?: string }
  | { kind: "form"; form: PublicSurvey; draft?: ResponseDraft; error?: string }
  | { kind: "study"; source: SavedStudy | StudyInvitation }
  | { kind: "pending"; body: SurveySubmission; expiresAt: string; error?: string }
  | { kind: "done"; receipt: SurveyReceipt }
  | { kind: "stop"; title: string; reason: string; reload?: boolean; translation?: string };

type Stored = SavedStudy | SavedResponse | "off" | null;
const unknownResult = "未收到回执，暂时无法确认是否提交成功。请重试同一份答卷，不会重复收集。";
let snapshot: string | null = null;

// The storage event may still be queued when a request completes in an old
// tab. Compare the current value before replacing or clearing another draft.
function store(value: Stored) {
  try {
    if (localStorage.getItem(key) !== snapshot) return "changed";
    const raw = value === null || value === "off" ? value : JSON.stringify(value);
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
    snapshot = raw;
    return "ok";
  } catch {
    // If a write exceeded the quota, never leave a stale answer branch behind.
    if (value !== null && snapshot !== null) store(null);
    return "unavailable";
  }
}

function resume(): { screen: Screen; language?: SurveyLanguage; remember: boolean; storageError: boolean } {
  const start = { screen: { kind: "loading" } as Screen, remember: true, storageError: false };
  try {
    snapshot = localStorage.getItem(key);
    if (snapshot === null) return start;
    if (snapshot === "off") return { ...start, remember: false };
    const value = JSON.parse(snapshot) as SavedStudy | SavedResponse;
    if ("study" in value) {
      const source = decodeStudy(value, Date.now());
      if (source) return { ...start, language: source.study.language, screen: { kind: "study", source } };
    } else {
      const saved = decodeResponse(value, Date.now());
      if (saved) {
        const { response, expiresAt } = saved;
        // The form itself may be closed while a lost receipt is recoverable.
        const screen: Screen = "submissionId" in response
          ? { kind: "pending", body: response, expiresAt, error: unknownResult }
          : { kind: "loading", draft: response };
        return { ...start, screen, language: "zh" };
      }
    }
  } catch {
    // Invalid or inaccessible storage should never prevent participation.
  }
  if (store(null) !== "ok") return { ...start, remember: false, storageError: true };
  return start;
}

const initial = resume();

function unavailable(status: number, language?: SurveyLanguage): Screen | null {
  const english = language === "en";
  if (status === 410) return {
    kind: "stop", title: english ? "Survey closed" : "问卷已停止收集",
    reason: english ? "This survey is no longer accepting responses." : "本次收集已结束，不能再提交新答卷。",
    translation: !language ? "This survey is no longer accepting responses." : undefined,
  };
  if (status === 404) return {
    kind: "stop", title: english ? "Survey link unavailable" : "问卷链接已失效",
    reason: english ? "Check the link and closing date with the person who invited you." : "请向发放者确认链接和收集时间。",
    translation: !language ? "Survey link unavailable. Check the link and closing date with the person who invited you." : undefined,
  };
  return null;
}

function ReaderTheme({ english }: { english: boolean }) {
  // theme-init.js reads the preference on this origin. Only a deliberate
  // choice should override the system on the next visit.
  const [dark, setDark] = useState(() => initial.storageError
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
    : document.documentElement.dataset.theme === "dark");
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  const Icon = dark ? Sun : Moon;
  const label = dark ? english ? "Switch to light mode" : "切换到白昼" : english ? "Switch to dark mode" : "切换到夜幕";
  return <button type="button" className="respondent-theme" aria-label={label} title={label}
    onPointerDown={event => event.preventDefault()} onClick={() => {
      setDark(!dark);
      saveStoredTheme("site", dark ? "light" : "dark");
    }}>
    <Icon size={19} aria-hidden/>
  </button>;
}

function Reader() {
  const [look, setLook] = useState<SurveyStyle | undefined>(() => {
    const { screen } = initial;
    if (screen.kind === "study" && "study" in screen.source) return screen.source.study.style;
  });
  const [screen, setScreen] = useState(initial.screen);
  const [language, setLanguage] = useState(initial.language);
  const [remember, setRemember] = useState(initial.remember);
  const [storageError, setStorageError] = useState(initial.storageError);
  const [offline, setOffline] = useState(!navigator.onLine);
  const message = useRef<HTMLDivElement>(null);
  const invalidated = useRef(false);
  const english = language === "en";

  useLayoutEffect(() => {
    document.documentElement.lang = english ? "en" : "zh-CN";
    document.title = english ? "Anonymous survey" : "匿名问卷";
  }, [english]);
  useLayoutEffect(() => {
    if (screen.kind !== "loading") message.current?.focus();
  }, [screen]);

  const invalidate = useCallback(() => {
    invalidated.current = true;
    setScreen(current => current.kind === "done" ? current : {
      kind: "stop", title: english ? "Saved progress changed" : "本机暂存已变更",
      reason: english ? "Reload to continue without overwriting answers from another tab." : "请刷新后继续，以免覆盖其他页面的填写进度。",
      reload: true,
    });
  }, [english]);

  useEffect(() => {
    function connection() { setOffline(!navigator.onLine); }
    function restored(event: PageTransitionEvent) {
      // A cached DOM can contain locked answers or a cleared session.
      if (event.persisted && screen.kind !== "done" && (!remember || screen.kind === "study")) location.reload();
    }
    function changed(event: StorageEvent) {
      if (event.storageArea !== localStorage || (event.key !== key && event.key !== null)) return;
      invalidate();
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
  }, [remember, screen.kind, invalidate]);

  const save = useCallback((value: Stored) => {
    if (invalidated.current) return false;
    const result = store(value);
    if (result === "changed") {
      invalidate();
      return false;
    }
    setRemember(result === "ok" && value !== "off");
    setStorageError(result !== "ok");
    return true;
  }, [invalidate]);

  const finish = useCallback((result: SurveyReceipt | 400 | 403 | 404 | 410) => {
    if (invalidated.current || (snapshot !== "off" && !save(null))) return;
    if (typeof result !== "number") setScreen({ kind: "done", receipt: result });
    else if (result === 400) setScreen({
      kind: "stop", title: english ? "Unable to restore progress" : "无法恢复填写进度",
      reason: english ? "The server could not accept this session. Reload to open the invitation again." : "服务器未接受这次填写请求，请重新打开邀请。",
      reload: true,
    });
    else setScreen(unavailable(result, language) ?? {
      kind: "stop", title: english ? "Unable to continue" : "无法继续填写",
      reason: english ? "Open the original survey link from the person who invited you." : "请从发放者提供的原始链接打开问卷。",
    });
  }, [language, english, save]);

  useEffect(() => {
    if (screen.kind !== "loading") return;
    let active = true;
    surveyApi.form(batchId).then(form => {
      if (!active || invalidated.current) return;
      if ("definition" in form) {
        setLanguage("zh");
        const draft = screen.draft;
        setScreen({ ...screen, kind: "form", form, draft: draft?.consented && draft.individual !== form.individual
          ? { consented: false, answers: draft.answers } : draft });
      } else {
        setLanguage(form.language);
        setLook(form.style);
        setScreen({ kind: "study", source: form });
      }
    }, error => {
      if (!active || invalidated.current) return;
      const stopped = unavailable(error instanceof ApiError ? error.status : 0, language);
      if (stopped && remember && !save(null)) return;
      setScreen(stopped ?? { kind: "stop", title: "无法打开问卷", reason: "请检查网络后重试。", reload: true,
        translation: !language ? "Unable to open the survey. Check your connection and reload." : undefined });
    });
    return () => { active = false; };
  }, [screen, remember, language, save]);

  async function send(body: SurveySubmission, expiresAt: string) {
    const pending = { kind: "pending", body, expiresAt } as const;
    setScreen(pending);
    try {
      const receipt = await surveyApi.submit(batchId, body);
      finish(receipt);
    } catch (error) {
      if (invalidated.current) return;
      const status = error instanceof ApiError ? error.status : 0;
      const stopped = unavailable(status, "zh");
      if (stopped || status === 403 || status === 409) {
        if (remember && !save(null)) return;
        setScreen(stopped ?? { kind: "stop", title: "提交被拒绝", reason: status === 409
          ? "这份答卷已提交，无法用其他答案覆盖。" : "请从发放者提供的原始链接打开问卷。" });
      } else if (status === 400) {
        const draft = { consented: false, answers: body.answers };
        if (remember && !save({ expiresAt, response: draft })) return;
        setScreen({ kind: "loading", draft, error: "提交未通过，请检查答案后重新提交。" });
      } else {
        setScreen({ ...pending, error: status === 429 ? "提交过于频繁，请稍后重试。" : unknownResult });
      }
    }
  }

  let content;
  if (screen.kind === "study") {
    content = <StudyReader source={screen.source} batchId={batchId} offline={offline}
      remember={remember} storageError={storageError} save={save} finish={finish} />;
  } else if (screen.kind === "form") {
    const { definition, notice, expiresAt, individual } = screen.form;
    content = <Respondent definition={definition} live={{
      notice, expiresAt, individual, draft: screen.draft, error: screen.error, remember, storageError, offline,
      save: draft => save(draft ? { expiresAt, response: draft.consented && individual ? { ...draft, individual } : draft } : "off"),
      submit: answers => {
        const body = submission(answers, crypto.randomUUID(), "web", individual);
        if (remember && !save({ expiresAt, response: body })) return;
        void send(body, expiresAt);
      },
    }} />;
  } else content = (
    <div className="respondent respondent-message" ref={message} role="status" tabIndex={-1}>
      {screen.kind === "loading" && <p>正在打开问卷… {!language && <span lang="en">Opening survey…</span>}</p>}
      {screen.kind === "stop" && <>
        <h1 className="respondent-title">{screen.title}</h1>
        <p>{screen.reason}</p>
        {screen.translation && <p lang="en">{screen.translation}</p>}
        {screen.reload && <button className="respondent-submit" onClick={() => location.reload()}>
          {english ? "Reload" : "重新加载"}{screen.translation && <span lang="en" aria-hidden="true"> / Reload</span>}
        </button>}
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
        <h1 className="respondent-title">{english ? "Survey submitted" : "提交成功"}</h1>
        <p>{english ? "Receipt number" : "回执号"} <strong>{screen.receipt.receipt}</strong></p>
        <time dateTime={screen.receipt.submittedAt}>{new Date(screen.receipt.submittedAt).toLocaleString(english ? "en" : "zh-CN")}</time>
      </>}
    </div>
  );
  return <div className="survey-surface respondent-page" {...surveyLook(look)}>
    <ReaderTheme english={english}/>
    {content}
  </div>;
}

createRoot(document.getElementById("root")!).render(<Reader/>);
