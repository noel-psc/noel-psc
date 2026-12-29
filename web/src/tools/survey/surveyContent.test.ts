import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyQuestion } from "./api";
import { answerPath } from "./core/answers";
import { textRuns, visibleImages } from "./core/content";
import { scaleLayout } from "./core/fields";
import { previewEdition } from "./previewAnswers";
import { imageCount } from "./surveyModel";

const image = { id: "a".repeat(24), alt: "南门" };
const other = { id: "b".repeat(24), alt: "北门" };

it("uses Unicode positions without treating ordinary markup as executable or formatting syntax", () => {
  const text = "塔𠮷北\n**不加粗** <b>";
  const result = textRuns(text, [{ start: 1, end: 2, style: "italic" }, { start: 2, end: 3, style: "underline" }]);
  expect(result).toEqual([{ text: "塔" }, { text: "𠮷", style: "italic" }, { text: "北", style: "underline" }, { text: "\n**不加粗** <b>" }]);
});

it("never uses A's image or text ranges for B when B is plain", () => {
  const guide: SurveyQuestion = { id: "intro", type: "material", title: "阅读", required: false, body: "南门向右转", alternative: "北门",
    image, bodyMarks: [{ start: 2, end: 5, style: "bold" }] };
  const study: SurveyDefinition = { format: "noel-survey/3", title: "导览", pages: [
    { title: "出发", questions: [{ id: "profile", type: "short", required: false, title: "预期" }] },
    { title: "路线", questions: [guide] },
  ] };
  const b = previewEdition(study, "zh", "B").pages[1].questions[0];
  expect(b.body).toBe("北门");
  expect(b.image).toBeUndefined();
  expect(b.bodyMarks).toBeUndefined();
  expect(previewEdition(study, "zh", "A").pages[1].questions[0].image).toEqual(image);
});

it("waits only for visible illustrations and excludes unavailable options and rows when the answer changes", () => {
  const scale: SurveyQuestion = { type: "scale", id: "score", title: "认同程度", required: false,
    options: [{ id: "no", title: "否" }, { id: "yes", title: "是" }], rows: [
      { id: "open", title: "醒目", image },
      { id: "left", title: "清楚", when: { question: "experience", op: "lte", value: 2 }, special: { id: "none", title: "没见过", image: other } },
    ] };
  const questions: SurveyQuestion[] = [
    { type: "rating", id: "experience", title: "整体感受", required: false }, scale,
    { type: "single", id: "route", title: "路线", required: false, options: [
      { id: "north", title: "北", image: other, when: { question: "experience", op: "lte", value: 2 } }, { id: "south", title: "南", image },
    ] },
  ];
  expect(imageCount(questions)).toBe(4);
  expect(scaleLayout(scale, 2)).toBe("list");
  expect(visibleImages(answerPath(questions, { experience: "1" }))).toEqual(new Set([image.id, other.id]));
  expect(visibleImages(answerPath(questions, { experience: "5" }))).toEqual(new Set([image.id]));
});
