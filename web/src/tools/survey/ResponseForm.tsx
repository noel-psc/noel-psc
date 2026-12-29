import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { ScaleGuide, ScaleTrack, inlineLabels, type Level } from "./ScaleGrid";
import type { PublicSurvey, SurveyDefinition, SurveyLanguage, SurveyOption, SurveyPage, SurveyProgressRequest, SurveyQuestion, SurveySubmission } from "./api";
import { answerPath, textLimits, toggleChoice, type AnswerPath, type ResponseDraft } from "./core/answers";
import { compactScale, fieldOptions, isGridType, isMultipleType } from "./core/fields";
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
  return <ResponseForm title={definition.title} page={definition.pages[0]} live={live} path={path} errors={errors} onAnswer={setPath}
    onInvalid={() => setErrors(true)} onSubmit={() => live.submit(path.answers)} />;
}

export function Consent({ id, english, checked, invalid, onChange }: {
  id: string; english: boolean; checked: boolean; invalid: boolean; onChange: (checked: boolean) => void;
}) {
  return <>
    <label>
      <input id={id} type="checkbox" required checked={checked} aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined} onChange={event => onChange(event.currentTarget.checked)} />
      {english ? "I have read the information above and agree to take part" : "我已阅读以上说明，同意参与"}
    </label>
    {invalid && <p id={`${id}-error`} role="alert">{english
      ? "Please confirm that you agree to take part. You can close this page if you do not wish to participate."
      : "请先确认参与意愿。不同意可直接关闭页面。"}</p>}
  </>;
}

export function Remember({ english, remember, storageError, onChange }: {
  english: boolean; remember: boolean; storageError: boolean; onChange: (checked: boolean) => void;
}) {
  const hint = useId();
  return <>
    <label>
      <input type="checkbox" checked={remember} disabled={storageError} aria-describedby={hint}
        onChange={event => onChange(event.currentTarget.checked)} />
      {english ? "Save answers on this device" : "在本机暂存答案"}
    </label>
    <p className="respondent-hint" id={hint} role="status">
      {english ? storageError ? "Your browser cannot save your progress. Finish the survey in this tab."
        : remember ? "You can resume after a reload. On a shared device, uncheck this box to remove the saved answers."
        : "You cannot resume if you reload or leave this page."
        : storageError ? "浏览器无法暂存答案，请在本页完成填写。" : remember
          ? "刷新后可续填。共用设备请取消勾选，清除本机暂存。"
          : "刷新或离开本页后无法续填。"}
    </p>
  </>;
}

type Quote = SurveyProgressRequest["quote"];
interface Pagination {
  pageIndex: number;
  pageCount: number;
  onBack?: () => void;
  quoteTitles?: string[];
  quote?: Quote;
  onQuote: (choice: Quote) => void;
  confirming?: boolean;
  status?: ReactNode;
  storage?: ReactNode;
}

function QuotePermission({ english, pages, id }: { english: boolean; pages: Pagination; id: string }) {
  return <fieldset className="respondent-quote" aria-describedby={`${id}-scope`}>
    <legend>{english ? "Anonymous quotes (optional)" : "匿名摘引许可（自愿）"}</legend>
    <div id={`${id}-scope`}>
      <p>{english ? "May the researcher quote your written answers to these questions anonymously?"
        : "你是否允许研究者匿名摘引你对以下题目的文字回答？"}</p>
      <ul>{pages.quoteTitles?.map((title, index) => <li key={index}>{title}</li>)}</ul>
      <p>{english ? "You can submit either way. Leaving this blank gives no permission."
        : "拒绝或不选都可以提交。未明确允许的回答不会被摘引。"}</p>
    </div>
    <div className="respondent-choices">
      <label><input type="radio" id={id} name={id} checked={pages.quote === "allow"} onChange={() => pages.onQuote("allow")} />
        {english ? "Allow anonymous quotes" : "允许匿名摘引"}</label>
      <label><input type="radio" name={id} checked={pages.quote === "deny"} onChange={() => pages.onQuote("deny")} />
        {english ? "Do not allow anonymous quotes" : "不允许匿名摘引"}</label>
      {pages.quote && <button className="respondent-clear" type="button" onClick={() => {
        pages.onQuote(undefined);
        document.getElementById(id)?.focus();
      }}>{english ? "Clear quote choice" : "清除摘引选择"}</button>}
    </div>
  </fieldset>;
}

interface FormProps {
  title: string;
  page: SurveyPage;
  questions?: SurveyQuestion[];
  language?: SurveyLanguage;
  preview?: { submit: string; empty: string };
  pages?: Pagination;
  path: AnswerPath;
  errors: boolean;
  live?: LiveSurvey;
  offline?: boolean;
  error?: string;
  onAnswer: (next: AnswerPath) => void;
  onInvalid: () => void;
  onSubmit: () => void;
}

export function ResponseForm({ title, page, questions, language = "zh", preview, pages, path, errors, live,
  offline = live?.offline, error = live?.error, onAnswer, onInvalid, onSubmit }: FormProps) {
  const prefix = useId();
  const consentId = `${prefix}-consent`;
  const submitId = `${prefix}-submit`;
  const controlId = (id: string) => `${prefix}-question-${id}`;
  const quoteId = `${prefix}-quote`;
  const english = language === "en";
  const last = !pages || pages.pageIndex === pages.pageCount - 1;
  const askQuote = last && !!pages?.quoteTitles?.length;
  const disabled = offline || pages?.confirming;
  const [consented, setConsented] = useState(live?.draft?.consented ?? false);
  const [serverError, setServerError] = useState(error);
  const rejection = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pageIndex = pages?.pageIndex;
  const previous = useRef(pageIndex);
  const previewing = !!preview;
  useLayoutEffect(() => {
    if (rejection.current) rejection.current.focus();
    else if (pageIndex !== undefined && (!previewing || previous.current !== pageIndex)) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    }
    previous.current = pageIndex;
  }, [pageIndex, previewing]);
  const { answers, visible, eligible, answered } = path;
  const hasGrid = page.questions.some(question => isGridType(question.type));
  const Title = preview ? "h2" : "h1";
  const PageTitle = preview ? "h3" : "h2";
  const submitLabel = !last ? page.lockAfter ? english ? "Lock answers and continue" : "确认锁答并继续"
    : english ? "Next page" : "下一页" : preview ? preview.submit
    : english ? "Submit survey" : "提交问卷";

  function changeAnswer(id: string, value: Answers[string]) {
    const next = answerPath(questions ?? page.questions, { ...answers, [id]: value }, language, questions ? page : undefined);
    onAnswer(next);
    if (serverError) setServerError(undefined);
    if (live?.remember) live.save({ answers: next.answers, consented });
  }

  function proceed(back = false) {
    if ((!pages && !eligible) || disabled) return;
    // Back may save a partial page, but cannot save overlong text.
    const first = visible.find(item => item.error && (!back || item.fields.some(field => field.tooLong)))?.fields.find(field => field.error);
    const target = live && !consented ? consentId : first && controlId(first.key);
    if (target) {
      onInvalid();
      const control = document.getElementById(target);
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: "center" });
    } else if (back) pages?.onBack?.();
    else onSubmit();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    proceed();
  }

  return (
    <form className="respondent" lang={english ? "en" : "zh-CN"} data-grid={hasGrid || undefined} onSubmit={submit} noValidate autoComplete="off">
      <div className="respondent-body">
        <Title ref={heading} tabIndex={pages ? -1 : undefined} className="respondent-title">{title.trim() || (english ? "Untitled survey" : "未命名问卷")}</Title>
        {serverError && <p ref={rejection} tabIndex={-1} role="alert">{serverError}</p>}
        {live && (
          <div className="respondent-notice">
            <p>{live.notice}</p>
            <p>匿名填写。站长可查看选项和评分汇总，以及文字回答原文。请勿填写个人身份信息。答卷保留至<time dateTime={live.expiresAt}>{new Date(live.expiresAt).toLocaleString("zh-CN", { dateStyle: "long", timeStyle: "short" })}</time>。提交前可直接退出，提交后无法自行撤回。</p>
            <Consent id={consentId} english={false} checked={consented} invalid={errors && !consented} onChange={checked => {
              setConsented(checked);
              if (live.remember) live.save({ answers, consented: checked });
            }} />
            <Remember english={false} remember={live.remember} storageError={live.storageError}
              onChange={checked => live.save(checked ? { answers, consented } : null)} />
          </div>
        )}
        {pages ? <div className="respondent-page-heading">
          <p>{english ? `Page ${pages.pageIndex + 1} of ${pages.pageCount}` : `第 ${pages.pageIndex + 1} / ${pages.pageCount} 页`}</p>
          {page.title.trim() && <PageTitle>{page.title}</PageTitle>}
        </div> : page.title.trim() && <PageTitle className="respondent-subtitle">{page.title}</PageTitle>}
        {visible.map((block, index) => {
          const { question } = block;
          if (question.type === "material") {
            return <section key={question.id} className="respondent-material" data-question={question.id}>
              <PageTitle tabIndex={-1} id={controlId(question.id)}>{question.title.trim() || (english ? "Reading passage" : "阅读材料")}</PageTitle>
              <p>{question.body}</p>
            </section>;
          }
          const next = visible[index + 1];
          return <Question key={question.id} english={english} block={block} controlId={controlId}
            next={next ? controlId(next.fields[0]?.key ?? next.question.id) : askQuote ? quoteId : submitId}
            answers={answers} errors={errors} onChange={changeAnswer} />;
        })}
        {pages && !visible.length && <p className="respondent-empty">{english ? "No questions apply on this page." : "本页没有需要回答的问题。"}</p>}
        {askQuote && pages && <QuotePermission english={english} pages={pages} id={quoteId} />}
        {pages?.status}
        {offline && <p role="alert">{english ? "You are offline. Reconnect to continue." : "网络已断开，答案尚未提交。请联网后继续。"}</p>}
        {!last && page.lockAfter && <p className="respondent-lock" id={`${prefix}-lock`}>{english
          ? "After you continue, you cannot go back to change answers on this page or earlier pages."
          : "继续后不能返回修改本页及之前的答案。"}</p>}
        {pages || eligible ? (
          <div className="respondent-progress">
            {pages?.onBack && <button type="button" className="respondent-clear" disabled={disabled}
              onClick={() => proceed(true)}>{english ? "Previous page" : "上一页"}</button>}
            <button className="respondent-submit" type="submit" id={submitId} disabled={disabled}
              aria-describedby={!last && page.lockAfter ? `${prefix}-lock` : undefined}>{submitLabel}</button>
            {eligible > 0 && <p role="status">{english ? `${answered} of ${eligible} answered` : `已答 ${answered} / ${eligible} ${hasGrid ? "项" : "题"}`}</p>}
          </div>
        ) : preview && <p className="respondent-empty">{preview.empty}</p>}
        {pages?.storage}
      </div>
    </form>
  );
}

function MaterialReview({ material, anchor, english, close }: {
  material: SurveyQuestion; anchor: HTMLButtonElement; english: boolean; close: () => void;
}) {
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
        <h2 id={title}>{material.title.trim() || (english ? "Reading passage" : "阅读材料")}</h2>
        <p>{material.body}</p>
      </article>
      <footer><button type="button" className="respondent-clear" onClick={close}>{english ? "Continue answering" : "继续作答"}</button></footer>
    </div>
  </dialog>;
}

type Block = AnswerPath["visible"][number];

interface QuestionProps {
  english: boolean;
  block: Block;
  controlId: (key: string) => string;
  next: string;
  answers: Answers;
  errors: boolean;
  onChange: (key: string, value: Answers[string]) => void;
}

function optionLabel(option: SurveyOption, index: number, english: boolean) {
  return option.title.trim() || (english ? `Option ${index + 1}` : `选项 ${index + 1}`);
}

function points(n: number, english: boolean) {
  return english ? `${n} ${n === 1 ? "point" : "points"}` : `${n} 分`;
}

interface ScalePresentation {
  levels: Level[];
  compact: boolean;
  inline: boolean;
  labelled: boolean;
}

function scalePresentation(question: SurveyQuestion, english: boolean): ScalePresentation {
  const levels = question.options!.map((option, index) => {
    const score = index + 1;
    const label = optionLabel(option, index, english);
    const description = label === String(score) ? "" : label;
    return { id: option.id, score, description, name: description ? `${points(score, english)} ${label}` : label };
  });
  const compact = compactScale(question);
  return { levels, compact, inline: compact && inlineLabels(levels), labelled: compact && levels.some(level => level.description) };
}

function Question({ english, block, controlId, next, answers, errors, onChange }: QuestionProps) {
  const [review, setReview] = useState<HTMLButtonElement>();
  const { number, material } = block;
  const { id, label, title, type, required, maxSelections } = block.question;
  const control = controlId(id);
  const grid = isGridType(type);
  const scale = type === "scale" ? scalePresentation(block.question, english) : undefined;
  const compact = grid && !scale && block.question.options!.every(option => option.title.length <= 28 && !option.title.includes("\n"));
  const multiple = isMultipleType(type);
  const selection = maxSelections ? `最多选 ${maxSelections} 项` : "可多选";
  const englishSelection = maxSelections ? `Choose up to ${maxSelections}` : "Choose all that apply";
  const uniform = scale && block.fields.every(field => field.required === required);
  const hint = uniform ? english ? required ? "All rows required" : "Optional" : required ? "各行必答" : "选答"
    : english ? grid ? multiple ? `${englishSelection} per row` : "Choose one per row"
    : multiple ? `${englishSelection}${required ? " (required)" : ""}` : required ? "Required" : ""
    : grid ? multiple ? `每行${selection}` : "每行单选"
    : multiple ? `${selection}${required ? "，必答" : ""}` : required ? "必答" : "";

  return <fieldset className="respondent-question" data-question={id} data-compact={compact || undefined} data-uniform={uniform || undefined} aria-labelledby={`${control}-label`}
    data-ruling={scale?.compact || undefined} style={scale?.compact ? { "--columns": scale.levels.length } as CSSProperties : undefined}
    aria-describedby={hint ? `${control}-hint` : undefined}>
    <legend>
      <span className="respondent-heading">
        <span>
          <span id={`${control}-label`}>
            <span className="respondent-number" aria-hidden={!label}>{label ?? `${number}.`}</span>{" "}
            <span>{title.trim() || (!label && (english ? `Question ${number}` : `第 ${number} 题`))}</span>
          </span>
          {hint && <span id={`${control}-hint`} className="respondent-required">{hint}</span>}
        </span>
        {material && <button type="button" className="respondent-recall" aria-haspopup="dialog"
          onClick={event => setReview(event.currentTarget)}>{english ? "Review passage" : "回看材料"}</button>}
      </span>
    </legend>
    {scale?.compact && <ScaleGuide {...scale} fields={block.fields} answers={answers} english={english} />}
    {block.fields.map((field, index) => <AnswerField key={field.key} english={english} question={block.question} field={field} scale={scale}
      rowNumber={index + 1} number={number} control={controlId(field.key)} next={next} value={answers[field.key] ?? ""}
      errors={errors} onChange={value => onChange(field.key, value)} />)}
    {review && material && <MaterialReview material={material} english={english} anchor={review} close={() => setReview(undefined)} />}
  </fieldset>;
}

interface FieldProps {
  english: boolean;
  question: SurveyQuestion;
  field: Block["fields"][number];
  scale?: ScalePresentation;
  number: number;
  rowNumber: number;
  control: string;
  next: string;
  value: Answers[string];
  errors: boolean;
  onChange: (value: Answers[string]) => void;
}

type ScaleProps = Pick<FieldProps, "english" | "field" | "control" | "value" | "onChange"> & {
  scale: ScalePresentation;
  errorId?: string;
};

function ScaleChoices({ english, field, control, value, onChange, scale, errorId }: ScaleProps) {
  const { levels, compact, labelled } = scale;
  const special = field.row?.special;
  const selected = labelled && !scale.inline && value ? levels.find(level => level.id === value) : undefined;
  const specialLabel = special && optionLabel(special, levels.length, english);

  function radio(id: string, name: string) {
    return <input type="radio" id={id === levels[0].id ? control : undefined} name={control} value={id}
      aria-label={name} aria-invalid={!!errorId} aria-describedby={errorId} required={field.required}
      checked={value === id} onChange={() => onChange(id)} />;
  }

  function renderChoice(level: Level) {
    return <label key={level.id}>
      {radio(level.id, level.name)}
      <span className="respondent-mark">{level.score}</span>
      {level.description && <span className="respondent-definition">{level.description}</span>}
    </label>;
  }
  return <div className="respondent-scale" data-axis={compact || undefined}>
    {compact ? <ScaleTrack levels={levels} value={value} renderChoice={renderChoice} />
      : <div className="respondent-levels">{levels.map(renderChoice)}</div>}
    {labelled && !scale.inline && <div className="respondent-meaning" aria-hidden="true">{selected?.name}</div>}
    {special && specialLabel && <div className="respondent-choices">
      <label data-special>{radio(special.id, specialLabel)}<span>{specialLabel}</span></label>
    </div>}
  </div>;
}

function AnswerField({ english, question, field, scale, number, rowNumber, control, next, value, errors, onChange }: FieldProps) {
  const [blocked, setBlocked] = useState<string>();
  const { type, maxSelections } = question;
  const { row, required, error } = field;
  const limit = type === "short" || type === "long" ? textLimits[type] : 0;
  const invalid = Boolean(error) && (errors || !!field.tooLong);
  const labelId = `${control}-label`;
  const errorId = `${control}-error`;
  const validation = { "aria-invalid": invalid, "aria-describedby": invalid ? errorId : undefined };
  const multiple = isMultipleType(type);
  const clear = english ? type === "rating" ? "rating" : "selection" : type === "rating" ? "评分" : "选择";
  const rowTitle = row && (row.title.trim() || (english ? `Row ${rowNumber}` : `第 ${rowNumber} 行`));
  const placeholder = english ? `Up to ${limit} characters` : `最多 ${limit} 字`;
  const clearButton = !required && !multiple && !limit && value && (
    <button type="button" className="respondent-clear" aria-label={english
      ? `Clear ${clear} for question ${question.label ?? number}${rowTitle ? `, ${rowTitle}` : ""}`
      : `清除${question.label ?? `第 ${number} 题`}${rowTitle ?? ""}${clear}`}
      onClick={() => { onChange(""); document.getElementById(control)?.focus(); }}>{english ? `Clear ${clear}` : `清除${clear}`}</button>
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
    const choices = scale ? <ScaleChoices english={english} field={field} scale={scale} control={control}
      value={value} onChange={onChange} errorId={validation["aria-describedby"]} /> : <div className="respondent-choices">
      {fieldOptions(question, row).map((option, index) => {
        const label = optionLabel(option, index, english);
        const warning = blocked === option.id && value.length === maxSelections;
        const note = warning ? english ? `Choose up to ${maxSelections}. Deselect one first.` : `最多选 ${maxSelections} 项，请先取消一项。`
          : option.exclusive ? english ? "Select on its own" : "单独选择" : "";
        const noteId = note ? `${control}-note-${option.id}` : undefined;
        return <label key={option.id} data-special={option.id === row?.special?.id || undefined}>
          <input type={multiple ? "checkbox" : "radio"} id={index === 0 ? control : undefined}
            aria-label={label} aria-invalid={invalid}
            aria-describedby={invalid && noteId ? `${errorId} ${noteId}` : noteId ?? validation["aria-describedby"]}
            name={control} value={option.id} required={required && !multiple}
            checked={Array.isArray(value) ? value.includes(option.id) : value === option.id}
            onChange={() => choose(option)} />
          <span>{label}{note && <small id={noteId} role={warning ? "alert" : undefined}>{note}</small>}</span>
        </label>;
      })}
      {!row && clearButton}
    </div>;
    if (!row) return <>{choices}{message}</>;
    if (scale?.compact) return <div role="group" className="respondent-row scale-line" data-row={row.id}
      aria-labelledby={labelId} aria-describedby={`${control}-hint`}>
      <div className="scale-prompt">
        <span className="scale-index" aria-hidden="true">{String(rowNumber).padStart(2, "0")}</span>
        <div><span id={labelId}>{rowTitle}</span>
          <span className="respondent-required" id={`${control}-hint`}>{english ? required ? "Required" : "Optional" : required ? "必答" : "选答"}</span>
          {message}
        </div>
        {!required && <span className="scale-clear">{clearButton}</span>}
      </div>
      {choices}
    </div>;
    return <fieldset className="respondent-row" data-row={row.id} aria-labelledby={labelId} aria-describedby={`${control}-hint`}>
      <legend>
        <span id={labelId}>{rowTitle}</span>
        <span className="respondent-required" id={`${control}-hint`}>{english ? required ? "Required" : "Optional" : required ? "必答" : "选答"}</span>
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
                required={required} aria-label={points(score, english)} value={score}
                checked={value === String(score)} onChange={() => onChange(String(score))} />
              <span>{score}</span>
            </label>
          ))}
          {clearButton}
        </div>
      ) : type === "short" ? (
        <input {...validation} id={control} aria-labelledby={labelId} required={required} value={value}
          placeholder={placeholder} type="text" enterKeyHint="next" onChange={event => onChange(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            document.getElementById(next)?.focus();
          }} />
      ) : (
        <textarea {...validation} id={control} aria-labelledby={labelId} required={required} value={value}
          placeholder={placeholder} rows={3} onChange={event => onChange(event.currentTarget.value)} />
      )}
      {message}
    </>
  );
}
