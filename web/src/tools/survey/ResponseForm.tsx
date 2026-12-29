import { useCallback, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ScaleProgress, ScaleTrack, type Level } from "./ScaleAnswers";
import { FormattedText, SurveyFigure, SurveyPresentation } from "./SurveyContent";
import { surveyLook } from "./SurveyLook";
import type { PublicSurvey, SurveyDefinition, SurveyLanguage, SurveyOption, SurveyPage, SurveyProgressRequest, SurveyQuestion, SurveyStyle, SurveySubmission } from "./api";
import { answerPath, textLimits, toggleChoice, type AnswerPath, type ResponseDraft } from "./core/answers";
import { fieldOptions, isGridType, isMultipleType, matrixColumns, scaleLayout } from "./core/fields";
import { focusFrame, navigation } from "./core/focus";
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
  position?: string;
  onTurn: (position: string, errors: boolean) => void;
  onBack?: () => void;
  quoteTitles?: string[];
  quote?: Quote;
  onQuote: (choice: Quote) => void;
  confirming?: boolean;
  onImagesChange?: (ready: boolean) => void;
  status?: ReactNode;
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

// Position within this page, not an answer count. A conditional block can
// appear or disappear without changing the server's page or lock boundary.
function WalkPosition({ path, index, english }: { path: AnswerPath; index: number; english: boolean }) {
  const count = path.visible.length;
  if (count < 2) return null;
  return <div className="survey-route">
    <div aria-hidden="true" data-dense={count > 14 || undefined}>
      {path.visible.map((block, i) => <i key={block.question.id} data-position={i < index ? "past" : i === index ? "here" : undefined}/>)}
    </div>
    <span>{english ? `Step ${index + 1} of ${count}` : `本页第 ${index + 1} / ${count} 步`}</span>
  </div>;
}

interface FormProps {
  title: string;
  page: SurveyPage;
  questions?: SurveyQuestion[];
  language?: SurveyLanguage;
  look?: SurveyStyle;
  preview?: { submit: string; empty: string; onEdit?: (field: string) => void };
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

export function ResponseForm({ title, page, questions, language = "zh", look, preview, pages, path, errors, live,
  offline = live?.offline, error = live?.error, onAnswer, onInvalid, onSubmit }: FormProps) {
  const prefix = useId();
  const consentId = `${prefix}-consent`;
  const submitId = `${prefix}-submit`;
  const controlId = (id: string) => `${prefix}-question-${id}`;
  const quoteId = `${prefix}-quote`;
  const english = language === "en";
  const last = !pages || pages.pageIndex === pages.pageCount - 1;
  const frame = focusFrame(path, pages?.position, english);
  const askQuote = last && !frame?.next && !!pages?.quoteTitles?.length;
  const lockBoundary = !last && !frame?.next && page.lockAfter;
  const [loading, setLoading] = useState(0);
  const waitForImage = useCallback(() => {
    setLoading(n => n + 1);
    return () => setLoading(n => n - 1);
  }, []);
  const pendingImages = loading > 0;
  const onImagesChange = pages?.onImagesChange;
  useLayoutEffect(() => onImagesChange?.(!pendingImages), [pendingImages, onImagesChange]);
  const backDisabled = pages?.confirming || (offline && !frame?.previous);
  const disabled = pages?.confirming || (offline && !frame?.next) || pendingImages;
  const [consented, setConsented] = useState(live?.draft?.consented ?? false);
  const [serverError, setServerError] = useState(error);
  const rejection = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pageIndex = pages?.pageIndex;
  // The editor can change page count or upgrade a draft under a live preview.
  // Only a turn requested by the reader may move focus into that preview.
  const turning = useRef(false);
  const seek = useRef<string | undefined>(undefined);
  const previewing = !!preview;
  const position = pages?.position;
  useLayoutEffect(() => {
    if (seek.current) {
      const input = document.getElementById(seek.current);
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: "center" });
      seek.current = undefined;
    } else if (rejection.current) rejection.current.focus();
    else if (pageIndex !== undefined && (!previewing || turning.current)) {
      const prompt = turning.current && position ? heading.current?.parentElement?.querySelector<HTMLElement>("[data-prompt]") : null;
      (prompt ?? heading.current)?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    }
    turning.current = false;
  }, [pageIndex, position, previewing]);
  const { answers, visible, eligible, answered } = path;
  const wide = page.questions.some(question => question.type === "matrix" || question.type === "matrix_multiple");
  const hasGrid = wide || page.questions.some(question => question.type === "scale");
  const Title = preview ? "h2" : "h1";
  const PageTitle = preview ? "h3" : "h2";
  const submitLabel = frame?.next?.label ?? (lockBoundary ? english ? "Lock answers and continue" : "确认锁答并继续"
    : !last ? english ? "Next page" : "下一页" : preview ? preview.submit
    : english ? "Submit survey" : "提交问卷");

  function changeAnswer(id: string, value: Answers[string]) {
    const next = answerPath(questions ?? page.questions, { ...answers, [id]: value }, language, questions ? page : undefined);
    onAnswer(next);
    if (serverError) setServerError(undefined);
    if (live?.remember) live.save({ answers: next.answers, consented });
  }

  function proceed(back = false) {
    if ((!pages && !eligible) || (back ? backDisabled : disabled)) return;
    const move = navigation(path, frame, back);
    const target = live && !consented ? consentId : move.kind === "invalid" ? controlId(move.field) : undefined;
    if (target) {
      if (frame && move.kind === "invalid" && move.position !== position) {
        seek.current = target;
        pages!.onTurn(move.position, true);
        return;
      }
      onInvalid();
      const control = document.getElementById(target);
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: "center" });
    } else {
      turning.current = true;
      if (move.kind === "turn") pages!.onTurn(move.position, false);
      else if (back) pages?.onBack?.();
      else onSubmit();
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    proceed();
  }

  return (
    <SurveyPresentation value={{ respondent: !preview, english, waitForImage }}>
    <form className="respondent" lang={english ? "en" : "zh-CN"} {...surveyLook(look)} data-layout={look?.layout}
      data-grid={wide || undefined} onSubmit={submit} noValidate autoComplete="off">
      <div className="respondent-body">
        <Title ref={heading} tabIndex={pages ? -1 : undefined} className="respondent-title">{title.trim() || (english ? "Untitled survey" : "未命名问卷")}</Title>
        {serverError && <p ref={rejection} tabIndex={-1} role="alert">{serverError}</p>}
        {live && (
          <div className="respondent-notice">
            <p>{live.notice}</p>
            <p>匿名填写。{live.individual ? "组织者可为本次用途逐份查看和导出回答，包括文字原文。参与不代表同意公开引用。" :
              "站长可查看选项和评分汇总，以及文字回答原文。"}请勿填写个人身份信息。答卷保留至<time dateTime={live.expiresAt}>{new Date(live.expiresAt).toLocaleString("zh-CN", { dateStyle: "long", timeStyle: "short" })}</time>。提交前可直接退出，提交后无法自行撤回。</p>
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
        {frame && look?.design === "walk" && look.progress !== "hidden" && <WalkPosition path={path} index={frame.index} english={english}/>}
        {visible.map((block, index) => {
          if (frame && index !== frame.index) return null;
          const { question } = block;
          if (question.type === "material") {
            return <section key={question.id} className="respondent-material" data-question={question.id}>
              <PageTitle data-prompt tabIndex={-1} id={controlId(question.id)}>
                <TrialPrompt onEdit={preview?.onEdit} id={question.id}>
                  <FormattedText text={question.title || (english ? "Reading passage" : "阅读材料")} marks={question.marks}/>
                </TrialPrompt>
              </PageTitle>
              <MaterialContents material={question}/>
            </section>;
          }
          const next = !frame && visible[index + 1];
          return <Question key={question.id} english={english} block={block} controlId={controlId} focused={!!frame} onEdit={preview?.onEdit}
            next={next ? controlId(next.fields[0]?.key ?? next.question.id) : askQuote ? quoteId : submitId}
            answers={answers} errors={errors} onChange={changeAnswer} />;
        })}
        {pages && !visible.length && <p className="respondent-empty">{english ? "No questions apply on this page." : "本页没有需要回答的问题。"}</p>}
        {askQuote && pages && <QuotePermission english={english} pages={pages} id={quoteId} />}
        {pendingImages ? <p className="respondent-empty" role="status">{english ? "Waiting for the images on this page." : "请等待本页插图加载完成。"}</p> : pages?.status}
        {offline && <p role="alert">{frame?.next ? english ? "You are offline. Reconnect before leaving this page." : "网络已断开，可继续作答，翻页或交卷前请联网。"
          : english ? "You are offline. Reconnect to continue." : "网络已断开，答案尚未提交。请联网后继续。"}</p>}
        {lockBoundary && <p className="respondent-lock" id={`${prefix}-lock`}>{english
          ? "After you continue, you cannot go back to change answers on this page or earlier pages."
          : "继续后不能返回修改本页及之前的答案。"}</p>}
        {pages || eligible ? (
          <div className="respondent-progress">
            {(frame?.previous || pages?.onBack) && <button type="button" className="respondent-clear" disabled={backDisabled}
              onClick={() => proceed(true)}>{frame?.previous?.label ?? (english ? "Previous page" : "上一页")}</button>}
            <button className="respondent-submit" type="submit" id={submitId} disabled={disabled}
              aria-describedby={lockBoundary ? `${prefix}-lock` : undefined}>{submitLabel}</button>
            {eligible > 0 && look?.progress !== "hidden" && <p role="status">
              {english ? `${answered} of ${eligible} answered` : `已答 ${answered} / ${eligible} ${hasGrid ? "项" : "题"}`}
              {look?.progress === "bar" && <progress className="respondent-meter" aria-hidden="true" value={answered} max={eligible}/>}
            </p>}
          </div>
        ) : preview && <p className="respondent-empty">{preview.empty}</p>}
      </div>
    </form>
    </SurveyPresentation>
  );
}

function MaterialContents({ material, review }: { material: SurveyQuestion; review?: boolean }) {
  return <>
    <p><FormattedText text={material.body!} marks={material.bodyMarks}/></p>
    {material.image && <SurveyFigure image={material.image} review={review}/>}
  </>;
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
        <h2 id={title}><FormattedText text={material.title || (english ? "Reading passage" : "阅读材料")} marks={material.marks}/></h2>
        <MaterialContents material={material} review/>
      </article>
      <footer><button type="button" className="respondent-clear" onClick={close}>{english ? "Continue answering" : "继续作答"}</button></footer>
    </div>
  </dialog>;
}

type Block = AnswerPath["visible"][number];

function TrialPrompt({ id, onEdit, children }: { id: string; onEdit?: (id: string) => void; children: ReactNode }) {
  return onEdit ? <button type="button" className="sq-edit-prompt" title="定位到编辑器" onClick={() => onEdit(id)}>{children}</button> : children;
}

interface QuestionProps {
  english: boolean;
  onEdit?: (id: string) => void;
  focused: boolean;
  block: Block;
  controlId: (key: string) => string;
  next: string;
  answers: Answers;
  errors: boolean;
  onChange: (key: string, value: Answers[string]) => void;
}

function optionLabel(option: SurveyOption, index: number, english: boolean) {
  return (option.marks ? option.title : option.title.trim()) || (english ? `Option ${index + 1}` : `选项 ${index + 1}`);
}

function points(n: number, english: boolean) {
  return english ? `${n} ${n === 1 ? "point" : "points"}` : `${n} 分`;
}

interface ScalePresentation {
  levels: Level[];
  layout: ReturnType<typeof scaleLayout>;
  preview?: (index: number) => void;
}

function scalePresentation({ question, fields }: Block, english: boolean, preview: (index: number) => void): ScalePresentation {
  const levels = question.options!.map((option, index) => {
    const score = index + 1;
    const label = optionLabel(option, index, english);
    const description = label === String(score) ? "" : label;
    return { id: option.id, score, description, marks: option.marks, image: option.image,
      name: description ? `${points(score, english)} ${label}` : label };
  });
  const layout = scaleLayout(question, fields.length);
  return { levels, layout, preview: layout === "shared" ? preview : undefined };
}

function Question({ english, block, controlId, next, answers, errors, onChange, focused, onEdit }: QuestionProps) {
  const [review, setReview] = useState<HTMLButtonElement>();
  const { number, material } = block;
  const { id, label, title, type, required, maxSelections } = block.question;
  const control = controlId(id);
  const grid = isGridType(type);
  const [aim, setAim] = useState(-1);
  const scale = type === "scale" ? scalePresentation(block, english, setAim) : undefined;
  const compact = grid && !scale && block.question.options!.every(option => !option.image && option.title.length <= 28 && !option.title.includes("\n"))
    && !block.fields.some(field => field.row?.special?.image);
  const multiple = isMultipleType(type);
  const selection = maxSelections ? `最多选 ${maxSelections} 项` : "可多选";
  const englishSelection = maxSelections ? `Choose up to ${maxSelections}` : "Choose all that apply";
  const columns = matrixColumns(block.question);
  const uniform = (scale || columns > 1) && block.fields.every(field => field.required === required);
  const hint = uniform ? english ? required ? "All rows required" : "Optional" : required ? "各行必答" : "选答"
    : english ? grid ? multiple ? `${englishSelection} per row` : "Choose one per row"
    : multiple ? `${englishSelection}${required ? " (required)" : ""}` : required ? "Required" : ""
    : grid ? multiple ? `每行${selection}` : "每行单选"
    : multiple ? `${selection}${required ? "，必答" : ""}` : required ? "必答" : "";

  return <fieldset className="respondent-question" data-question={id} data-scale={scale?.layout}
    data-columns={columns > 1 ? columns : undefined} data-compact={compact || undefined} data-uniform={uniform || undefined} aria-labelledby={`${control}-label`}
    aria-describedby={hint ? `${control}-hint` : undefined}>
    <legend>
      <span className="respondent-heading">
        <span>
          <span id={`${control}-label`} tabIndex={focused ? -1 : undefined} data-prompt={focused || undefined}>
            <TrialPrompt id={id} onEdit={onEdit}>
              <span className="respondent-number" aria-hidden={!label}>{label ?? `${number}.`}</span>{" "}
              <span>{title.trim() ? <FormattedText text={title} marks={block.question.marks}/> : !label && (english ? `Question ${number}` : `第 ${number} 题`)}</span>
            </TrialPrompt>
          </span>
          {hint && <span id={`${control}-hint`} className="respondent-required">{hint}</span>}
        </span>
        {material && <button type="button" className="respondent-recall" aria-haspopup="dialog"
          onClick={event => setReview(event.currentTarget)}>{english ? "Review passage" : "回看材料"}</button>}
      </span>
    </legend>
    {block.question.image && <SurveyFigure image={block.question.image}/>}
    {scale && scale.layout !== "list" && <ScaleProgress fields={block.fields} answers={answers} english={english}
      levels={scale.layout === "shared" ? scale.levels : undefined} aim={aim}/>}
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
  const { levels, layout } = scale;
  const special = field.row?.special;
  const extra = special && { ...special, title: optionLabel(special, levels.length, english) };
  const optionControl = (id: string) => id === levels[0].id ? control : `${control}-option-${id}`;

  function radio(id: string, name: string) {
    return <input type="radio" id={optionControl(id)} name={control} value={id}
      aria-label={name} aria-invalid={!!errorId} aria-describedby={errorId} required={field.required}
      checked={value === id} onChange={() => onChange(id)} />;
  }

  if (layout !== "list") return <ScaleTrack levels={levels} extra={extra} radio={radio} onPreview={scale.preview}/>;
  function levelChoice(level: Level) {
    const label = <label key={level.id}>
      {radio(level.id, level.name)}
      <span className="respondent-mark" aria-hidden={level.score === undefined}>{level.score === undefined ? "—" :
        !level.description && level.marks ? <FormattedText text={String(level.score)} marks={level.marks}/> : level.score}</span>
      {level.description && <span className="respondent-definition"><FormattedText text={level.description} marks={level.marks}/></span>}
    </label>;
    return level.image ? <div className="survey-figure-choice" key={level.id}>{label}
      <SurveyFigure image={level.image} control={optionControl(level.id)}/></div> : label;
  }
  return <div className="respondent-levels">
    {levels.map(levelChoice)}
    {extra && levelChoice({ ...extra, name: extra.title, description: extra.title })}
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
  const rowTitle = row && (row.title.trim() ? row.title : english ? `Row ${rowNumber}` : `第 ${rowNumber} 行`);
  const placeholder = english ? `Up to ${limit} characters` : `最多 ${limit} 字`;
  const track = scale && scale.layout !== "list";
  const clearButton = !required && !multiple && !limit && value && (
    <button type="button" className="respondent-clear" aria-label={english
      ? `Clear ${clear} for question ${question.label ?? number}${rowTitle ? `, ${rowTitle}` : ""}`
      : `清除${question.label ?? `第 ${number} 题`}${rowTitle ?? ""}${clear}`}
      onClick={() => { onChange(""); document.getElementById(control)?.focus(); }}>
      {track ? (english ? "Clear" : "清除") : (english ? `Clear ${clear}` : `清除${clear}`)}
    </button>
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
        const optionControl = index === 0 ? control : `${control}-option-${option.id}`;
        const choice = <label key={option.id} data-special={option.id === row?.special?.id || undefined}>
          <input type={multiple ? "checkbox" : "radio"} id={optionControl}
            aria-label={label} aria-invalid={invalid}
            aria-describedby={invalid && noteId ? `${errorId} ${noteId}` : noteId ?? validation["aria-describedby"]}
            name={control} value={option.id} required={required && !multiple}
            checked={Array.isArray(value) ? value.includes(option.id) : value === option.id}
            onChange={() => choose(option)} />
          <span><FormattedText text={label} marks={option.marks}/>{note && <small id={noteId} role={warning ? "alert" : undefined}>{note}</small>}</span>
        </label>;
        return option.image ? <div key={option.id} className="survey-figure-choice">{choice}
          <SurveyFigure image={option.image} control={optionControl}/></div> : choice;
      })}
      {!row && clearButton}
    </div>;
    if (!row) return <>{choices}{message}</>;
    if (track) {
      const shared = scale.layout === "shared";
      const picked = shared && value ? scale.levels.find(level => level.id === value) : undefined;
      return <div role="group" className="respondent-row scale-line" data-row={row.id}
        aria-labelledby={labelId} aria-describedby={`${control}-hint`}>
        <div className="scale-prompt">
          {!shared && <span className="scale-index" aria-hidden="true">{String(rowNumber).padStart(2, "0")}</span>}
          <div><span id={labelId}><FormattedText text={rowTitle!} marks={row.marks}/></span>
            <span className="respondent-required" id={`${control}-hint`}>{english ? required ? "Required" : "Optional" : required ? "必答" : "选答"}</span>
          </div>
          {picked?.description && <span className="scale-picked" aria-hidden="true">
            <FormattedText text={picked.description} marks={picked.marks}/>
          </span>}
          {!required && <span className="scale-clear">{clearButton}</span>}
        </div>
        {message}
        {row.image && <SurveyFigure image={row.image}/>}
        {choices}
      </div>;
    }
    return <fieldset className="respondent-row" data-row={row.id} aria-labelledby={labelId} aria-describedby={`${control}-hint`}>
      <legend>
        <span id={labelId}><FormattedText text={rowTitle!} marks={row.marks}/></span>
        <span className="respondent-required" id={`${control}-hint`}>{english ? required ? "Required" : "Optional" : required ? "必答" : "选答"}</span>
      </legend>
      {message}
      {row.image && <SurveyFigure image={row.image}/>}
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
