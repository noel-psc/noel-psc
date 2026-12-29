import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import type { SurveyDimension, SurveyQuestion } from "./api";
import { maxDimensions, maxReferences, maxWeight, scoringIssue, scoringItems, type ScoringItem } from "./scoring";
import { dimensionDraft, dimensionRule, scoringPages, type DimensionDraft } from "./scoringDraft";
import { FormattedText } from "./SurveyContent";
import type { SurveyEditing } from "./useSurveyEditing";
import "./survey-scoring-editor.css";

function ScaleHeading({ question }: { question: SurveyQuestion }) {
  const options = question.options!;
  const first = options[0];
  const last = options[options.length - 1];
  return <>
    <p className="sq-score-stem"><bdi>{question.title.trim() ?
      <FormattedText text={question.title} marks={question.marks}/> : "未填量表题干"}</bdi></p>
    {(first.title.trim() !== "1" || last.title.trim() !== String(options.length)) && <p className="sq-score-range">
      原分 1 分「<bdi>{first.title.trim() ? <FormattedText text={first.title} marks={first.marks}/> : "未填写"}</bdi>」，
      {options.length} 分「<bdi>{last.title.trim() ? <FormattedText text={last.title} marks={last.marks}/> : "未填写"}</bdi>」
    </p>}
  </>;
}

function Settings({ draft, rule, invalid, update, remove }: {
  draft: DimensionDraft;
  rule: SurveyDimension;
  invalid?: string;
  update: (patch: Partial<DimensionDraft>) => void;
  remove: () => void;
}) {
  const group = useId();
  const count = rule.items.length;
  const missing = count - (rule.minimum ?? count);
  return <div className="sq-score-settings">
    <div className="sq-score-names">
      <label>维度名称
        <textarea className="site-input" rows={1} value={draft.title} aria-invalid={invalid === "title"}
          onChange={event => update({ title: event.currentTarget.value })}/>
      </label>
      <label>维度标识
        <input className="site-input" spellCheck={false} autoCapitalize="none" autoCorrect="off" value={draft.id}
          aria-invalid={invalid === "id"} onChange={event => update({ id: event.currentTarget.value })}/>
      </label>
    </div>
    {draft.original && draft.original.id !== draft.id && <p>标识用于匹配数据。更改后，请核对译稿和导出表中的对应关系。</p>}
    <div className="sq-score-method">
      <div role="group" aria-label="计算方式">
        {(["mean", "sum"] as const).map(method => <label key={method}>
          <input type="radio" name={group} checked={method === draft.method} onChange={() => update({ method })}/>
          {method === "mean" ? "均分" : "总分"}
        </label>)}
      </div>
      {draft.method === "mean" && <label>最低有效项数
        <input className="site-input" inputMode="numeric" placeholder="全部" value={draft.minimum} aria-invalid={invalid === "minimum"}
          onChange={event => update({ minimum: event.currentTarget.value })}/>
      </label>}
      <button type="button" className="sq-action" onClick={remove}>删除维度</button>
    </div>
    <p role="status">
      {count < 2 && "至少选两个同量程的题项。"}
      {draft.method === "sum" ? "全部有效才出加权总分，缺项不补零。" :
        missing === 0 ? "全部有效才出加权均分。" : missing > 0 && missing < count ?
          `${count} 项中最多可缺 ${missing} 项，均分只按有效项的权重计算。` : "最低有效项数留空表示全部。"}
      未触发、留空和特殊选项都算缺项。
    </p>
  </div>;
}

function Item({ item, reverse, toggle, members, blocked, change, invalid }: {
  item: ScoringItem;
  reverse: boolean;
  toggle: () => void;
  members?: DimensionDraft["members"];
  blocked?: string;
  change: (selected: boolean, weight: string) => void;
  invalid: boolean;
}) {
  const id = useId();
  const { label, field, title, levels, question, row } = item;
  const special = row?.special;
  const member = members?.get(field);
  return <div className="sq-score-item">
    <div>
      <p id={id}><bdi>{label}</bdi>{" "}<bdi>{title.trim() ? <FormattedText text={title} marks={(row ?? question).marks}/> : "未填写"}</bdi></p>
      <p className="sq-score-range">1–{levels} 分
        {(question.when || row?.when) && "，按条件显示"}
        {special && <>，特殊选项「<bdi>{special.title.trim() ? <FormattedText text={special.title} marks={special.marks}/> : "未填写"}</bdi>」不计分</>}
        {blocked && <span id={`${id}-reason`}>，{blocked}</span>}
      </p>
    </div>
    <div className="sq-score-actions">
      <label>
        <input type="checkbox" checked={reverse} onChange={toggle} aria-labelledby={`${id}-reverse ${id}`}/>
        <span id={`${id}-reverse`}>反向</span>
      </label>
      {members && <label>
        <input type="checkbox" checked={!!member?.selected} disabled={!!blocked} aria-labelledby={`${id}-member ${id}`}
          aria-describedby={blocked ? `${id}-reason` : undefined}
          onChange={event => change(event.currentTarget.checked, member?.weight ?? "1")}/>
        <span id={`${id}-member`}>加入维度</span>
      </label>}
      {member?.selected && <label>
        <span id={`${id}-weight`}>权重</span>
        <input className="site-input" inputMode="numeric" value={member.weight} title={`1 至 ${maxWeight} 的整数`}
          aria-labelledby={`${id}-weight ${id}`} aria-invalid={invalid} onChange={event => change(true, event.currentTarget.value)}/>
      </label>}
    </div>
  </div>;
}

export function SurveyScoringEditor({ edit, close }: { edit: SurveyEditing; close: () => void }) {
  const { edition } = edit;
  const scroll = useRef<HTMLDivElement>(null);
  const { items, pageNumbers, ranges } = useMemo(() => {
    const items = scoringItems(edition);
    const pageNumbers = new Map<SurveyQuestion, number>();
    const ranges = new Map<number, number>();
    for (const [i, page] of edition.pages.entries()) for (const q of page.questions) pageNumbers.set(q, i);
    for (const { levels } of items) ranges.set(levels, (ranges.get(levels) ?? 0) + 1);
    return { items, pageNumbers, ranges };
  }, [edition]);
  const [reversed, setReversed] = useState(() => new Set(items.filter(item => item.reverse).map(item => item.field)));
  const [drafts, setDrafts] = useState(() => edition.dimensions?.map(dimensionDraft) ?? []);
  const [active, select] = useState(-1);
  const [confirm, ask] = useState<"clear" | "delete" | "discard">();
  const [failure, report] = useState("");
  const [focus, requestFocus] = useState<{ reason: "new" | "invalid" }>();
  const dimensions = useMemo(() => {
    if (!drafts.length) return;
    const before = edition.dimensions;
    const next = drafts.map((draft, i) => dimensionRule(draft, before?.[i]));
    return before && next.length === before.length && next.every((rule, i) => rule === before[i]) ? before : next;
  }, [drafts, edition.dimensions]);
  const issue = useMemo(() => scoringIssue({ title: edition.title, pages: edition.pages, dimensions }), [edition, dimensions]);
  const draft = drafts[active];
  const rule = dimensions?.[active];
  const references = dimensions?.reduce((sum, d) => sum + d.items.length, 0) ?? 0;
  const levels = draft && items.find(item => draft.members.get(item.field)?.selected)?.levels;
  const limit = drafts.length >= maxDimensions ? `本版最多设置 ${maxDimensions} 个维度。` :
    references + 2 > maxReferences ? `本版已引用 ${references} 次题项，最多 ${maxReferences} 次。` :
      items.length === ranges.size ? "新建维度需要至少两个量程相同的题项。" : undefined;
  const directionsChanged = items.some(item => item.reverse !== reversed.has(item.field));
  const dirty = dimensions !== edition.dimensions || directionsChanged;
  const prefix = `dimensions[${active}].`;
  const problem = issue?.path.startsWith(prefix) ? issue.path.slice(prefix.length) : undefined;
  // Don't flag the empty name and unchecked items just after pressing New.
  const incomplete = problem === "items" || (problem === "title" && !draft?.title);
  const invalid = incomplete && !draft?.original && focus?.reason !== "invalid" ? undefined : problem;
  const badMember = invalid?.match(/^items\[(\d+)\]/);
  const badField = badMember && rule?.items[Number(badMember[1])].field;
  const warning = invalid && <p className="workspace-error" role="alert" tabIndex={-1}>{issue?.message}</p>;

  useLayoutEffect(() => {
    if (!focus) return;
    const selector = focus.reason === "new" ? "textarea" : '[aria-invalid="true"], [role="alert"]';
    const target = scroll.current?.querySelector<HTMLElement>(selector);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [focus]);

  function open(index: number) {
    report("");
    select(index);
    scroll.current?.scrollTo(0, 0);
  }
  function add() {
    setDrafts([...drafts, dimensionDraft()]);
    open(drafts.length);
    requestFocus({ reason: "new" });
  }
  function update(patch: Partial<DimensionDraft>) {
    report("");
    setDrafts(drafts.with(active, { ...draft, ...patch }));
  }
  function apply() {
    if (issue) {
      open(Number(issue.path.match(/^dimensions\[(\d+)\]/)![1]));
      requestFocus({ reason: "invalid" });
      return;
    }
    if (!dirty) return close();
    const pages = directionsChanged ? scoringPages(edition, reversed) : edition.pages;
    if (edit.changeEdition({ pages, dimensions }, { report })) close();
  }
  function remove() {
    ask(undefined);
    if (confirm === "delete") setDrafts(drafts.toSpliced(active, 1));
    else {
      setDrafts([]);
      setReversed(new Set());
    }
    open(-1);
  }

  return <>
    <Modal title="研究计分" wide onClose={() => dirty ? ask("discard") : close()}>
      <div className="sq-scoring">
        <div className="sq-score-tools">
          {edit.hasEnglish && <span>{edit.language === "en" ? "英文版" : "中文版"}</span>}
          {drafts.length ? <select className="site-input" aria-label="当前维度" value={active}
            onChange={event => open(Number(event.currentTarget.value))}>
            <option value={-1}>题项方向</option>
            {drafts.map((d, i) => <option key={i} value={i}>{i + 1}. {d.title.trim() || "未命名维度"}</option>)}
          </select> : <span>题项方向</span>}
          <button className="sq-action" type="button" disabled={!!limit} onClick={add}><Plus size={16} aria-hidden/>新建维度</button>
        </div>
        <div className="sq-score-scroll" ref={scroll}>
          {limit && !!items.length && <p>{limit}</p>}
          {draft && rule && <Settings draft={draft} rule={rule} invalid={invalid}
            update={update} remove={() => ask("delete")}/>}
          {!badField && warning}
          {items.length ? <p className="sq-score-note">{draft ? "所有维度共用题项方向。" : "五档选 2 分，反向计 4 分。"}显示条件仍按原答判断。</p> :
            <p>这一版还没有评分题或量表。添加后可逐项设置计分方向。</p>}
          <ol aria-label="可计分题项">
            {items.map((item, i) => {
              const { field, question } = item;
              const previous = items[i - 1]?.question;
              const page = pageNumbers.get(question)!;
              const member = draft?.members.get(field);
              const blocked = !draft || member?.selected ? undefined : levels && levels !== item.levels ?
                `与本维度的 ${levels} 档量程不同` : ranges.get(item.levels) === 1 ? "没有其他同量程题项" :
                  references >= maxReferences ? `已达 ${maxReferences} 次引用上限` : undefined;
              return <li key={field}>
                {edition.pages.length > 1 && pageNumbers.get(previous) !== page && <h3>第 {page + 1} 页　<bdi>{edition.pages[page].title}</bdi></h3>}
                {item.row && previous !== question && <ScaleHeading question={question}/>}
                <Item item={item} reverse={reversed.has(field)} members={draft?.members} blocked={blocked} invalid={badField === field}
                  toggle={() => {
                    const next = new Set(reversed);
                    if (next.has(field)) next.delete(field);
                    else next.add(field);
                    report("");
                    setReversed(next);
                  }}
                  change={(selected, weight) => update({ members: new Map(draft.members).set(field, { ...member, selected, weight }) })}/>
                {badField === field && warning}
              </li>;
            })}
          </ol>
        </div>
        {failure && <p className="workspace-error" role="alert">{failure}</p>}
        <footer>
          <button type="button" className="sq-action" disabled={!drafts.length && !reversed.size} onClick={() => ask("clear")}>清空计分</button>
          <span role="status">{rule ? `已选 ${rule.items.length} 项` : `反向 ${reversed.size} 项`}</span>
          <button type="button" className="site-control px-3" onClick={close}>取消</button>
          <button type="button" className="workspace-primary" onClick={apply}>应用</button>
        </footer>
      </div>
    </Modal>
    {confirm === "delete" && <ConfirmDialog title="删除当前维度？" danger confirmLabel="确认删除" onConfirm={remove} onClose={() => ask(undefined)}>
      将移除「<bdi>{draft.title || `未命名维度 ${active + 1}`}</bdi>」及其权重设置。题项方向和其他维度保留。
    </ConfirmDialog>}
    {confirm === "clear" && <ConfirmDialog title="清空本版研究计分？" danger confirmLabel="确认清空" onConfirm={remove} onClose={() => ask(undefined)}>
      将移除本版的 {drafts.length} 个维度，取消 {reversed.size} 项反向设置。客观题计分保留。
    </ConfirmDialog>}
    {confirm === "discard" && <ConfirmDialog title="放弃计分修改？" danger cancelLabel="继续编辑" confirmLabel="放弃修改"
      onClose={() => ask(undefined)} onConfirm={close}>未应用的题项方向和维度设置会丢失。</ConfirmDialog>}
  </>;
}
