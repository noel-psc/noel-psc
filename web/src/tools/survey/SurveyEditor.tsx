import { useLayoutEffect, useRef, useState } from "react";
import {
  AlignLeft, ArrowDown, ArrowUp, Check, CircleDot, Copy, Ellipsis, FileText, GitBranch,
  GripVertical, Image, ListChecks, ListOrdered, Plus, Shuffle, SquareCheck, Star, Table2, TextCursorInput, Trash2, X,
} from "lucide-react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { scoringConflict } from "./scoring";
import type { SurveyDefinition, SurveyDraft, SurveyOption, SurveyQuestion, SurveyRow } from "./api";
import { ReuseQuestions } from "./ReuseQuestions";
import { ShuffleSettings } from "./ShuffleSettings";
import { insertionIssue, makeQuestion, questionLimit } from "./choiceEditing";
import { editBody, removeAlternative, retitle, type ContentKind } from "./contentEditing";
import { AttachedImage, SurveyContentEditor } from "./SurveyContentEditor";
import { MatrixRows } from "./MatrixRows";
import { moveQuestion, removeQuestion, splitPage } from "./questionOrder";
import { conditionText, typeNames } from "./questionLabels";
import { ConditionForm, DisplayRule, hasConditionSource, QuestionPanel } from "./QuestionPanel";
import { OptionFields, TextField } from "./QuestionFields";
import { EditionTitle, PageHeading, PageLock, QuestionLabel, StudySettings } from "./StudyControls";
import { isGridType, isMultipleType } from "./core/fields";
import {
  answerFieldCount, blockLabel, blockPosition, imageCount, materialLimit, maxFields, maxPages,
  maxScale, questionTitleLimit, surveySize,
} from "./surveyModel";
import { useQuestionDrag } from "./useQuestionDrag";
import type { SurveyEditing } from "./useSurveyEditing";
import "./survey-editor.css";

const icons = {
  single: CircleDot, multiple: SquareCheck, rating: Star, short: TextCursorInput, long: AlignLeft,
  matrix: Table2, matrix_multiple: ListChecks, scale: ListOrdered, material: FileText,
};
const kinds = Object.keys(icons) as SurveyQuestion["type"][];
type Panel = { kind: "insert" | "condition" | "actions"; index: number; page: number; anchor: HTMLElement };
type Removal = { index: number; option?: SurveyOption; row?: SurveyRow; alternative?: true };

function kindLabel(type: SurveyQuestion["type"]) {
  return type === "material" || isGridType(type) ? typeNames[type] : `${typeNames[type]}题`;
}

function AnswerShape({ question }: { question: SurveyQuestion }) {
  if (question.type === "rating") return <div className="sq-scale" aria-hidden>
    {[1,2,3,4,5].map(value => <span key={value}>{value}</span>)}
  </div>;
  return <div aria-hidden className="sq-answer" data-long={question.type === "long"}>
    {question.type === "long" ? "填写者的回答" : "单行回答"}
  </div>;
}

export function SurveyOutline({ anchor, edit, close }: {
  anchor: HTMLElement; edit: SurveyEditing; close: () => void;
}) {
  return <QuestionPanel title={`问卷大纲 · ${surveySize(edit.questions)}`} anchor={anchor} onClose={close}>
    {edit.edition.pages.map((page, p) => <ol className="sq-index" key={p}>
      {edit.edition.pages.length > 1 && <li><button className="sq-index-page" onClick={() => {
        close();
        edit.focus({ field: "", page: p });
      }}><span>第 {p + 1} 页</span><span>{page.title.trim() || "未填页标题"}{page.lockAfter && <small>翻页后锁答</small>}</span></button></li>}
      {page.questions.map((question, offset) => {
        const i = edit.starts[p] + offset;
        const Icon = icons[question.type];
        return <li key={question.id}>
          <button aria-current={question.id === edit.selection ? "step" : undefined} onClick={() => {
            close();
            edit.focus({ field: question.id });
          }}>
            <bdi>{blockLabel(edit.questions, i)}</bdi><span>{question.title.trim() || (question.type === "material" ? "未填标题" : "未填题干")}
              {question.when && <small>{conditionText(question.when, edit.questions)}</small>}
            </span><Icon size={16} aria-label={typeNames[question.type]}/>
          </button>
        </li>;
      })}
    </ol>)}
  </QuestionPanel>;
}

export function SurveyEditor({ edit, compact, definition, draft, onUnauthorized }: {
  edit: SurveyEditing; compact: boolean; definition: SurveyDefinition; draft: SurveyDraft | null; onUnauthorized: () => void;
}) {
  const { questions, edition, starts, target } = edit;
  const { pages } = edition;
  function pageOf(index: number) { return starts.findLastIndex(start => start <= index); }
  const scroll = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel>();
  const [reuse, setReuse] = useState<{ page: number; offset: number }>();
  const [shuffle, setShuffle] = useState<{ page: number; offset?: number }>();
  const [content, setContent] = useState<{ index: number; kind: ContentKind; at: number }>();
  const [issue, report] = useState("");
  const [remove, setRemove] = useState<Removal>();
  const { concealed, error } = useWorkspace();
  const visible = !concealed && !error;
  if (shuffle && !visible) setShuffle(undefined);
  const count = questions.length;
  const full = count >= questionLimit;
  const remaining = maxFields - answerFieldCount(questions);

  useLayoutEffect(() => {
    if (!target || !scroll.current) return;
    const parent = scroll.current;
    // Imported question IDs can themselves be "title" or "page".
    const selector = target.page !== undefined ? `.sq-page-heading [data-field="page:${target.page}"]` :
      target.field ? `.sq-questions [data-${target.grip ? "grip" : "field"}="${target.field}"]` : '.sq-titles [data-field="title"]';
    const field = parent.querySelector<HTMLElement>(selector);
    if (!field) return;
    field.focus({ preventScroll: true });
    if (target.append) parent.scrollTop = parent.scrollHeight;
    const row = field.closest(".sq-question");
    (row && row.clientHeight < parent.clientHeight - 40 ? row : field).scrollIntoView({ block: "nearest" });
    const id = row?.getAttribute("data-id");
    if (id) parent.parentElement?.querySelector(`[data-question="${id}"]`)?.scrollIntoView({ block: "nearest" });
  }, [target]);

  function open(kind: Panel["kind"], index: number, anchor: HTMLElement, page = pageOf(index)) {
    report("");
    setPanel({kind, index, anchor, page});
    if (kind !== "insert") edit.select(questions[index].id);
  }
  function close() { setPanel(undefined); }
  function insert(model: SurveyQuestion["type"] | SurveyQuestion, at: number, page: number) {
    const item = makeQuestion(model, edit.language);
    if (edit.changeQuestions(questions.toSpliced(at, 0, item), {
      insertInto: page, target: { field: item.id, append: at === count && page === pages.length - 1 }, report,
    })) close();
  }
  function split(index: number, page: number) {
    const next = splitPage(pages, page, index - starts[page]);
    if (typeof next === "string") return report(next);
    edit.changeEdition({ pages: next }, { target: { field: "", page: page + 1 } });
    close();
  }
  function update(i: number, patch: Partial<SurveyQuestion>) {
    edit.changeQuestions(questions.with(i, { ...questions[i], ...patch }));
  }
  function reorder(from: number, to: number, insertInto = pageOf(to)) {
    const removeFrom = pageOf(from);
    if ((to === from && removeFrom === insertInto) || to < 0 || to >= count) return;
    const next = moveQuestion(questions, from, to);
    if (typeof next === "string") {
      report(next);
      return;
    }
    if (edit.changeQuestions(next, { removeFrom, insertInto, target: { field: questions[from].id, grip: true }, report })) {
      close();
      report("");
    }
  }
  const { grip, landing, floating } = useQuestionDrag(questions, reorder, pages, pageOf);
  function marker(at: number, page: number) {
    if (!landing || landing.gap !== at || landing.to === landing.from || pageOf(landing.to) !== page) return;
    return landing.error ? "blocked" : "valid";
  }
  function requestRemoval(index: number, option?: SurveyOption, row?: SurveyRow) {
    close();
    setRemove({ index, option, row });
  }
  function removeDialog({ index, option, row, alternative }: Removal) {
    const q = questions[index];
    const block = blockLabel(questions, index);
    if (alternative) return <ConfirmDialog title={`移除${block}的第二份正文？`} danger confirmLabel="移除第二份正文"
      onClose={() => setRemove(undefined)} onConfirm={() => {
        setRemove(undefined);
        edit.changeQuestions(questions.with(index, removeAlternative(q)), { target: { field: `${q.id}:body` } });
      }}>
      第二份正文将从本版草稿中删除。再次发放时，所有填写者都会看到第一份正文。
    </ConfirmDialog>;
    const conflict = !option ? scoringConflict(edition, q.id, row ?? "remove") :
      !row && q.type === "scale" && scoringConflict(edition, q.id, "resize");
    if (conflict) return <Modal title="请先调整研究计分" onClose={() => setRemove(undefined)}>
      <p className="wrap-anywhere">{conflict}</p>
    </Modal>;
    const next = removeQuestion(questions, index, option?.id, row?.id);
    const losesKey = q.correct && (!option || q.correct === option.id);
    const subject = row ? `${block}第 ${q.rows!.indexOf(row) + 1} 行` : block;
    const label = option ? row ? "特殊选项" : q.rows ? "列" : "选项" : row ? "行" : q.type === "material" ? "材料" : "题目";
    const affected: string[] = [];
    // `affected` uses the original order, before the source block is removed.
    for (const position of next.affected) {
      const before = questions[position - 1];
      const after = next.questions[position - 1 - (option || row ? 0 : 1)];
      const name = blockLabel(questions, position - 1);
      if (before.when && !after.when) affected.push(name);
      if (before.type === "single") before.options!.forEach((item, at) => {
        if (item.when && !after.options![at].when) affected.push(`${name}选项 ${at + 1}`);
      });
      before.rows?.forEach((item, at) => {
        if (item.when && !after.rows![at].when) affected.push(`${name}第 ${at + 1} 行`);
      });
    }
    return <ConfirmDialog title={`删除${subject}${option ? `的${label}` : ""}？`} danger
      confirmLabel={affected.length ? "删除并解除条件" : losesKey ? "删除并取消计分" : `删除${label}`} onClose={() => setRemove(undefined)}
      onConfirm={() => {
        setRemove(undefined);
        const field = next.questions[Math.min(index, next.questions.length-1)]?.id ?? "";
        const page = pageOf(index);
        const whole = !option && !row;
        const target = whole && pages[page].questions.length === 1 ? { field: "", page } : { field };
        edit.changeQuestions(next.questions, { removeFrom: whole ? page : undefined, target });
      }}>
      <p><bdi>{(option ?? row ?? q).title.trim() || `未填写的${label}`}</bdi></p>
      {losesKey && <p>{option && "这是本题的正确选项。"}删除后将取消本题计分。</p>}
      {!option && !row && q.shuffleGroup && !next.questions.some(item => item.shuffleGroup === q.shuffleGroup) &&
        <p>这组只有两题。删除后会解除这组的随机题序设置。</p>}
      {option && q.shuffleOptions && !next.questions[index].shuffleOptions &&
        <p>本题只有两个选项参与随机。删除后会解除本题的随机选项设置。</p>}
      {q.alternative !== undefined && <p>两份正文都会从本版草稿中删除。</p>}
      {q.quote && <p>本题也会从匿名摘引范围中移除。</p>}
      {!option && !row && pages.length > 1 && pages[pageOf(index)].questions.length === 1 &&
        <p>本页将留空，分页和锁答设置保留。发放前请添加内容或合并页面。</p>}
      {!!affected.length && <p>{affected.join("、")}引用了它。删除后会解除这些位置的整条显示条件。</p>}
      {option && q.maxSelections !== next.questions[index].maxSelections &&
        <p>删除后，{q.rows ? "每行" : "本题"}最多可选 {next.questions[index].maxSelections} 项。</p>}
    </ConfirmDialog>;
  }

  function menu({ kind, index, anchor, page }: Panel) {
    const q = questions[index];
    if (kind === "insert") {
      const title = anchor.getAttribute("aria-label") ?? "添加题目";
      const canSplit = index > starts[page] && (page === pages.length - 1 || index < starts[page + 1]);
      return <QuestionPanel title={title} anchor={anchor} onClose={close}>
        {canSplit && <button className="sq-item sq-split-page" aria-label="在此分页" disabled={pages.length >= maxPages} onClick={() => split(index, page)}>
          <FileText size={18}/>在此分页{pages.length >= maxPages && <small>最多 {maxPages} 页</small>}
        </button>}
        {!full && <button type="button" className="sq-item sq-split-page" onClick={() => {
          close();
          setReuse({ page, offset: index - starts[page] });
        }}><Copy size={18}/>复用题目</button>}
        {full ? <p className="sq-setting-note">已达 {questionLimit} 个内容块。</p> :
          !remaining && <p className="sq-setting-note">全卷已达 {maxFields} 个作答项，还可添加阅读材料。</p>}
        {issue && <p role="alert" className="workspace-error p-2">{issue}</p>}
        {!full && kinds.map(type => {
          const Icon = icons[type];
          const label = kindLabel(type);
          return <button key={type} className="sq-item" aria-label={`添加${label}`} onClick={() => insert(type, index, page)}
            disabled={!!insertionIssue(type, count, remaining)}>
            <Icon size={18} aria-hidden/>{label}
            {type === "rating" && <small>1–5 分</small>}
            {type === "short" && <small>单行</small>}
            {type === "long" && <small>多行</small>}
            {type === "scale" && <small>2–{maxScale} 列</small>}
          </button>;
        })}
      </QuestionPanel>;
    }
    const block = blockLabel(questions, index);
    if (kind === "condition") return <QuestionPanel title={`${block}的显示条件`} anchor={anchor} onClose={close}>
      <ConditionForm questions={questions} index={index} when={q.when} confirm={when => { update(index, { when }); close(); }}/>
    </QuestionPanel>;
    const copyIssue = insertionIssue(q, count, remaining, imageCount(questions));
    const noun = q.type === "material" ? "材料" : "题目";
    return <QuestionPanel title={`${block} · ${typeNames[q.type]}`} anchor={anchor} onClose={close}>
      <button type="button" className="sq-item" aria-haspopup="dialog" onClick={() => {
        close();
        setContent({ index, kind: "title", at: 0 });
      }}><Image size={17} aria-hidden/>图文设置</button>
      {(q.type === "single" || q.type === "multiple") && <button type="button" className="sq-item"
        aria-label="随机选项" aria-haspopup="dialog" onClick={() => {
          close();
          setShuffle({ page, offset: index - starts[page] });
        }}><Shuffle size={17} aria-hidden/>随机选项{q.shuffleOptions && <small>已选 {q.shuffleOptions.length} 项</small>}</button>}
      {q.type !== "material" && <QuestionLabel edit={edit} index={index}/>}
      <StudySettings edit={edit} index={index} close={close} removeAlternative={() => {
        close();
        setRemove({ index, alternative: true });
      }}/>
      {isMultipleType(q.type) && <label className="sq-setting">{q.rows && "每行"}最多可选
        <select aria-label="最多可选" value={q.maxSelections ?? ""} onChange={event => {
          const value = event.currentTarget.value;
          const next = { ...q };
          if (value) next.maxSelections = Number(value);
          else delete next.maxSelections;
          edit.changeQuestions(questions.with(index, next));
        }}>
          <option value="">不限</option>
          {q.options!.map((option, i) => <option key={option.id} value={i + 1}>{i + 1} 项</option>)}
        </select>
      </label>}
      {hasConditionSource(questions, index) &&
        <button className="sq-item" disabled={!!q.correct || q.alternative !== undefined}
          onClick={() => open("condition", index, anchor)}><GitBranch size={17}/>显示条件</button>}
      <button className="sq-item" disabled={!!copyIssue} onClick={() => insert(q, index+1, page)}><Copy size={17}/>复制{noun}</button>
      {copyIssue && <p className="sq-setting-note">{copyIssue}</p>}
      <button className="sq-item" disabled={index === 0} onClick={() => reorder(index,index-1)}><ArrowUp size={17}/>上移{q.type !== "material" && questions[index-1]?.type !== "material" && "一题"}</button>
      <button className="sq-item" disabled={index === count-1} onClick={() => reorder(index,index+1)}><ArrowDown size={17}/>下移{q.type !== "material" && questions[index+1]?.type !== "material" && "一题"}</button>
      {page > 0 && <button className="sq-item" onClick={() => reorder(index, starts[page], page - 1)}>
        <ArrowUp size={17}/>移至上页末尾
      </button>}
      {page < pages.length - 1 && <button className="sq-item" onClick={() => reorder(index, starts[page + 1] - 1, page + 1)}>
        <ArrowDown size={17}/>移至下页开头
      </button>}
      {issue && <p role="alert" className="workspace-error p-2">{issue}</p>}
      <button className="sq-item sq-danger" onClick={() => requestRemoval(index)}><Trash2 size={17}/>删除{noun}</button>
    </QuestionPanel>;
  }

  function renderQuestion(question: SurveyQuestion, i: number, page: number) {
    const { label: title, number } = blockPosition(questions, i);
    const material = question.type === "material";
    const double = question.alternative !== undefined;
    const before = material || question.label || questions[i-1]?.label || questions[i-1]?.type === "material" ? `在${title}前插入` :
      i ? `在第 ${number-1}、${number} 题之间插入` : "在第一题前插入";
    const linked = i > starts[page] && question.when?.op === "lte" && question.when.question === questions[i-1].id;
    function showContent(kind: ContentKind, at = 0) { setContent({ index: i, kind, at }); }
    const fields = { index: i, block: title, edit, visible, report, showContent,
      remove: (option?: SurveyOption, row?: SurveyRow) => requestRemoval(i, option, row) };
    const rule = question.when && <DisplayRule questions={questions} when={question.when} label={title} connect={!compact && linked}
      open={anchor => open("condition", i, anchor)}/>;
    return <li key={question.id} data-active={question.id === edit.selection} data-source={landing?.from === i}>
      <div className="sq-gap" data-drop={marker(i, page)}>
        {(!full || i > starts[page]) && <button className="sq-insert" type="button" aria-label={before} title={before} aria-haspopup="dialog"
          onClick={event => open("insert", i, event.currentTarget)}><Plus size={16}/></button>}
        {!compact && rule}
      </div>
      <div className="sq-question" data-id={question.id}>
        <div className="sq-prompt" data-labeled={material || !!question.rows || !!question.label}>
          <button type="button" data-grip={question.id} className="sq-grip" disabled={count < 2 && pages.length === 1} aria-describedby="sq-drag-help"
            aria-label={`移动${title}`} title="拖动换序，或按 ↑ ↓ 移动" {...grip(i, anchor => open("actions",i,anchor))}>
            <GripVertical size={17}/>{material ? <FileText size={15}/> : !question.label && <span>{number}.</span>}
          </button>
          <span className="sq-kind">{question.label && <bdi>{question.label}</bdi>}{material ? title : kindLabel(question.type)}</span>
          <TextField field={question.id} label={`${title}${material ? "标题" : "题干"}`} value={question.title} limit={questionTitleLimit}
            hint={material ? "材料标题" : "在这里写题目"} report={report} change={(text, caret) =>
              edit.changeQuestions(questions.with(i, retitle(question, text, caret)), { typing: question.id })}/>
          <div className="sq-tools">
            {question.reverse && <small className="sq-reverse" title="在问卷操作的研究计分中调整">反向</small>}
            {!material && <button className="sq-required" aria-label={`${title}必答`} aria-pressed={question.required}
              disabled={!!question.correct} title={question.correct ? "计分题必须为必答" : undefined}
              onClick={() => update(i, { required: !question.required })}>
              {question.required && <Check size={15}/>}{question.required ? "必答" : "选答"}
            </button>}
            <button className="sq-tool" type="button" title={material ? "材料设置" : "题目设置"} aria-haspopup="dialog"
              aria-label={`${title}${material ? "设置" : "选项"}`} onClick={e => open("actions", i, e.currentTarget)}><Ellipsis size={20}/></button>
          </div>
        </div>
        {!material && question.image && <AttachedImage image={question.image} open={() => showContent("title")}/>}
        {material ? <div className="sq-material-body">
          {double && <p>第一份正文</p>}
          <TextField field={`${question.id}:body`} label={`${title}正文`} hint="输入或粘贴材料正文，可分段" value={question.body!}
            limit={materialLimit} report={report} change={(text, caret) =>
              edit.changeQuestions(questions.with(i, editBody(question, "body", text, caret)), { typing: `${question.id}:body` })}/>
          {question.image && <AttachedImage image={question.image} open={() => showContent("body")}/>}
          {double && <>
            <p>第二份正文</p>
            <TextField field={`${question.id}:alternative`} label={`${title} 第二份正文`} hint="输入或粘贴另一份正文" value={question.alternative!}
              limit={materialLimit} report={report} change={(text, caret) =>
                edit.changeQuestions(questions.with(i, editBody(question, "alternative", text, caret)), { typing: `${question.id}:alternative` })}/>
            {question.alternativeImage && <AttachedImage image={question.alternativeImage} open={() => showContent("alternative")}/>}
            {page === 0 && <p className="workspace-error">发放前，请把这份材料移到第二页或之后。</p>}
          </>}
        </div> : question.options ? <>
          <OptionFields {...fields}/>
          {question.rows && <MatrixRows {...fields} remaining={remaining}/>}
        </> : !compact && <AnswerShape question={question}/>}
        {question.quote && <p className="sq-quote-note">已列入匿名摘引范围</p>}
        {compact && rule}
      </div>
    </li>;
  }

  return <div className="sq-scroll" ref={scroll} onFocus={event => {
    if (event.target.closest("dialog")) return;
    const q = event.target.closest<HTMLElement>(".sq-question");
    edit.select(q?.dataset.id ?? "");
    report("");
  }}>
    <div className="sq-sheet" data-dragging={!!landing}>
      <EditionTitle edit={edit} visible={visible} report={report}/>
      <p className="sr-only" id="sq-drag-help">拖动换序，或聚焦后按上下方向键移动。按 Escape 取消拖动。</p>
      {pages.map((page, p) => <div className="sq-page" key={p}>
        <PageHeading edit={edit} at={p} report={report} visible={visible} shuffle={() => setShuffle({ page: p })}/>
        <ol className="sq-questions">
          {page.questions.map((question, i) => renderQuestion(question, starts[p] + i, p))}
        </ol>
        {p < pages.length - 1 && <div className="sq-page-end" data-drop={marker(starts[p + 1], p)}>
          {!full && <button className="sq-action" aria-label={`在第 ${p + 1} 页末尾插入`} aria-haspopup="dialog"
            onClick={e => open("insert", starts[p + 1], e.currentTarget, p)}><Plus size={16}/>本页加题</button>}
          <PageLock edit={edit} at={p} visible={visible}/>
        </div>}
      </div>)}
      <div className="sq-append-row" data-drop={marker(count, pages.length - 1)}>
        <button className="sq-append" type="button" aria-haspopup="dialog" disabled={full} onClick={e => open("insert",count,e.currentTarget)}>
          {!full && <Plus size={18}/>}{full ? `已达 ${questionLimit} 个内容块` : count ? "添加题目" : "添加第一题"}
        </button>
      </div>
    </div>
    <div className="sq-ghost" ref={floating} hidden={!landing} data-error={!!landing?.error}>
      {landing && (landing.error || (landing.to === landing.from ? `${blockLabel(questions, landing.from)} · 原位` :
        `移至${blockLabel(questions, landing.to)}${landing.to < landing.from ? "前" : "后"}`))}
    </div>
    {issue && !panel && <div className="sq-issue" role="alert">{issue}
      <button type="button" className="sq-tool" onClick={() => report("")} aria-label="关闭提示"><X size={17}/></button>
    </div>}
    {visible && panel && menu(panel)}
    {visible && shuffle && <ShuffleSettings {...shuffle} edit={edit} close={() => setShuffle(undefined)}/>}
    {content && <SurveyContentEditor key={`${edit.language}:${questions[content.index].id}`}
      question={questions[content.index]} block={blockLabel(questions, content.index)} kind={content.kind} at={content.at}
      otherImages={imageCount(questions) - imageCount([questions[content.index]])} visible={visible}
      onUnauthorized={onUnauthorized} close={() => setContent(undefined)} apply={(question, report) =>
        edit.changeQuestions(questions.with(content.index, question), { target: { field: question.id }, report })}/>}
    {visible && reuse && <ReuseQuestions {...reuse} code={draft?.code} definition={definition} edit={edit}
      onUnauthorized={onUnauthorized} close={() => setReuse(undefined)}/>}
    {visible && remove && removeDialog(remove)}
  </div>;
}
