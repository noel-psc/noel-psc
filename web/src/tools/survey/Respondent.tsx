import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { PublicSurvey, SurveyDefinition, SurveyQuestion, SurveySubmission } from "./api";
import { answerPath, textLimits, type AnswerPath, type ResponseDraft } from "./answers";
import "./survey-theme.css";
import "./respondent.css";

type Answers = SurveySubmission["answers"];
type LiveSurvey = Omit<PublicSurvey, "definition"> & {
  draft?: ResponseDraft;
  remember: boolean;
  storageError: boolean;
  offline: boolean;
  error?: string;
  save: (draft: ResponseDraft | null) => void;
  submit: (answers: Answers) => void;
};

export function Respondent({ definition, live }: { definition: SurveyDefinition; live: LiveSurvey }) {
  const [path, setPath] = useState(() => answerPath(definition.pages[0].questions, live.draft?.answers ?? {}));
  const [errors, setErrors] = useState(Boolean(live.error));
  return <ResponseForm definition={definition} live={live} path={path} errors={errors} onAnswer={setPath}
    onInvalid={() => setErrors(true)} onSubmit={() => live.submit(path.answers)} />;
}

export type PreviewState = { answers: Answers; done: boolean; errors: boolean };
export const emptyPreview: PreviewState = { answers: {}, done: false, errors: false };

interface PreviewProps {
  definition: SurveyDefinition;
  state: PreviewState;
  onChange: (next: PreviewState) => void;
}

export function SurveyPreview({ definition, state, onChange }: PreviewProps) {
  const questions = definition.pages[0].questions;
  const path = answerPath(questions, state.answers);
  const complete = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (state.done) complete.current?.focus();
  }, [state.done]);

  if (state.done) {
    const hidden = questions.length - path.visible.length;
    return <div className="respondent respondent-message respondent-complete" ref={complete} role="status" tabIndex={-1}>
      <h2 className="respondent-title">试填完成</h2>
      <p>回答了 {path.answered} 题{hidden > 0 && `，有 ${hidden} 题未触发`}。本次试填未提交答卷。</p>
    </div>;
  }

  return <ResponseForm definition={definition} path={path} errors={state.errors}
    onAnswer={next => onChange({ ...state, answers: next.answers })}
    onInvalid={() => onChange({ ...state, errors: true })}
    onSubmit={() => onChange({ answers: path.answers, done: true, errors: false })} />;
}

interface FormProps {
  definition: SurveyDefinition;
  path: AnswerPath;
  errors: boolean;
  live?: LiveSurvey;
  onAnswer: (next: AnswerPath) => void;
  onInvalid: () => void;
  onSubmit: () => void;
}

function ResponseForm({ definition, path, errors, live, onAnswer, onInvalid, onSubmit }: FormProps) {
  const prefix = useId();
  const consentId = `${prefix}-consent`;
  const submitId = `${prefix}-submit`;
  const controlId = (id: string) => `${prefix}-question-${id}`;
  const page = definition.pages[0];
  const [consented, setConsented] = useState(live?.draft?.consented ?? false);
  const [serverError, setServerError] = useState(live?.error);
  const rejection = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => { rejection.current?.focus(); }, []);
  const { answers, visible, answered } = path;
  const Title = live ? "h1" : "h2";
  const PageTitle = live ? "h2" : "h3";

  function changeAnswer(id: string, value: Answers[string]) {
    const next = answerPath(page.questions, { ...answers, [id]: value });
    onAnswer(next);
    if (serverError) setServerError(undefined);
    if (live?.remember) live.save({ answers: next.answers, consented });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!visible.length || live?.offline) return;
    const first = visible.find(item => item.error);
    const target = live && !consented ? consentId : first && controlId(first.question.id);
    if (target) {
      onInvalid();
      const control = document.getElementById(target);
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: "center" });
    } else {
      onSubmit();
    }
  }

  return (
    <form className="respondent" onSubmit={submit} noValidate autoComplete="off">
      <div className="respondent-body">
        <Title className="respondent-title">{definition.title.trim() || "未命名问卷"}</Title>
        {serverError && <p ref={rejection} tabIndex={-1} role="alert">{serverError}</p>}
        {live && (
          <div className="respondent-notice">
            <p>{live.notice}</p>
            <p>匿名填写。站长可查看选项和评分汇总，以及文字回答原文。请勿填写个人身份信息。答卷保留至<time dateTime={live.expiresAt}>{new Date(live.expiresAt).toLocaleString("zh-CN", { dateStyle: "long", timeStyle: "short" })}</time>。提交前可直接退出，提交后无法自行撤回。</p>
            <label>
              <input id={consentId} type="checkbox" required checked={consented}
                aria-invalid={errors && !consented} aria-describedby={errors && !consented ? `${consentId}-error` : undefined}
                onChange={event => {
                  const checked = event.currentTarget.checked;
                  setConsented(checked);
                  if (live.remember) live.save({ answers, consented: checked });
                }} />
              我已阅读以上说明，同意参与
            </label>
            {errors && !consented && <p id={`${consentId}-error`} role="alert">请先确认参与意愿。不同意可直接关闭页面。</p>}
            <label>
              <input type="checkbox" checked={live.remember} disabled={live.storageError} aria-describedby={`${prefix}-storage`}
                onChange={event => live.save(event.currentTarget.checked ? { answers, consented } : null)} />
              在本机暂存答案
            </label>
            <p className="respondent-hint" id={`${prefix}-storage`} role="status">
              {live.storageError ? "浏览器无法暂存答案，请在本页完成填写。" : live.remember
                ? "刷新后可续填。共用设备请取消勾选，清除本机暂存。"
                : "答案只在当前页面保留，刷新或离开后无法恢复。"}
            </p>
          </div>
        )}
        {page.title.trim() && <PageTitle className="respondent-subtitle">{page.title}</PageTitle>}
        {visible.map(({ question, error }, index) => {
          const next = visible[index + 1];
          return <Question key={question.id} question={question} number={index + 1} control={controlId(question.id)}
            next={next ? controlId(next.question.id) : submitId} value={answers[question.id] ?? ""}
            error={error} errors={errors} onChange={value => changeAnswer(question.id, value)} />;
        })}
        {live?.offline && <p role="alert">网络已断开，答案尚未提交。请联网后继续。</p>}
        {visible.length ? (
          <div className="respondent-progress">
            <button className="respondent-submit" type="submit" id={submitId} disabled={live?.offline}>
              {live ? "提交问卷" : "提交试填"}
            </button>
            <p role="status">已答 {answered} / {visible.length} 题</p>
          </div>
        ) : <p className="respondent-empty">添加第一题后，可以在这里试填。</p>}
      </div>
    </form>
  );
}

interface QuestionProps {
  question: SurveyQuestion;
  number: number;
  control: string;
  next: string;
  value: Answers[string];
  error: string;
  errors: boolean;
  onChange: (value: Answers[string]) => void;
}

function Question({ question, number, control, next, value, error, errors, onChange }: QuestionProps) {
  const { type, title, id, required, options } = question;
  const limit = type === "short" || type === "long" ? textLimits[type] : 0;
  const invalid = Boolean(error) && (errors || value.length > limit);
  const labelId = `${control}-label`;
  const errorId = `${control}-error`;
  const validation = { "aria-invalid": invalid, "aria-describedby": invalid ? errorId : undefined };
  const multiple = type === "multiple";
  const clear = type === "rating" ? "评分" : "选择";
  const clearButton = !required && (type === "single" || type === "rating") && value && (
    <button type="button" className="respondent-clear" aria-label={`清除第 ${number} 题${clear}`}
      onClick={() => { onChange(""); document.getElementById(control)?.focus(); }}>清除{clear}</button>
  );

  function choose(option: string, checked: boolean) {
    if (!multiple) return onChange(option);
    const selected = Array.isArray(value) ? value : [];
    onChange(checked ? [...selected, option] : selected.filter(item => item !== option));
  }

  return (
    <fieldset className="respondent-question" data-question={id} aria-labelledby={labelId}
      aria-describedby={required || multiple ? `${control}-hint` : undefined}>
      <legend>
        <span className="respondent-number" aria-hidden="true">{number}.</span>
        <span id={labelId}>{title.trim() || `第 ${number} 题`}</span>
        {(required || multiple) && <span id={`${control}-hint`} className="respondent-required">
          {multiple && "可多选"}{multiple && required && "，"}{required && "必答"}
        </span>}
      </legend>
      {type === "rating" ? (
        <div className="respondent-rating">
          {[1, 2, 3, 4, 5].map(score => (
            <label key={score}>
              <input {...validation} type="radio" id={score === 1 ? control : undefined} name={control}
                required={required} aria-label={`${score} 分`} value={score}
                checked={value === String(score)} onChange={() => onChange(String(score))} />
              <span>{score}</span>
            </label>
          ))}
          {clearButton}
        </div>
      ) : type === "single" || multiple ? (
        <div className="respondent-choices">
          {options?.map((option, index) => (
            <label key={option.id}>
              <input {...validation} type={multiple ? "checkbox" : "radio"} id={index === 0 ? control : undefined}
                name={control} value={option.id} required={required && !multiple}
                checked={Array.isArray(value) ? value.includes(option.id) : value === option.id}
                onChange={event => choose(option.id, event.currentTarget.checked)} />
              <span>{option.title.trim() || `选项 ${index + 1}`}</span>
            </label>
          ))}
          {clearButton}
        </div>
      ) : type === "short" ? (
        <input {...validation} id={control} aria-labelledby={labelId} required={required} value={value}
          placeholder={`最多 ${limit} 字`} type="text" enterKeyHint="next" onChange={event => onChange(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            document.getElementById(next)?.focus();
          }} />
      ) : (
        <textarea {...validation} id={control} aria-labelledby={labelId} required={required} value={value}
          placeholder={`最多 ${limit} 字`} rows={3} onChange={event => onChange(event.currentTarget.value)} />
      )}
      {invalid && <p id={errorId} role="alert">{error}</p>}
    </fieldset>
  );
}
