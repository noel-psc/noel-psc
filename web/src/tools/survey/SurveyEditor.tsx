import { useLayoutEffect, useRef, useState } from "react";
import {
  AlignLeft, ArrowDown, ArrowUp, Check, ChevronDown, CircleDot, Copy, Ellipsis, GitBranch,
  GripVertical, Plus, SquareCheck, Star, TextCursorInput, Trash2, X,
} from "lucide-react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import type { SurveyOption, SurveyQuestion } from "./api";
import { makeQuestion, questionLimit } from "./choiceEditing";
import { moveQuestion, removeQuestion } from "./questionOrder";
import { conditionText, typeNames } from "./questionLabels";
import { ConditionForm, QuestionPanel } from "./QuestionPanel";
import { OptionFields, TextField } from "./QuestionFields";
import { useQuestionDrag } from "./useQuestionDrag";
import type { SurveyEditing } from "./useSurveyEditing";
import "./survey-editor.css";

const icons = { single: CircleDot, multiple: SquareCheck, rating: Star, short: TextCursorInput, long: AlignLeft };
const kinds: SurveyQuestion["type"][] = ["single", "multiple", "rating", "short", "long"];
type Panel = { kind: "insert" | "condition" | "actions"; index: number; anchor: HTMLElement };

function DisplayRule({ questions, index, connect, open }: {
  questions: SurveyQuestion[];
  index: number;
  connect: boolean;
  open: (anchor: HTMLElement) => void;
}) {
  const { when } = questions[index];
  if (!when) return null;
  return <button className="sq-rule" aria-haspopup="dialog" aria-label={`第 ${index+1} 题显示条件`}
    onClick={event => open(event.currentTarget)}>
    {connect && when.op === "lte" && <span className="sq-bracket" aria-hidden>
      <span style={{ gridColumn: `1 / span ${when.value}` }} />
    </span>}
    <span className="sq-rule-text"><GitBranch size={15} aria-hidden/>
      <bdi>{conditionText(when, questions)}</bdi><ChevronDown size={14} aria-hidden/>
    </span>
  </button>;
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
  return <QuestionPanel title={`问卷大纲 · ${edit.questions.length} 题`} anchor={anchor} onClose={close}>
    <ol className="sq-index">
      {edit.questions.map((question, i) => {
        const Icon = icons[question.type];
        return <li key={question.id}>
          <button aria-current={question.id === edit.selection ? "step" : undefined} onClick={() => {
            close();
            edit.focus({ field: question.id });
          }}>
            <span>{i+1}</span><span>{question.title.trim() || "未填题干"}
              {question.when && <small>{conditionText(question.when, edit.questions)}</small>}
            </span><Icon size={16} aria-label={typeNames[question.type]}/>
          </button>
        </li>;
      })}
    </ol>
  </QuestionPanel>;
}

export function SurveyEditor({ edit, compact }: { edit: SurveyEditing; compact: boolean }) {
  const { questions, definition, target } = edit;
  const page = definition.pages[0];
  const scroll = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel>();
  const [issue, report] = useState("");
  const [remove, setRemove] = useState<{index: number; option?: SurveyOption}>();
  const { concealed, error } = useWorkspace();
  const count = questions.length;
  const full = count >= questionLimit;

  useLayoutEffect(() => {
    if (!target || !scroll.current) return;
    const parent = scroll.current;
    // Imported question IDs can themselves be "title" or "page".
    const selector = target.field ? `.sq-questions [data-${target.grip ? "grip" : "field"}="${target.field}"]` : '.sq-titles [data-field="title"]';
    const field = parent.querySelector<HTMLElement>(selector);
    if (!field) return;
    field.focus({ preventScroll: true });
    if (target.append) parent.scrollTop = parent.scrollHeight;
    const row = field.closest(".sq-question");
    (row && row.clientHeight < parent.clientHeight - 40 ? row : field).scrollIntoView({ block: "nearest" });
    const id = row?.getAttribute("data-id");
    if (id) parent.parentElement?.querySelector(`[data-question="${id}"]`)?.scrollIntoView({ block: "nearest" });
  }, [target]);

  function open(kind: Panel["kind"], index: number, anchor: HTMLElement) {
    report("");
    setPanel({kind, index, anchor});
    if (kind !== "insert") edit.select(questions[index].id);
  }
  function close() { setPanel(undefined); }
  function insert(model: SurveyQuestion["type"] | SurveyQuestion, at: number) {
    const item = typeof model === "string" ? makeQuestion(model) : {
      ...model, id: `q_${crypto.randomUUID().replaceAll("-", "")}`,
    };
    edit.changeQuestions(questions.toSpliced(at, 0, item), { target: { field: item.id, append: at === count } });
    close();
  }
  function update(i: number, patch: Partial<SurveyQuestion>, typing?: string) {
    edit.changeQuestions(questions.with(i, { ...questions[i], ...patch }), { typing });
  }
  function reorder(from: number, to: number) {
    if (to === from || to < 0 || to >= count) return;
    const next = moveQuestion(questions, from, to);
    if (typeof next === "string") {
      report(next);
      return;
    }
    close();
    report("");
    edit.changeQuestions(next, { target: { field: questions[from].id, grip: true } });
  }
  const { grip, landing, floating } = useQuestionDrag(questions, reorder);
  function marker(at: number) {
    if (!landing || landing.gap !== at || landing.to === landing.from) return;
    return landing.error ? "blocked" : "valid";
  }
  function requestRemoval(index: number, option?: SurveyOption) {
    close();
    setRemove({ index, option });
  }
  function removeDialog({ index, option }: { index: number; option?: SurveyOption }) {
    const next = removeQuestion(questions, index, option?.id);
    const label = option ? "选项" : "题目";
    return <ConfirmDialog title={`删除第 ${index+1} 题${option ? "的选项" : ""}？`} danger
      confirmLabel={next.affected.length ? "删除并解除条件" : `删除${label}`} onClose={() => setRemove(undefined)}
      onConfirm={() => {
        setRemove(undefined);
        const field = next.questions[Math.min(index, next.questions.length-1)]?.id ?? "";
        edit.changeQuestions(next.questions, {target: { field }});
      }}>
      <p><bdi>{(option ?? questions[index]).title.trim() || `未填写的${label}`}</bdi></p>
      {!!next.affected.length && <p>第 {next.affected.join("、")} 题引用了它。删除后，这些题将对所有人显示。</p>}
    </ConfirmDialog>;
  }

  function menu({ kind, index, anchor }: Panel) {
    const q = questions[index];
    if (kind === "insert") {
      const title = index === count ? "添加题目" : index ? `在第 ${index}、${index + 1} 题之间插入` : "在第一题前插入";
      return <QuestionPanel title={title} anchor={anchor} onClose={close}>
        {kinds.map(type => {
          const Icon = icons[type];
          const label = `${typeNames[type]}题`;
          return <button key={type} className="sq-item" aria-label={`添加${label}`} onClick={() => insert(type,index)}>
            <Icon size={18} aria-hidden/>{label}
            {type === "rating" && <small>1–5 分</small>}
            {type === "short" && <small>单行</small>}
            {type === "long" && <small>多行</small>}
          </button>;
        })}
      </QuestionPanel>;
    }
    if (kind === "condition") return <QuestionPanel title={`第 ${index+1} 题的显示条件`} anchor={anchor} onClose={close}>
      <ConditionForm questions={questions} index={index} confirm={when => { update(index, { when }); close(); }}/>
    </QuestionPanel>;
    return <QuestionPanel title={`第 ${index+1} 题 · ${typeNames[q.type]}`} anchor={anchor} onClose={close}>
      {questions.slice(0, index).some(source => source.type === "rating" || source.type === "single") &&
        <button className="sq-item" onClick={() => open("condition", index, anchor)}><GitBranch size={17}/>显示条件</button>}
      <button className="sq-item" disabled={full} onClick={() => insert(q, index+1)}><Copy size={17}/>复制题目</button>
      <button className="sq-item" disabled={index === 0} onClick={() => reorder(index,index-1)}><ArrowUp size={17}/>上移一题</button>
      <button className="sq-item" disabled={index === count-1} onClick={() => reorder(index,index+1)}><ArrowDown size={17}/>下移一题</button>
      {issue && <p role="alert" className="workspace-error p-2">{issue}</p>}
      <button className="sq-item sq-danger" onClick={() => requestRemoval(index)}><Trash2 size={17}/>删除题目</button>
    </QuestionPanel>;
  }

  return <div className="sq-scroll" ref={scroll} onFocus={event => {
    const q = event.target.closest<HTMLElement>(".sq-question");
    edit.select(q?.dataset.id ?? "");
    report("");
  }}>
    <div className="sq-sheet" data-dragging={!!landing}>
      <div className="sq-titles">
        <TextField field="title" label="问卷标题" hint="填写问卷标题" value={definition.title} limit={100}
          change={title => edit.change({ ...definition, title }, { typing: "title" })} report={report}/>
        <TextField field="page" label="页标题" hint="页标题" value={page.title} limit={100}
          change={title => edit.change({ ...definition, pages: [{ ...page, title }] }, { typing: "page" })} report={report}/>
      </div>
      <p className="sr-only" id="sq-drag-help">拖动换序，或聚焦后按上下方向键移动。按 Escape 取消拖动。</p>
      <ol className="sq-questions">
        {questions.map((question,i) => {
          const title = `第 ${i+1} 题`;
          const before = i ? `在第 ${i}、${i+1} 题之间插入` : "在第一题前插入";
          const linked = question.when?.question === questions[i-1]?.id;
          const rule = question.when && <DisplayRule questions={questions} index={i} connect={!compact && linked}
            open={anchor => open("condition", i, anchor)}/>;
          return <li key={question.id} data-active={question.id === edit.selection} data-source={landing?.from === i}>
            <div className="sq-gap" data-drop={marker(i)}>
              {!full && <button className="sq-insert" type="button" aria-label={before} title={before} aria-haspopup="dialog"
                onClick={event => open("insert", i, event.currentTarget)}><Plus size={16}/></button>}
              {!compact && rule}
            </div>
            <div className="sq-question" data-id={question.id}>
              <div className="sq-prompt">
                <button type="button" data-grip={question.id} className="sq-grip" disabled={count < 2} aria-describedby="sq-drag-help"
                  aria-label={`移动${title}`} title="拖动换序，或按 ↑ ↓ 移动" {...grip(i, anchor => open("actions",i,anchor))}>
                  <GripVertical size={17}/><span>{i+1}.</span>
                </button>
                <span className="sq-kind">{typeNames[question.type]}题</span>
                <TextField field={question.id} label={`${title}题干`} value={question.title} limit={300} hint="在这里写题目"
                  change={text => update(i, { title: text }, question.id)} report={report}/>
                <div className="sq-tools">
                  <button className="sq-required" aria-label={`${title}必答`} aria-pressed={question.required}
                    onClick={() => update(i, { required: !question.required })}>
                    {question.required && <Check size={15}/>}{question.required ? "必答" : "选答"}
                  </button>
                  <button className="sq-tool" type="button" title="题目设置" aria-haspopup="dialog" aria-label={`${title}选项`}
                    onClick={e => open("actions", i, e.currentTarget)}><Ellipsis size={20}/></button>
                </div>
              </div>
              {question.options ? <OptionFields edit={edit} index={i} question={question} report={report}
                remove={option => requestRemoval(i, option)} /> : !compact && <AnswerShape question={question}/>}
              {compact && rule}
            </div>
          </li>;
        })}
      </ol>
      <div className="sq-append-row" data-drop={marker(count)}>
        <button className="sq-append" type="button" aria-haspopup="dialog" disabled={full} onClick={e => open("insert",count,e.currentTarget)}>
          {!full && <Plus size={18}/>}{full ? "已达 40 题" : count ? "添加题目" : "添加第一题"}
        </button>
      </div>
    </div>
    <div className="sq-ghost" ref={floating} hidden={!landing} data-error={!!landing?.error}>
      {landing && (landing.error || (landing.to === landing.from ? `第 ${landing.from+1} 题 · 原位` : `移至第 ${landing.to+1} 题`))}
    </div>
    {issue && !panel && <div className="sq-issue" role="alert">{issue}
      <button type="button" className="sq-tool" onClick={() => report("")} aria-label="关闭提示"><X size={17}/></button>
    </div>}
    {!concealed && !error && panel && menu(panel)}
    {!concealed && !error && remove && removeDialog(remove)}
  </div>;
}
