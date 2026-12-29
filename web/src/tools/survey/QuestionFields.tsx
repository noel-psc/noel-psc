import { useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Circle, EllipsisVertical, GitBranch, Minus, Plus, Shuffle, Square } from "lucide-react";
import { ConditionForm, DisplayRule, hasConditionSource, QuestionPanel } from "./QuestionPanel";
import type { SurveyOption, SurveyRow } from "./api";
import { makeOption, optionIssue, pasteOptions } from "./choiceEditing";
import { retitle, type ContentKind } from "./contentEditing";
import { AttachedImage } from "./SurveyContentEditor";
import { isGridType, isMultipleType } from "./core/fields";
import { scoringConflict } from "./scoring";
import { maxScale, optionTitleLimit } from "./surveyModel";
import type { SurveyEditing } from "./useSurveyEditing";

interface TextProps {
  field: string;
  label: string;
  hint: string;
  value: string;
  limit: number;
  change: (value: string, caret: number) => void;
  report: (issue: string) => void;
  enter?: () => void;
  pasteLines?: (text: string, start: number, end: number) => void;
}

export function TextField({ field, label, hint, value, limit, change, report, enter, pasteLines }: TextProps) {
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
    placeholder={hint} data-field={field} value={value}
    onKeyDown={event => {
      if (!enter || event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!event.repeat) enter();
    }}
    onPaste={event => {
      if (!pasteLines) return;
      const text = event.clipboardData.getData("text/plain");
      if (!/[\r\n]/.test(text)) return;
      event.preventDefault();
      const { selectionStart, selectionEnd } = event.currentTarget;
      pasteLines(text, selectionStart, selectionEnd);
    }}
    onChange={event => {
      const text = event.currentTarget.value;
      if (text.length > limit && (text.length > limit * 2 || Array.from(text).length > limit)) {
        report(`${label}最多 ${limit} 字，本次输入未写入。`);
        return;
      }
      change(text, event.currentTarget.selectionStart);
    }} />;
}

export type ChoiceMenu = { at: number; anchor: HTMLElement; condition?: boolean };

export interface ChoiceProps {
  index: number;
  block: string;
  edit: SurveyEditing;
  visible: boolean;
  showContent: (kind: ContentKind, at: number) => void;
  remove: (option?: SurveyOption, row?: SurveyRow) => void;
  report: (message: string) => void;
}

export function AnalysisCode({ option, correct, shuffled, special, change }: {
  option: SurveyOption;
  correct?: boolean;
  shuffled?: boolean;
  special?: boolean;
  change: (option: SurveyOption) => void;
}) {
  const label = special ? "特殊选项分析码" : "分析码";
  return <>
    <label className="sq-setting">{label}
      <select aria-label={label} disabled={correct || shuffled} value={option.code ?? ""} onChange={event => {
        const next = { ...option };
        const code = event.currentTarget.value;
        if (code) next.code = code === "96" ? 96 : 97;
        else delete next.code;
        change(next);
      }}>
        <option value="">不设置</option>
        <option value="96">96 不确定</option>
        <option value="97">97 无法判断</option>
      </select>
    </label>
    {correct && <p className="sq-setting-note">正确选项不能设置分析码。请先在题目设置中更改正确选项。</p>}
  </>;
}

export function OptionFields({ index, block, edit, visible, showContent, remove, report }: ChoiceProps) {
  const question = edit.questions[index];
  const options = question.options!;
  const grid = isGridType(question.type);
  const scale = question.type === "scale";
  const multiple = isMultipleType(question.type);
  const Mark = multiple ? Square : Circle;
  const noun = grid ? "列" : "选项";
  const limit = optionIssue(question.type, options.length + 1);
  const [menu, setMenu] = useState<ChoiceMenu>();
  function close() { setMenu(undefined); }
  function name(i: number) { return grid ? `第 ${i + 1} 列` : `选项 ${i + 1}`; }
  function field(id: string) { return `${question.id}:${id}`; }
  function update(next: SurveyOption[], destination?: string, typing = false) {
    if (scale && next.length !== options.length) {
      const conflict = scoringConflict(edit.edition, question.id, "resize");
      if (conflict) return report(conflict);
    }
    const key = destination && field(destination);
    const items = edit.questions.with(index, { ...question, options: next });
    edit.changeQuestions(items, typing ? { typing: key } : key ? { target: { field: key } } : undefined);
  }
  function insert(after: number) {
    if (limit) return report(limit);
    const item = makeOption();
    update(options.toSpliced(after + 1, 0, item), item.id);
  }
  function move(from: number, to: number) {
    const next = options.slice();
    next[to] = options[from];
    next[from] = options[to];
    update(next, options[from].id);
    close();
  }
  function toggleExclusive(i: number) {
    const option = { ...options[i] };
    if (option.exclusive) delete option.exclusive;
    else option.exclusive = true;
    update(options.with(i, option), option.id);
    close();
  }
  function actions(i: number, expanded: boolean) {
    const label = `${block}${name(i)}`;
    const style = expanded ? "sq-item" : "sq-tool";
    const deletion = options.length > 2 ? `删除${noun}` : grid ? "至少保留两列" : "至少保留两个选项";
    return <>
      <button type="button" className={style} aria-label={`上移${label}`} title={`上移${noun}`} disabled={!i}
        onClick={() => move(i, i-1)}><ArrowUp size={16}/>{expanded && `上移${noun}`}</button>
      <button type="button" className={style} aria-label={`下移${label}`} title={`下移${noun}`} disabled={i === options.length-1}
        onClick={() => move(i, i+1)}><ArrowDown size={16}/>{expanded && `下移${noun}`}</button>
      <button type="button" className={style} aria-label={`删除${label}`} disabled={options.length <= 2}
        title={deletion} onClick={() => { close(); remove(options[i]); }}>
        <Minus size={16}/>{expanded && deletion}
      </button>
    </>;
  }
  function settings({ at, anchor, condition }: ChoiceMenu) {
    const option = options[at];
    const shuffled = question.shuffleOptions?.includes(option.id);
    if (condition) return <QuestionPanel title={`${block}${name(at)}的显示条件`} anchor={anchor} onClose={close}>
      <ConditionForm questions={edit.questions} index={index} when={option.when} confirm={when => {
        const next = { ...option };
        if (when) next.when = when;
        else delete next.when;
        update(options.with(at, next), option.id);
        close();
      }}/>
    </QuestionPanel>;
    return <QuestionPanel anchor={anchor} title={`${block} · ${name(at)}`} onClose={close}>
      {multiple && <>
        <button type="button" className="sq-item" disabled={shuffled} onClick={() => toggleExclusive(at)}>
          <Square size={16}/>{option.exclusive ? "取消互斥" : "设为互斥选项"}
        </button>
        {!shuffled && <p className="sq-setting-note">互斥选项只能单独选择。</p>}
      </>}
      {!multiple && !scale && <AnalysisCode option={option} correct={question.correct === option.id} shuffled={shuffled}
        change={next => update(options.with(at, next))}/>}
      {shuffled && <p className="sq-setting-note">要设置{multiple ? "互斥" : "分析码"}，请先在题目菜单的「随机选项」中取消勾选这一项。</p>}
      {question.type === "single" && hasConditionSource(edit.questions, index) && <>
        <button type="button" className="sq-item" disabled={!!question.correct}
          onClick={() => setMenu({ at, anchor, condition: true })}><GitBranch size={17}/>显示条件</button>
        {question.correct && <p className="sq-setting-note">设置显示条件前，请在题目设置中选「不计分」。</p>}
      </>}
      {actions(at, true)}
    </QuestionPanel>;
  }
  return <div className="sq-options" aria-label={`${block}${grid ? "共用选项" : "选项列表"}`} role="group">
    {(grid || question.maxSelections) && <div className="sq-field-caption">
      {grid && <span>{scale ? "分值与选项" : "共用选项"}</span>}
      {scale && <span>从 1 分起，最多 {maxScale} 列</span>}
      {question.maxSelections && <span>{grid && "每行"}最多选 {question.maxSelections} 项</span>}
    </div>}
    {options.map((option, i) => {
      const label = `${block}${name(i)}`;
      return <div className="sq-option" data-score={scale} key={option.id}>
        {scale ? <span className="sq-value">{i + 1} 分</span> : <Mark size={16} aria-hidden/>}
        <TextField label={label} field={field(option.id)} hint={scale ? `${i + 1} 分的含义` : `选项 ${i + 1}`}
          value={option.title} limit={optionTitleLimit} change={(title, caret) => update(options.with(i, retitle(option, title, caret)), option.id, true)}
          report={report} enter={() => insert(i)} pasteLines={(text, start, end) => {
            const result = pasteOptions(options, i, text, start, end, question.type);
            if (typeof result === "string") report(result);
            else if (result) update(result.options, result.last);
          }}/>
        <div className="sq-option-tools">
          {option.exclusive && <small>互斥</small>}
          {option.code && <small title="分析码">{option.code}</small>}
          {question.correct === option.id && <small>正确</small>}
          {question.shuffleOptions?.includes(option.id) && <small className="sq-shuffle-mark" title="参与随机选项">
            <Shuffle size={15} role="img" aria-label="参与随机选项"/>
          </small>}
          <div className="sq-option-actions">{actions(i,false)}</div>
          <button type="button" className={scale ? "sq-tool sq-option-menu" : "sq-tool"} aria-label={`${label}操作`}
            title={multiple ? "设置互斥或调整选项" : scale ? "调整列" : `设置分析码或调整${noun}`} aria-haspopup="dialog"
            onClick={event => setMenu({ at: i, anchor: event.currentTarget })}><EllipsisVertical size={16}/></button>
        </div>
        {option.image && <AttachedImage image={option.image} open={() => showContent("option", i)}/>}
        {option.when && <DisplayRule questions={edit.questions} when={option.when} label={label}
          open={anchor => setMenu({ at: i, anchor, condition: true })}/>}
      </div>;
    })}
    {visible && menu && settings(menu)}
    <button className="sq-action sq-add-option" type="button" onClick={() => insert(options.length-1)} disabled={!!limit}>
      {limit || <><Plus size={15}/>添加{noun}</>}
    </button>
  </div>;
}
