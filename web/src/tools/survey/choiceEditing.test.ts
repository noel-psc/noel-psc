import { expect, it } from "vitest";
import { pasteOptions } from "./choiceEditing";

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
