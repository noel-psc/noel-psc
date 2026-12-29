import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyImage, SurveyMark, SurveyQuestion } from "./api";
import { insertionIssue, makeQuestion, pasteOptions, pasteRows, replaceEdition } from "./choiceEditing";
import { applyContent, contentFields, editBody, imageIssue, removeAlternative, retitle, styleSelection } from "./contentEditing";
import { textRuns } from "./core/content";
import { planReuse } from "./questionReuse";
import { checkSaveSize } from "./surveyFiles";
import { imageCount } from "./surveyModel";

const image: SurveyImage = { id: "a".repeat(24), alt: "站台的入口", caption: "上午" };
const other: SurveyImage = { id: "b".repeat(24), alt: "站台的出口" };
const marks: SurveyMark[] = [{ start: 0, end: 2, style: "bold" }];
const material: SurveyQuestion = { id: "platform", type: "material", required: false, title: "乘车须知",
  body: "入口\n请排队", alternative: "出口\n请慢行", bodyMarks: marks, image };
const matrix: SurveyQuestion = {
  id: "visits", type: "matrix", required: false, title: "看过哪些站牌？",
  options: [{ id: "yes", title: "见过" }, { id: "no", title: "没见过" }],
  rows: [{ id: "east", title: "东门", required: true, special: { id: "unknown", title: "记不清", code: 96 } }],
};

it("converts DOM selections to code points and replaces or clears only the selected part of an existing mark", () => {
  const text = "**𠮷甲乙**<b>";
  const original: SurveyMark[] = [{ start: 1, end: 6, style: "bold" }];
  const selected = styleSelection(text, original, 2, 5, "italic");
  if (typeof selected === "string") throw new Error(selected);
  expect(textRuns(text, selected)).toEqual([
    { text: "*" }, { text: "*", style: "bold" }, { text: "𠮷甲", style: "italic" },
    { text: "乙*", style: "bold" }, { text: "*<b>" },
  ]);
  expect(styleSelection(text, selected, 2, 5, "bold")).toEqual(original);
  expect(styleSelection(text, original, 2, 5)).toEqual([
    { start: 1, end: 2, style: "bold" }, { start: 4, end: 6, style: "bold" },
  ]);
  expect(styleSelection(text, original, 0, text.length)).toBeUndefined();
});

it("rejects a split producing too many marks but accepts joining adjacent ranges at the limit", () => {
  const text = "车站出口".repeat(48);
  const full: SurveyMark[] = Array.from({ length: 48 }, (_, i) => ({ start: i * 4, end: i * 4 + 3, style: "underline" }));
  expect(styleSelection(text, full, 1, 2)).toMatch(/48/);
  expect(styleSelection(text, full, 1, 2, "bold")).toMatch(/48/);
  expect(styleSelection(text, full, 3, 4, "underline")).toEqual([{ start: 0, end: 7, style: "underline" }, ...full.slice(2)]);
  expect(full[0]).toEqual({ start: 0, end: 3, style: "underline" });
});

it("keeps styles on their original phrases through repeated text edits and supplementary character replacements", () => {
  const item = { title: "出口出口", image, marks: [{ start: 2, end: 4, style: "italic" as const }] };
  expect(retitle(item, "出口", 0)).toEqual({ title: "出口", image, marks: [{ start: 0, end: 2, style: "italic" }] });
  expect(retitle(item, "出口", 2)).toEqual({ title: "出口", image });
  expect(retitle(item, "出口出站口", 4)).toEqual({ title: "出口出站口", image });
  expect(retitle(item, "𠮷出口出口", 2).marks).toEqual([{ start: 3, end: 5, style: "italic" }]);
  const marked: SurveyMark[] = [{ start: 0, end: 1, style: "bold" }, { start: 1, end: 2, style: "underline" }];
  expect(retitle({ title: "𠮷甲", marks: marked }, "𠮶甲", 2).marks).toEqual([marked[1]]);
  expect(retitle({ title: "𠮷甲", marks: marked }, "𡮷甲", 2).marks).toEqual([marked[1]]);
});

it("moves an intact suffix to the last pasted line without transferring images, row settings or replaced marks", () => {
  const first = { id: "road", title: "𠮷东门出口", marks: [
    { start: 0, end: 1, style: "underline" }, { start: 1, end: 3, style: "bold" }, { start: 3, end: 5, style: "italic" },
  ] as SurveyMark[], image };
  const original = [first, { id: "east", title: "", image: other }];
  const result = pasteOptions(original, 0, "新门\n南面", 2, 4);
  expect(result).toEqual({ options: [
    { id: "road", title: "𠮷新门", image, marks: [first.marks[0]] },
    { id: "east", title: "南面出口", image: other, marks: [{ start: 2, end: 4, style: "italic" }] },
  ], last: "east" });
  const row = { ...matrix.rows![0], title: "", image: other };
  expect(pasteRows([first, row], 0, "西门\n𠮷", 0, 4, 0)).toEqual({ rows: [
    { id: "road", title: "西门", image },
    { ...row, title: "𠮷出口", marks: [{ start: 1, end: 3, style: "italic" }] },
  ], last: row.id });
  expect(first.title).toBe("𠮷东门出口");
});

it("keeps the shared material title and both bodies independent, including an unillustrated second version", () => {
  const [title, body, alternative] = contentFields(material);
  expect(title.image).toBeUndefined();
  expect(alternative.image).toBeUndefined();
  expect(alternative.marks).toBeUndefined();
  const edited = applyContent(material, [{ ...title, marks }, { ...alternative, marks, image: other }]);
  expect(edited).toEqual({ ...material, marks, alternativeMarks: marks, alternativeImage: other });
  const translated = editBody(edited, "alternative", "𠮷出口\n请慢行", 2);
  expect(translated.alternativeMarks).toEqual([{ start: 1, end: 3, style: "bold" }]);
  expect(translated.bodyMarks).toEqual(marks);
  expect(editBody(translated, "body", "入站\n请排队", 2).bodyMarks).toBeUndefined();
  const onlyB = applyContent(edited, [{ ...body, marks: undefined, image: undefined }]);
  expect(onlyB.image).toBeUndefined();
  expect(onlyB.bodyMarks).toBeUndefined();
  expect(onlyB.alternativeImage).toEqual(other);
  expect(removeAlternative(edited)).toEqual({ id: material.id, type: "material", required: false, title: material.title,
    body: material.body, marks, bodyMarks: marks, image });
  expect(material.alternativeImage).toBeUndefined();
});

it("retains every row, column and special choice setting when applying several field edits to a copy", () => {
  const [, yes, , east, special] = contentFields(matrix);
  const edited = applyContent(makeQuestion(matrix), [
    { ...yes, marks, image: { ...other, alt: "  见过  ", caption: "  " } },
    { ...east, marks, image: { ...image, caption: "  上午  " } },
    { ...special, image: other },
  ]);
  expect(edited.options![0]).toEqual({ ...matrix.options![0], marks, image: { id: other.id, alt: "见过" } });
  expect(edited.rows![0]).toEqual({ ...matrix.rows![0], marks, image, special: { ...matrix.rows![0].special, image: other } });
  expect(matrix.options![0].image).toBeUndefined();
  expect(matrix.rows![0].special!.image).toBeUndefined();
  expect(imageIssue({ ...image, alt: "   " })).toMatch(/替代文字/);
  expect(imageIssue({ ...image, alt: "𠮷".repeat(160), caption: "𠮷".repeat(240) })).toBeUndefined();
  expect(imageIssue({ ...image, alt: "𠮷".repeat(161) })).toMatch(/160/);
  expect(imageIssue({ ...image, caption: "行\u2028尾" })).toMatch(/图注/);
  expect(imageIssue({ ...image, caption: "𠮷".repeat(241) })).toMatch(/240/);
});

it("upgrades either single-page format on the first annotation, even deep inside a matrix", () => {
  for (const format of ["noel-survey/1", "noel-survey/2"] as const) {
    const base: SurveyDefinition = { format, title: "站牌", pages: [{ title: "交通", questions: [] }] };
    for (const field of contentFields(matrix)) {
      for (const patch of [{ marks }, { image }]) {
        const annotated = applyContent(matrix, [{ ...field, ...patch }]);
        const result = replaceEdition(base, "zh", { title: base.title, pages: [{ title: "交通", questions: [annotated] }] });
        expect(result.format).toBe("noel-survey/3");
      }
    }
    const passage = { id: "memo", type: "material" as const, title: "导览", required: false, body: "注意", bodyMarks: marks };
    expect(replaceEdition(base, "zh", { title: base.title, pages: [{ title: "交通", questions: [passage] }] }).format).toBe("noel-survey/3");
  }
});

it("counts repeated image placements towards the same copy and group limits, without discarding annotations", () => {
  const crowded = { ...matrix, image, options: matrix.options!.map(o => ({ ...o, image })),
    rows: Array.from({ length: 18 }, (_, i) => ({ id: `row${i}`, title: `第 ${i + 1} 行`, image,
      special: { id: "other", title: "其他", image } })) };
  expect(imageCount([crowded])).toBe(39);
  const one: SurveyQuestion = { id: "tour", type: "short", title: "体验", required: true, marks, image };
  const two = { ...one, id: "feedback" };
  expect(insertionIssue(one, 1, 180, 39)).toBeUndefined();
  expect(insertionIssue(one, 2, 179, 40)).toMatch(/40/);
  const ok = planReuse([one, two], new Set([one.id]), [crowded], 0).copy!().questions;
  expect(ok[0]).toMatchObject({ marks, image });
  expect(imageCount([crowded, ...ok])).toBe(40);
  const overflow = planReuse([one, two], new Set([one.id, two.id]), [crowded], 0);
  expect(overflow.issue).toMatch(/40/);
  expect(overflow.copy).toBeUndefined();
});

it("checks the compact save envelope including the other language and revision before attaching a picture or copying a question", () => {
  const trip: SurveyQuestion = { id: "trip", type: "long", title: "路线", required: false };
  const passages = Array.from({ length: 22 }, (_, i): SurveyQuestion => ({
    id: `p${i}`, type: "material", title: `材料 ${i + 1}`, body: "站".repeat(8000), required: false,
  }));
  const draft: SurveyDefinition = { format: "noel-survey/3", title: "路线", pages: [{ title: "行程", questions: [...passages, trip] }],
    english: { title: "Trip", pages: [{ title: "Route", questions: [...passages.slice(0, 21), trip] }] } };
  const padding = Array.from({ length: 2 }, (_, i) => ({ ...passages[i], id: `pad${i}`, body: "" }));
  const questions = [...passages, ...padding, trip];
  const full = replaceEdition(draft, "zh", { title: draft.title, pages: [{ title: "行程", questions }] });
  let available = 1024 * 1024 - new Blob([JSON.stringify({ revision: 1234, definition: full })]).size;
  for (const q of padding) {
    q.body = "x".repeat(Math.min(available, 8000));
    available -= q.body.length;
  }
  expect(checkSaveSize(full, 1234)).toBe(0);
  const attached = applyContent(trip, [{ ...contentFields(trip)[0], image }]);
  for (const next of [questions.with(-1, attached), [...questions, makeQuestion(trip)]]) {
    const revised = replaceEdition(full, "zh", { title: full.title, pages: [{ title: "行程", questions: next }] });
    expect(() => checkSaveSize(revised, 1234)).toThrow(/1 MiB/);
  }
});
