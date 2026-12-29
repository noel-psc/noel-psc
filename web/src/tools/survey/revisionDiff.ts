import type {
  SurveyAppearance, SurveyCondition, SurveyDefinition, SurveyDimension, SurveyEdition, SurveyImage,
  SurveyMark, SurveyOption, SurveyPage, SurveyQuestion,
} from "./api";
import { designNames } from "./appearance";
import { textRuns } from "./core/content";
import { fieldOptions } from "./core/fields";
import { conditionText, typeNames } from "./questionLabels";
import { allQuestions, blockPosition, predicates } from "./surveyModel";

export interface RevisionChange {
  subject?: string;
  label: string;
  before?: string;
  after?: string;
}

export interface RevisionItem {
  action: "新增" | "删除" | "移动" | "修改" | "移动并修改";
  label: string;
  id: string;
  title?: string;
  changes: RevisionChange[];
}

interface Group {
  label: string;
  changes: RevisionChange[];
  items: RevisionItem[];
}

export interface RevisionDiff {
  changed: boolean;
  requiresConfirmation: boolean;
  summary: string;
  warnings: string[];
  sections: { label: string; changes: RevisionChange[]; groups: Group[] }[];
}

interface Pair<T> {
  before?: T;
  after?: T;
  from: number;
  to: number;
  moved: boolean;
}

// Match only by ID. For blocks staying on the same page, keep a longest
// increasing subsequence of old positions. Inserting, removing or dragging
// one block past many neighbours need not flag all those neighbours as moved.
function pairs<T extends { id: string } | { field: string }>(before: T[] = [], after: T[] = [], samePage?: (a: T, b: T) => boolean) {
  const key = (item: T) => "id" in item ? item.id : item.field;
  const remaining = new Map(before.map((item, index) => [key(item), index]));
  const result: Pair<T>[] = [];
  const tails: number[] = [];
  const previous: number[] = [];
  for (const [to, item] of after.entries()) {
    const id = key(item);
    const from = remaining.get(id) ?? -1;
    remaining.delete(id);
    const old = before[from];
    result.push({ before: old, after: item, from, to, moved: !!old });
    if (!old || (samePage && !samePage(old, item))) continue;
    let length = tails.length;
    while (length && result[tails[length - 1]].from > from) length--;
    previous[to] = tails[length - 1];
    tails[length] = to;
  }
  for (let i = tails.at(-1); i !== undefined; i = previous[i]) result[i].moved = false;
  for (const from of remaining.values()) result.push({ before: before[from], from, to: -1, moved: false });
  return result;
}

function add(out: RevisionChange[], label: string, before?: string, after?: string) {
  if (before !== after) out.push({ label, before, after });
}

function action({ before, after, moved }: Pair<unknown>, edited: boolean): RevisionItem["action"] {
  if (!before) return "新增";
  if (!after) return "删除";
  if (moved) return edited ? "移动并修改" : "移动";
  return "修改";
}

function image(out: RevisionChange[], label: string, a?: SurveyImage, b?: SurveyImage) {
  if (!a && !b) return;
  // IDs are private. Even an identical caption and alt can refer to a different file.
  if (a && b && a.id !== b.id) add(out, label, "原图", "更换图片");
  add(out, `${label}替代文字`, a?.alt, b?.alt);
  add(out, `${label}图注`, a?.caption, b?.caption);
}

const styles = { bold: "加粗", italic: "斜体", underline: "下划线" };

function marked(text: string | undefined, marks?: SurveyMark[]) {
  if (!marks) return;
  const runs = textRuns(text ?? "", marks).filter(run => run.style);
  return marks.map(({ start, end, style }, i) => {
    const range = start + 1 === end ? end : `${start + 1}–${end}`;
    return `第 ${range} 字「${runs[i].text}」${styles[style]}`;
  }).join("\n");
}

function marks(out: RevisionChange[], label: string, a?: string, b?: string, left?: SurveyMark[], right?: SurveyMark[]) {
  if (left === right || (left?.length === right?.length && left?.every(({ start, end, style }, i) =>
    start === right![i].start && end === right![i].end && style === right![i].style))) return;
  add(out, `${label}样式`, marked(a, left), marked(b, right));
}

// Compare the actual references, not their current question numbers or labels.
// Include the references when two different rules read the same in context.
function ruleReferences(when?: SurveyCondition) {
  if (!when) return;
  const rules = predicates(when).map(r => r.op === "lte" ? `${r.question} ≤ ${r.value}` :
    r.op === "eq" ? `${r.question} = ${r.value}` : `${r.question} 选中任一项 ${r.value.join("、")}`);
  return "rules" in when ? `${when.op === "any" ? "任一" : "全部"}（${rules.join("，")}）` : rules[0];
}

interface Context {
  left: SurveyQuestion[];
  right: SurveyQuestion[];
  removed: Set<string>;
}

function condition(out: RevisionChange[], ctx: Context, a?: SurveyCondition, b?: SurveyCondition) {
  const old = ruleReferences(a), next = ruleReferences(b);
  if (old === next) return;
  // A saved draft may still have an unfinished source. Keep the reference
  // readable even when there is no usable title or option to look up.
  function display(rule: SurveyCondition | undefined, questions: SurveyQuestion[], fallback?: string) {
    if (!rule) return;
    for (const predicate of predicates(rule)) {
      const [id, rowId] = predicate.question.split(".");
      const source = questions.find(q => q.id === id);
      if (!source) return fallback;
      if (predicate.op === "lte") continue;
      const options = fieldOptions(source, source.rows?.find(row => row.id === rowId));
      const ids = predicate.op === "eq" ? [predicate.value] : predicate.value;
      if (ids.some(id => !options.some(o => o.id === id))) return fallback;
    }
    return conditionText(rule, questions);
  }
  const before = display(a, ctx.left, old), after = display(b, ctx.right, next);
  if (before === after) add(out, "显示条件", `${before}（${old}）`, `${after}（${next}）`);
  else add(out, "显示条件", before, after);
}

function required(value?: boolean) {
  return value === undefined ? undefined : value ? "必答" : "选答";
}

function direction(value?: boolean, levels = 5) {
  return value ? `反向计分，原分 1–${levels} 对应 ${levels}–1 分` : "正向计分";
}

function details(out: RevisionChange[], subject: string, changes: RevisionChange[]) {
  for (const change of changes) {
    change.subject = subject;
    out.push(change);
  }
}

function options(out: RevisionChange[], ctx: Context, a?: SurveyOption[], b?: SurveyOption[],
  scale?: { before: boolean; after: boolean }, row?: string) {
  if (!a && !b) return;
  for (const pair of pairs(a, b)) {
    const { before: x, after: y, from, to, moved } = pair;
    const option = y ?? x!;
    const name = row ? "特殊选项" : "选项";
    if (!y) ctx.removed.add(`${name}「${option.id}」`);
    const changes: RevisionChange[] = [];
    if (moved && !scale?.after) add(changes, "位置", `第 ${from + 1} 项`, `第 ${to + 1} 项`);
    add(changes, "文字", x?.title, y?.title);
    if (scale) add(changes, "量表分值", x && scale.before ? `${from + 1} 分` : undefined, y && scale.after ? `${to + 1} 分` : undefined);
    add(changes, "分析码", x?.code?.toString(), y?.code?.toString());
    add(changes, "互斥", x?.exclusive && "只能单独选", y?.exclusive && "只能单独选");
    condition(changes, ctx, x?.when, y?.when);
    marks(changes, "文字", x?.title, y?.title, x?.marks, y?.marks);
    image(changes, "插图", x?.image, y?.image);
    if (!changes.length) continue;
    const title = x && y && x.title === y.title ? `「${y.title}」` : "";
    const index = row ? "" : ` ${y ? to + 1 : from + 1}`;
    details(out, `${row ?? ""}${!x ? "新增" : !y ? "删除" : ""}${name}${index}${title}（${option.id}）`, changes);
  }
}

function rows(out: RevisionChange[], ctx: Context, a?: SurveyQuestion, b?: SurveyQuestion) {
  if (!a?.rows && !b?.rows) return;
  for (const { before: x, after: y, from, to, moved } of pairs(a?.rows, b?.rows)) {
    const row = y ?? x!;
    if (!y) ctx.removed.add(`行「${row.id}」`);
    const label = `第 ${y ? to + 1 : from + 1} 行（${row.id}）`;
    const changes: RevisionChange[] = [];
    if (moved) add(changes, "位置", `第 ${from + 1} 行`, `第 ${to + 1} 行`);
    add(changes, "行标题", x?.title, y?.title);
    add(changes, "作答要求", x && (required(x.required) ?? "沿用整题设置"), y && (required(y.required) ?? "沿用整题设置"));
    if (x?.reverse || y?.reverse) add(changes, "计分", x && a?.type === "scale" ? direction(x.reverse, a.options?.length) : undefined,
      y && b?.type === "scale" ? direction(y.reverse, b.options?.length) : undefined);
    condition(changes, ctx, x?.when, y?.when);
    marks(changes, "文字", x?.title, y?.title, x?.marks, y?.marks);
    image(changes, "插图", x?.image, y?.image);
    details(out, `${!x ? "新增" : !y ? "删除" : ""}${label}${x && y && x.title === y.title ? y.title : ""}`, changes);
    options(out, ctx, x?.special && [x.special], y?.special && [y.special], undefined, label);
  }
}

function answer(q: SurveyQuestion, id: string) {
  const option = q.options?.find(o => o.id === id);
  return option?.title ? `「${option.title}」（${id}）` : id;
}

function questionChanges(ctx: Context, a?: SurveyQuestion, b?: SurveyQuestion) {
  const out: RevisionChange[] = [];
  const material = (b ?? a!).type === "material";
  const title = material ? "材料标题" : "题干";
  add(out, "题型", a && typeNames[a.type], b && typeNames[b.type]);
  add(out, title, a?.title, b?.title);
  add(out, "原卷题号", a?.label, b?.label);
  add(out, "作答要求", a?.type === "material" ? undefined : required(a?.required), b?.type === "material" ? undefined : required(b?.required));
  add(out, "最多可选", a?.maxSelections ? `${a.maxSelections} 项` : undefined, b?.maxSelections ? `${b.maxSelections} 项` : undefined);
  condition(out, ctx, a?.when, b?.when);
  add(out, "匿名摘引", a?.quote && "征求许可", b?.quote && "征求许可");
  if (a?.reverse || b?.reverse) add(out, "计分", a?.type === "rating" ? direction(a.reverse) : undefined,
    b?.type === "rating" ? direction(b.reverse) : undefined);
  if (a?.correct !== b?.correct) add(out, "正确答案", a?.correct && answer(a, a.correct), b?.correct && answer(b, b.correct));
  add(out, "随机题序组", a?.shuffleGroup, b?.shuffleGroup);
  if (a?.shuffleOptions?.join() !== b?.shuffleOptions?.join()) {
    add(out, "随机选项", a?.shuffleOptions?.map(id => answer(a, id)).join("、"), b?.shuffleOptions?.map(id => answer(b, id)).join("、"));
  }
  marks(out, title, a?.title, b?.title, a?.marks, b?.marks);
  const body = a?.alternative !== undefined || b?.alternative !== undefined ? "正文 A" : "正文";
  add(out, body, a?.body, b?.body);
  marks(out, body, a?.body, b?.body, a?.bodyMarks, b?.bodyMarks);
  image(out, material ? `${body}插图` : "插图", a?.image, b?.image);
  add(out, "正文 B", a?.alternative, b?.alternative);
  marks(out, "正文 B", a?.alternative, b?.alternative, a?.alternativeMarks, b?.alternativeMarks);
  image(out, "正文 B 插图", a?.alternativeImage, b?.alternativeImage);
  if (a?.alternative !== undefined && b && b.alternative === undefined) ctx.removed.add("材料正文 B");
  options(out, ctx, a?.options, b?.options, { before: a?.type === "scale", after: b?.type === "scale" });
  rows(out, ctx, a, b);
  return out;
}

function dimensions(before: SurveyDimension[] | undefined, after: SurveyDimension[] | undefined, ctx: Context) {
  const items: RevisionItem[] = [];
  for (const pair of pairs(before, after)) {
    const { before: a, after: b, from, to, moved } = pair;
    if (!b) ctx.removed.add(`计分维度「${a!.id}」`);
    const changes: RevisionChange[] = [];
    const methods = { mean: "加权均分", sum: "加权总分" };
    add(changes, "维度名称", a?.title, b?.title);
    add(changes, "计分方式", a && methods[a.method], b && methods[b.method]);
    add(changes, "最少有效项", a && (a.minimum?.toString() ?? "全部"), b && (b.minimum?.toString() ?? "全部"));
    for (const member of pairs(a?.items, b?.items)) {
      const { before: x, after: y } = member;
      if (x && y && !member.moved && x.weight === y.weight) continue;
      const field = (y ?? x!).field;
      const [id, rowId] = field.split(".");
      const q = (y ? ctx.right : ctx.left).find(item => item.id === id);
      const title = rowId ? q?.rows?.find(row => row.id === rowId)?.title : q?.title;
      const heading = `计分项${title ? `「${title}」` : ""}（${field}）`;
      const fields: RevisionChange[] = [];
      if (member.moved) add(fields, "位置", `第 ${member.from + 1} 项`, `第 ${member.to + 1} 项`);
      add(fields, "权重", x && String(x.weight ?? "1（默认）"), y && String(y.weight ?? "1（默认）"));
      details(changes, `${!x ? "新增" : !y ? "删除" : ""}${heading}`, fields);
    }
    const edited = changes.length > 0;
    if (moved) add(changes, "位置", `第 ${from + 1} 个`, `第 ${to + 1} 个`);
    if (changes.length) items.push({ action: action(pair, edited), id: (b ?? a!).id, label: `维度 ${b ? to + 1 : from + 1}`,
      title: a?.title === b?.title ? b?.title : undefined, changes });
  }
  return items;
}

function appearance(a: SurveyAppearance = {}, b: SurveyAppearance = {}) {
  const out: RevisionChange[] = [];
  const palettes = { cyanotype: "蓝晒", letter: "信笺" };
  const progress = { bar: "进度线", hidden: "隐藏" };
  add(out, "版式", a.design ? designNames[a.design] : "标准", b.design ? designNames[b.design] : "标准");
  add(out, "色板", a.palette ? palettes[a.palette] : "素纸", b.palette ? palettes[b.palette] : "素纸");
  add(out, "标题字体", a.font ? "宋体" : "默认", b.font ? "宋体" : "默认");
  add(out, "页内填写", a.layout ? "逐题" : "连续", b.layout ? "逐题" : "连续");
  add(out, "本页进度", a.progress ? progress[a.progress] : "数字", b.progress ? progress[b.progress] : "数字");
  return out;
}

function blocks(edition?: SurveyEdition) {
  const questions = edition ? allQuestions(edition) : [];
  let index = 0;
  return {
    questions,
    list: edition?.pages.flatMap((p, page) => p.questions.map((q, slot) => {
      const { number } = blockPosition(questions, index++);
      const label = q.type === "material" ? `材料 ${number}` : `第 ${number} 题`;
      return { id: q.id, q, label, page, slot };
    })),
  };
}

// Pages have no IDs. When page counts differ, align a shifted page only by
// retained block IDs. This keeps a new opening page from moving the whole form.
function pagePairs(before: SurveyPage[] = [], after: SurveyPage[] = []) {
  const result: { from: number; to: number }[] = [];
  function inserted(page: SurveyPage, more: SurveyPage[], at: number, extra: number) {
    const ids = new Set(page.questions.map(q => q.id));
    for (let i = at; i <= at + extra; i++) {
      if (more[i].questions.some(q => ids.has(q.id))) return i !== at;
    }
    return false;
  }
  let from = 0, to = 0;
  while (from < before.length || to < after.length) {
    const extra = (after.length - to) - (before.length - from);
    if (!before[from] || (extra > 0 && inserted(before[from], after, to, extra))) result.push({ from: -1, to: to++ });
    else if (!after[to] || (extra < 0 && inserted(after[to], before, from, -extra))) result.push({ from: from++, to: -1 });
    else result.push({ from: from++, to: to++ });
  }
  return result;
}

export function compareRevision(before: SurveyDefinition, after: SurveyDefinition): RevisionDiff {
  const sections: RevisionDiff["sections"] = [];
  const warnings: string[] = [];
  const removed = new Set<string>();
  const counts = new Map<RevisionItem["action"], { questions: number; materials: number }>();
  let settings = 0, scores = 0, total = 0;
  let typeChanged = false;
  const shared = appearance(before.appearance, after.appearance);
  add(shared, "文稿格式", `第 ${before.format.at(-1)} 版`, `第 ${after.format.at(-1)} 版`);
  if (before.format > after.format) warnings.push("文稿格式将降级，旧版不支持的设置会被移除。");
  if (shared.length) sections.push({ label: "整卷设置", changes: shared, groups: [] });
  settings += shared.length;

  function edition(language: string, a?: SurveyEdition, b?: SurveyEdition, oldCover?: SurveyImage, newCover?: SurveyImage) {
    if (!a && !b) return;
    if (!b) removed.add(language);
    const changes: RevisionChange[] = [];
    add(changes, "卷名", a?.title, b?.title);
    image(changes, "封面（同意前可见）", oldCover, newCover);
    settings += changes.length;
    const pages: Group[] = [], oldPages: Group[] = [], newPages: Group[] = [];
    for (const { from, to } of pagePairs(a?.pages, b?.pages)) {
      const x = a?.pages[from], y = b?.pages[to];
      const fields: RevisionChange[] = [];
      add(fields, "页标题", x?.title, y?.title);
      add(fields, "翻页锁答", x?.lockAfter && "锁定本页及前页", y?.lockAfter && "锁定本页及前页");
      const label = `${!x ? "新增" : !y ? "删除" : ""}第 ${(y ? to : from) + 1} 页`;
      const group: Group = { label: x?.title && x.title === y?.title ? `${label}　${x.title}` : label, changes: fields, items: [] };
      pages.push(group);
      if (x) oldPages[from] = group;
      if (y) newPages[to] = group;
      settings += fields.length;
    }
    const left = blocks(a), right = blocks(b);
    const ctx = { left: left.questions, right: right.questions, removed };
    for (const pair of pairs(left.list, right.list, (x, y) => oldPages[x.page] === newPages[y.page])) {
      const { before: x, after: y } = pair;
      const item = y ?? x!;
      if (!y) removed.add(`${item.q.type === "material" ? "材料" : "题目"}「${item.id}」`);
      if (x && y && x.q.type !== y.q.type) typeChanged = true;
      const fields = questionChanges(ctx, x?.q, y?.q);
      const edited = !!fields.length;
      if (pair.moved && x && y) {
        // Moving past a material can leave the automatic question number unchanged.
        const slot = x.label === y.label && x.page === y.page;
        const from = slot ? `第 ${x.slot + 1} 项` : `第 ${x.page + 1} 页${x.label}`;
        const to = slot ? `第 ${y.slot + 1} 项` : `第 ${y.page + 1} 页${y.label}`;
        pair.moved = from !== to;
        add(fields, "位置", from, to);
      }
      if (!fields.length) continue;
      const kind = action(pair, edited);
      const count = counts.get(kind) ?? { questions: 0, materials: 0 };
      if (item.q.type === "material") count.materials++;
      else count.questions++;
      counts.set(kind, count);
      total += fields.length;
      const page = y ? newPages[y.page] : oldPages[item.page];
      page.items.push({ action: kind, id: item.id, label: item.label,
        title: x?.q.title === y?.q.title ? item.q.title : undefined, changes: fields });
    }
    const groups = pages.filter(p => p.changes.length || p.items.length);
    const items = dimensions(a?.dimensions, b?.dimensions, ctx);
    if (items.length) groups.push({ label: "研究计分", changes: [], items });
    scores += items.length;
    if (changes.length || groups.length) sections.push({ label: `${!a ? "新增" : !b ? "删除" : ""}${language}`, changes, groups });
  }

  edition("中文版", before, after, before.appearance?.cover, after.appearance?.cover);
  edition("英文版", before.english, after.english, before.appearance?.englishCover, after.appearance?.englishCover);
  if (removed.size) {
    const names = [...removed].slice(0, 3).join("、");
    warnings.push(`将移除${names}${removed.size > 3 ? "等内容" : ""}。同名但标识不同的内容视为新增，不沿用旧标识。`);
  }
  if (typeChanged) warnings.push("题型发生变化，原来保存的选择可能不再适用。");
  const summary: string[] = [];
  for (const [name, { questions, materials }] of counts) {
    if (questions) summary.push(`${name} ${questions} 题`);
    if (materials) summary.push(`${name} ${materials} 份材料`);
  }
  if (settings) summary.push(`${settings} 处问卷设置改动`);
  if (scores) summary.push(`${scores} 个计分维度有改动`);
  if (!settings && !scores && counts.size === 1 && counts.has("修改")) summary.push(`共 ${total} 处改动`);
  return { changed: !!sections.length, requiresConfirmation: !!warnings.length, warnings, sections, summary: summary.join("，") };
}
