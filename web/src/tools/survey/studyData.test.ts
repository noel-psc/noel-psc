import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyOriginals, SurveyRecord } from "./api";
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

const individual = { ...batch, individual: true as const, englishId: "second-invitation" };
const asOf = "2026-01-09T16:12:07.051Z";
const mixed: SurveyDefinition = { format: "noel-survey/3", title: "站点", pages: [{ title: "终点", questions: [
  { id: "stop", type: "single", title: "终点在哪里？", required: true, correct: "pine",
    options: [{ id: "pier", title: "码头" }, { id: "pine", title: "松岛" }] },
  { id: "notes", type: "short", title: "备注", required: false, quote: true },
] }], english: { title: "Stops", pages: [{ title: "Route", questions: [
  { id: "stop", type: "long", title: "Describe the last stop", required: false },
] }] } };
const wrong: SurveyRecord = { ...zh, scores: { stop: 0 }, score: 0, fields: {
  stop: { status: "answered", value: "pier" }, notes: { status: "answered", value: "joined short text" },
} };
const unscored: SurveyRecord = { ...en, score: 0, scores: {}, fields: { stop: { status: "answered", value: "joined long text" } } };

it("omits irrelevant columns for a single-page survey, including fixed material and a score of zero", () => {
  const definition: SurveyDefinition = { format: "noel-survey/2", title: "路线", pages: [{ title: "", questions: [
    { id: "intro", type: "material", title: "导览", body: "从这里出发", required: false },
    { id: "notes", type: "short", title: "备注", required: false },
  ] }] };
  const file = studyFile({ id: batch.id, revision: batch.revision, createdAt: batch.createdAt, individual: true }, definition, "csv");
  file.append([{ id: "one", client: "web", language: "zh", quote: "unset", fields: { notes: { status: "blank", code: 99 } }, scores: {}, score: 0 }]);
  const [header, row] = file.finish().join("").trim().split("\r\n");
  expect(header).toBe("record,revision,language,client,value.notes,status.notes,code.notes");
  expect(row).toBe("one,7,zh,web,,blank,99");
});

it("keeps a real zero and leaves objective and quotation cells empty for the other edition", () => {
  const file = studyFile(individual, mixed, "csv", { asOf, internal: true });
  file.append([wrong, unscored], { [unscored.id]: { stop: "separate text" } });
  const csv = file.finish().join("");
  expect(csv).not.toMatch(/joined|separate|variant|assigned_ms|shown_ms/);
  const [header, ...rows] = csv.trim().split("\r\n").map(line => line.split(","));
  const data = rows.map(row => Object.fromEntries(header.map((key, i) => [key, row[i]])));
  expect(data[0]).toMatchObject({ score: "0", "score.stop": "0", "value.stop": "pier", quote: "unset", duration_ms: "54321" });
  expect(data[1]).toMatchObject({ score: "", "score.stop": "", "value.stop": "", "status.stop": "answered", quote: "" });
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
  expect(header).not.toContain("score");
  expect(data[0]).toMatchObject({ "value.constructor": "2", "rawScore.constructor": "2", "itemScore.constructor": "4",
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
  const file = studyFile(individual, studyExample, "quotes", { asOf, internal: true });
  file.append([{ ...zh, quote: "deny", fields: { expectation: { status: "answered", value: "declined" } } }]);
  file.append([{ ...en, fields: {
    ...en.fields, expectation: { status: "blank", code: 99, value: "stale" },
    sign: { status: "answered", value: "not designated" }, suggestion: { status: "answered", value: "Add the cost, please.\nThanks!" },
  } }], { [en.id]: { suggestion: "internal copy", sign: "internal only" } });
  const out = JSON.parse(file.finish().join(""));
  expect(out.quotes).toEqual([{ id: en.id, language: "en", question: "suggestion", text: "Add the cost, please.\nThanks!" }]);
  expect(out).not.toHaveProperty("definition");
  expect(out).not.toHaveProperty("records");
});

it("redacts joined prose by edition unless both the batch and the export allow separate originals", () => {
  const originals: SurveyOriginals = { [wrong.id]: { notes: "private notes" }, [unscored.id]: { stop: "private stop" } };
  for (const file of [studyFile(individual, mixed, "json"), studyFile(individual, mixed, "json", { asOf, internal: false }),
    studyFile(batch, mixed, "json", { asOf, internal: true })]) {
    file.append([wrong, unscored], originals);
    const text = file.finish().join("");
    expect(text).not.toMatch(/joined|private|invitation/);
    const out = JSON.parse(text);
    expect(out.format).toBe("noel-survey-analysis/1");
    expect(out.records[0].fields).toEqual({ stop: { status: "answered", value: "pier" }, notes: { status: "answered" } });
    expect(out.records[1].fields).toEqual({ stop: { status: "answered" } });
  }
  expect(wrong.fields.notes.value).toBe("joined short text");
  expect(unscored.fields.stop.value).toBe("joined long text");
});

it("archives only separately read answered text by record, language and page, independently of quotation permission", () => {
  const file = studyFile(individual, mixed, "json", { asOf, internal: true });
  const first = { ...wrong, quote: "deny" as const, receipt: "excluded receipt", token: "excluded token" };
  file.append([first], { [first.id]: { stop: "excluded choice", notes: "  keep spacing\n" }, extra: { notes: "excluded row" } });
  file.append([unscored], { [unscored.id]: { stop: "unquoted answer", notes: "excluded edition" } });
  file.append([{ ...wrong, id: "missing" }]);
  const text = file.finish().join("");
  expect(text).not.toMatch(/joined|excluded|invitation/);
  const out = JSON.parse(text);
  expect(out).toMatchObject({ format: "noel-survey-archive/1", asOf, definition: mixed });
  expect(out.scope).toContain("内部");
  expect(out.scope).toContain("摘引");
  expect(out.records[0].fields).toEqual({ stop: { status: "answered", value: "pier" }, notes: { status: "answered", value: "  keep spacing\n" } });
  expect(out.records[1].fields).toEqual({ stop: { status: "answered", value: "unquoted answer" } });
  expect(out.records[2].fields.notes).toEqual({ status: "answered" });
  expect(first.fields.notes.value).toBe("joined short text");
});

it("never restores blank or skipped text from a stale originals map", () => {
  const file = studyFile(individual, studyExample, "json", { asOf, internal: true });
  file.append([zh], { [zh.id]: { suggestion: "blank", sign: "skipped", expectation: " \n " } });
  expect(JSON.parse(file.finish().join("")).records).toEqual([zh]);
});

it("packages the frozen definition and a stable batch reference, without copying an invitation", () => {
  const file = studyFile(batch, studyExample, "json");
  file.append([zh]);
  file.append([en]);
  const text = file.finish().join("");
  expect(text).not.toContain(batch.id);
  expect(JSON.parse(text)).toMatchObject({ format: "noel-survey-analysis/1", revision: 7, purpose: "pilot", definition: studyExample, records: [zh, en] });
});
