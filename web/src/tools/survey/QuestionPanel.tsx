import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import type { SurveyCondition, SurveyQuestion } from "./api";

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

export function ConditionForm({ questions, index, confirm }: {
  questions: SurveyQuestion[];
  index: number;
  confirm: (value?: SurveyCondition) => void;
}) {
  const { when } = questions[index];
  const sources = questions.slice(0, index).filter(item => item.type === "rating" || item.type === "single");
  const [sourceId, setSource] = useState(when?.question ?? sources[sources.length - 1].id);
  const [limit, setLimit] = useState(when?.op === "lte" ? when.value : 2);
  const [selected, setSelected] = useState(when?.op === "eq" ? when.value : "");
  const source = sources.find(item => item.id === sourceId)!;
  return <form className="sq-condition" onSubmit={event => {
    event.preventDefault();
    confirm(source.type === "rating" ? { question: source.id, op: "lte", value: limit } :
      { question: source.id, op: "eq", value: selected });
  }}>
    <label>根据哪一题的回答？
      <select aria-label="显示条件" value={source.id} onChange={e => { setSource(e.target.value); setSelected(""); }}>
        {sources.map(item => <option key={item.id} value={item.id}>第 {questions.indexOf(item)+1} 题　{item.title.trim() || "未填题干"}</option>)}
      </select>
    </label>
    {source.type === "rating" ? <fieldset>
      <legend>评分不超过几分时显示？</legend>
      <div className="sq-scale">
        {[1,2,3,4,5].map(n => <label key={n} data-range={n <= limit}>
          <input type="radio" name="threshold" aria-label={`不超过 ${n} 分`} checked={n === limit} onChange={() => setLimit(n)}/>
          <span>{n}</span>
        </label>)}
      </div>
    </fieldset> : <label>选中哪一项时显示？
      <select aria-label="触发选项" value={selected} required onChange={e => setSelected(e.target.value)}>
        <option value="" disabled>选择一个选项</option>
        {source.options!.map((o,i) => <option key={o.id} value={o.id}>{o.title.trim() || `选项 ${i+1}（未填写）`}</option>)}
      </select>
    </label>}
    <footer>{when && <button className="sq-action" type="button" onClick={() => confirm()}>取消条件</button>}
      <button className="workspace-primary" type="submit"><Check size={16}/>应用</button>
    </footer>
  </form>;
}
