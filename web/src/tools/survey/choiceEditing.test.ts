import { expect, it } from "vitest";
import type { SurveyRow } from "./api";
import { insertionIssue, makeQuestion, pasteOptions, pasteRows, rowIssue } from "./choiceEditing";
import { answerFieldCount, answerKey } from "./surveyModel";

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
  const text = "𠮷".repeat(120);
  expect(pasteOptions(options, 0, `${text}\n甲`, 0, 3)).toMatchObject({ options: [{title:text}, {title:"甲"}, options[2]] });
  expect(pasteOptions(options, 0, `${text}一\n甲`, 0, 3)).toMatch(/120 字/);
  expect(pasteOptions(options, 0, "项\n".repeat(30), 0, 3)).toMatch(/30 个选项/);
  expect(options.map(option => option.title)).toEqual(["线上场", "", "暂不参加"]);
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
