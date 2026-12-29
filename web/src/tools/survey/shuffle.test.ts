import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyQuestion } from "./api";
import { makeQuestion, replaceEdition } from "./choiceEditing";
import { removeQuestion, splitPage } from "./questionOrder";
import { planReuse } from "./questionReuse";
import { shuffleIssue } from "./shuffle";
import { revisedPreview } from "./useSurveyEditing";

const entry: SurveyQuestion = {
  id: "constructor", type: "single", title: "入场方式", required: true, shuffleGroup: "first",
  shuffleOptions: ["bike", "walk"], options: [
    { id: "walk", title: "步行" }, { id: "other", title: "不确定", code: 96 }, { id: "bike", title: "骑行" },
  ],
};
const lane: SurveyQuestion = { id: "lane", type: "rating", title: "路面平整吗？", required: false, shuffleGroup: "first" };
const grid: SurveyQuestion = {
  id: "crossing", type: "matrix", title: "经过哪些路口", required: true, options: [
    { id: "yes", title: "经过" }, { id: "no", title: "没经过" },
  ], rows: [{ id: "north", title: "北门", when: { question: "constructor", op: "eq", value: "walk" } }],
};
const sign: SurveyQuestion = { id: "sign", type: "single", title: "还记得哪些标识？", required: false,
  options: [{ id: "north", title: "北门", when: { question: "crossing.north", op: "eq", value: "yes" } }, { id: "none", title: "都没看到" }] };
const note: SurveyQuestion = { id: "note", type: "long", title: "建议", required: false, shuffleGroup: "second" };
const image: SurveyQuestion = { id: "map", type: "material", title: "地图", required: false, body: "向左转" };
const page = (...questions: SurveyQuestion[]) => ({ title: "入园", questions });

it("blocks a shuffled source that can arrive after a fixed row or option but permits independent interleaved groups", () => {
  expect(shuffleIssue([page(entry, grid, lane)])).toMatchObject({ path: "pages[0].questions[0].shuffleGroup", message: expect.stringMatching(/第 1 行.*引用/) });
  expect(shuffleIssue([page(entry, lane, { ...grid, shuffleGroup: "second" }, sign, note)])?.message).toMatch(/选项 1.*引用/);
  expect(shuffleIssue([page(entry, note, lane, { ...sign, options: entry.options, shuffleGroup: "second" }, grid)])).toBeUndefined();
  expect(shuffleIssue([page(entry, lane), page({ ...grid, shuffleGroup: "second" }, note, sign)])).toBeUndefined();
});

it("requires the latest source to be earlier than the earliest target even for nested references and two growing pools", () => {
  const follow: SurveyQuestion = { ...note, id: "review", when: { op: "any", rules: [
    { question: entry.id, op: "eq", value: "bike" }, { question: "lane", op: "lte", value: 2 },
  ] } };
  expect(shuffleIssue([page(entry, note, lane, follow)])?.message).toMatch(/引用/);
  expect(shuffleIssue([page(entry, lane, note, follow)])).toBeUndefined();
  expect(shuffleIssue([page(entry, image, lane)])?.message).toContain("跨阅读材料");
  expect(splitPage([page(entry, lane, note, follow)], 0, 1)).toMatch(/不能跨页/);
  expect(splitPage([page(entry, lane, note, follow)], 0, 2)).toEqual([page(entry, lane), { ...page(note, follow), title: "" }]);
});

it("does not enroll copies in an old group, and a partial reuse never leaves a dangling pool", () => {
  const source = [entry, lane, { ...note, shuffleGroup: "first" }];
  const [one] = planReuse(source, new Set([entry.id]), source, 0).copy!().questions;
  expect(one.shuffleGroup).toBeUndefined();
  expect(one.shuffleOptions).toEqual(["bike", "walk"]);
  expect(makeQuestion(entry).shuffleGroup).toBeUndefined();
  const copies = planReuse(source, new Set([entry.id, lane.id]), source, 0).copy!().questions;
  expect(copies[0].shuffleGroup).toBeTruthy();
  expect(copies[0].shuffleGroup).not.toBe(entry.shuffleGroup);
  expect(copies[0].shuffleGroup).toBe(copies[1].shuffleGroup);
  expect(shuffleIssue([page(...source, ...copies)])).toBeUndefined();
  const fewer = removeQuestion(source, 1).questions;
  expect(fewer.map(q => q.shuffleGroup)).toEqual(["first", "first"]);
  expect(removeQuestion(fewer, 1).questions[0].shuffleGroup).toBeUndefined();
  expect(source.map(q => q.shuffleGroup)).toEqual(["first", "first", "first"]);
});

it("dissolves just the affected option pool, rejects newly exclusive or coded slots, and upgrades old drafts", () => {
  const draft: SurveyDefinition = { format: "noel-survey/1", title: "印象", pages: [page()] };
  const single = makeQuestion(entry);
  const changed = replaceEdition(draft, "zh", { ...draft, pages: [page(single)] });
  expect(changed.format).toBe("noel-survey/3");
  expect(removeQuestion([entry, lane], 0, "bike").questions[0]).not.toHaveProperty("shuffleOptions");
  expect(removeQuestion([entry, lane], 0, "other").questions[0].shuffleOptions).toEqual(["bike", "walk"]);
  const all = { ...single, shuffleOptions: ["bike", "walk", "other"] };
  expect(shuffleIssue([page(all)])?.message).toContain("分析码");
  const many: SurveyQuestion = { ...all, type: "multiple", options: single.options!.with(1, { id: "other", title: "都没有", exclusive: true }) };
  expect(shuffleIssue([page(many)])?.message).toContain("互斥");
  const ordinary = { ...all, options: single.options!.with(1, { id: "other", title: "开车" }) };
  expect(removeQuestion([ordinary], 0, "walk").questions[0].shuffleOptions).toEqual(["bike", "other"]);
  const oldPreview = { answers: { [single.id]: "bike" }, errors: false, done: false, shuffle: { title: "旧题", pages: [page(ordinary)], round: 1 } };
  const trial = revisedPreview(oldPreview, changed);
  expect(trial.shuffle).toBeUndefined();
  expect(trial.answers).toEqual(oldPreview.answers);
  expect(oldPreview.shuffle.title).toBe("旧题");
});
