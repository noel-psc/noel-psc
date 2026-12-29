import { describe, expect, it } from "vitest";
import type { SurveyDefinition, SurveyPredicate, SurveyQuestion } from "./api";
import { hasConditionSource } from "./QuestionPanel";
import { conditionText } from "./questionLabels";
import { groupQuestions, moveConflict, moveQuestion, removeQuestion } from "./questionOrder";
import { allQuestions } from "./surveyModel";
import { restoreEdit } from "./useSurveyEditing";

const rating: SurveyQuestion = { id: "constructor", title: "整体体验", type: "rating", required: true };
const other: SurveyQuestion = { ...rating, id: "other", title: "场地" };
const lowRating: SurveyPredicate = { question: rating.id, op: "lte", value: 2 };
const followUp: SurveyQuestion = { ...rating, id: "service", title: "服务", when: lowRating };
const reason: SurveyQuestion = {
  id: "reason", title: "原因", type: "long", required: false, when: { question: followUp.id, op: "lte", value: 3 },
};

describe("survey question order", () => {
  it("prevents crossing a non-adjacent dependency in either direction", () => {
    const questions = [rating, other, followUp, reason];
    expect(moveQuestion(questions, 2, 0)).toMatch(/第 1 题/);
    expect(moveQuestion(questions, 0, 3)).toMatch(/第 3 题/);
    expect(moveQuestion(questions, 2, 3)).toMatch(/第 4 题/);
    expect(moveQuestion(questions, 0, 1)).toEqual([other, rating, followUp, reason]);
  });

  it("keeps the original rating as the source after moving an unrelated question", () => {
    expect(moveQuestion([rating, followUp, reason, other], 3, 0)).toEqual([other, rating, followUp, reason]);
    expect(followUp.when).toMatchObject({ question: "constructor" });
    expect(reason.when).toMatchObject({ question: "service" });
  });

  it("keeps a choice rule on its original option and detaches only a removed option", () => {
    const source: SurveyQuestion = { ...rating, type: "single", options: [
      { id: "event", title: "线下" }, { id: "online", title: "在线" }, { id: "both", title: "均有" },
    ] };
    const place: SurveyQuestion = { ...reason, when: { question: source.id, op: "eq", value: "event" } };
    const device: SurveyQuestion = { ...other, when: { question: source.id, op: "eq", value: "online" } };
    expect(moveQuestion([source, place, device], 1, 0)).toMatch(/第 1 题/);
    const removal = removeQuestion([source, place, device], 0, "event");
    expect(removal.affected).toEqual([2]);
    expect(removal.questions[0].options?.map(item => item.title)).toEqual(["在线", "均有"]);
    expect(removal.questions[1].when).toBeUndefined();
    expect(removal.questions[2].when).toEqual(device.when);
  });
  it("lists affected question numbers before deletion and clears direct conditions only", () => {
    const second = { ...reason, id: "comment", when: followUp.when };
    const draft = [other, rating, followUp, reason, second];
    const removal = removeQuestion(draft, 1);
    expect(removal.affected).toEqual([3, 5]);
    expect(removal.questions).toEqual([
      other, { id: "service", title: "服务", type: "rating", required: true }, reason,
      { id: "comment", title: "原因", type: "long", required: false },
    ]);
    expect(draft[2].when).toMatchObject({ question: "constructor" });
    expect(draft[4].when).toMatchObject({ question: "constructor" });
  });
});

const material: SurveyQuestion = { id: "guide", type: "material", title: "观察路线", body: "从南向北走。", required: false };
const visits: SurveyQuestion = {
  id: "visits", title: "到访次数", type: "matrix", required: true,
  options: [{ id: "never", title: "没去过" }, { id: "once", title: "一次" }, { id: "often", title: "多次" }],
  rows: [
    { id: "park", title: "公园", special: { id: "unsure", title: "记不清" } },
    { id: "parks", title: "绿地", special: { id: "unsure", title: "无法判断" } },
  ],
};
const park: SurveyPredicate = { question: "visits.park", op: "in", value: ["once", "often"] };
const parks: SurveyPredicate = { question: "visits.parks", op: "eq", value: "often" };
const unsure: SurveyPredicate = { question: "visits.park", op: "eq", value: "unsure" };
const otherUnsure: SurveyPredicate = { question: "visits.parks", op: "in", value: ["unsure"] };
const impressions: SurveyQuestion = {
  id: "impressions", type: "scale", title: "印象", required: true, options: [
    { id: "low", title: "一般" }, { id: "high", title: "深刻" },
  ],
  when: { op: "any", rules: [otherUnsure, park] },
  rows: [
    { id: "light", title: "光线", when: { op: "all", rules: [parks, unsure] } },
    { id: "color", title: "色彩", when: otherUnsure },
    { id: "sound", title: "声音", when: park },
  ],
};
const note: SurveyQuestion = { ...material, id: "note", when: unsure };

describe("single-choice option conditions", () => {
  const destination: SurveyQuestion = {
    id: "destination", label: "R.4", title: "想重游哪里？", type: "single", required: true,
    options: [
      { id: "garden", title: "花园", when: { op: "all", rules: [park, lowRating] } },
      { id: "lake", title: "湖畔", when: unsure }, { id: "river", title: "渡口", when: otherUnsure },
    ],
  };

  it("blocks either crossing despite a repeated number and counts options in their current order", () => {
    const source = { ...visits, label: destination.label };
    const target = { ...destination, options: destination.options!.toReversed() };
    const questions = [rating, source, material, target];
    expect(moveQuestion(questions, 3, 1)).toContain("本题选项 1引用了R.4的回答");
    expect(moveQuestion(questions, 0, 3)).toContain("R.4选项 3引用了本题");
    expect(moveQuestion(questions, 3, 2)).toEqual([rating, source, target, material]);
    expect(conditionText(unsure, questions)).toBe("R.4第 1 行「公园」选「记不清」时显示");
  });

  it("clears only matching row, special option or column references and leaves unrelated conditions intact", () => {
    const choices = destination.options!;
    const draft = [rating, visits, { ...destination, when: parks }];
    const special = removeQuestion(draft, 1, "unsure", "park");
    expect(special.affected).toEqual([3]);
    expect(special.questions[2].when).toEqual(parks);
    expect(special.questions[2].options!.map(item => item.when)).toEqual([choices[0].when, undefined, otherUnsure]);
    const row = removeQuestion(draft, 1, undefined, "park");
    expect(row.questions[2].options!.map(item => item.when)).toEqual([undefined, undefined, otherUnsure]);
    const column = removeQuestion(draft, 1, "often");
    expect(column.affected).toEqual([3]);
    expect(column.questions[2].when).toBeUndefined();
    expect(column.questions[2].options!.map(item => item.when)).toEqual([undefined, unsure, otherUnsure]);
  });

  it("detaches only uses of the deleted conditional option and preserves the remaining choices' own rules", () => {
    const lake: SurveyPredicate = { question: destination.id, op: "eq", value: "lake" };
    const route: SurveyQuestion = {
      id: "route", type: "single", required: false, title: "想参加什么活动？", when: lake,
      options: [
        { id: "boat", title: "游船", when: { question: destination.id, op: "in", value: ["river", "lake"] } },
        { id: "walk", title: "散步", when: { question: destination.id, op: "eq", value: "garden" } },
      ],
    };
    const result = removeQuestion([rating, visits, destination, route], 2, "lake");
    expect(result.affected).toEqual([4]);
    expect(result.questions[2].options).toEqual([destination.options![0], destination.options![2]]);
    expect(result.questions[3].when).toBeUndefined();
    expect(result.questions[3].options).toEqual([{ id: "boat", title: "游船" }, route.options![1]]);
  });

  it("restores the source and all its later option conditions in one undo, without detaching downstream text", () => {
    const detail: SurveyQuestion = { ...reason, when: { question: destination.id, op: "eq", value: "lake" } };
    const definition: SurveyDefinition = { format: "noel-survey/3", title: "路线", pages: [
      { title: "到访", questions: [rating, visits] }, { title: "计划", questions: [destination, detail] },
    ] };
    const removed = removeQuestion(allQuestions(definition), 1);
    expect(removed.affected).toEqual([3]);
    const pages = groupQuestions(definition.pages, removed.questions, { removeFrom: 0 });
    expect(pages[1].questions[0].options!.map(item => item.when)).toEqual([undefined, undefined, undefined]);
    expect(pages[1].questions[1].when).toEqual(detail.when);
    const before = { definition, language: "zh" as const, field: visits.id };
    const after = { ...before, definition: { ...definition, pages } };
    const undo = restoreEdit({ past: [before], future: [] }, after, false)!;
    expect(undo.next.definition.pages[0].questions[1].id).toBe(visits.id);
    expect(undo.next.definition.pages[1].questions[0].options!.map(option => option.when)).toEqual([
      { op: "all", rules: [park, lowRating] }, unsure, otherUnsure,
    ]);
    expect(restoreEdit(undo.history, undo.next, true)?.next.definition.pages).toEqual(pages);
  });
});

describe("row and group conditions", () => {
  it("offers earlier answer sources only and numbers questions independently of materials", () => {
    const questions = [material, { ...reason, when: undefined }, visits, impressions];
    expect(hasConditionSource(questions, 2)).toBe(false);
    expect(hasConditionSource(questions, 3)).toBe(true);
    expect(conditionText(impressions.when!, questions)).toBe(
      "满足任一条件时显示（第 2 题第 2 行「绿地」选「无法判断」，第 2 题第 1 行「公园」选「一次」或「多次」）",
    );
    const moved = { ...visits, rows: visits.rows!.toReversed() };
    expect(conditionText(unsure, [moved])).toBe("第 1 题第 2 行「公园」选「记不清」时显示");
  });

  it("blocks crossings for a grouped row condition alone, in either direction, and for conditional materials", () => {
    const target: SurveyQuestion = { ...impressions, when: undefined, rows: [
      { ...impressions.rows![0], when: { op: "all", rules: [lowRating, park] } },
    ] };
    const questions = [rating, material, visits, other, target, note];
    expect(moveConflict(questions, 4, 2)).toContain("本题第 1 行引用了第 2 题");
    expect(moveConflict(questions, 2, 4)).toContain("第 4 题第 1 行引用了本题");
    expect(moveConflict(questions, 5, 2)).toContain("本材料引用了第 2 题");
    expect(moveConflict([visits, note], 0, 1)).toContain("材料 1");
    expect(moveConflict(questions, 4, 3)).toBeUndefined();
  });

  it("detaches only references to the selected row's special option, even if IDs repeat across rows", () => {
    const { questions, affected } = removeQuestion([material, visits, impressions, note], 1, "unsure", "park");
    expect(affected).toEqual([3, 4]);
    expect(questions[1].rows![0].special).toBeUndefined();
    expect(questions[1].rows![1]).toEqual(visits.rows![1]);
    expect(questions[2].when).toEqual(impressions.when);
    expect(questions[2].rows!.map(row => row.when)).toEqual([undefined, otherUnsure, park]);
    expect(questions[3].when).toBeUndefined();
    expect(visits.rows![0].special?.id).toBe("unsure");
    expect(impressions.rows![0].when?.op).toBe("all");
  });

  it("clears complete groups touched by a shared column on either row and counts each block once", () => {
    const { questions, affected } = removeQuestion([visits, impressions, note], 0, "often");
    expect(affected).toEqual([2]);
    expect(questions[0].options!.map(option => option.id)).toEqual(["never", "once"]);
    expect(questions[1].when).toBeUndefined();
    expect(questions[1].rows!.map(row => row.when)).toEqual([undefined, otherUnsure, undefined]);
    expect(questions[2]).toEqual(note);
  });

  it("distinguishes row, whole block and similarly prefixed sources", () => {
    const nearby = { ...visits, id: "visits_more" };
    const unrelated = { ...reason, when: { ...park, question: "visits_more.park" } };
    const draft = [nearby, visits, impressions, unrelated, note];
    const row = removeQuestion(draft, 1, undefined, "park");
    expect(row.affected).toEqual([3, 5]);
    expect(row.questions[1].rows).toEqual([visits.rows![1]]);
    expect(row.questions[2].when).toBeUndefined();
    expect(row.questions[2].rows!.map(item => item.when)).toEqual([undefined, otherUnsure, undefined]);
    const block = removeQuestion(draft, 1);
    expect(block.affected).toEqual([3, 5]);
    expect(block.questions[1].when).toBeUndefined();
    expect(block.questions[1].rows!.every(item => !item.when)).toBe(true);
    expect(block.questions[2]).toEqual(unrelated);
  });

  it.each(["multiple", "matrix_multiple"] as const)("limits %s selections to surviving choices and clears in references", type => {
    const grid = type === "matrix_multiple";
    const source = { ...visits, type, maxSelections: 3, rows: grid ? [{ id: "park", title: "公园" }] : undefined };
    const target = { ...reason, when: { ...park, question: grid ? "visits.park" : "visits" } };
    expect(hasConditionSource([source, target], 1)).toBe(true);
    const result = removeQuestion([source, target], 0, "once");
    expect(result.questions[0].maxSelections).toBe(2);
    expect(result.affected).toEqual([2]);
    expect(result.questions[1].when).toBeUndefined();
    expect(removeQuestion([{ ...source, maxSelections: 1 }, target], 0, "never").questions[0].maxSelections).toBe(1);
  });
});
