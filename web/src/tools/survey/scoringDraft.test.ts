import { expect, it } from "vitest";
import type { SurveyDimension, SurveyEdition, SurveyQuestion } from "./api";
import { scoringIssue } from "./scoring";
import { dimensionDraft, dimensionRule, scoringPages } from "./scoringDraft";

const rating: SurveyQuestion = { id: "constructor", type: "rating", title: "预期", required: true, reverse: true };
const scale: SurveyQuestion = {
  id: "first", type: "scale", title: "出发前", required: true,
  options: [1, 2, 3, 4, 5].map(value => ({ id: `o${value}`, title: String(value) })),
  rows: [{ id: "rest", title: "我休息得很好", special: { id: "unknown", title: "记不清" } }],
};
const edition: SurveyEdition = { title: "行程", pages: [
  { title: "第一天", questions: [rating, scale] },
  { title: "第二天", questions: [{ ...scale, id: "second" }] },
] };

it("changes a copied row's direction independently without altering its original or special answer", () => {
  const pages = scoringPages(edition, new Set(["constructor", "second.rest"]));
  expect(pages[0]).toBe(edition.pages[0]);
  expect(pages[1].questions[0].rows![0]).toEqual({ ...scale.rows![0], reverse: true });
  expect(scale.rows![0]).not.toHaveProperty("reverse");
  const cleared = scoringPages({ ...edition, pages }, new Set());
  expect(cleared[0].questions[0]).not.toHaveProperty("reverse");
  expect(cleared[1].questions[0].rows![0]).toEqual(scale.rows![0]);
  expect(rating.reverse).toBe(true);
});

it("keeps a mean's threshold and imported item order across method changes and temporary deselection", () => {
  const original: SurveyDimension = { id: "rest", title: "休息", method: "mean", minimum: 2,
    items: [{ field: "second.rest", weight: 3 }, { field: "constructor", weight: 1 }, { field: "first.rest" }] };
  const draft = dimensionDraft(original);
  const member = draft.members.get("second.rest")!;
  member.selected = false;
  const sum = dimensionRule({ ...draft, method: "sum" });
  expect(sum).not.toHaveProperty("minimum");
  expect(sum.items).toEqual([{ field: "constructor", weight: 1 }, { field: "first.rest" }]);
  member.selected = true;
  expect(dimensionRule(draft)).toBe(original);
  const rebuilt = dimensionDraft();
  for (const item of original.items) rebuilt.members.set(item.field, { selected: true, weight: String(item.weight ?? 1) });
  expect(dimensionRule({ ...rebuilt, id: original.id, title: original.title, minimum: "2" }, original)).toBe(original);
  member.weight = "";
  expect(scoringIssue({ ...edition, dimensions: [dimensionRule(draft)] })?.path).toBe("dimensions[0].items[0].weight");
  member.weight = "4";
  expect(dimensionRule(draft).items[0].weight).toBe(4);
  expect(original.items[0].weight).toBe(3);
  draft.minimum = "1e0";
  expect(scoringIssue({ ...edition, dimensions: [dimensionRule(draft)] })?.path).toBe("dimensions[0].minimum");
});
