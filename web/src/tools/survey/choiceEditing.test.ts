import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyQuestion, SurveyRow } from "./api";
import { insertionIssue, makeQuestion, pasteOptions, pasteRows, replaceEdition, rowIssue } from "./choiceEditing";
import { answerKey } from "./core/fields";
import { answerFieldCount, blockPosition } from "./surveyModel";

const options = [
  { id: "entry", title: "线上场" },
  { id: "venue", title: "" },
  { id: "other", title: "暂不参加" },
];

it("pastes into the active selection and reuses a blank referenced option without overwriting its neighbor", () => {
  const result = pasteOptions(options, 0, "晨跑\r\n\r\n徒步\r\n攀岩\n", 0, 2);
  expect(result).toEqual({
    options: [
      { id: "entry", title: "晨跑" }, { id: "venue", title: "徒步" },
      { id: expect.any(String), title: "攀岩场" }, options[2],
    ],
    last: expect.any(String),
  });
  if (result && typeof result !== "string") expect(result.options[2].id).toBe(result.last);
});

it("refuses an oversized paste as a whole and counts supplementary characters once", () => {
  const text = "𠮷".repeat(240);
  expect(pasteOptions(options, 0, `${text}\n甲`, 0, 3)).toMatchObject({ options: [{title:text}, {title:"甲"}, options[2]] });
  expect(pasteOptions(options, 0, `${text}一\n甲`, 0, 3)).toMatch(/240 字/);
  expect(pasteOptions(options, 0, "项\n".repeat(30), 0, 3)).toMatch(/30 个选项/);
  expect(options.map(option => option.title)).toEqual(["线上场", "", "暂不参加"]);
});

const rating: SurveyQuestion = { id: "hall", title: "展馆评分", type: "rating", required: true };
const followUp: SurveyQuestion = {
  id: "visit", title: "想参加哪一场？", type: "single", required: false,
  options: [options[0], { ...options[1], when: { question: rating.id, op: "lte", value: 3 } }, options[2]],
};

it("keeps a copied choice condition on its blank slot through a multi-line paste without changing the source", () => {
  const original = { ...followUp, label: "E.5(b)" };
  const copy = makeQuestion(original);
  const result = pasteOptions(copy.options!, 0, "导览\n讲座\n展映", 0, 3);
  if (!result || typeof result === "string") throw new Error(result);
  expect(result.options).toEqual([
    { id: "entry", title: "导览" }, { id: "venue", title: "讲座", when: { question: "hall", op: "lte", value: 3 } },
    { id: expect.any(String), title: "展映" }, options[2],
  ]);
  expect(original.options![1].title).toBe("");
  expect(answerKey(copy)).not.toBe(answerKey(original));
  const questions = [rating, original, makeQuestion("material"), copy, makeQuestion("short")];
  expect(blockPosition(questions, 1)).toEqual({ label: "E.5(b)", number: 2 });
  expect(blockPosition(questions, 3)).toEqual({ label: "E.5(b)", number: 3 });
  expect(blockPosition(questions, 4).label).toBe("第 4 题");
});

it.each(["noel-survey/1", "noel-survey/2"] as const)("upgrades %s for a source label or a conditional option independently", format => {
  const page = { title: "展览", questions: [rating] };
  const draft: SurveyDefinition = { format, title: "意向", pages: [page] };
  const revise = (question: SurveyQuestion) => replaceEdition(draft, "zh", {
    title: draft.title, pages: [{ ...page, questions: [rating, question] }],
  });
  const plain = { ...followUp, options: [{ ...options[0], title: "讲".repeat(240) }, options[2]], title: "展".repeat(600) };
  expect(revise(plain).format).toBe(format);
  expect(revise({ ...plain, label: "E.5(b)" }).format).toBe("noel-survey/3");
  expect(revise(followUp).format).toBe("noel-survey/3");
});

it("limits each scale to ten scored columns and retains exclusive flags when filling blank multiple-choice columns", () => {
  const levels = Array.from({ length: 9 }, (_, i) => ({ id: `level_${i}`, title: String(i + 1) }));
  expect(pasteOptions(levels, 8, "九\n十", 0, 1, "scale")).toMatchObject({
    options: [...levels.slice(0, 8), { id: "level_8", title: "九" }, { title: "十" }],
  });
  expect(pasteOptions(levels, 8, "九\n十\n十一", 0, 1, "scale")).toMatch(/10 列/);
  const none = { ...options[1], exclusive: true as const };
  expect(pasteOptions([options[0], none], 0, "展览\n都没有", 0, 3, "matrix_multiple")).toMatchObject({
    options: [{ ...options[0], title: "展览" }, { ...none, title: "都没有" }],
  });
});

const rows: SurveyRow[] = [
  { id: "light", title: "光线", required: false },
  { id: "scene", title: "", special: { id: "unknown", title: "无法判断" }, when: { question: "visit", op: "eq", value: "yes" } },
  { id: "shade", title: "阴影" },
];

it("charges only new rows against the survey limit and preserves conditions on reused rows", () => {
  expect(pasteRows(rows, 0, "街灯\r\n\r\n人流", 0, 2, 0)).toEqual({
    rows: [{ ...rows[0], title: "街灯" }, { ...rows[1], title: "人流" }, rows[2]], last: "scene",
  });
  expect(pasteRows(rows, 0, "街灯\n人流\n反光", 0, 2, 0)).toMatch(/200 个作答项/);
  const result = pasteRows(rows, 0, "街灯\n人流\n反光", 0, 2, 1);
  expect(result).toEqual({
    rows: [{ ...rows[0], title: "街灯" }, { ...rows[1], title: "人流" }, { id: expect.any(String), title: "反光" }, rows[2]],
    last: expect.any(String),
  });
  if (result && typeof result !== "string") expect(result.rows[2].id).toBe(result.last);
  expect(rows[1].title).toBe("");
});

it("rejects a pasted row list as a whole if a title or the resulting matrix is too long", () => {
  const full = "𠮷".repeat(300);
  expect(pasteRows(rows, 0, `${full}\n街灯`, 0, 1, 30)).toMatchObject({
    rows: [{ title: full }, { title: "街灯线" }, rows[2]],
  });
  expect(pasteRows(rows, 0, `街灯\n${full}`, 0, 1, 30)).toMatch(/300 字/);
  expect(pasteRows(rows, 2, "街灯\n".repeat(19), 0, 2, 30)).toMatch(/20 行/);
  expect(rowIssue(20, 2)).toMatch(/20 行/);
  expect(rowIssue(19, 0)).toMatch(/200 个作答项/);
});

it("copies a matrix with separate answer keys, counting rows and materials against their respective limits", () => {
  const grid = { ...makeQuestion("matrix"), rows };
  const copy = makeQuestion(grid);
  expect(answerKey(copy, copy.rows![1])).not.toBe(answerKey(grid, rows[1]));
  expect(copy.rows![1].when).toEqual(rows[1].when);
  const material = makeQuestion("material");
  expect(answerFieldCount([grid, copy, material])).toBe(6);
  expect(insertionIssue(grid, 18, 2)).toMatch(/200 个作答项/);
  expect(insertionIssue(grid, 18, 3)).toBeUndefined();
  expect(insertionIssue("scale", 18, 0)).toMatch(/200 个作答项/);
  expect(insertionIssue("material", 39, 0)).toBeUndefined();
  expect(insertionIssue(material, 40, 0)).toMatch(/40 个内容块/);
});
