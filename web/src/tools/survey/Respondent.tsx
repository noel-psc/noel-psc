import { useId, useState, type FormEvent } from "react";
import type { PublicSurvey, SurveyDefinition } from "./api";
import { answerPath, type ResponseDraft } from "./answers";
import "./respondent.css";

type LiveSurvey = Omit<PublicSurvey, "definition"> & {
  draft?: ResponseDraft;
  remember: boolean;
  storageError: boolean;
  offline: boolean;
  error?: string;
  save: (draft: ResponseDraft | null) => void;
  submit: (answers: ResponseDraft["answers"]) => void;
};

export function Respondent({ definition, live }: { definition: SurveyDefinition; live?: LiveSurvey }) {
  const prefix = useId();
  const page = definition.pages[0];
  const [path, setPath] = useState(() => answerPath(page.questions, live?.draft?.answers ?? {}));
  const [consented, setConsented] = useState(live?.draft?.consented ?? false);
  const [showErrors, setShowErrors] = useState(false);
  const [complete, setComplete] = useState(false);
  const { answers, visible, answered } = path;
  const Title = live ? "h1" : "h2";
  const PageTitle = live ? "h2" : "h3";

  function changeAnswer(id: string, value: string) {
    const next = answerPath(page.questions, { ...answers, [id]: value });
    setPath(next);
    if (live?.remember) live.save({ answers: next.answers, consented });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setShowErrors(true);
    const first = visible.find(item => item.error);
    if (live && !consented) {
      document.getElementById(prefix)?.focus();
    } else if (first) {
      document.getElementById(`${prefix}-${first.question.id}`)?.focus();
    } else if (live) {
      live.submit(answers);
    } else {
      setComplete(true);
    }
  }

  if (complete) return <div className="respondent" role="status"><h2 className="respondent-title">试填完成</h2></div>;

  return (
    <form className="respondent" onSubmit={submit} noValidate autoComplete="off">
      <Title className="respondent-title">{definition.title.trim() || "未命名问卷"}</Title>
      {live && (
        <div className="respondent-notice">
          <p>{live.notice}</p>
          <p>匿名填写，站长可查看评分汇总和问答原文。请勿填写个人身份信息。答卷保留至<time dateTime={live.expiresAt}>{new Date(live.expiresAt).toLocaleString("zh-CN", { dateStyle: "long", timeStyle: "short" })}</time>。提交前可直接退出，提交后无法自行撤回。</p>
          <label>
            <input id={prefix} type="checkbox" required checked={consented}
              aria-invalid={showErrors && !consented} aria-describedby={showErrors && !consented ? `${prefix}-consent-error` : undefined}
              onChange={event => {
                const checked = event.target.checked;
                setConsented(checked);
                if (live.remember) live.save({ answers, consented: checked });
              }} />
            我已阅读以上说明，同意参与
          </label>
          {showErrors && !consented && <p id={`${prefix}-consent-error`} role="alert">请先确认参与意愿。不同意可直接关闭页面。</p>}
          <label>
            <input type="checkbox" checked={live.remember} disabled={live.storageError}
              onChange={event => live.save(event.target.checked ? { answers, consented } : null)} />
            在本机暂存答案
          </label>
          <p className="respondent-hint" role="status">
            {live.storageError ? "浏览器无法暂存答案，请在本页完成填写。" : live.remember
              ? "刷新后可续填。共用设备请取消勾选，清除本机暂存。"
              : "答案只在当前页面保留，刷新或离开后无法恢复。"}
          </p>
        </div>
      )}
      <div className="respondent-progress">
        <PageTitle>{page.title.trim() || "问卷内容"}</PageTitle>
        <p role="status">已答 {answered} / {visible.length} 题</p>
      </div>
      {visible.map(({ question, error }, index) => {
        const { id, title, type, required } = question;
        const control = `${prefix}-${id}`;
        const label = title.trim() || `第 ${index + 1} 题`;
        const value = answers[id] ?? "";
        const invalid = Boolean(error) && (showErrors || value.length > 2000);
        const describedBy = invalid ? `${control}-error` : undefined;
        return (
          <fieldset key={id} className="respondent-question" aria-labelledby={`${control}-label`}>
            <legend>
              <span className="respondent-number" aria-hidden="true">{index + 1}.</span>
              <span id={`${control}-label`}>{label}</span>
              <span className="respondent-required">{required ? "必答" : "选答"}</span>
            </legend>
            {type === "rating" ? (
              <div className="respondent-rating">
                {[1, 2, 3, 4, 5].map(score => (
                  <label key={score}>
                    <input type="radio" id={score === 1 ? control : undefined} name={control}
                      required={required} aria-label={`${score} 分`} aria-invalid={invalid} aria-describedby={describedBy}
                      value={score} checked={value === String(score)} onChange={() => changeAnswer(id, String(score))} />
                    <span>{score}</span>
                  </label>
                ))}
                {!required && value && (
                  <button type="button" aria-label={`清除第 ${index + 1} 题评分`} onClick={() => changeAnswer(id, "")}>清除评分</button>
                )}
              </div>
            ) : (
              <textarea id={control} aria-labelledby={`${control}-label`} aria-invalid={invalid} aria-describedby={describedBy}
                required={required} rows={4} value={value} onChange={event => changeAnswer(id, event.target.value)} />
            )}
            {invalid && <p id={describedBy} role="alert">{error}</p>}
          </fieldset>
        );
      })}
      {live?.error && <p role="alert">{live.error}</p>}
      {live?.offline && <p role="alert">网络已断开，答案尚未提交。请联网后继续。</p>}
      {visible.length ? (
        <button className="respondent-submit" type="submit" disabled={live?.offline}>提交问卷</button>
      ) : <p>请先返回编辑，添加题目。</p>}
    </form>
  );
}
