import { expect, it } from "vitest";
import type { SurveyQuestion, SurveyResults } from "./api";
import { summarizeEdition, summaryCsv } from "./resultSummary";

const batch = { id: "unshared-source", revision: 4 };
const rating: SurveyQuestion = { id: "rating", type: "rating", title: "这次体验如何？", required: false };
const choices = [{ id: "a", title: "甲" }, { id: "b", title: "乙" }, { id: "c", title: "丙" }];
function summarize(question: SurveyQuestion, questions: SurveyResults["questions"], total: number) {
  return summarizeEdition({ total, questions, asOf: "2026-12-29T09:10:22Z", definition: {
    format: "noel-survey/2", title: "活动反馈", pages: [{ title: "回访", questions: [question] }],
  } }, "zh");
}

it("uses weighted middle observations and sample dispersion, not a mean of bins or a population deviation", () => {
  const stats = (distribution: number[]) => {
    const answered = distribution.reduce((a, b) => a + b, 0);
    return summarize(rating, [{ id: "rating", eligible: answered + 1, answered, distribution }], answered + 2).groups[0].fields[0].stats;
  };
  // 1, 1, 4, 5: the two middle values fall on different sides of two empty bins.
  expect(stats([2, 0, 0, 1, 1])).toEqual({ mean: 2.75, median: 2.5, deviation: Math.sqrt(12.75 / 3) });
  expect(stats([0, 0, 9_999_999, 0, 0])).toEqual({ mean: 3, median: 3, deviation: 0 });
  expect(stats([0, 0, 1, 0, 0])).toEqual({ mean: 3, median: 3, deviation: undefined });
  expect(stats([0, 0, 0, 0, 0])).toEqual({ mean: undefined, median: undefined, deviation: undefined });
});

it("keeps skipped and blank rows distinct and excludes explicit unscored answers only from scoring", () => {
  const special = { id: "unknown", title: "无法判断" };
  const result = summarize({ ...rating, id: "guide", type: "scale", options: choices, rows: [
    { id: "first", title: "路线", special }, { id: "second", title: "天气", special }, { id: "third", title: "夜间" },
  ] }, [
    { id: "guide.first", eligible: 4, answered: 3, optionCounts: { a: 1, b: 1, c: 0, unknown: 1 } },
    { id: "guide.second", eligible: 1, answered: 1, optionCounts: { a: 0, b: 0, c: 0, unknown: 1 } },
    { id: "guide.third", eligible: 0, answered: 0, optionCounts: { a: 0, b: 0, c: 0 } },
  ], 5);
  const [first, second, third] = result.groups[0].fields;
  expect(first).toMatchObject({ base: 2, answered: 3, blank: 1, skipped: 1, stats: { mean: 1.5, median: 1.5 } });
  expect(second.base).toBe(0);
  expect(second.stats?.mean).toBeUndefined();
  expect(third.skipped).toBe(5);
  const [header, ...lines] = summaryCsv(batch, result).map(row => row.trim().split(","));
  const lookup = (field: string, kind: string, title: string) => lines.find(c => c[0] === kind && c.includes(field))![header.indexOf(title)];
  expect(lookup("guide.first", "选项", "占比")).toBe("50%");
  expect(lookup("guide.first", "选项", "已答")).toBe("");
  expect(lookup("guide.second", "作答项", "作答率")).toBe("100%");
  expect(lookup("guide.second", "选项", "占比")).toBe("");
  expect(lookup("guide.third", "作答项", "作答率")).toBe("");
  expect(lookup("guide.first", "特殊选项", "分值")).toBe("");
  for (const row of lines) expect(row).toHaveLength(header.length);
});

it("counts respondents, not checkmarks, and keeps spreadsheet-like labels in a single text cell", () => {
  const result = summarize({ ...rating, type: "multiple", title: '路线, "周五"\n备注', options: [
    { id: "a", title: " =1+2" }, { id: "b", title: "＠选项" },
  ] }, [{ id: "rating", eligible: 3, answered: 2, optionCounts: { a: 2, b: 1 } }], 5);
  const csv = summaryCsv(batch, result).join("");
  expect(csv).toContain('"路线, ""周五""\n备注"');
  expect(csv).toContain('"\t =1+2",,2,2,100%');
  expect(csv).toContain('"\t＠选项",,1,2,50%');
  expect(csv).not.toContain(batch.id);
});
