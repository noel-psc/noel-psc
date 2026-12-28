import { describe, expect, it } from "vitest";
import type { SurveyQuestion } from "./api";
import { moveQuestion, removeQuestion } from "./questionOrder";

const rating: SurveyQuestion = { id: "constructor", title: "整体体验", type: "rating", required: true };
const other: SurveyQuestion = { ...rating, id: "other", title: "场地" };
const followUp: SurveyQuestion = {
  ...rating, id: "service", title: "服务", when: { question: rating.id, op: "lte", value: 2 },
};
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
    expect(followUp.when?.question).toBe("constructor");
    expect(reason.when?.question).toBe("service");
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
    expect(draft[2].when?.question).toBe("constructor");
    expect(draft[4].when?.question).toBe("constructor");
  });
});
