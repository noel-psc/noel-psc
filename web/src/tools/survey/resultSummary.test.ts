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

function researchResults(): SurveyResults {
  const options = [...choices, { id: "d", title: "D" }, { id: "e", title: "E" }];
  const special = { id: "unknown", title: "Not sure" };
  return {
    total: 3, asOf: "2026-12-29T09:10:22Z",
    definition: {
      format: "noel-survey/3", title: "中文卷", pages: [{ title: "首页", questions: [rating, { ...rating, id: "other" }] }],
      dimensions: [{ id: "constructor", title: "中文维度", method: "sum", items: [{ field: "rating" }, { field: "other" }] }],
      english: {
        title: "English", pages: [{ title: "Feedback", questions: [
          { ...rating, id: "constructor", label: "@R", title: "Experience", reverse: true },
          { id: "scale", type: "scale", title: "Directions", required: false, options, rows: [
            { id: "time", title: "Time", reverse: true, special },
            { id: "ease", title: "Ease", special },
            { id: "cost", title: "Cost", reverse: true, special },
          ] },
          { id: "quiz", type: "single", title: "Quiz", required: true, options: choices, correct: "a" },
        ] }],
        dimensions: [
          { id: "constructor", title: "=SUM(A1)", method: "mean", minimum: 1, items: [{ field: "constructor", weight: 2 }, { field: "scale.time" }] },
          { id: "full", title: "Complete", method: "sum", items: [{ field: "constructor" }, { field: "scale.ease", weight: 3 }] },
          { id: "cost", title: "Costs", method: "mean", items: [{ field: "constructor" }, { field: "scale.cost" }] },
        ],
      },
    },
    questions: [
      { id: "constructor", eligible: 3, answered: 2, distribution: [0, 2, 0, 0, 0] },
      { id: "scale.time", eligible: 3, answered: 3, optionCounts: { a: 1, b: 0, c: 0, d: 1, e: 0, unknown: 1 } },
      { id: "scale.ease", eligible: 3, answered: 2, optionCounts: { a: 0, b: 1, c: 0, d: 0, e: 0, unknown: 1 } },
      { id: "scale.cost", eligible: 1, answered: 1, optionCounts: { a: 0, b: 0, c: 0, d: 0, e: 0, unknown: 1 } },
      { id: "quiz", eligible: 3, answered: 3, optionCounts: { a: 1, b: 2, c: 0 } },
    ],
    study: {
      started: 3, variants: [], clientCounts: { web: 3, wechat: 0, unknown: 0 }, quoteCounts: { allow: 0, deny: 0, unset: 3 },
      correctCounts: { quiz: 1 }, scoreTotal: 1,
      dimensions: {
        // Respondents score 13/3, 4 and 2. The weighted mean of item means would be 23/6.
        constructor: { scored: 3, missing: 0, mean: 31 / 9, median: 4, deviation: Math.sqrt(43 / 27) },
        full: { scored: 1, missing: 2, mean: 10, median: 10 },
        cost: { scored: 0, missing: 3 },
      },
    },
  };
}

it("keeps raw frequencies, numeric bases and item means independent of weighting and objective scores", () => {
  const result = summarizeEdition(researchResults(), "en");
  const [rating, scale, quiz] = result.groups;
  expect(rating.fields[0].stats).toMatchObject({ mean: 2, median: 2, deviation: 0, direction: "反向", itemMean: 4 });
  const [time, ease, cost] = scale.fields;
  expect(time).toMatchObject({ answered: 3, base: 2, stats: { mean: 2.5, median: 2.5, direction: "反向", itemMean: 3.5 } });
  expect(time.options.map(o => [o.score, o.count])).toEqual([[1, 1], [2, 0], [3, 0], [4, 1], [5, 0]]);
  expect(ease.stats).toMatchObject({ direction: "正向", mean: 2, itemMean: 2 });
  expect(cost.stats?.itemMean).toBeUndefined();
  expect(quiz.fields[0].stats).toBeUndefined();
  expect(result.dimensions[0]).toMatchObject({ title: "=SUM(A1)", stats: { scored: 3, mean: 31 / 9, median: 4 } });
});

it("exports this edition's frozen rules and respondent summaries, leaving undefined measures empty", () => {
  const value = researchResults();
  const csv = summaryCsv(batch, summarizeEdition(value, "en"));
  expect(csv.join("")).not.toContain("中文");
  const [headers, ...lines] = csv.map(line => line.trim().split(","));
  const rows = lines.map(values => {
    expect(values).toHaveLength(headers.length);
    return Object.fromEntries(headers.map((key, i) => [key, values[i]]));
  });
  const dims = rows.filter(row => row.行类型 === "维度");
  expect(dims).toMatchObject([
    { 语言: "en", 维度标识: "constructor", 维度名称: '"\t=SUM(A1)"', 计分方法: "加权均分", 题项数: "2", 最低有效项数: "1",
      已回收: "3", 已出分份数: "3", 未出分份数: "0", 维度均分: "3.44", 维度中位数: "4.00", 维度样本标准差: "1.26" },
    { 维度标识: "full", 计分方法: "加权总分", 最低有效项数: "2", 已出分份数: "1", 未出分份数: "2", 维度均分: "10.00", 维度中位数: "10.00", 维度样本标准差: "" },
    { 维度标识: "cost", 最低有效项数: "2", 已出分份数: "0", 未出分份数: "3", 维度均分: "", 维度中位数: "", 维度样本标准差: "" },
  ]);
  expect(rows.filter(row => row.行类型 === "维度成员" && row.作答项标识 === "constructor")).toMatchObject([
    { 维度标识: "constructor", 维度名称: '"\t=SUM(A1)"', 计分方向: "反向", 题号: '"\t@R"', 权重: "2", 已出分份数: "" },
    { 维度标识: "full", 权重: "1" }, { 维度标识: "cost", 权重: "1" },
  ]);
  expect(rows.find(row => row.行类型 === "作答项" && row.作答项标识 === "scale.time")).toMatchObject({
    有效评分: "2", 原分均值: "2.50", 原分中位数: "2.50", 原分样本标准差: "2.12", 计分方向: "反向", 题项分均值: "3.50",
  });
  expect(rows.find(row => row.行类型 === "选项" && row.作答项标识 === "scale.time")).toMatchObject({ 原分: "1", 占比: "50%", 题项分均值: "" });
  expect(rows.find(row => row.行类型 === "作答项" && row.作答项标识 === "scale.cost")).toMatchObject({ 有效评分: "0", 计分方向: "反向", 原分均值: "", 题项分均值: "" });
  value.definition.english!.pages[0].questions[2].correct = "b";
  value.study!.correctCounts.quiz = value.study!.scoreTotal = 2;
  expect(summaryCsv(batch, summarizeEdition(value, "en"))).toEqual(csv);
});

it("reports standalone reversal with no responses and keeps the original CSV columns for an edition without rules", () => {
  const value: SurveyResults = {
    total: 0, asOf: "2026-12-29T09:10:22Z", questions: [{ id: rating.id, eligible: 0, answered: 0, distribution: [0, 0, 0, 0, 0] }],
    definition: { format: "noel-survey/3", title: "中文", pages: [{ title: "首页", questions: [{ ...rating, reverse: true }] }],
      english: { title: "English", pages: [{ title: "Feedback", questions: [rating] }] } },
  };
  const [header, row] = summaryCsv(batch, summarizeEdition(value, "zh")).map(line => line.trim().split(","));
  expect(header).not.toContain("维度标识");
  expect(row[header.indexOf("计分方向")]).toBe("反向");
  expect(row[header.indexOf("题项分均值")]).toBe("");
  const [legacy] = summaryCsv(batch, summarizeEdition(value, "en"));
  expect(legacy).toMatch(/有效评分,均分,中位数,样本标准差,选项标识,选项文字,分值,选择人数,占比分母,占比\r\n$/);
});
