import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyImage, SurveyQuestion } from "./api";
import { coverConflict, removeEnglishEdition } from "./appearance";
import { replaceEdition } from "./choiceEditing";
import { planReuse } from "./questionReuse";

const cover: SurveyImage = { id: "a".repeat(24), alt: "河面" };
const en: SurveyImage = { id: "b".repeat(24), alt: "Clouds" };
const source: SurveyQuestion = { id: "view", type: "scale", title: "How clear?", required: true,
  rows: [{ id: "home", title: "Home", special: { id: "other", title: "Never seen", image: cover } }],
  options: [{ id: "low", title: "Low" }, { id: "high", title: "High" }] };
const both: SurveyDefinition = { format: "noel-survey/3", title: "漫步", appearance: { palette: "letter", cover, englishCover: en },
  pages: [{ title: "沿岸", questions: [{ id: "pick", type: "short", title: "从哪儿来？", required: true }] }],
  english: { title: "Walk", pages: [{ title: "East", questions: [] }] } };

it("checks a reused special choice against the other language's pre-consent image", () => {
  const copied = planReuse([source], new Set([source.id]), [], 0).copy!().questions;
  const draft = replaceEdition(both, "en", { title: "Walk", pages: [{ title: "East", questions: copied }] });
  expect(coverConflict(draft)?.path).toBe("appearance.cover.id");
  expect(coverConflict(both)).toBeUndefined();
  expect(coverConflict({ ...draft, appearance: { englishCover: en } })).toBeUndefined();
});

it("removing English clears just its cover and does not carry it to a new translation", () => {
  const single = removeEnglishEdition(both);
  expect(single.appearance).toEqual({ palette: "letter", cover });
  expect(both.appearance?.englishCover).toEqual(en);
  expect(replaceEdition(single, "en", single).appearance).toEqual(single.appearance);
  expect(removeEnglishEdition({ ...both, appearance: { englishCover: en } })).not.toHaveProperty("appearance");
});
