import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyDimension, SurveyQuestion } from "./api";
import { compareRevision, type RevisionDiff } from "./revisionDiff";

const rating: SurveyQuestion = { id: "constructor", type: "rating", required: true, title: "听得清吗？" };
const follow: SurveyQuestion = { id: "why", type: "long", required: false, title: "哪一段没听清？",
  when: { op: "lte", question: rating.id, value: 2 } };
const scale: SurveyQuestion = { id: "scale", type: "scale", required: true, title: "观影体验",
  options: [{ id: "low", title: "一般" }, { id: "high", title: "好" }],
  rows: [{ id: "constructor", title: "音响", special: { id: "na", title: "不确定", code: 96 } },
    { id: "light", title: "灯光", reverse: true }] };

function paper(...questions: SurveyQuestion[]): SurveyDefinition {
  return { format: "noel-survey/3", title: "放映", pages: [{ title: "反馈", questions }] };
}

function items(diff: RevisionDiff) {
  return diff.sections.flatMap(s => s.groups.flatMap(g => g.items));
}

it("compares object properties independently of input key order, including nested rules and illustrations", () => {
  const before = paper(rating, { ...follow, image: { id: "private", alt: "放映厅" },
    marks: [{ style: "bold", start: 0, end: 1 }] });
  const after = paper(rating, { ...follow, marks: [{ end: 1, start: 0, style: "bold" }], image: { alt: "放映厅", id: "private" },
    when: { value: 2, question: rating.id, op: "lte" } });
  expect(compareRevision(before, after)).toMatchObject({ changed: false, requiresConfirmation: false });
});

it("shows the two local changes including the actual triggering score range", () => {
  const first = { ...rating, id: "first" };
  const diff = compareRevision(paper(first, rating, follow), paper(first, rating, { ...follow,
    title: "哪个场景的台词没听清？", when: { op: "lte", question: rating.id, value: 3 } }));
  expect(diff).toMatchObject({ changed: true, requiresConfirmation: false });
  expect(items(diff)).toMatchObject([{ action: "修改", id: "why", changes: [
    { label: "题干", before: "哪一段没听清？", after: "哪个场景的台词没听清？" },
    { label: "显示条件", before: "第 2 题选 1–2 分时显示", after: "第 2 题选 1–3 分时显示" },
  ] }]);
});

it("does not turn an insertion, deletion, or source renumbering into moves or edits to the other questions", () => {
  const extra = { ...rating, id: "extra" };
  const before = paper(rating, follow, scale);
  const after = paper(extra, rating, follow, scale);
  const added = compareRevision(before, after);
  expect(items(added)).toMatchObject([{ action: "新增", id: "extra" }]);
  expect(added.requiresConfirmation).toBe(false);
  const deleted = compareRevision(after, before);
  expect(items(deleted)).toMatchObject([{ action: "删除", id: "extra" }]);
  expect(deleted.requiresConfirmation).toBe(true);
  const moved = compareRevision(after, paper(rating, follow, scale, { ...extra, required: false }));
  expect(items(moved)).toMatchObject([{ action: "移动并修改", id: "extra" }]);
});

it("tracks changed pages, lock boundaries and a cross-page move even when global order stays the same", () => {
  const before = paper(rating, follow);
  before.pages.push({ title: "第二页", questions: [scale] });
  const after = paper(rating);
  after.pages[0].lockAfter = true;
  after.pages.push({ title: "再问两题", questions: [follow, scale] });
  const diff = compareRevision(before, after);
  expect(diff.sections[0].groups).toMatchObject([
    { changes: [{ label: "翻页锁答" }] }, { changes: [{ label: "页标题", after: "再问两题" }] },
  ]);
  expect(items(diff)).toMatchObject([{ id: "why", action: "移动", changes: [{ before: "第 1 页第 2 题", after: "第 2 页第 2 题" }] }]);
  const inserted = { ...before, pages: [{ title: "开场", questions: [{ ...rating, id: "new" }] }, ...before.pages] };
  expect(items(compareRevision(before, inserted))).toMatchObject([{ action: "新增", id: "new" }]);
  expect(items(compareRevision(inserted, before))).toMatchObject([{ action: "删除", id: "new" }]);
});

it("distinguishes a renamed ID from a renamed question, even when both criteria read the same", () => {
  const diff = compareRevision(paper(rating, follow), paper({ ...rating, id: "other" }, {
    ...follow, when: { op: "lte", question: "other", value: 2 },
  }));
  expect(diff.requiresConfirmation).toBe(true);
  expect(diff.warnings.join()).toContain("constructor");
  expect(items(diff)).toEqual(expect.arrayContaining([
    expect.objectContaining({ action: "新增", id: "other" }),
    expect.objectContaining({ action: "删除", id: "constructor" }),
    expect.objectContaining({ id: "why", changes: [expect.objectContaining({
      before: expect.stringContaining("constructor"), after: expect.stringContaining("other"),
    })] }),
  ]));
});

it("keeps the two languages independent, accepts unfinished titles and warns about a missing English edition", () => {
  const before = paper({ ...rating, title: "" });
  before.english = { title: "Screening", pages: [{ title: "", questions: [{ ...rating, title: "Clear?" }] }] };
  const after = { ...paper(rating), english: before.english };
  expect(compareRevision(before, after).sections).toMatchObject([{ label: "中文版" }]);
  const diff = compareRevision(before, paper({ ...rating, title: "" }));
  expect(diff.sections).toMatchObject([{ label: "删除英文版" }]);
  expect(items(diff)).toMatchObject([{ action: "删除", id: "constructor" }]);
  expect(diff.requiresConfirmation).toBe(true);
  expect(compareRevision({ ...paper(), title: "" }, paper(rating)).requiresConfirmation).toBe(false);
});

it("reports level changes for every retained scale ID, including levels shifted by an insertion", () => {
  const [low, high] = scale.options!;
  const diff = compareRevision(paper(scale), paper({ ...scale, options: [high, low] }));
  expect(items(diff)[0].changes).toMatchObject([
    { subject: expect.stringContaining("high"), label: "量表分值", before: "2 分", after: "1 分" },
    { subject: expect.stringContaining("low"), label: "量表分值", before: "1 分", after: "2 分" },
  ]);
  const added = compareRevision(paper(scale), paper({ ...scale, options: [low, { id: "mid", title: "还行" }, high] }));
  expect(items(added)[0].changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ subject: expect.stringContaining("high"), before: "2 分", after: "3 分" }),
    expect.objectContaining({ subject: expect.stringContaining("light"), after: expect.stringContaining("3–1 分") }),
  ]));
});

it("requires confirmation for each lost mapping, even when labels are reused", () => {
  const [sound, light] = scale.rows!;
  const [low, high] = scale.options!;
  const cases: [SurveyDefinition, SurveyDefinition, string][] = [
    [paper(rating), paper({ ...rating, type: "short" }), "题型"],
    [paper(rating), { ...paper(rating), format: "noel-survey/2" }, "降级"],
    [paper(scale), paper({ ...scale, rows: [sound, { ...light, id: "lighting" }] }), "行"],
    [paper(scale), paper({ ...scale, options: [{ ...low, id: "other" }, high] }), "选项"],
    [paper(scale), paper({ ...scale, rows: [{ ...sound, special: { ...sound.special!, id: "other" } }, light] }), "特殊选项"],
  ];
  for (const [before, after, reason] of cases) {
    const diff = compareRevision(before, after);
    expect(diff.requiresConfirmation).toBe(true);
    expect(diff.warnings.join()).toContain(reason);
  }
});

it("matches dimensions by ID and localizes changed weights by field", () => {
  const d: SurveyDimension = { id: "constructor", title: "体验", method: "mean", items: [
    { field: "scale.constructor", weight: 2 }, { field: "scale.light" },
  ] };
  const before = { ...paper(scale), dimensions: [d] };
  const changed = compareRevision(before, { ...paper(scale), dimensions: [{ ...d, minimum: 1,
    items: [{ field: "scale.constructor", weight: 4 }, d.items[1]] }] });
  expect(items(changed)[0].changes).toMatchObject([
    { label: "最少有效项", after: "1" }, { subject: expect.stringContaining("scale.constructor"), label: "权重", before: "2", after: "4" },
  ]);
  expect(changed.requiresConfirmation).toBe(false);
  const replaced = compareRevision(before, { ...paper(scale), dimensions: [{ ...d, id: "experience" }] });
  expect(replaced.requiresConfirmation).toBe(true);
  expect(items(replaced)).toMatchObject([{ action: "新增", id: "experience" }, { action: "删除", id: "constructor" }]);
});

it("shows answer coding and rule changes on the specific option, row and special option", () => {
  const choice: SurveyQuestion = { id: "seat", type: "single", title: "座位", required: true,
    options: [{ id: "front", title: "前排" }, { id: "back", title: "后排" }, { id: "other", title: "不记得", code: 96 }] };
  const when = { op: "lte", question: rating.id, value: 3 } as const;
  const [front, back, other] = choice.options!;
  const [sound, light] = scale.rows!;
  const diff = compareRevision(paper(rating, choice, scale), paper(rating,
    { ...choice, label: "Q2", shuffleOptions: [front.id, back.id], options: [{ ...front, when }, back, { ...other, code: 97 }] },
    { ...scale, rows: [{ ...sound, required: false, when, special: { ...sound.special!, code: 97 } }, light] }));
  const [question, matrix] = items(diff);
  expect(question.changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ label: "原卷题号", after: "Q2" }),
    expect.objectContaining({ label: "随机选项", after: expect.stringContaining("前排") }),
    expect.objectContaining({ subject: expect.stringContaining("front"), label: "显示条件" }),
    expect.objectContaining({ subject: expect.stringContaining("other"), before: "96", after: "97" }),
  ]));
  expect(matrix.changes).toMatchObject([
    { label: "作答要求", after: "选答" }, { label: "显示条件", after: "第 1 题选 1–3 分时显示" },
    { subject: expect.stringContaining("na"), label: "分析码", before: "96", after: "97" },
  ]);
  expect(diff.requiresConfirmation).toBe(false);
});

it("reports A/B content, markings and replaced pictures without leaking private IDs", () => {
  const image = { id: "privateoriginal", alt: "放映厅" };
  const other = { id: "privatereplacement", alt: "放映厅" };
  const material: SurveyQuestion = { id: "movie", type: "material", title: "情节", required: false, body: "开场", alternative: "终场",
    image, alternativeImage: image };
  const before = paper(rating);
  before.pages.push({ title: "看片", questions: [material] });
  before.appearance = { cover: image };
  const after = paper(rating);
  after.pages.push({ title: "看片", questions: [{ ...material, body: "序幕", alternative: "尾声", image: other,
    alternativeMarks: [{ style: "underline", start: 0, end: 1 }], alternativeImage: { ...image, caption: "另一场" } }] });
  after.appearance = { cover: other, design: "album", font: "serif", layout: "focus", palette: "letter", progress: "hidden" };
  const diff = compareRevision(before, after);
  expect(diff.sections[0].changes.map(c => c.after)).toEqual(expect.arrayContaining(["选片", "信笺", "宋体", "逐题", "隐藏"]));
  expect(diff.sections[1].changes).toMatchObject([{ after: "更换图片" }]);
  expect(items(diff)[0].changes.map(c => c.after)).toEqual(expect.arrayContaining(["序幕", "尾声", "更换图片", "另一场", expect.stringContaining("下划线")]));
  expect(JSON.stringify(diff)).not.toContain("private");
});
