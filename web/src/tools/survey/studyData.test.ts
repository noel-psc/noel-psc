import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyRecord } from "./api";
import { studyExample } from "./studyExample";
import { studyFile } from "./studyData";

const batch = { id: "not-an-invitation", revision: 7, purpose: "pilot" as const, createdAt: "2026-01-01T17:05:00Z" };
const zh: SurveyRecord = {
  id: "local_record", language: "zh", client: "wechat", variant: "A", quote: "unset", durationMs: 54321, assignedMs: 2587, shownMs: 2600,
  scores: { stop: 0, fare: 1, shelter: 0 }, score: 1,
  fields: {
    travel: { status: "answered", value: "rail" },
    ferry: { status: "answered", value: "uncertain", code: 96 },
    sign: { status: "skipped", code: 98 },
    "clarity.familiar": { status: "answered", code: 97, value: "unknown" },
    expectation: { status: "answered" }, suggestion: { status: "blank", code: 99 },
  },
};
const en: SurveyRecord = { ...zh, id: "second_record", language: "en", client: "web", variant: "B", quote: "allow",
  fields: { map_use: { status: "answered", value: "map" }, ferry: { status: "answered", value: "yes" } } };

it("keeps equivalent variables together, different ones separate, and zero scores distinct from absence", () => {
  const file = studyFile(batch, studyExample, "csv");
  file.append([zh]);
  file.append([en]);
  const [header, first, second] = file.finish().join("").trim().split("\r\n").map(line => line.split(","));
  const at = (row: string[], name: string) => row[header.indexOf(name)];
  expect(at(first, "client")).toBe("wechat");
  expect(at(second, "client")).toBe("web");
  expect(at(first, "value.travel")).toBe("rail");
  expect(at(second, "value.travel")).toBe("");
  expect(at(first, "value.map_use")).toBe("");
  expect(at(second, "value.map_use")).toBe("map");
  expect(at(first, "value.ferry")).toBe("uncertain");
  expect(at(second, "value.ferry")).toBe("yes");
  expect(at(first, "status.expectation")).toBe("answered");
  expect(at(first, "score.stop")).toBe("0");
  expect(at(first, "score.fare")).toBe("1");
  expect(at(first, "code.ferry")).toBe("96");
  expect(at(first, "code.clarity.familiar")).toBe("97");
  expect(at(first, "code.sign")).toBe("98");
  expect(at(first, "code.suggestion")).toBe("99");
});

it("preserves each edition's final question and option order without confusing an empty page with a missing one", () => {
  const definition: SurveyDefinition = { format: "noel-survey/3", title: "路线", pages: [
    { title: "出发", questions: [{ id: "ferry", type: "single", title: "如何到达", required: true, shuffleOptions: ["bus", "walk"], options: [
      { id: "bus", title: "巴士" }, { id: "walk", title: "步行" }, { id: "unsure", title: "不确定", code: 96 },
    ] }] },
    { title: "步行", questions: [{ id: "constructor", type: "single", title: "鞋子", required: false,
      when: { question: "ferry", op: "eq", value: "walk" }, shuffleOptions: ["boots", "trainers"],
      options: [{ id: "boots", title: "靴子" }, { id: "trainers", title: "运动鞋" }] }] },
  ], english: { title: "Trip", pages: [{ title: "Start", questions: [
    { id: "arrival", title: "When?", type: "short", required: false },
  ] }] } };
  const first: SurveyRecord = { ...zh, fields: { ferry: { status: "answered", value: "bus" }, constructor: { status: "skipped", code: 98 } as const },
    order: { pages: [["ferry"], []], options: { ferry: ["walk", "bus", "unsure"] } }, scores: {}, score: 0 };
  const second: SurveyRecord = { ...en, fields: { arrival: { status: "blank", code: 99 } }, scores: {}, score: 0 };
  const file = studyFile(batch, definition, "csv");
  file.append([first]);
  file.append([second]);
  const [headers, ordered, fixed] = file.finish().join("").trim().split("\r\n").map(line => line.split(","));
  expect(headers.slice(-4)).toEqual(["order.page.1", "order.page.2", "order.options.ferry", "order.options.constructor"]);
  expect(ordered.slice(-4)).toEqual(["ferry", "[]", "walk|bus|unsure", ""]);
  expect(fixed.slice(-4)).toEqual(["", "", "", ""]);
  const json = studyFile(batch, definition, "json");
  json.append([first, second]);
  expect(JSON.parse(json.finish().join("")).records).toEqual([first, second]);
  const quotes = studyFile(batch, definition, "quotes");
  quotes.append([first, second]);
  expect(quotes.finish().join("")).not.toContain("order");
});

it("exports unrounded per-record scores without conflating absent, unscored and zero across editions", () => {
  const definition: SurveyDefinition = { format: "noel-survey/3", title: "航程", pages: [{ title: "沿途", questions: [
    { id: "constructor", type: "rating", title: "费力", required: false, reverse: true },
    { id: "scenery", type: "rating", title: "风景", required: false },
  ] }], dimensions: [{ id: "constructor", title: "体验", method: "mean", items: [{ field: "constructor", weight: 2 }, { field: "scenery" }] }],
  english: { title: "Trip", pages: [{ title: "Wait", questions: [{ id: "time", title: "Delay", type: "rating", required: false, reverse: true }] }] } };
  const first: SurveyRecord = { ...zh, score: 0, scores: {}, fields: { constructor: { status: "answered", value: "2", rawScore: 2, itemScore: 4 } as const,
    scenery: { status: "answered", value: "5", rawScore: 5, itemScore: 5 } },
    dimensions: { constructor: { valid: 2, weight: 3, weightedSum: 13, score: 13 / 3 } } };
  const blank: SurveyRecord = { ...first, id: "blank", fields: { constructor: { status: "blank", code: 99 } as const, scenery: { status: "blank", code: 99 } },
    dimensions: { constructor: { valid: 0, weight: 0, weightedSum: 0 } } };
  const second: SurveyRecord = { ...en, fields: { time: { status: "answered", value: "4", rawScore: 4, itemScore: 2 } } };
  const csv = studyFile(batch, definition, "csv");
  csv.append([first, blank]);
  csv.append([second]);
  const [header, ...rows] = csv.finish().join("").trim().split("\r\n").map(line => line.split(","));
  const data = rows.map(row => Object.fromEntries(header.map((key, i) => [key, row[i]])));
  expect(data[0]).toMatchObject({ score: "0", "value.constructor": "2", "rawScore.constructor": "2", "itemScore.constructor": "4",
    "dimension.constructor.valid": "2", "dimension.constructor.weight": "3", "dimension.constructor.weightedSum": "13",
    "dimension.constructor.score": String(13 / 3), "itemScore.time": "" });
  expect(data[1]).toMatchObject({ "itemScore.constructor": "", "code.constructor": "99", "dimension.constructor.valid": "0",
    "dimension.constructor.weightedSum": "0", "dimension.constructor.score": "" });
  expect(data[2]).toMatchObject({ "itemScore.constructor": "", "code.constructor": "", "dimension.constructor.valid": "", "itemScore.time": "2" });
  const quotes = studyFile(batch, definition, "quotes");
  quotes.append([first, blank, second]);
  expect(quotes.finish().join("")).not.toMatch(/dimensions|itemScore|constructor|weightedSum/);
});

it("keeps quoted prose out of spreadsheet cells even when a joined record contains it", () => {
  const file = studyFile(batch, studyExample, "csv");
  file.append([{ ...en, fields: { suggestion: { status: "answered", value: "=1+1,\nsecond line" } } }]);
  const text = file.finish().join("");
  expect(text).not.toContain("=1+1");
  expect(text.trim().split("\r\n")).toHaveLength(2);
});

it("exports only opted-in texts in the quotation file, without study metadata or other answers", () => {
  const file = studyFile(batch, studyExample, "quotes");
  file.append([zh]);
  file.append([{ ...en, fields: { ...en.fields, suggestion: { status: "answered", value: "Add the cost, please.\nThanks!" } } }]);
  const out = JSON.parse(file.finish().join(""));
  expect(out.quotes).toEqual([{ id: en.id, language: "en", question: "suggestion", text: "Add the cost, please.\nThanks!" }]);
  expect(out).not.toHaveProperty("definition");
  expect(out).not.toHaveProperty("records");
});

it("packages the frozen definition and a stable batch reference, without copying an invitation", () => {
  const file = studyFile(batch, studyExample, "json");
  file.append([zh]);
  file.append([en]);
  const text = file.finish().join("");
  expect(text).not.toContain(batch.id);
  expect(JSON.parse(text)).toMatchObject({ format: "noel-survey-analysis/1", revision: 7, purpose: "pilot", definition: studyExample, records: [zh, en] });
});
