import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, GitBranch, Plus, X } from "lucide-react";
import type { SurveyCondition, SurveyPredicate, SurveyQuestion } from "./api";
import { conditionText, triggerLabel } from "./questionLabels";
import { answerKey, fieldOptions, isGridType, isMultipleType } from "./core/fields";
import { blockLabel, predicates } from "./surveyModel";
import "./survey-condition.css";

// The picker opens against the actual gap, so it never needs a position field.
// On phones the same native dialog becomes a bottom sheet, above the keyboard.
export function QuestionPanel({ anchor, title, children, onClose }: {
  anchor: HTMLElement;
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const box = ref.current!;
    box.showModal();
    function place() {
      if (innerWidth < 600) {
        box.style.removeProperty("top");
        box.style.removeProperty("left");
        return;
      }
      const edge = anchor.getBoundingClientRect();
      const left = edge.x + edge.width / 2 - box.offsetWidth / 2;
      const below = edge.bottom + 6;
      box.style.left = `${Math.max(14, Math.min(left, innerWidth - box.offsetWidth - 14))}px`;
      box.style.top = `${Math.max(12, below + box.offsetHeight < innerHeight - 12 ? below :
        Math.min(edge.top - 6, innerHeight - 12) - box.offsetHeight)}px`;
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(box);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      box.close();
      if (anchor.isConnected) anchor.focus({ preventScroll: true });
    };
  }, [anchor]);
  return <dialog ref={ref} className="sq-panel" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === ref.current) onClose(); }}>
    <div>
      <header><h2 id={heading}>{title}</h2>
        <button type="button" className="sq-tool" aria-label="关闭" onClick={onClose}><X size={18}/></button>
      </header>
      {children}
    </div>
  </dialog>;
}

export function DisplayRule({ questions, when, label, connect, open }: {
  questions: SurveyQuestion[];
  when: SurveyCondition;
  label: string;
  connect?: boolean;
  open: (anchor: HTMLElement) => void;
}) {
  return <button type="button" className="sq-rule" aria-haspopup="dialog" aria-label={`${label}显示条件`}
    onClick={event => open(event.currentTarget)}>
    {connect && when.op === "lte" && <span className="sq-bracket" aria-hidden>
      <span style={{ gridColumn: `1 / span ${when.value}` }} />
    </span>}
    <span className="sq-rule-text"><GitBranch size={15} aria-hidden/>
      <bdi>{conditionText(when, questions)}</bdi><ChevronDown size={14} aria-hidden/>
    </span>
  </button>;
}

function canTrigger({ type }: SurveyQuestion) {
  return type === "rating" || type === "single" || type === "multiple" || isGridType(type);
}

export function hasConditionSource(questions: SurveyQuestion[], index: number) {
  for (let i = 0; i < index; i++) if (canTrigger(questions[i])) return true;
  return false;
}

function newRule(source: SurveyQuestion, row = source.rows?.[0]): SurveyPredicate {
  const question = answerKey(source, row);
  if (source.type === "rating") return { question, op: "lte", value: 2 };
  return isMultipleType(source.type) ? { question, op: "in", value: [] } : { question, op: "eq", value: "" };
}

type RuleSource = { question: SurveyQuestion; label: string };

function RuleFields({ sources, rule, change }: {
  sources: RuleSource[];
  rule: SurveyPredicate;
  change: (rule: SurveyPredicate) => void;
}) {
  const radioName = useId();
  const [id, rowId] = rule.question.split(".");
  const source = sources.find(item => item.question.id === id)!.question;
  const row = source.rows?.find(item => item.id === rowId);
  const options = fieldOptions(source, row);
  return <>
    <label>根据哪一题的回答？
      <select aria-label="显示条件" value={source.id} data-rule-source=""
        onChange={e => change(newRule(sources[e.target.selectedIndex].question))}>
        {sources.map(({ question, label }) => <option key={question.id} value={question.id}>{label}</option>)}
      </select>
    </label>
    {source.rows && <label>根据哪一行？
      <select aria-label="来源行" value={rowId}
        onChange={e => change(newRule(source, source.rows![e.target.selectedIndex]))}>
        {source.rows.map((item, i) => <option key={item.id} value={item.id}>第 {i + 1} 行　{item.title.trim() || "未填行标题"}</option>)}
      </select>
    </label>}
    {rule.op === "lte" ? <fieldset>
      <legend>评分不超过几分时显示？</legend>
      <div className="sq-scale">
        {[1,2,3,4,5].map(n => <label key={n} data-range={n <= rule.value}>
          <input type="radio" name={radioName} aria-label={`不超过 ${n} 分`} checked={n === rule.value}
            onChange={() => change({ ...rule, value: n })}/>
          <span>{n}</span>
        </label>)}
      </div>
    </fieldset> : <div>
      <div className="sq-trigger-heading">
        {rule.op === "eq" ? "选中哪一项时显示？" : "选中其中任一项时显示"}
        {rule.op === "eq" ? <button className="sq-action" type="button" onClick={() => change({
          question: rule.question, op: "in", value: rule.value ? [rule.value] : [],
        })}>指定多项</button> : !isMultipleType(source.type) && rule.value.length <= 1 &&
          <button className="sq-action" type="button" onClick={() => change({
            question: rule.question, op: "eq", value: rule.value[0] ?? "",
          })}>指定单项</button>}
      </div>
      {rule.op === "eq" ? <select aria-label="触发选项" value={rule.value} required
        onChange={e => change({ ...rule, value: e.target.value })}>
        <option value="" disabled>选择一个选项</option>
        {options.map((item, i) => {
          const option = <option key={item.id} value={item.id}>{triggerLabel(item, i, row)}</option>;
          return item.id === row?.special?.id ? <optgroup key={item.id} label="特殊选项">{option}</optgroup> : option;
        })}
      </select> : <div key={rule.question} role="group" aria-label="触发选项">
        {options.map((item, i) => {
          const checked = rule.value.includes(item.id);
          const label = triggerLabel(item, i, row);
          return <label className="sq-trigger-item" key={item.id}>
            <input type="checkbox" checked={checked} aria-label={label}
              ref={i === 0 ? input => { input?.setCustomValidity(rule.value.length ? "" : "请至少选择一个触发选项。"); } : undefined}
              onChange={() => change({ ...rule, value: checked ? rule.value.filter(id => id !== item.id) : [...rule.value, item.id] })}/>
            <bdi>{label}</bdi>{item.id === row?.special?.id && <small>特殊选项</small>}
          </label>;
        })}
      </div>}
    </div>}
  </>;
}

const ruleLimit = 8;

export function ConditionForm({ questions, index, when, confirm }: {
  questions: SurveyQuestion[];
  index: number;
  when: SurveyCondition | undefined;
  confirm: (value?: SurveyCondition) => void;
}) {
  const sources: RuleSource[] = [];
  for (let i = 0; i < index; i++) {
    const question = questions[i];
    if (canTrigger(question)) {
      sources.push({ question, label: `${blockLabel(questions, i)}　${question.title.trim() || "未填题干"}` });
    }
  }
  const latest = sources[sources.length - 1].question;
  const [rules, setRules] = useState(() => when ? predicates(when) : [newRule(latest)]);
  const [op, setOp] = useState<"any" | "all">(when && "rules" in when ? when.op : "any");
  const form = useRef<HTMLFormElement>(null);
  const focusRule = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusRule.current === null) return;
    form.current!.querySelectorAll<HTMLSelectElement>("[data-rule-source]")[focusRule.current].focus();
    focusRule.current = null;
  }, [rules.length]);
  return <form ref={form} className="sq-condition" onSubmit={event => {
    event.preventDefault();
    confirm(rules.length === 1 ? rules[0] : { op, rules });
  }}>
    {rules.map((rule, i) => <div key={i} className="sq-predicate" role="group" aria-label={`条件 ${i + 1}`}>
      {rules.length > 1 && <div className="sq-rule-heading">
        条件 {i + 1}
        <button type="button" className="sq-action" aria-label={`移除条件 ${i + 1}`} onClick={() => {
          focusRule.current = Math.min(i, rules.length - 2);
          setRules(rules.toSpliced(i, 1));
        }}>移除</button>
      </div>}
      <RuleFields sources={sources} rule={rule} change={next => setRules(rules.with(i, next))}/>
    </div>)}
    <button type="button" className="sq-action sq-add-rule" disabled={rules.length === ruleLimit} onClick={() => {
      focusRule.current = rules.length;
      setRules([...rules, newRule(latest)]);
    }}><Plus size={16} aria-hidden/>{rules.length === ruleLimit ? `最多 ${ruleLimit} 条条件` : "添加条件"}</button>
    {rules.length > 1 && <div className="sq-rule-mode" role="group" aria-label="条件组合">
      <label><input type="radio" name="combination" checked={op === "any"} onChange={() => setOp("any")}/>满足任一</label>
      <label><input type="radio" name="combination" checked={op === "all"} onChange={() => setOp("all")}/>全部满足</label>
    </div>}
    <footer>{when && <button className="sq-action" type="button" onClick={() => confirm()}>取消条件</button>}
      <button className="workspace-primary" type="submit"><Check size={16}/>应用</button>
    </footer>
  </form>;
}
