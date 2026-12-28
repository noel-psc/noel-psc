import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Circle, EllipsisVertical, Minus, Plus, Square } from "lucide-react";
import { QuestionPanel } from "./QuestionPanel";
import type { SurveyOption, SurveyQuestion } from "./api";
import { makeOption, optionLimit, pasteOptions } from "./choiceEditing";
import type { SurveyEditing } from "./useSurveyEditing";

interface TextProps {
  field: string;
  label: string;
  hint: string;
  value: string;
  limit: number;
  change: (value: string) => void;
  report: (issue: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
}

export function TextField({ field, label, hint, value, limit, change, report, onKeyDown, onPaste }: TextProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (CSS.supports("field-sizing", "content")) return;
    const node = ref.current!;
    const fit = () => {
      node.style.height = "auto";
      node.style.height = `${node.scrollHeight}px`;
    };
    fit();
    let width = node.clientWidth;
    const watch = new ResizeObserver(() => {
      if (width === node.clientWidth) return;
      width = node.clientWidth;
      if (width) fit();
    });
    watch.observe(node);
    return () => watch.disconnect();
  }, [value]);
  return <textarea className="sq-line" rows={1} autoComplete="off" ref={ref} aria-label={label}
    placeholder={hint} data-field={field} value={value} onKeyDown={onKeyDown} onPaste={onPaste}
    onChange={event => {
      const text = event.currentTarget.value;
      if (text.length > limit && Array.from(text).length > limit) {
        report(`${label}最多 ${limit} 字，本次输入未写入。`);
        return;
      }
      change(text);
    }} />;
}

export function OptionFields({ question, index, edit, remove, report }: {
  question: SurveyQuestion;
  index: number;
  edit: SurveyEditing;
  remove: (option: SurveyOption) => void;
  report: (message: string) => void;
}) {
  const options = question.options!;
  const Mark = question.type === "single" ? Circle : Square;
  const number = index + 1;
  const [menu, setMenu] = useState<{ index: number; anchor: HTMLElement }>();
  function field(id: string) { return `${question.id}:${id}`; }
  function update(next: SurveyOption[], destination: string, typing = false) {
    const key = field(destination);
    const items = edit.questions.with(index, { ...question, options: next });
    edit.changeQuestions(items, typing ? { typing: key } : { target: { field: key } });
  }
  function insert(after: number) {
    if (options.length === optionLimit) {
      report(`每题最多 ${optionLimit} 个选项。`);
      return;
    }
    const item = makeOption();
    update(options.toSpliced(after + 1, 0, item), item.id);
  }
  function move(from: number, to: number) {
    const next = options.with(from, options[to]).with(to, options[from]);
    update(next, options[from].id);
    setMenu(undefined);
  }
  function actions(i: number, expanded: boolean) {
    const label = `第 ${number} 题选项 ${i + 1}`;
    const style = expanded ? "sq-item" : "sq-tool";
    return <>
      <button type="button" className={style} aria-label={`上移${label}`} title="上移选项" disabled={!i}
        onClick={() => move(i, i-1)}><ArrowUp size={16}/>{expanded && "上移选项"}</button>
      <button type="button" className={style} aria-label={`下移${label}`} title="下移选项" disabled={i === options.length-1}
        onClick={() => move(i, i+1)}><ArrowDown size={16}/>{expanded && "下移选项"}</button>
      <button type="button" className={style} aria-label={`删除${label}`} disabled={options.length <= 2}
        title={options.length > 2 ? "删除选项" : "至少保留两个选项"} onClick={() => { setMenu(undefined); remove(options[i]); }}>
        <Minus size={16}/>{expanded && (options.length <= 2 ? "至少保留两个选项" : "删除选项")}
      </button>
    </>;
  }
  return <div className="sq-options" aria-label={`第 ${number} 题选项列表`} role="group">
    {options.map((option, i) => {
      const label = `第 ${number} 题选项 ${i + 1}`;
      return <div className="sq-option" key={option.id}>
        <Mark size={16} aria-hidden/>
        <TextField label={label} field={field(option.id)} hint={`选项 ${i + 1}`} value={option.title} limit={120}
          change={title => update(options.with(i, { ...option, title }), option.id, true)} report={report}
          onKeyDown={e => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            if (!e.repeat) insert(i);
          }}
          onPaste={event => {
            const text = event.clipboardData.getData("text/plain");
            if (!/[\r\n]/.test(text)) return;
            event.preventDefault();
            const { selectionStart, selectionEnd } = event.currentTarget;
            const result = pasteOptions(options, i, text, selectionStart, selectionEnd);
            if (typeof result === "string") report(result);
            else if (result) update(result.options, result.last);
          }} />
        <div className="sq-option-actions">{actions(i,false)}</div>
        <button type="button" className="sq-tool sq-option-menu" aria-label={`${label}操作`} aria-haspopup="dialog"
          onClick={event => setMenu({ index:i, anchor:event.currentTarget })}><EllipsisVertical size={16}/></button>
      </div>;
    })}
    {menu && <QuestionPanel anchor={menu.anchor} title={`第 ${number} 题 · 选项 ${menu.index + 1}`} onClose={() => setMenu(undefined)}>
      {actions(menu.index,true)}
    </QuestionPanel>}
    <button className="sq-action sq-add-option" type="button" onClick={() => insert(options.length-1)}
      disabled={options.length === optionLimit}><Plus size={15}/>{options.length === optionLimit ? "已达 30 项" : "添加选项"}</button>
  </div>;
}
