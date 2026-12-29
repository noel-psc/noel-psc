import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyPage, SurveyQuestion } from "./api";
import { insertionIssue, makeQuestion, replaceEdition } from "./choiceEditing";
import { groupQuestions, mergeWithPrevious, moveQuestion, removeQuestion, splitPage } from "./questionOrder";
import { allQuestions } from "./surveyModel";
import { restoreEdit, revisedPreview } from "./useSurveyEditing";

const choice: SurveyQuestion = {
  id: "way", type: "single", required: true, title: "从哪边进入展馆？",
  options: [{ id: "east", title: "东门" }, { id: "west", title: "西门" }, { id: "north", title: "北门" }],
};
const text: SurveyQuestion = {
  id: "route", type: "long", required: false, title: "沿途看到了什么？",
  when: { question: "way", op: "eq", value: "west" },
};
const plan: SurveyQuestion = {
  id: "plan", type: "material", required: false, title: "参观路线", body: "先看展厅。", alternative: "先看花园。",
};
const v1: SurveyDefinition = { format: "noel-survey/1", title: "体验回访", pages: [{ title: "入馆", questions: [choice, text] }] };
const study: SurveyDefinition = {
  format: "noel-survey/3", title: v1.title, pages: [
    { title: "入口", questions: [{ ...choice, correct: "west" }], lockAfter: true },
    { title: "游览", questions: [plan, { ...text, quote: true }] },
  ],
};

it("keeps the original lock after the same content when splitting or merging an earlier page", () => {
  const pages: SurveyPage[] = [{ ...v1.pages[0], lockAfter: true }, { title: "游览", questions: [plan] }];
  const split = splitPage(pages, 0, 1);
  if (typeof split === "string") throw new Error(split);
  expect(split).toEqual([
    { title: "入馆", questions: [choice] }, { title: "", questions: [text], lockAfter: true }, pages[1],
  ]);
  expect(mergeWithPrevious(split, 2)).toMatch(/第 2 页的锁答/);
  expect(mergeWithPrevious(split, 1)).toEqual(pages);
  const full = [v1.pages[0], ...Array.from({ length: 11 }, (_, i) => ({
    title: `展厅 ${i + 1}`, questions: [{ ...choice, id: `hall_${i}` }],
  }))];
  expect(splitPage(full, 0, 1)).toMatch(/12 页/);
});

it("moves and copies across a break without shifting the other blocks or breaking the source order", () => {
  const original = allQuestions(study);
  expect(moveQuestion(original, 2, 0)).toMatch(/引用了第 1 题/);
  const moved = moveQuestion(original, 1, 0);
  if (typeof moved === "string") throw new Error(moved);
  const pages = groupQuestions(study.pages, moved, { removeFrom: 1, insertInto: 0 });
  expect(pages).toEqual([
    { title: "入口", questions: [plan, original[0]], lockAfter: true }, { title: "游览", questions: [original[2]] },
  ]);
  const copy = makeQuestion(original[0]);
  const copied = groupQuestions(pages, moved.toSpliced(2, 0, copy), { insertInto: 0 });
  expect(copied[0].questions[2].correct).toBe("west");
  expect(copied[0].questions[2].id).not.toBe("way");
  expect(copied[1].questions[0].when).toEqual(text.when);
  expect(insertionIssue({ ...plan, alternative: "" }, 3, 198)).toMatch(/不能复制/);
});

it("keeps an emptied locked page and detaches references on later pages until undo", () => {
  const { questions, affected } = removeQuestion(allQuestions(study), 0);
  expect(affected).toEqual([3]);
  const pages = groupQuestions(study.pages, questions, { removeFrom: 0 });
  expect(pages[0]).toEqual({ title: "入口", questions: [], lockAfter: true });
  expect(pages[1].questions[1].when).toBeUndefined();
  const after = { definition: replaceEdition(study, "zh", { title: study.title, pages }), language: "zh" as const, field: "" };
  const undo = restoreEdit({ past: [{ definition: study, language: "zh", field: "way" }], future: [] }, after, false)!;
  expect(undo.next.definition.pages[0].questions[0].correct).toBe("west");
  expect(undo.next.definition.pages[1].questions[1].when).toEqual(text.when);
  expect(restoreEdit(undo.history, undo.next, true)?.next.definition.pages).toEqual(pages);
});

it("clears a deleted answer key and dependent conditions in English without touching their Chinese counterparts", () => {
  const both = replaceEdition(study, "en", study);
  const changed = removeQuestion(allQuestions(both.english!), 0, "west");
  const pages = groupQuestions(both.english!.pages, changed.questions);
  const result = replaceEdition(both, "en", { title: "A museum visit", pages });
  expect(result.english!.pages[0].questions[0].correct).toBeUndefined();
  expect(result.english!.pages[1].questions[1].when).toBeUndefined();
  expect(result.pages[0].questions[0].correct).toBe("west");
  expect(result.pages[1].questions[1].when).toEqual(text.when);
  expect(result.title).toBe("体验回访");
  expect(result.english!.pages[1].questions[1].id).toBe("route");
});

it("keeps each legacy format during text edits and can undo a switch to an independently edited English study", () => {
  const edited = replaceEdition(v1, "zh", { title: "参观体验", pages: v1.pages });
  expect(edited.format).toBe("noel-survey/1");
  const v2 = replaceEdition(edited, "zh", { title: edited.title, pages: [{ title: "计划", questions: [choice, text, makeQuestion("matrix")] }] });
  expect(v2.format).toBe("noel-survey/2");
  const bilingual = replaceEdition(v2, "en", { title: "Museum visit", pages: v2.pages });
  expect(bilingual.format).toBe("noel-survey/3");
  const undo = restoreEdit({ past: [{ definition: v2, language: "zh", field: "" }], future: [] },
    { definition: bilingual, language: "en", field: "route" }, false)!;
  expect(undo.next.language).toBe("zh");
  expect(undo.next.definition.format).toBe("noel-survey/2");
  expect(undo.next.definition.english).toBeUndefined();
  const redo = restoreEdit(undo.history, undo.next, true)!;
  expect(redo.next.language).toBe("en");
  expect(redo.next.definition.english!.title).toBe("Museum visit");
  expect(redo.next.definition.english!.pages).toEqual(v2.pages);
});

it("upgrades for the first study setting even before any page break or second body text", () => {
  const grid = makeQuestion("scale");
  for (const q of [
    { ...choice, correct: "west" }, { ...plan, alternative: "" }, { ...text, quote: true as const },
    { ...makeQuestion("rating"), reverse: true as const },
    { ...grid, rows: [{ ...grid.rows![0], reverse: true as const }] },
    { ...choice, options: choice.options!.with(0, { ...choice.options![0], code: 96 }) },
    { ...grid, rows: [{ ...grid.rows![0], special: { id: "unknown", title: "无法判断", code: 97 as const } }] },
  ]) {
    const pages = [{ title: "入馆", questions: q.id === "route" ? [choice, q] : [q] }];
    expect(replaceEdition(v1, "zh", { title: v1.title, pages }).format).toBe("noel-survey/3");
  }
});

it("keeps references by field across splitting, reordering and undoing a change only in the translation", () => {
  const first: SurveyQuestion = { id: "wait", type: "rating", required: false, title: "等候时间" };
  const second = { ...first, id: "ease", title: "便利程度" };
  const zh = replaceEdition(v1, "zh", { title: "出行", pages: [{ title: "到达", questions: [first, second] }],
    dimensions: [{ id: "trip", title: "行程", method: "mean", items: [{ field: first.id }, { field: second.id }] }] });
  expect(zh.format).toBe("noel-survey/3");
  const pages = splitPage(zh.pages, 0, 1);
  if (typeof pages === "string") throw new Error(pages);
  const moved = replaceEdition(zh, "zh", { ...zh, pages: pages.toReversed() });
  const both = replaceEdition(moved, "en", moved);
  expect(both.english!.dimensions).toEqual(zh.dimensions);
  expect(both.english!.pages[0].questions[0].id).toBe(second.id);
  const en = replaceEdition(both, "en", { ...both.english!, title: "Travel", dimensions: undefined });
  expect(en.english).not.toHaveProperty("dimensions");
  expect(en.dimensions).toEqual(zh.dimensions);
  const before = { definition: both, language: "en" as const, field: first.id };
  const undo = restoreEdit({ past: [before], future: [] }, { ...before, definition: en }, false)!;
  expect(undo.next.definition.english!.dimensions).toEqual(zh.dimensions);
  expect(restoreEdit(undo.history, undo.next, true)!.next.definition).toEqual(en);
});

it("follows a newly placed item only when it is visible on the current focus page", () => {
  const focused: SurveyDefinition = { ...study, appearance: { layout: "focus" }, pages: [v1.pages[0], study.pages[1]] };
  const started = { done: false, errors: false, position: "way", answers: { way: "west" } };
  const placed = revisedPreview(started, focused, undefined, { field: "route" });
  expect(placed.position).toBe("route");
  expect(revisedPreview(placed, focused, undefined, { field: "plan:body" }).position).toBe("route");
  expect(revisedPreview({ ...started, answers: { way: "north" } }, focused, undefined, { field: "route" }).position).toBe("way");
  expect(revisedPreview(placed, { ...focused, appearance: undefined }).position).toBeUndefined();
});

it("returns to a previously cleared page when editing invalidates a required trial answer", () => {
  const trial = { answers: { way: "north", route: "旧输入" }, errors: false, done: false, pageIndex: 1, quote: "allow" as const };
  const changed = { ...choice, options: choice.options!.slice(0, 2) };
  const revised = { ...study, pages: [{ ...study.pages[0], questions: [changed] }, study.pages[1]] };
  expect(revisedPreview(trial, revised)).toMatchObject({ pageIndex: 0, answers: {}, quote: undefined });
  expect(revisedPreview({ ...trial, answers: {} }, revised).pageIndex).toBe(0);
  expect(revisedPreview({ ...trial, answers: { way: "east" } }, revised).pageIndex).toBe(1);
});
it("prunes invalid cross-page trial answers and consent, and never reuses answers for another language", () => {
  const trial = { answers: { way: "west", route: "水池" }, errors: false, done: false, pageIndex: 1, quote: "allow" as const };
  const both = replaceEdition(study, "en", { title: "Visit", pages: [{ title: "Entry", questions: [choice] }] });
  expect(revisedPreview(trial, both).answers).toEqual(trial.answers);
  const after = revisedPreview({ ...trial, answers: { ...trial.answers, way: "east" } }, both);
  expect(after.answers).toEqual({ way: "east" });
  expect(after.quote).toBeUndefined();
  const shorter = revisedPreview({ ...trial, language: "en" }, both);
  expect(shorter.pageIndex).toBe(0);
  expect(shorter.answers).toEqual({ way: "west" });
  const switched = revisedPreview(trial, both, "en");
  expect(switched.language).toBe("en");
  expect(switched.answers).toEqual({});
  const removed = revisedPreview(shorter, study);
  expect(removed.language).toBe("zh");
  expect(removed.answers).toEqual({});
});
