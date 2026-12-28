import { useId, useLayoutEffect, useState } from "react";
import { AlignLeft, ArrowDown, ArrowUp, Copy, GripVertical, ListOrdered, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/ToastContext";
import type { SurveyDefinition, SurveyQuestion } from "./api";
import { moveQuestion, removeQuestion } from "./questionOrder";
import "./survey-editor.css";

const types = [
  { type: "rating", label: "评分题", detail: "1–5 分", Icon: Star },
  { type: "long", label: "问答题", detail: "长文本", Icon: AlignLeft },
] as const;
const limit = 40;

function TitleField({ id, label, placeholder, value, max = 100, onChange }: {
  id?: string;
  label: string;
  placeholder: string;
  value: string;
  max?: number;
  onChange: (title: string) => void;
}) {
  const { notify } = useToast();
  return (
    <textarea id={id} aria-label={label} placeholder={placeholder} rows={1} value={value}
      onChange={event => {
        const text = event.currentTarget.value;
        if (text.length > max && Array.from(text).length > max) {
          notify(`${label}最多 ${max} 字，本次输入未写入。`, "error");
          return;
        }
        onChange(text);
      }} />
  );
}

function DisplayCondition({ questions, index, onChange }: {
  questions: SurveyQuestion[];
  index: number;
  onChange: (when: SurveyQuestion["when"]) => void;
}) {
  const { when } = questions[index];
  const sources = [];
  for (let i = 0; i < index; i++) {
    const source = questions[i];
    if (source.type === "rating") {
      sources.push(<option key={source.id} value={source.id}>第 {i + 1} 题　{source.title.trim() || "未填题干"}</option>);
    }
  }
  if (!sources.length) return null;
  return (
    <div className="survey-editor-condition">
      <label>显示条件
        <select className="site-input" value={when?.question ?? ""} onChange={event => {
          const question = event.currentTarget.value;
          onChange(question ? { question, op: "lte", value: when?.value ?? 2 } : undefined);
        }}>
          <option value="">始终显示</option>
          {sources}
        </select>
      </label>
      {when && <label>评分不超过
        <select className="site-input" aria-label="追问阈值" value={when.value}
          onChange={event => onChange({ ...when, value: Number(event.currentTarget.value) })}>
          {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} 分</option>)}
        </select>
        时显示
      </label>}
    </div>
  );
}

export function SurveyEditor({ definition, onChange }: {
  definition: SurveyDefinition;
  onChange: (definition: SurveyDefinition) => void;
}) {
  const prefix = useId();
  const { notify } = useToast();
  const [selection, setSelection] = useState<{ id: string; edit: boolean }>();
  const [outline, setOutline] = useState(false);
  const [dialog, setDialog] = useState<"picker" | "delete" | null>(null);
  const [dropAt, setDropAt] = useState<number>();
  const page = definition.pages[0];
  const { questions } = page;
  const index = selection?.edit ? questions.findIndex(item => item.id === selection.id) : -1;
  const active = questions[index];
  const full = questions.length >= limit;
  const removal = dialog === "delete" && active ? removeQuestion(questions, index) : null;

  useLayoutEffect(() => {
    if (!selection) return;
    const field = document.getElementById(`${prefix}-${selection.id}`);
    if (!field) return;
    const focus = document.activeElement;
    const target = focus instanceof HTMLElement && field.closest("li")?.contains(focus) ? focus : field;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  }, [prefix, selection, index]);

  function select(id: string, edit = true) {
    setDialog(null);
    setSelection({ id, edit });
  }

  function changePage(update: Partial<typeof page>) {
    onChange({ ...definition, pages: [{ ...page, ...update }] });
  }

  function updateQuestion(update: Partial<SurveyQuestion>) {
    changePage({ questions: questions.with(index, { ...active, ...update }) });
  }

  function insert(source: SurveyQuestion["type"] | SurveyQuestion) {
    const id = `q_${crypto.randomUUID().replaceAll("-", "")}`;
    const question = typeof source === "string"
      ? { id, type: source, title: "", required: source === "rating" }
      : { ...source, id };
    changePage({ questions: questions.toSpliced(active ? index + 1 : questions.length, 0, question) });
    select(id);
  }

  function move(to: number) {
    if (to === index) return;
    const next = moveQuestion(questions, index, to);
    if (typeof next === "string") notify(next, "error");
    else changePage({ questions: next });
  }

  const picker = outline ? (
    <div className="survey-editor-outline">
      <strong>第 1 页　{page.title.trim() || "未填页标题"}</strong>
      {questions.length === 0 && <p>暂无题目</p>}
      {questions.map((question, i) => (
        <button key={question.id} aria-current={i === index ? "true" : undefined} onClick={() => select(question.id)}>
          {i + 1}. <span>{question.title.trim() || "未填题干"}</span>
        </button>
      ))}
    </div>
  ) : (
    <div className="survey-editor-types">
      {types.map(({ type, label, detail, Icon }) => (
        <button key={type} aria-label={`添加${label}`} disabled={full} onClick={() => insert(type)}>
          <Icon size={18} aria-hidden />{label}<small>{detail}</small><Plus size={16} aria-hidden />
        </button>
      ))}
      {full ? <p>已达 {limit} 题上限</p> : active && <p>插入到第 {index + 1} 题之后</p>}
    </div>
  );

  return (
    <div className="survey-editor">
      <aside aria-label="问卷工具">
        <div className="survey-editor-rail">
          <div className="survey-editor-tabs">
            <button aria-pressed={!outline} onClick={() => setOutline(false)}>添加题目</button>
            <button aria-pressed={outline} onClick={() => setOutline(true)}>问卷大纲</button>
          </div>
          {dialog !== "picker" && picker}
        </div>
        <div className="survey-editor-mobile">
          <button className="site-btn-secondary" onClick={() => { setOutline(false); setDialog("picker"); }}>
            <Plus size={17} aria-hidden />添加题目
          </button>
          <button className="site-control" onClick={() => { setOutline(true); setDialog("picker"); }}>
            <ListOrdered size={17} aria-hidden />问卷大纲
          </button>
        </div>
      </aside>
      <section className="survey-editor-paper" aria-labelledby={prefix}>
        <header>
          <h2 id={prefix}>问卷内容</h2>
          <span>1 页 · {questions.length} 题</span>
        </header>
        <div className="survey-editor-titles" onFocus={() => setSelection(undefined)}>
          <label>问卷标题
            <TitleField id={`${prefix}-`} label="问卷标题" placeholder="填写问卷标题" value={definition.title}
              onChange={title => onChange({ ...definition, title })} />
          </label>
          <label>第 1 页
            <TitleField label="页标题" placeholder="填写页标题" value={page.title} onChange={title => changePage({ title })} />
          </label>
        </div>
        {!questions.length && <p className="survey-editor-empty">从「添加题目」选择第一题的题型。</p>}
        <ol>
          {questions.map((item, i) => {
            const number = i + 1;
            const field = `${prefix}-${item.id}`;
            const type = item.type === "rating" ? "评分题（1–5 分）" : "问答题";
            const source = item.when && questions.findIndex(q => q.id === item.when?.question) + 1;
            return (
              <li key={item.id} data-drop={i === dropAt && i !== index ? (i < index ? "before" : "after") : undefined}
                onDragOver={event => {
                  if (dropAt === undefined) return;
                  event.preventDefault();
                  if (dropAt !== i) setDropAt(i);
                }}
                onDrop={event => {
                  if (dropAt === undefined) return;
                  event.preventDefault();
                  setDropAt(undefined);
                  move(i);
                }}>
                {index !== i ? (
                  <button className="survey-editor-summary" id={field} onClick={() => select(item.id)}
                    aria-label={`编辑第 ${number} 题 ${item.title.trim() || "未填题干"}`} aria-describedby={`${field}-info`}>
                    <span className="survey-editor-number">{number}.</span>
                    <span>
                      <span className="survey-editor-text">{item.title.trim() || <em>请填写题干</em>}</span>
                      <span id={`${field}-info`} className="survey-editor-info">
                        <span>{type}</span><span>{item.required ? "必答" : "选答"}</span>
                        {item.when && <span>第 {source} 题评分不超过 {item.when.value} 分时显示</span>}
                      </span>
                    </span>
                    <Pencil size={16} aria-hidden />
                  </button>
                ) : (
                  <div className="survey-editor-active">
                    <div className="survey-editor-meta">
                      {questions.length > 1 && (
                        <span draggable className="survey-editor-drag" aria-hidden title="拖动调整题序"
                          onDragStart={event => {
                            event.dataTransfer.effectAllowed = "move";
                            event.dataTransfer.setData("application/x-survey-question", item.id);
                            setDropAt(i);
                          }} onDragEnd={() => setDropAt(undefined)}>
                          <GripVertical size={18} />
                        </span>
                      )}
                      <strong>第 {number} 题</strong>{type}
                      <button className="site-control" onClick={() => select(item.id, false)}>收起</button>
                    </div>
                    <TitleField id={field} label={`第 ${number} 题题干`} placeholder="填写题干" max={300} value={item.title}
                      onChange={title => updateQuestion({ title })} />
                    <DisplayCondition questions={questions} index={index} onChange={when => updateQuestion({ when })} />
                    <div className="survey-editor-actions">
                      <label><input type="checkbox" checked={item.required}
                        onChange={event => updateQuestion({ required: event.currentTarget.checked })} />必答</label>
                      {questions.length > 1 && <>
                        <button className="site-control" aria-label="上移" title="上移" disabled={!index} onClick={() => move(i - 1)}>
                          <ArrowUp size={18} aria-hidden />
                        </button>
                        <button className="site-control" aria-label="下移" title="下移" disabled={number === questions.length} onClick={() => move(i + 1)}>
                          <ArrowDown size={18} aria-hidden />
                        </button>
                      </>}
                      <button className="site-control" aria-label="复制题目" title="复制题目" disabled={full} onClick={() => insert(item)}>
                        <Copy size={17} aria-hidden />
                      </button>
                      <button className="site-control" aria-label="删除题目" title="删除题目" onClick={() => setDialog("delete")}>
                        <Trash2 size={17} aria-hidden />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
      {dialog === "picker" && <Modal title={outline ? "问卷大纲" : "添加题目"} onClose={() => setDialog(null)}>{picker}</Modal>}
      {removal && (
        <Modal title={`删除第 ${index + 1} 题？`} onClose={() => setDialog(null)}>
          <p>{active.title.trim() || "未填题干"}</p>
          {removal.affected.length > 0 && <p className="workspace-error mt-3">
            第 {removal.affected.join("、")} 题引用了本题的评分。删除后，这些题将始终显示，必答设置不变。
          </p>}
          <div className="mt-5 flex flex-wrap justify-end gap-3">
            <button className="site-btn-secondary" onClick={() => setDialog(null)}>取消</button>
            <button className="site-btn-danger" onClick={() => {
              const next = removal.questions;
              changePage({ questions: next });
              select((next[index] ?? next[index - 1])?.id ?? "", false);
            }}>{removal.affected.length ? "删除并解除条件" : "确认删除"}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
