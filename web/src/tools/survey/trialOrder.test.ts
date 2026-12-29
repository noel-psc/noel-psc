import { expect, it } from "vitest";
import type { SurveyDefinition, SurveyEdition, SurveyQuestion } from "./api";
import { answerPath } from "./core/answers";
import { previewEdition, previewRecord } from "./previewAnswers";
import { allQuestions } from "./surveyModel";
import { shuffleTrial } from "./trialOrder";

const bank: SurveyQuestion = { id: "bank", title: "河岸", type: "rating", required: false, shuffleGroup: "walk" };
const crossing: SurveyQuestion = { id: "crossing", title: "过桥", type: "multiple", required: false, shuffleGroup: "transport",
  shuffleOptions: ["foot", "bike"], options: [
    { id: "bike", title: "骑行" }, { id: "none", title: "没去过", exclusive: true }, { id: "foot", title: "步行" },
  ] };
const details: SurveyEdition = { title: "路线", pages: [{ title: "沿途", questions: [
  bank, crossing, { id: "fixed", title: "预期", type: "short", required: false },
  { ...bank, id: "hill", title: "小山" }, { ...bank, id: "boat", title: "船", shuffleGroup: "transport" },
] }] };

it("moves each interleaved group and choice within its own slots on every trial without changing the draft", () => {
  const first = shuffleTrial(details, () => 0.99);
  const next = shuffleTrial(first, () => 0.99);
  const ids = (edition: SurveyEdition) => allQuestions(edition).map(q => q.id);
  expect(ids(first)).toEqual(["hill", "boat", "fixed", "bank", "crossing"]);
  expect(first.pages[0].questions[4].options?.map(o => o.id)).toEqual(["foot", "none", "bike"]);
  expect(ids(next)).toEqual(["bank", "crossing", "fixed", "hill", "boat"]);
  expect(next.pages[0].questions[1].options?.map(o => o.id)).toEqual(["bike", "none", "foot"]);
  expect(ids(details)).toEqual(["bank", "crossing", "fixed", "hill", "boat"]);
  expect(crossing.options?.map(o => o.id)).toEqual(["bike", "none", "foot"]);
});

it("keeps the displayed order separate from canonical multi-select answers and omits trial prose", () => {
  const trial = shuffleTrial(details, () => 0);
  const path = answerPath(allQuestions(trial), { crossing: ["bike", "foot"], fixed: "private trial notes" });
  const record = previewRecord(details, path, "zh", "A");
  expect(record.order).toEqual({ pages: [["hill", "boat", "fixed", "bank", "crossing"]], options: { crossing: ["foot", "none", "bike"] } });
  expect(record.fields.crossing).toEqual({ status: "answered", value: ["bike", "foot"] });
  expect(record.fields.fixed).toEqual({ status: "answered" });
  const original = answerPath(allQuestions(details), {});
  expect(previewRecord(details, original, "zh", "A").order).toEqual({
    pages: [["bank", "crossing", "fixed", "hill", "boat"]], options: { crossing: ["bike", "none", "foot"] },
  });
});

const guide: SurveyQuestion = { id: "guide", type: "material", title: "Map", required: false, body: "Forest", alternative: "Canal" };
const turn: SurveyQuestion = { id: "turn", title: "Turn", type: "single", required: false, shuffleGroup: "route", label: "Q7-b",
  shuffleOptions: ["east", "west"], options: [
    { id: "east", title: "**East**", when: { question: "weather", op: "lte", value: 2 },
      marks: [{ start: 2, end: 6, style: "bold" }], image: { id: "a".repeat(24), alt: "Sunrise" } },
    { id: "unsure", title: "Not sure", code: 96 }, { id: "west", title: "West" },
  ] };
const english: SurveyEdition = { title: "Walk", pages: [
  { title: "Start", questions: [{ id: "weather", title: "Weather", type: "rating", required: true }] },
  { title: "Details", questions: [guide, turn,
    { id: "quiz", title: "Destination", type: "single", required: true, correct: "hill", shuffleGroup: "route",
      options: [{ id: "hill", title: "Hill" }, { id: "river", title: "River" }], shuffleOptions: ["river", "hill"] },
  ] },
  { title: "Side trip", questions: [{ id: "side", title: "Side trip", type: "single", required: false,
    when: { question: "turn", op: "eq", value: "east" }, shuffleOptions: ["car", "bus"],
    options: [{ id: "car", title: "Car" }, { id: "bus", title: "Bus" }] }] },
] };

it("filters after drawing, restores the same slots on return and exports only the final branch", () => {
  const draft: SurveyDefinition = { format: "noel-survey/3", title: "步行", pages: [{ title: "出发", questions: [
    { id: "start", title: "出发", type: "rating", required: false },
  ] }], english };
  const shuffle = shuffleTrial(english, () => 0);
  const edition = previewEdition(draft, "en", "B", shuffle);
  const questions = allQuestions(edition);
  const page = edition.pages[1];
  const input = { weather: "1", turn: "east", quiz: "hill", side: "bus" };
  const first = answerPath(questions, input, "en", page);
  expect(first.visible.map(b => [b.question.id, b.number, b.material?.body])).toEqual([
    ["guide", 0, "Canal"], ["quiz", 1, "Canal"], ["turn", 2, "Canal"],
  ]);
  expect(first.visible[2].question.label).toBe("Q7-b");
  expect(first.visible[2].question.options?.[2]).toEqual(turn.options![0]);
  expect(first.answers).toEqual(input);
  const changed = answerPath(questions, { ...first.answers, weather: "5" }, "en", edition.pages[0]);
  expect(changed.answers).toEqual({ weather: "5", quiz: "hill" });
  const final = answerPath(questions, { ...changed.answers, turn: "unsure" }, "en");
  const record = previewRecord(english, final, "en", "B");
  expect(record.order).toEqual({ pages: [["weather"], ["guide", "quiz", "turn"], []],
    options: { quiz: ["river", "hill"], turn: ["west", "unsure"] } });
  expect(record.scores).toEqual({ quiz: 1 });
  expect(record.fields.turn).toEqual({ status: "answered", value: "unsure", code: 96 });
  expect(record.fields.side).toEqual({ status: "skipped", code: 98 });
  expect(record.variant).toBe("B");
  const restored = answerPath(questions, { ...final.answers, weather: "1" }, "en", page);
  expect(restored.visible[2].question.options).toEqual(first.visible[2].question.options);
  expect(restored.answers).toEqual({ weather: "1", turn: "unsure", quiz: "hill" });
  expect(previewEdition(draft, "en", "A", shuffle).pages[1].questions[0].body).toBe("Forest");
  expect(previewRecord(draft, answerPath(allQuestions(draft), {}), "zh", "A")).not.toHaveProperty("order");
});

it("removes a shuffled question when all options disappear, then restores the same three-way order", () => {
  const gate = { question: "pace", op: "lte", value: 2 } as const;
  const edition: SurveyEdition = { title: "Trail", pages: [{ title: "Stop", questions: [
    { id: "pace", title: "Pace", type: "rating", required: true },
    { id: "constructor", title: "Snack", type: "single", required: true, shuffleOptions: ["jam", "apple", "tea"], options: [
      { id: "apple", title: "Apple", when: gate }, { id: "tea", title: "Tea", when: gate }, { id: "jam", title: "Jam", when: gate },
    ] },
  ] }] };
  const shuffled = allQuestions(shuffleTrial(edition, () => 0.99));
  const first = answerPath(shuffled, { pace: "1", constructor: "tea" });
  const hidden = answerPath(shuffled, { ...first.answers, pace: "5" });
  expect(previewRecord(edition, hidden, "en", "A").order).toEqual({ pages: [["pace"]], options: {} });
  const again = answerPath(shuffled, { ...hidden.answers, pace: "2" });
  const record = previewRecord(edition, again, "en", "A");
  expect(record.order).toEqual({ pages: [["pace", "constructor"]], options: { constructor: ["jam", "apple", "tea"] } });
  expect(record.fields.constructor).toEqual({ status: "blank", code: 99 });
});
