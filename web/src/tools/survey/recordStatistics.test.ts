import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyLanguage, SurveyRecord } from "./api";
import { recordStatistics } from "./recordStatistics";

const asOf = "2026-04-05T02:10:15.957438Z";
const options = [{ id: "constructor", title: "公园" }, { id: "lake", title: "湖边" }, { id: "hill", title: "山顶" }];
const items = [{ field: "constructor", weight: 2 }, { field: "trip.ease" }];
const definition: SurveyDefinition = {
  format: "noel-survey/3", title: "郊游", pages: [{ title: "路线", questions: [
    { id: "constructor", label: "Q1", type: "multiple", title: "去过哪里", required: false, options },
    { id: "trip", label: "Q1", type: "matrix_multiple", title: "想再去哪里", required: false, options, rows: [
      { id: "next", title: "下周" }, { id: "near", title: "从公园出发", when: { question: "constructor", op: "in", value: ["constructor"] } },
    ] },
    { id: "memo", type: "short", title: "备注", required: false },
  ] }],
  english: {
    title: "Trip", pages: [{ title: "Feedback", questions: [
      { id: "constructor", label: "Q1", type: "rating", title: "Fatigue", required: false, reverse: true },
      { id: "trip", type: "scale", title: "Route", required: false,
        options: ["e", "d", "c", "b", "a"].map(id => ({ id, title: id })),
        rows: [{ id: "ease", title: "Ease", special: { id: "constructor", title: "Unsure", code: 97 } }] },
    ] }],
    dimensions: [
      { id: "constructor", title: "Complete", method: "sum", items },
      { id: "average", title: "Average", method: "mean", minimum: 1, items },
    ],
  },
};

const blank = { status: "blank", code: 99 } as const;
function response(id: string, language: SurveyLanguage, fields: SurveyRecord["fields"], dimensions?: SurveyRecord["dimensions"]): SurveyRecord {
  return { id, language, fields, dimensions, client: "web", quote: "unset", scores: {}, score: 0 };
}

function complete(id: string, stars: string, ease: string, weightedSum: number) {
  const points = { valid: 2, weight: 3, weightedSum };
  return response(id, "en", { constructor: { status: "answered" as const, value: stars }, "trip.ease": { status: "answered", value: ease } }, {
    constructor: { ...points, score: weightedSum }, average: { ...points, score: weightedSum / 3 },
  });
}

it("counts respondents across pages by edition and field, including redacted text and independent matrix rows", () => {
  const stats = recordStatistics(definition, asOf);
  stats.append([complete("003", "2", "a", 13), response("002", "zh", {
    constructor: { status: "answered" as const, value: ["lake", "constructor"] }, memo: { status: "answered" },
    "trip.next": { status: "answered", value: ["hill", "lake"] }, "trip.near": blank,
  })]);
  stats.append([response("001", "zh", {
    constructor: { status: "answered" as const, value: ["lake"] }, memo: blank,
    "trip.next": blank, "trip.near": { status: "skipped", code: 98 },
  })]);
  const [zh, en] = stats.finish();
  expect(zh).toMatchObject({ language: "zh", asOf, total: 2, hasScoring: false });
  const [places, trip, memo] = zh.groups;
  expect(places.fields[0]).toMatchObject({ id: "constructor", answered: 2, base: 2,
    options: [{ id: "constructor", count: 1 }, { id: "lake", count: 2 }, { id: "hill", count: 0 }] });
  expect(trip.fields).toMatchObject([
    { id: "trip.next", base: 1, blank: 1, skipped: 0, options: [{ count: 0 }, { count: 1 }, { count: 1 }] },
    { id: "trip.near", eligible: 1, answered: 0, skipped: 1, blank: 1 },
  ]);
  expect(memo.fields[0]).toMatchObject({ answered: 1, blank: 1, options: [] });
  expect(en).toMatchObject({ language: "en", asOf, total: 1, title: "Trip" });
  expect(en.groups[0].fields[0].stats).toMatchObject({ mean: 2, itemMean: 4 });
  expect(en.dimensions[0].stats).toEqual({ scored: 1, missing: 0, mean: 13, median: 13 });
});

it("separates raw scores, reversed items, special choices and per-person dimension scores", () => {
  const stats = recordStatistics(definition, asOf);
  const partial = { valid: 1, weight: 2, weightedSum: 6 };
  const missing = { valid: 0, weight: 0, weightedSum: 0 };
  stats.append([complete("005", "2", "a", 13), complete("004", "5", "e", 3)]);
  stats.append([complete("003", "1", "e", 11), response("002", "en", {
    constructor: { status: "answered" as const, value: "3" }, "trip.ease": { status: "answered", value: "constructor", code: 97 },
  }, { constructor: partial, average: { ...partial, score: 3 } }),
  response("001", "en", { constructor: blank, "trip.ease": blank }, { constructor: missing, average: missing })]);
  const [, en] = stats.finish();
  const [rating, scale] = en.groups;
  expect(rating.fields[0].options.map(o => o.count)).toEqual([1, 1, 1, 0, 1]);
  expect(rating.fields[0].stats).toMatchObject({ direction: "反向", mean: 2.75, itemMean: 3.25, median: 2.5 });
  expect(scale.fields[0]).toMatchObject({ answered: 4, base: 3, blank: 1, special: { count: 1 },
    stats: { direction: "正向", mean: 7 / 3, itemMean: 7 / 3, median: 1 } });
  const [sum, average] = en.dimensions;
  expect(sum.stats).toEqual({ scored: 3, missing: 2, mean: 9, median: 11, deviation: Math.sqrt(28) });
  // Sorted means: 1, 3, 11/3, 13/3. Each respondent contributes once.
  expect(average.stats).toMatchObject({ scored: 4, missing: 1 });
  expect(average.stats?.mean).toBeCloseTo(3, 12);
  expect(average.stats?.median).toBeCloseTo(10 / 3, 12);
  expect(average.stats?.deviation).toBeCloseTo(Math.sqrt(56 / 27), 12);
});

it("keeps unobserved editions, choices and scoring rules without inventing means", () => {
  const [zh, en] = recordStatistics(definition, asOf).finish();
  expect(zh.groups[0].fields[0].options.map(o => o.count)).toEqual([0, 0, 0]);
  expect(en.groups[0].fields[0].stats).toEqual({ direction: "反向" });
  expect(en.groups[1].fields[0]).toMatchObject({ base: 0, special: { count: 0 } });
  expect(en.dimensions[0].stats).toEqual({ scored: 0, missing: 0 });
});
