import { strFromU8, unzipSync } from "fflate";
import { expect, it } from "vitest";
import type { SurveyBatch, SurveyDefinition, SurveyRecord } from "./api";
import { analysisBundle } from "./analysisBundle";

const asOf = "2026-10-01T08:26:34.128Z";
const batch: SurveyBatch = {
  id: "not-a-public-invitation-91383", englishId: "en-private-link", revision: 8, closed: false,
  purpose: "live", createdAt: "2026-10-01T00:00:00Z", expiresAt: "2026-10-21T00:00:00Z", total: 961,
  title: "海岸", notice: "private-contact@example.org", individual: true,
};
const definition: SurveyDefinition = {
  format: "noel-survey/3", title: batch.title, pages: [{ title: "路线", questions: [
    { id: "spots", title: "站点", type: "multiple", required: false, label: "A", options: [
      { id: "east", title: "东岸" }, { id: "west", title: "西岸" }, { id: "no", title: "都没有", exclusive: true },
    ] },
    { id: "trip", title: "交通", type: "matrix_multiple", required: false, label: "A", rows: [
      { id: "bus", title: "公交" }, { id: "boat", title: "渡船" },
    ], options: [{ id: "a", title: "租用" }, { id: "b", title: "借用" }] },
    { id: "sound", type: "scale", title: "声音", required: false, rows: [{ id: "low", title: "噪声",
      reverse: true, special: { id: "na", title: "无法判断", code: 97 } }],
      options: [{ id: "z", title: "偏低" }, { id: "a", title: "偏高" }] },
    { id: "quiz", title: "目的地", type: "single", required: true, correct: "east",
      options: [{ id: "east", title: "东岸" }, { id: "west", title: "西岸" }] },
    { id: "constructor", title: "推荐", type: "short", required: false, quote: true },
  ] }], dimensions: [{ id: "feel", title: "听感", method: "mean", items: [{ field: "sound.low", weight: 3 }] }],
  english: { title: "Coast", pages: [{ title: "Start", questions: [
    { id: "spots", title: "Which shore?", type: "long", required: false },
    { id: "constructor", title: "Difficulty", type: "rating", required: false },
  ] }] },
};
const response: SurveyRecord = {
  id: "a01", language: "zh", client: "wechat", quote: "allow", durationMs: 17, score: 0, scores: { quiz: 0 },
  fields: {
    spots: { status: "answered", value: ["east", "west"] }, "trip.bus": { status: "answered", value: ["b", "a"] },
    "trip.boat": { status: "blank", code: 99 }, "sound.low": { status: "answered", value: "z", rawScore: 1, itemScore: 2 },
    quiz: { status: "answered", value: "west" }, constructor: { status: "answered" as const, value: "private-prose" },
  }, dimensions: { feel: { valid: 1, weight: 3, weightedSum: 6, score: 2 } },
};

// Fixtures read through this helper contain no delimiters in field text. Quoting
// of arbitrary titles and embedded newlines is checked against raw CSV below.
function rows(bytes: Uint8Array) {
  const [header, ...lines] = strFromU8(bytes).trim().split("\r\n");
  const fields = header.split(",");
  return lines.map(line => {
    const values = line.split(",");
    expect(values).toHaveLength(fields.length);
    return Object.fromEntries(fields.map((key, i) => [key, values[i].replace(/^"|"$/g, "")]));
  });
}

it("joins options, multiple indicators, scores and language-specific facts from the same exported rows", async () => {
  const bundle = analysisBundle(batch, definition, asOf);
  bundle.append([response]);
  bundle.append([{ ...response, id: "a02", fields: { ...response.fields, spots: { status: "skipped", code: 98 },
    "sound.low": { status: "answered", value: "na", code: 97 } }, dimensions: { feel: { valid: 0, weight: 0, weightedSum: 0 } } },
  { id: "a03", language: "en", client: "web", quote: "unset", fields: {
    spots: { status: "answered", value: "private-english" }, constructor: { status: "answered" as const, value: "3" },
  }, scores: {}, score: 0 }]);
  const blob = await bundle.finish();
  expect(blob.type).toBe("application/zip");
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const meta = JSON.parse(strFromU8(files["ai/manifest.json"]));
  expect(meta).toMatchObject({ revision: 8, batchSuffix: "91383", asOf, count: 3, languages: { zh: 2, en: 1 } });
  const raw = rows(files["ai/responses.csv"]);
  expect(raw.map(r => r.record)).toEqual(["a01", "a02", "a03"]);
  expect(raw[0]).toMatchObject({ "selected.spots.east": "1", "selected.spots.no": "0", "selected.trip.bus.a": "1", "selected.trip.boat.a": "", "status.trip.boat": "blank" });
  expect(raw[1]).toMatchObject({ "selected.spots.east": "", "code.spots": "98", "code.sound.low": "97" });
  expect(raw[2]).toMatchObject({ "selected.spots.east": "", "value.spots": "", "status.spots": "answered", "status.trip.boat": "" });
  const selections = rows(files["ai/answers.csv"]);
  expect(selections.filter(r => r.record === "a01" && r.field === "spots").map(r => r.option).sort()).toEqual(["east", "west"]);
  expect(selections.filter(r => r.record === "a02" && r.field === "trip.bus").map(r => r.option).sort()).toEqual(["a", "b"]);
  expect(selections.filter(r => r.record === "a03")).toMatchObject([{ field: "constructor", language: "en", option: "3" }]);
  expect(selections).toContainEqual(expect.objectContaining({ record: "a02", field: "sound.low", option: "na", option_text: "无法判断" }));
  const scores = rows(files["ai/scores.csv"]);
  expect(scores[0]).toMatchObject({ record: "a01", score: "0", "rawScore.sound.low": "1", "itemScore.sound.low": "2", "dimension.feel.score": "2" });
  expect(scores[1]).toMatchObject({ "rawScore.sound.low": "", "dimension.feel.valid": "0", "dimension.feel.score": "" });
  expect(scores[2].score).toBe("");
  const stats = rows(files["ai/summary.csv"]);
  expect(stats.find(r => r.field === "sound.low" && r.option === "z")).toMatchObject({ count: "1", base: "1", proportion: "1" });
  expect(stats.find(r => r.kind === "dimension")).toMatchObject({ mean: "2", scored: "1", missing: "1" });
  expect(rows(files["ai/variables.csv"])).toContainEqual(expect.objectContaining({language: "zh", field: "trip.bus", option: "b", option_text: "借用"}));
  const excel = unzipSync(files["答卷.xlsx"]);
  const workbook = strFromU8(excel["xl/sharedStrings.xml"]);
  expect(workbook).toContain(meta.exportedAt);
  for (const value of [asOf, "a01", "a02", "a03"]) expect(workbook).toContain(value);
  for (const [name, bytes] of Object.entries({ ...files, ...excel })) {
    if (name.endsWith(".xlsx")) continue;
    expect(strFromU8(bytes)).not.toMatch(/private-|public-invitation|en-private-link/);
  }
});

it("preserves the last and first multi-select records across separately compressed chunks", async () => {
  const options = Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, title: `展区${i} · ${"游览路线".repeat(16)}` }));
  const bundle = analysisBundle(batch, { format: "noel-survey/2", title: "展区", pages: [{ title: "", questions: [
    { id: "visits", title: "去过哪里？", type: "multiple", required: true, options },
  ] }] }, asOf);
  const value = options.map(o => o.id);
  for (const page of [1, 2]) bundle.append(Array.from({ length: 50 }, (_, i) => ({
    id: `r${page}_${i}`, language: "zh", client: "web", quote: "unset", scores: {}, score: 0,
    fields: { visits: { status: "answered", value } },
  })));
  const files = unzipSync(new Uint8Array(await (await bundle.finish()).arrayBuffer()));
  const answers = rows(files["ai/answers.csv"]);
  expect(answers).toHaveLength(1200);
  expect(answers[0]).toMatchObject({ record: "r1_0", option: "o0", option_text: options[0].title });
  expect(answers.at(-1)).toMatchObject({ record: "r2_49", option: "o11", option_text: options[11].title });
});

it("keeps the dictionary for a zero-response language and escapes formula prefixes without exposing private image IDs", async () => {
  const name = '=SUM(1,2)\n"第三行"';
  const doc: SurveyDefinition = { format: "noel-survey/3", title: "年间", pages: [{ title: "", questions: [
    { id: "pick", title: "题干", image: { id: "secret-private-image", alt: "照片" }, type: "single", required: true,
      options: [{ id: "one", title: name }, { id: "two", title: "第二个选项" }] },
  ] }] };
  const bundle = analysisBundle(batch, doc, asOf);
  bundle.append([]);
  const files = unzipSync(new Uint8Array(await (await bundle.finish()).arrayBuffer()));
  expect(files["ai/scores.csv"]).toBeUndefined();
  expect(rows(files["ai/responses.csv"])).toEqual([]);
  expect(rows(files["ai/answers.csv"])).toEqual([]);
  expect(strFromU8(files["ai/variables.csv"])).toContain('"\t=SUM(1,2)\n""第三行"""');
  expect(strFromU8(files["ai/questionnaire.json"])).not.toContain("secret-private-image");
  expect(JSON.parse(strFromU8(files["ai/questionnaire.json"])).pages[0].questions[0].image.alt).toBe("照片");
  expect(JSON.parse(strFromU8(files["ai/manifest.json"]))).toMatchObject({ count: 0, languages: { zh: 0 } });
  expect(strFromU8(files["README.md"])).toContain("answers.csv");
});
