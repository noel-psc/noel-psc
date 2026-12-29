import { expect, it } from "vitest";
import type { SurveyDimension, SurveyQuestion } from "./api";
import { answerPath } from "./core/answers";
import { planReuse } from "./questionReuse";
import { replaceEdition } from "./choiceEditing";

const rating: SurveyQuestion = { id: "constructor", title: "满意度", type: "rating", required: true };
const guide: SurveyQuestion = { id: "guide", title: "指引", type: "material", required: false, body: "甲", alternative: "乙" };
const visits: SurveyQuestion = {
  id: "visits", title: "去过哪里", type: "matrix", required: true,
  rows: [
    { id: "pier", title: "码头", when: { question: "constructor", op: "lte", value: 2 }, special: { id: "unknown", title: "记不清", code: 96 } },
    { id: "pier_two", title: "第二码头" },
  ], options: [{ id: "yes", title: "去过" }, { id: "no", title: "没去过" }],
};
const choose: SurveyQuestion = {
  id: "place", title: "地点", type: "single", required: true, options: [
    { id: "pier", title: "码头", when: { question: "visits.pier", op: "in", value: ["yes", "unknown"] } },
    { id: "other", title: "其他" },
  ],
};
const detail: SurveyQuestion = { id: "detail", title: "说说体验", type: "long", required: false, quote: true,
  when: { op: "all", rules: [{ question: "place", op: "eq", value: "pier" }, { question: "visits.pier_two", op: "eq", value: "no" }] } };
const source = [rating, visits, guide, choose, detail];

it("copies only complete dimensions, rebinding each row and preserving standalone reverse direction", () => {
  const rate: SurveyQuestion = { ...rating, reverse: true };
  const grid: SurveyQuestion = { ...visits, type: "scale", options: [1, 2, 3, 4, 5].map(n => ({ id: `n${n}`, title: `${n}` })) };
  const dim: SurveyDimension = { id: "ease", title: "避风".repeat(40), method: "mean", minimum: 1,
    items: [{ field: "visits.pier", weight: 2 }, { field: rate.id }] };
  const rules = { source: [dim], destination: [dim] };
  const original = [rate, grid];
  const partial = planReuse(original, new Set([rate.id]), original, 0, rules);
  expect(partial.partial).toEqual([dim.title]);
  expect(partial.copy!()).toMatchObject({ questions: [{ reverse: true }], dimensions: [dim] });
  const all = new Set([rate.id, grid.id]);
  const first = planReuse(original, all, original, 0, rules).copy!();
  const [copiedRate, copiedGrid] = first.questions;
  const copy = first.dimensions![1];
  expect(copy.id).not.toBe(dim.id);
  expect(copy.title).toBe(dim.title.slice(0, 77) + "（2）");
  expect(copy.items).toEqual([{ field: `${copiedGrid.id}.pier`, weight: 2 }, { field: copiedRate.id }]);
  expect(copiedGrid.rows![0].when).toMatchObject({ question: copiedRate.id });
  const second = planReuse(original, all, original.concat(first.questions), 0, { ...rules, destination: first.dimensions }).copy!();
  expect(second.dimensions![2].title).toBe(dim.title.slice(0, 77) + "（3）");
  expect(second.dimensions![2].id).not.toBe(copy.id);
  expect(second.dimensions![2].items[1].field).toBe(second.questions[0].id);
  expect(rules.destination).toEqual([dim]);
  const full = Array.from({ length: 32 }, (_, i) => ({ ...dim, id: `dim${i}`, title: `体验 ${i}` }));
  expect(planReuse(original, all, original, 0, { ...rules, destination: full }).issue).toContain("32");
  const fields = Array.from({ length: 20 }, (_, i) => ({ ...rating, id: `rate${i}` }));
  const dense = full.slice(0, 20).map(d => ({ ...d, items: fields.map(q => ({ field: q.id })) }));
  const overflow = planReuse(original, all, fields, 0, { ...rules, destination: dense });
  expect(overflow.issue).toContain("400");
  expect(overflow.copy).toBeUndefined();
});

it("finds transitive conditions on rows, options and questions without binding to names in the destination", () => {
  const plan = planReuse(source, new Set([detail.id]), [rating, visits, choose], 0);
  expect(plan.missing).toEqual([rating, visits, choose]);
  expect(plan.copy).toBeUndefined();
  const selected = new Set([detail.id, choose.id, visits.id, rating.id]);
  const [score, grid, pick, followup] = planReuse(source, selected, [rating], 0).copy!().questions;
  const original = { constructor: "5", "visits.pier_two": "yes", place: "other" };
  const answers = { ...original, [score.id]: "2", [`${grid.id}.pier`]: "unknown", [`${grid.id}.pier_two`]: "no", [pick.id]: "pier", [followup.id]: "保留" };
  const joined = [rating, visits, choose, score, grid, pick, followup];
  expect(answerPath(joined, answers).answers).toEqual(answers);
  expect(answerPath(joined, { ...answers, [score.id]: "4" }).answers).toEqual({ ...original, [score.id]: "4", [`${grid.id}.pier_two`]: "no" });
  expect(grid.rows![0].special?.code).toBe(96);
  expect(followup.quote).toBe(true);
  expect(visits.rows![0].when).toMatchObject({ question: "constructor" });
  const second = planReuse(source, selected, joined, 0).copy!().questions;
  expect(answerPath([...joined, ...second], answers).answers).toEqual(answers);
  expect(second[1].rows![0].when).toMatchObject({ question: second[0].id });
});

it("keeps scoring and original labels, and refuses a second assignment, a first-page assignment or a partial overflow", () => {
  const scored: SurveyQuestion = { ...choose, label: "Q12.", options: [{ id: "east", title: "东" }, { id: "west", title: "西" }], correct: "west" };
  const selected = new Set([guide.id, scored.id]);
  const original = [guide, scored];
  expect(planReuse(original, selected, [], 0).copy).toBeUndefined();
  expect(planReuse(original, selected, [guide], 1).copy).toBeUndefined();
  expect(planReuse(original, selected, Array.from({ length: 39 }, () => rating), 1).copy).toBeUndefined();
  const matrix = { ...visits, rows: Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, title: `行${i}` })) };
  const crowded = Array.from({ length: 10 }, () => matrix);
  expect(planReuse(original, selected, crowded, 1).copy).toBeUndefined();
  expect(planReuse(original, new Set([guide.id]), crowded, 1).copy!().questions[0]).toMatchObject({ alternative: "乙", body: "甲" });
  const copies = planReuse(original, selected, [rating], 1).copy!().questions;
  expect(copies[1]).toMatchObject({ label: "Q12.", correct: "west" });
  const upgraded = replaceEdition({ format: "noel-survey/1", title: "活动", pages: [{ title: "场次", questions: [rating] }] }, "zh",
    { title: "活动", pages: [{ title: "场次", questions: [rating, copies[1]] }] });
  expect(upgraded.format).toBe("noel-survey/3");
});
