import { expect, it } from "vitest";
import type { SurveyRecord } from "./api";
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
