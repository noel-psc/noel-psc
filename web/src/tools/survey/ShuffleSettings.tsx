import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { Modal } from "../../components/Modal";
import type { SurveyOption, SurveyQuestion } from "./api";
import { canShuffleOption, makeShuffleGroup, shuffleIssue } from "./shuffle";
import { FormattedText } from "./SurveyContent";
import { blockLabel } from "./surveyModel";
import type { SurveyEditing } from "./useSurveyEditing";
import "./survey-shuffle.css";

function Slot({ label, item, checked, fixed, toggle }: {
  label: string;
  item: SurveyQuestion | SurveyOption;
  checked: boolean;
  fixed?: string;
  toggle: () => void;
}) {
  const id = useId();
  return <li>
    <label>
      <input type="checkbox" checked={checked} disabled={!!fixed} onChange={toggle}
        aria-labelledby={id} aria-describedby={fixed ? `${id}-reason` : undefined}/>
      <span id={id}><bdi>{label}</bdi>{" "}<bdi>{item.title.trim() ?
        <FormattedText text={item.title} marks={item.marks}/> : "未填写"}</bdi></span>
      {fixed && <small id={`${id}-reason`}>{fixed}</small>}
    </label>
  </li>;
}

function grouped(question: SurveyQuestion, group?: string) {
  const next = { ...question };
  if (group) next.shuffleGroup = group;
  else delete next.shuffleGroup;
  return next;
}

function QuestionGroups({ edit, page, questions, change }: {
  edit: SurveyEditing;
  page: number;
  questions: SurveyQuestion[];
  change: (questions: SurveyQuestion[]) => void;
}) {
  // Keep group numbers stable while the first member of a group changes.
  const [groups, setGroups] = useState(() => {
    const ids = new Set<string>();
    for (const q of questions) if (q.shuffleGroup) ids.add(q.shuffleGroup);
    return ids.size ? [...ids] : [makeShuffleGroup()];
  });
  const [active, select] = useState(groups[0]);
  const counts = new Map<string, number>();
  let available = 0;
  for (const q of questions) {
    if (q.shuffleGroup) counts.set(q.shuffleGroup, (counts.get(q.shuffleGroup) ?? 0) + 1);
    else if (q.type !== "material") available++;
  }
  const count = counts.get(active) ?? 0;
  function add() {
    const id = makeShuffleGroup();
    setGroups([...groups, id]);
    select(id);
  }
  function release() {
    change(questions.map(q => q.shuffleGroup === active ? grouped(q) : q));
    const rest = groups.filter(id => id !== active);
    if (!rest.length) rest.push(makeShuffleGroup());
    setGroups(rest);
    select(rest[0]);
  }
  return <>
    <p>每组至少勾选两题，只在组内互换位置。未分组的题留在原位。</p>
    <div className="sq-shuffle-tools">
      <select className="site-input" aria-label="当前分组" value={active} onChange={event => select(event.currentTarget.value)}>
        {groups.map((id, i) => <option key={id} value={id}>第 {i + 1} 组</option>)}
      </select>
      <button type="button" className="sq-action" onClick={add}
        disabled={available < 2 || groups.some(id => (counts.get(id) ?? 0) < 2)}>
        <Plus size={15} aria-hidden/>新建分组
      </button>
      <button type="button" className="sq-action" onClick={release} disabled={!count && groups.length === 1}>解除分组</button>
    </div>
    <ol className="sq-shuffle-slots" aria-label="本页题目和材料">
      {questions.map((q, i) => {
        const checked = q.shuffleGroup === active;
        const fixed = q.type === "material" ? "材料固定" : q.shuffleGroup && !checked ?
          `已在第 ${groups.indexOf(q.shuffleGroup) + 1} 组` : undefined;
        return <Slot key={q.id} item={q} label={blockLabel(edit.questions, edit.starts[page] + i)}
          checked={checked} fixed={fixed} toggle={() => change(questions.with(i, grouped(q, checked ? undefined : active)))}/>;
      })}
    </ol>
    <p role="status">本组已选 {count} 题{available < 2 && "。未分组的题少于两道，无法新建分组。"}</p>
  </>;
}

function OptionSlots({ question, change }: { question: SurveyQuestion; change: (question: SurveyQuestion) => void }) {
  const options = question.options!;
  const selected = question.shuffleOptions;
  function update(option?: SurveyOption) {
    const next = { ...question };
    if (option) {
      const ids = new Set(selected);
      if (ids.has(option.id)) ids.delete(option.id);
      else ids.add(option.id);
      next.shuffleOptions = options.filter(o => ids.has(o.id)).map(o => o.id);
    }
    if (!option || !next.shuffleOptions?.length) delete next.shuffleOptions;
    change(next);
  }
  return <>
    <p>至少勾选两项，只互换勾选项的位置。互斥选项和带分析码的选项固定不动。</p>
    <ol className="sq-shuffle-slots" aria-label="本题选项">
      {options.map((option, i) => <Slot key={option.id} label={`选项 ${i + 1}`} item={option}
        checked={!!selected?.includes(option.id)} toggle={() => update(option)} fixed={canShuffleOption(option) ? undefined :
          option.exclusive ? "互斥" : `分析码 ${option.code}`}/>)}
    </ol>
    <div className="sq-shuffle-tools">
      <span role="status">已选 {selected?.length ?? 0} 项</span>
      <button type="button" className="sq-action" disabled={!selected} onClick={() => update()}>清空选择</button>
    </div>
  </>;
}

export function ShuffleSettings({ edit, page, offset, close }: {
  edit: SurveyEditing;
  page: number;
  offset?: number;
  close: () => void;
}) {
  const original = edit.edition.pages[page];
  const [questions, setQuestions] = useState(original.questions);
  const [issue, report] = useState("");
  const title = offset === undefined ? `第 ${page + 1} 页随机题序` :
    `${blockLabel(edit.questions, edit.starts[page] + offset)}随机选项`;
  function change(items: SurveyQuestion[]) {
    report("");
    setQuestions(items);
  }
  function apply() {
    if (offset === undefined) {
      if (questions.every((q, i) => q.shuffleGroup === original.questions[i].shuffleGroup)) return close();
    } else {
      const before = original.questions[offset].shuffleOptions;
      const after = questions[offset].shuffleOptions;
      if (before === after || (before && before.length === after?.length && before.every(id => after.includes(id)))) return close();
    }
    const pages = edit.edition.pages.with(page, { ...original, questions });
    const problem = shuffleIssue(pages);
    if (problem) return report(problem.message);
    if (edit.changeEdition({ title: edit.edition.title, pages }, { report })) close();
  }
  return <Modal title={title} onClose={close} wide>
    <div className="sq-shuffle">
      {offset === undefined ? <QuestionGroups edit={edit} page={page} questions={questions} change={change}/> :
        <OptionSlots question={questions[offset]} change={q => change(questions.with(offset, q))}/>}
      {issue && <p className="workspace-error" role="alert">{issue}</p>}
      <footer>
        <button type="button" className="site-btn-secondary" onClick={close}>取消</button>
        <button type="button" className="workspace-primary" onClick={apply}>应用</button>
      </footer>
    </div>
  </Modal>;
}
