import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { PublicSurvey, SurveyDefinition, SurveyOption, SurveyQuestion, SurveySubmission } from "./api";
import { answerPath, textLimits, toggleChoice, type AnswerPath, type ResponseDraft } from "./answers";
import { answerFieldCount, fieldOptions, isGridType, isMultipleType } from "./surveyModel";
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
  const restored = useRef(live.draft);
  useLayoutEffect(() => {
    // Scrub stale rows from local storage on recovery, even before the first click.
    const draft = restored.current;
    if (!draft || !live.remember) return;
    restored.current = undefined;
    for (const key in draft.answers) {
      if (!Object.hasOwn(draft.answers, key)) continue;
      const before = draft.answers[key];
      const after = path.answers[key];
      if (before === after || (Array.isArray(before) && Array.isArray(after) && before.length === after.length &&
        before.every((id, index) => after[index] === id))) continue;
      live.save({ answers: path.answers, consented: draft.consented });
      break;
    }
  }, [live, path.answers]);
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
    const hidden = answerFieldCount(questions) - path.eligible;
    const unit = questions.some(question => isGridType(question.type)) ? "项" : "题";
    return <div className="respondent respondent-message respondent-complete" ref={complete} role="status" tabIndex={-1}>
      <h2 className="respondent-title">试填完成</h2>
      <p>回答了 {path.answered} {unit}{hidden > 0 && `，有 ${hidden} ${unit}未触发`}。本次试填未提交答卷。</p>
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
  const { answers, visible, eligible, answered } = path;
  const hasGrid = page.questions.some(question => isGridType(question.type));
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
    if (!eligible || live?.offline) return;
    const first = visible.find(item => item.error)?.fields.find(field => field.error);
    const target = live && !consented ? consentId : first && controlId(first.key);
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
    <form className="respondent" data-grid={hasGrid || undefined} onSubmit={submit} noValidate autoComplete="off">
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
        {visible.map((block, index) => {
          const { question } = block;
          if (question.type === "material") {
            return <section key={question.id} className="respondent-material" data-question={question.id}>
              <PageTitle tabIndex={-1} id={controlId(question.id)}>{question.title.trim() || "阅读材料"}</PageTitle>
              <p>{question.body}</p>
            </section>;
          }
          const next = visible[index + 1];
          return <Question key={question.id} block={block} controlId={controlId}
            next={next ? controlId(next.fields[0]?.key ?? next.question.id) : submitId}
            answers={answers} errors={errors} onChange={changeAnswer} />;
        })}
        {live?.offline && <p role="alert">网络已断开，答案尚未提交。请联网后继续。</p>}
        {eligible ? (
          <div className="respondent-progress">
            <button className="respondent-submit" type="submit" id={submitId} disabled={live?.offline}>
              {live ? "提交问卷" : "提交试填"}
            </button>
            <p role="status">已答 {answered} / {eligible} {hasGrid ? "项" : "题"}</p>
          </div>
        ) : <p className="respondent-empty">添加第一题后，可以在这里试填。</p>}
      </div>
    </form>
  );
}

function MaterialReview({ material, anchor, close }: { material: SurveyQuestion; anchor: HTMLButtonElement; close: () => void }) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const box = dialog.current!;
    box.showModal();
    return () => {
      box.close();
      if (anchor.isConnected) anchor.focus({ preventScroll: true });
    };
  }, [anchor]);

  return <dialog className="respondent-review" ref={dialog} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === dialog.current) close(); }}>
    <div>
      <article className="respondent-material" tabIndex={0}>
        <h2 id={title}>{material.title.trim() || "阅读材料"}</h2>
        <p>{material.body}</p>
      </article>
      <footer><button type="button" className="respondent-clear" onClick={close}>继续作答</button></footer>
    </div>
  </dialog>;
}

type Block = AnswerPath["visible"][number];

interface QuestionProps {
  block: Block;
  controlId: (key: string) => string;
  next: string;
  answers: Answers;
  errors: boolean;
  onChange: (key: string, value: Answers[string]) => void;
}

function Question({ block, controlId, next, answers, errors, onChange }: QuestionProps) {
  const [review, setReview] = useState<HTMLButtonElement>();
  const { number, material } = block;
  const { id, title, type, required, maxSelections } = block.question;
  const control = controlId(id);
  const grid = isGridType(type);
  // Keep a single reading order for the whole block, even if just one
  // descriptor is a sentence. Short labels have room for about three lines.
  const compact = grid && block.question.options!.every(option => option.title.length <= 28 && !option.title.includes("\n"));
  const multiple = isMultipleType(type);
  const selection = maxSelections ? `最多选 ${maxSelections} 项` : "可多选";
  const hint = grid ? multiple ? `每行${selection}` : "每行单选"
    : multiple ? `${selection}${required ? "，必答" : ""}` : required ? "必答" : "";

  return <fieldset className="respondent-question" data-question={id} data-compact={compact || undefined} aria-labelledby={`${control}-label`}
    aria-describedby={hint ? `${control}-hint` : undefined}>
    <legend>
      <span className="respondent-heading">
        <span>
          <span className="respondent-number" aria-hidden="true">{number}.</span>
          <span id={`${control}-label`}>{title.trim() || `第 ${number} 题`}</span>
          {hint && <span id={`${control}-hint`} className="respondent-required">{hint}</span>}
        </span>
        {material && <button type="button" className="respondent-recall" aria-haspopup="dialog"
          onClick={event => setReview(event.currentTarget)}>回看材料</button>}
      </span>
    </legend>
    {block.fields.map((field, index) => <AnswerField key={field.key} question={block.question} field={field}
      rowNumber={index + 1} number={number} control={controlId(field.key)} next={next} value={answers[field.key] ?? ""}
      errors={errors} onChange={value => onChange(field.key, value)} />)}
    {review && material && <MaterialReview material={material} anchor={review} close={() => setReview(undefined)} />}
  </fieldset>;
}

interface FieldProps {
  question: SurveyQuestion;
  field: Block["fields"][number];
  number: number;
  rowNumber: number;
  control: string;
  next: string;
  value: Answers[string];
  errors: boolean;
  onChange: (value: Answers[string]) => void;
}

function AnswerField({ question, field, number, rowNumber, control, next, value, errors, onChange }: FieldProps) {
  const [blocked, setBlocked] = useState<string>();
  const { type, maxSelections } = question;
  const { row, required, error } = field;
  const limit = type === "short" || type === "long" ? textLimits[type] : 0;
  const invalid = Boolean(error) && (errors || value.length > limit);
  const labelId = `${control}-label`;
  const errorId = `${control}-error`;
  const validation = { "aria-invalid": invalid, "aria-describedby": invalid ? errorId : undefined };
  const multiple = isMultipleType(type);
  const clear = type === "rating" ? "评分" : "选择";
  const rowTitle = row && (row.title.trim() || `第 ${rowNumber} 行`);
  const clearButton = !required && !multiple && !limit && value && (
    <button type="button" className="respondent-clear" aria-label={`清除第 ${number} 题${rowTitle ?? ""}${clear}`}
      onClick={() => { onChange(""); document.getElementById(control)?.focus(); }}>清除{clear}</button>
  );
  const message = invalid && <p id={errorId} role="alert">{error}</p>;

  function choose(option: SurveyOption) {
    if (!multiple) return onChange(option.id);
    const selected = toggleChoice(question, Array.isArray(value) ? value : [], option);
    if (!selected) return setBlocked(option.id);
    setBlocked(undefined);
    onChange(selected);
  }

  if (row || multiple || type === "single") {
    const choices = <div className="respondent-choices">
      {fieldOptions(question, row).map((option, index) => {
        const label = option.title.trim() || `选项 ${index + 1}`;
        const score = type === "scale" && option.id !== row?.special?.id ? `${index + 1} 分` : "";
        const warning = blocked === option.id && value.length === maxSelections;
        const note = warning ? `最多选 ${maxSelections} 项，请先取消一项。` : option.exclusive ? "单独选择" : "";
        const noteId = note ? `${control}-note-${option.id}` : undefined;
        return <label key={option.id} data-special={option.id === row?.special?.id || undefined}>
          <input type={multiple ? "checkbox" : "radio"} id={index === 0 ? control : undefined}
            aria-label={score ? `${score} ${label}` : label} aria-invalid={invalid}
            aria-describedby={invalid && noteId ? `${errorId} ${noteId}` : noteId ?? validation["aria-describedby"]}
            name={control} value={option.id} required={required && !multiple}
            checked={Array.isArray(value) ? value.includes(option.id) : value === option.id}
            onChange={() => choose(option)} />
          {score && <span className="respondent-score">{score}</span>}
          <span>{label}{note && <small id={noteId} role={warning ? "alert" : undefined}>{note}</small>}</span>
        </label>;
      })}
      {!row && clearButton}
    </div>;
    if (!row) return <>{choices}{message}</>;
    return <fieldset className="respondent-row" data-row={row.id} aria-labelledby={labelId} aria-describedby={`${control}-hint`}>
      <legend>
        <span id={labelId}>{rowTitle}</span>
        <span className="respondent-required" id={`${control}-hint`}>{required ? "必答" : "选答"}</span>
      </legend>
      {message}
      {choices}
      {clearButton}
    </fieldset>;
  }

  return (
    <>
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
      {message}
    </>
  );
}
