import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { CopyText } from "../../components/CopyText";
import { Modal } from "../../components/Modal";
import type { SurveyDefinition, SurveyEdition, SurveyImage, SurveySource } from "./api";
import { useSurveyCreation } from "./useSurveyCreation";
import { designNames } from "./appearance";
import { SurveyFileError } from "./fileSource";
import { DimensionReview, QuestionReview } from "./QuestionReview";
import { FormattedText, SurveyFigure } from "./SurveyContent";
import { CopyInstructions, Templates } from "./SurveyInstructions";
import { RevisionReview, type RevisionTarget } from "./RevisionReview";
import { checkSaveSize, downloadSurvey, parseSurveyFile, readSurveyText, surveyRepairReport } from "./surveyFiles";
import { allQuestions, blockLabel, surveySize } from "./surveyModel";
import "./survey-import.css";

type ReviewEdition = { edition: SurveyEdition; language: string; cover?: SurveyImage };

function EditionReview({ edition, language, cover }: ReviewEdition) {
  const questions = allQuestions(edition);
  let count = 0;
  for (const q of questions) {
    if (q.when) count++;
    if (q.options) for (const option of q.options) if (option.when) count++;
    if (q.rows) for (const row of q.rows) if (row.when) count++;
  }
  return <section>
    <h3>{language && `${language}　`}<bdi>{edition.title}</bdi></h3>
    <small>共 {language && `${edition.pages.length} 页，`}{surveySize(questions)}{count > 0 && `，${count} 处有显示条件`}
      {edition.dimensions && `，${edition.dimensions.length} 个计分维度`}</small>
    {cover && <>
      <p className="survey-file-rule">{language}封面</p>
      <SurveyFigure image={cover} review/>
    </>}
    {edition.pages.map((page, index) => <section key={index}>
      <h4 data-review-page={`${language}${index}`} tabIndex={-1}>{language && `第 ${index + 1} 页　`}<bdi>{page.title}</bdi></h4>
      {page.lockAfter && <p className="survey-file-rule">进入下一页后，不能返回修改本页和之前的回答。</p>}
      <ol>
        {page.questions.map(q => <li key={q.id}>
          <p><bdi>{blockLabel(questions, questions.indexOf(q))}</bdi>　<bdi><FormattedText text={q.title} marks={q.marks}/></bdi></p>
          <QuestionReview question={q} questions={questions}/>
        </li>)}
      </ol>
    </section>)}
    <DimensionReview edition={edition} language={language}/>
  </section>;
}

function Review({ definition, revision = false }: { definition: SurveyDefinition; revision?: boolean }) {
  const region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { region.current?.focus(); }, []);
  const { appearance, english } = definition;
  const editions: ReviewEdition[] = [
    { language: definition.format === "noel-survey/3" ? "中文版" : "", edition: definition, cover: appearance?.cover },
  ];
  if (english) editions.push({ language: "英文版", edition: english, cover: appearance?.englishCover });
  return <>
    {!revision && <p className="survey-file-note">确认后新建私人草稿，直接进入试填。同名问卷不会被覆盖。</p>}
    {(appearance?.cover || appearance?.englishCover) &&
      <p className="survey-file-note">发放后，持有邀请链接的人在同意前就能看到对应语言的封面。</p>}
    {(english || definition.pages.length > 1 || definition.dimensions) && <select aria-label="跳到页面" className="site-input survey-file-jump" defaultValue=""
      onChange={event => {
        const select = event.currentTarget;
        region.current?.querySelector<HTMLElement>(`[data-review-page="${select.value}"]`)?.focus();
        select.value = "";
      }}>
      <option disabled value="">跳到页面</option>
      {editions.map(({ language, edition }) => <optgroup key={language} label={language}>
        {edition.pages.map((page, index) => <option key={index} value={`${language}${index}`}>{language}第 {index + 1} 页　{page.title}</option>)}
        {edition.dimensions && <option value={`${language}dimensions`}>{language}研究计分</option>}
      </optgroup>)}
    </select>}
    <div className="survey-file-review" ref={region} role="region" aria-label="整卷预览" tabIndex={0}>
      {appearance && <p className="survey-file-note">
        填写外观{english && "（两版共用）"}　{appearance.design && `${designNames[appearance.design]}版式，`}
        {appearance.palette === "cyanotype" ? "蓝晒" : appearance.palette === "letter" ? "信笺" : "素纸"}，
        {appearance.font === "serif" ? "宋体标题" : "默认标题字体"}，
        {appearance.progress === "bar" ? "本页已答数和进度条" : appearance.progress === "hidden" ? "隐藏本页已答数" : "数字进度"}
        {appearance.layout === "focus" && "，逐题填写"}
      </p>}
      {editions.map(item => <EditionReview key={item.language} {...item}/>)}
    </div>
  </>;
}

export function SurveyImport({ close }: { close: () => void }) {
  const { create, saving, failure, clearFailure } = useSurveyCreation();
  return <ImportDocument close={close} saving={saving}>
    {(definition, back) => <div className="survey-file">
      <Review definition={definition}/>
      {failure && <p role="alert" className="workspace-error">{failure}</p>}
      <footer>
        <button className="site-control px-3" disabled={saving} onClick={() => { clearFailure(); back(); }}>返回修改</button>
        <button className="workspace-primary" disabled={saving} onClick={() => void create(definition, true)}>
          {saving ? "正在创建…" : failure ? "重试导入" : "导入为新问卷"}
        </button>
      </footer>
    </div>}
  </ImportDocument>;
}

export function SurveyRevisionImport({ close, draft, ...actions }: RevisionTarget & { close: () => void }) {
  const [base, setBase] = useState(draft);
  return <ImportDocument close={close} saving={actions.saving} draft={base}>
    {(definition, back) => <RevisionReview {...actions} draft={base} candidate={definition} back={back}
      onLatest={latest => setBase({ ...latest, code: draft.code })}>
      <Review definition={definition} revision/>
    </RevisionReview>}
  </ImportDocument>;
}

function CurrentDocument({ draft }: { draft: SurveySource }) {
  const [error, setError] = useState("");
  function download() {
    try {
      downloadSurvey(draft.definition, "md");
    } catch (cause) {
      if (!(cause instanceof SurveyFileError)) throw cause;
      setError(cause.message);
    }
  }
  return <>
    <button className="site-control" type="button" onClick={download}>下载当前稿</button>
    {error && <p className="workspace-error" role="alert">{error}</p>}
  </>;
}

interface DocumentProps {
  close: () => void;
  saving: boolean;
  draft?: SurveySource;
  children: (definition: SurveyDefinition, back: () => void) => ReactNode;
}

function ImportDocument({ close, saving, draft, children }: DocumentProps) {
  const { concealed, error } = useWorkspace();
  const [text, setText] = useState("");
  const [filename, setFilename] = useState("");
  const [problem, setProblem] = useState<SurveyFileError>();
  const [preview, setPreview] = useState<SurveyDefinition>();
  const [reading, setReading] = useState(false);
  const busy = reading || saving;
  const fileInput = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const title = draft ? preview ? "核对修订稿" : "导入修订稿" : preview ? "核对问卷" : "导入问卷";

  function edit(value: string, name = "") {
    setText(value);
    setFilename(name);
    setProblem(undefined);
  }

  async function read(file: File) {
    if (busy) return;
    setReading(true);
    try {
      edit(await readSurveyText(file), file.name);
    } catch (cause) {
      setProblem(cause instanceof SurveyFileError ? cause : new SurveyFileError("文件读取失败，请重新选择文件或粘贴文稿。"));
    } finally {
      setReading(false);
    }
  }

  function review() {
    try {
      const format = !filename ? undefined : /\.md$/i.test(filename) ? "md" : "json";
      const next = parseSurveyFile(text, format);
      if (draft) checkSaveSize(next, draft.revision);
      setPreview(next);
      setProblem(undefined);
    } catch (cause) {
      if (!(cause instanceof SurveyFileError)) throw cause;
      setProblem(cause);
    }
  }

  function locate(line: number) {
    const area = editor.current!;
    const value = area.value;
    let start = 0;
    for (let n = 1; n < line; n++) {
      const next = value.indexOf("\n", start);
      start = next === -1 ? value.length : next + 1;
    }
    const end = value.indexOf("\n", start);
    area.focus();
    area.setSelectionRange(start, end === -1 ? value.length : end, "backward");
    if (area.scrollHeight <= area.clientHeight) return;
    // Soft wrapping makes source-line numbers different from displayed rows.
    const measure = area.cloneNode() as HTMLTextAreaElement;
    measure.style.cssText = `position:fixed;visibility:hidden;overflow:hidden;border:0;width:${area.clientWidth}px;height:0;min-height:0`;
    measure.value = value.slice(0, start) + "|";
    area.after(measure);
    const top = measure.scrollHeight;
    measure.remove();
    area.scrollTop = top - area.clientHeight / 2;
  }

  return <>
    <input type="file" ref={fileInput} hidden accept=".md,.json" aria-label="选择问卷文件" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void read(file);
    }}/>
    {!concealed && !error && <Modal title={title} wide busy={busy} onClose={close}>
      {preview ? children(preview, () => setPreview(undefined)) : <fieldset className="survey-file" disabled={busy}>
        {draft && <div className="survey-file-base">
          <strong><bdi>{draft.definition.title || "未命名问卷"}</bdi> · 修订 {draft.revision}</strong>
          <p className="survey-file-note">核对时将整份修订稿送到本站工作台，重跑已保存的试填路径。确认前不改原卷。</p>
        </div>}
        <div className="survey-file-pick">
          <button className="site-btn-secondary" type="button" onClick={() => fileInput.current?.click()}>
            <Upload size={16} aria-hidden/>{busy ? "读取中…" : "选择文件"}
          </button>
          <span>{filename || <>.md 或 .json，<span className="whitespace-nowrap">UTF-8</span>，最多 <span className="whitespace-nowrap">1 MiB</span></>}</span>
        </div>
        <label>文稿内容
          <textarea ref={editor} spellCheck={false} autoComplete="off" value={text} aria-invalid={!!problem}
            onChange={e => edit(e.target.value)} placeholder={draft ? "粘贴修改后的完整 Markdown 或 JSON，未改动的题目也请保留。" : "在这里粘贴 AI 整理好的 Markdown 或 JSON 问卷。"}/>
        </label>
        {problem && <div className="survey-file-error workspace-error" role="alert">
          {problem.line && <button type="button" onClick={() => locate(problem.line!)}>第 {problem.line} 行</button>}
          {problem.path && <code>{problem.path}</code>}
          <span>{problem.message}</span>
          <CopyText label="复制错误报告" text={surveyRepairReport(problem)}/>
        </div>}
        <div className="survey-file-help">
          <CopyInstructions revision={!!draft}/>
          {draft ? <CurrentDocument draft={draft}/> : <Templates/>}
        </div>
        {draft && <p className="survey-file-note">只复制说明，不含原稿。给 AI 的文稿请先脱敏并核对外发范围。</p>}
        <footer>
          <button type="button" className="site-control px-3" onClick={close}>取消</button>
          <button type="button" className="workspace-primary" disabled={!text.trim()} onClick={review}>{draft ? "核对修订" : "预览导入"}</button>
        </footer>
      </fieldset>}
    </Modal>}
  </>;
}
