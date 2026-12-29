import { expect, it } from "vitest";
import type { SurveyQuestion, SurveyStep } from "./api";
import { answerPath } from "./core/answers";
import { visibleImages } from "./core/content";
import { focusFrame, focusPosition, navigation } from "./core/focus";
import { decodeStudy, failed, initialStage, pageRequest, pending, received, retry, savePage, savedStage, startRequest,
  type ActivePage, type Stage, type StudyHeader } from "./core/progress";

const study: StudyHeader = { title: "夜行", language: "zh", expiresAt: "2099-04-01T00:00:00Z", pageCount: 3, style: { layout: "focus" } };
const session = "f2560cac-65ef-4823-b1a5-ad8d9086cccf";
const questions: SurveyQuestion[] = [
  { id: "direction", type: "rating", title: "路况", required: true },
  { id: "details", type: "short", title: "遇到什么困难", required: false, when: { question: "direction", op: "lte", value: 2 } },
  { id: "map", type: "material", title: "地图", required: false, body: "水岸", image: { id: "a".repeat(24), alt: "水岸图" } },
  { id: "sign", type: "scale", title: "路牌", required: true,
    options: [{ id: "no", title: "看不清" }, { id: "yes", title: "能看清" }], rows: [
      { id: "west", title: "西岸" }, { id: "east", title: "东岸", image: { id: "b".repeat(24), alt: "东岸路牌" } },
    ] },
  { id: "advice", type: "long", title: "留言", required: false },
];
const step: SurveyStep = { revision: 3, pageIndex: 1, page: { title: "桥上", lockAfter: true, questions },
  answers: {}, canBack: true, confirmDisplay: true, displayAt: "map" };
function arrive(source: Stage, result: SurveyStep = step): ActivePage {
  const stage = received(study, source, pending(source)!, result);
  if (stage.kind !== "page") throw new Error("expected a page");
  return stage;
}

it("turns only within the current effective path and checks every required row on its own screen", () => {
  const empty = answerPath(questions, {});
  expect(navigation(empty, focusFrame(empty, "direction", true), false)).toEqual({ kind: "invalid", position: "direction", field: "direction" });
  const poor = answerPath(questions, { direction: "1" });
  const route = focusFrame(poor, "direction", false);
  expect(navigation(poor, route, false)).toEqual({ kind: "turn", position: "details" });
  const follow = focusFrame(poor, "details", false);
  expect(follow?.next?.label).toBe("阅读材料");
  expect(navigation(poor, follow, true)).toEqual({ kind: "turn", position: "direction" });
  const revised = answerPath(questions, { direction: "5", details: "失效", "sign.west": "yes" });
  expect(focusPosition(revised, "details")).toBe("direction");
  expect(focusFrame(revised, "direction", true)?.next).toEqual({ position: "map", label: "Read passage" });
  expect(revised.answers).not.toHaveProperty("details");
  const matrix = focusFrame(revised, "sign", true);
  expect(matrix?.previous?.label).toBe("Previous passage");
  expect(navigation(revised, matrix, false)).toEqual({ kind: "invalid", position: "sign", field: "sign.east" });
  expect(navigation(revised, matrix, true)).toEqual({ kind: "turn", position: "map" });
  expect(navigation(revised, focusFrame(revised, "advice", true), false)).toMatchObject({ kind: "invalid", field: "sign.east" });
  expect(visibleImages(revised, "sign")).toEqual(new Set([questions[3].rows![1].image!.id]));
  expect(visibleImages(revised, "map")).toEqual(new Set([questions[2].image!.id]));
});

it("allows partial back moves but blocks overlong prose, and retains empty pages as real boundaries", () => {
  const invalid = answerPath(questions, { direction: "2", details: "𠮷".repeat(201) });
  expect(navigation(invalid, focusFrame(invalid, "details", false), true)).toMatchObject({ kind: "invalid", field: "details" });
  expect(navigation(invalid, focusFrame(invalid, "direction", false), true)).toMatchObject({ kind: "invalid", field: "details" });
  const empty = answerPath([], {});
  expect(focusPosition(empty, "advice")).toBeUndefined();
  expect(navigation(empty, undefined, false)).toEqual({ kind: "page" });
  expect(navigation(answerPath(questions, {}), undefined, true)).toEqual({ kind: "page" });
});

it("acknowledges only the displayed material, including after reload, failed confirmation and a second visit", () => {
  const start: Stage = { kind: "waiting", transfer: { request: startRequest(session, "web") } };
  const initial = arrive(start);
  expect(initial.position).toBe("direction");
  expect(pending(initial)).toBeUndefined();
  const restored = arrive(initialStage(savePage(study, session, 3, { direction: "2" }, undefined, "details")));
  expect(restored.position).toBe("details");
  expect(pending(restored)).toBeUndefined();
  const material = { ...restored, position: "map" };
  const shown = pending(material)!;
  expect(shown.request).toEqual({ action: "shown", sessionId: session, revision: 3 });
  const offline = failed(material, shown, 0);
  if (offline.kind !== "page") throw new Error("missing passage");
  const again = retry(offline);
  expect(received(study, again, shown, { ...step, confirmDisplay: undefined, displayAt: undefined })).toBe(again);
  const confirmed = arrive(again, { ...step, confirmDisplay: undefined, displayAt: undefined });
  expect(pending(confirmed)).toBeUndefined();
  const answered = { ...confirmed, position: "sign" };
  const stored = decodeStudy(JSON.parse(JSON.stringify(savedStage(study, answered))), 0)!;
  expect(stored.draft?.position).toBe("sign");
  expect(stored.request).not.toHaveProperty("position");
  const resume = initialStage(stored);
  expect(arrive(resume, { ...step, confirmDisplay: undefined, displayAt: undefined }).position).toBe("sign");
  expect(arrive(resume, step).position).toBe("map");
  expect(arrive(resume, { ...step, revision: 5 }).position).toBe("direction");
});

it("lands on the last block only for the back move being acknowledged, never on a later revision", () => {
  const back: Stage = { kind: "waiting", transfer: { request: pageRequest(session, { ...step, revision: 2 }, "back", {}, session) } };
  const confirmed = { ...step, confirmDisplay: undefined, displayAt: undefined };
  expect(arrive(back, confirmed).position).toBe("advice");
  expect(arrive(back, { ...confirmed, revision: 6 }).position).toBe("direction");
});
