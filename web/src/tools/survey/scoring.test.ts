import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyEdition, SurveyQuestion } from "./api";
import { answerPath } from "./core/answers";
import { previewEdition, previewRecord } from "./previewAnswers";
import { scoringConflict, scoringIssue } from "./scoring";
import { allQuestions } from "./surveyModel";
import { shuffleTrial } from "./trialOrder";

const levels = ["low", "fair", "mid", "good", "best"].map((id, i) => ({ id, title: String(i + 1) }));
const effort: SurveyQuestion = { id: "constructor", type: "rating", title: "费力程度", required: false, reverse: true };
const route: SurveyQuestion = { id: "route", type: "scale", title: "步道", required: false, options: levels, rows: [
  { id: "ease", title: "方向清楚" },
  { id: "noise", title: "噪声大", reverse: true, special: { id: "unknown", title: "没听到", code: 97 } },
  { id: "help", title: "不容易求助", reverse: true, when: { question: effort.id, op: "lte", value: 2 }, special: { id: "na", title: "没试过" } },
] };
const members = [{ field: effort.id, weight: 2 }, { field: "route.ease" }, { field: "route.noise" }];
const study: SurveyDefinition = { format: "noel-survey/3", title: "步道体验", dimensions: [
  { id: "constructor", title: "通行体验", method: "mean", minimum: 2, items: members },
  { id: "full", title: "完整合计", method: "sum", items: members },
], pages: [
  { title: "到达", questions: [effort] },
  { title: "沿途", questions: [
    { id: "guide", type: "material", title: "路标", required: false, body: "甲", alternative: "乙" },
    { id: "quiz", type: "single", title: "免费吗？", required: true, correct: "yes", shuffleOptions: ["yes", "no"],
      options: [{ id: "yes", title: "免费" }, { id: "no", title: "收费" }, { id: "unsure", title: "不确定", code: 96 }] },
    route,
  ] },
] };

it("scores overlapping dimensions independently after changing passage and shuffling choices, without reversing conditions", () => {
  const shuffled = previewEdition(study, "zh", "B", shuffleTrial(study, () => 0));
  expect(shuffled.pages[1].questions[0].body).toBe("乙");
  const answers = { constructor: "2", "route.ease": "best", "route.noise": "unknown", "route.help": "na", quiz: "unsure" };
  const path = answerPath(allQuestions(shuffled), answers);
  const record = previewRecord(shuffled, path, "zh", "B");
  expect(record.variant).toBe("B");
  expect(record.order?.options.quiz).toEqual(["no", "yes", "unsure"]);
  expect(record.fields).toEqual({
    constructor: { status: "answered", value: "2", rawScore: 2, itemScore: 4 },
    "route.ease": { status: "answered", value: "best", rawScore: 5, itemScore: 5 },
    "route.noise": { status: "answered", value: "unknown", code: 97 },
    "route.help": { status: "answered", value: "na" },
    quiz: { status: "answered", value: "unsure", code: 96 },
  });
  expect(record.dimensions).toEqual({ constructor: { valid: 2, weight: 3, weightedSum: 13, score: 13 / 3 },
    full: { valid: 2, weight: 3, weightedSum: 13 } });
  expect(record.scores).toEqual({ quiz: 0 });
  expect(record.score).toBe(0);
  expect(path.answers).toEqual(answers);
});

it("counts valid items rather than weight, discards a revoked branch and leaves absent scores absent", () => {
  const project = (values: Record<string, string>) => previewRecord(study, answerPath(allQuestions(study), values), "zh", "A");
  const complete = project({ constructor: "1", "route.ease": "mid", "route.noise": "best", "route.help": "fair", quiz: "yes" });
  expect(complete.dimensions).toEqual({ constructor: { valid: 3, weight: 4, weightedSum: 14, score: 3.5 },
    full: { valid: 3, weight: 4, weightedSum: 14, score: 14 } });
  expect(complete.fields["route.help"].itemScore).toBe(4);
  expect(complete.score).toBe(1);
  const changed = project({ constructor: "4", "route.help": "fair", quiz: "yes" });
  expect(changed.fields["route.help"]).toEqual({ status: "skipped", code: 98 });
  expect(changed.fields["route.noise"]).toEqual({ status: "blank", code: 99 });
  expect(changed.dimensions!["constructor"]).toEqual({ valid: 1, weight: 2, weightedSum: 4 });
  expect(project({ quiz: "yes" }).dimensions!.full).toEqual({ valid: 0, weight: 0, weightedSum: 0 });
});

it("keeps a standalone reverse row on its own seven-point scale and leaves unconfigured ratings alone", () => {
  const plain: SurveyQuestion = { type: "rating", id: "trip", title: "往返", required: false };
  const grid = { ...route, options: [...levels, { id: "more", title: "6" }, { id: "max", title: "7" }], rows: route.rows!.slice(0, 2) };
  const edition: SurveyEdition = { title: "Walk", pages: [{ title: "Trip", questions: [plain, grid] }] };
  const path = answerPath(allQuestions(edition), { trip: "5", "route.ease": "low", "route.noise": "fair" });
  const record = previewRecord(edition, path, "en", "A");
  expect(record.fields["route.noise"]).toEqual({ status: "answered", value: "fair", rawScore: 2, itemScore: 6 });
  expect(record.fields.trip).toEqual({ status: "answered", value: "5" });
  expect(record.fields["route.ease"]).not.toHaveProperty("rawScore");
  expect(record).not.toHaveProperty("dimensions");
});

it("blocks a dangling reference or mixed levels but permits resizing an entire single-scale dimension", () => {
  expect(scoringConflict(study, route.id, route.rows![2])).toBeUndefined();
  expect(scoringConflict(study, route.id, route.rows![0])).toContain("完整合计");
  expect(scoringConflict(study, route.id, "resize")).toContain("通行体验");
  const sameGrid = { ...study, dimensions: [{ ...study.dimensions![0], items: members.slice(1) }] };
  expect(scoringConflict(sameGrid, route.id, "resize")).toBeUndefined();
  const changed = { ...study, pages: [study.pages[0], { title: "短表", questions: [{ ...route, options: levels.slice(1) }] }] };
  expect(scoringIssue(changed)?.path).toBe("dimensions[0].items[1].field");
  expect(scoringIssue({ ...changed, dimensions: sameGrid.dimensions })).toBeUndefined();
});
