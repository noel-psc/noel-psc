import { describe, expect, it } from "vitest";
import type { SurveyDefinition, SurveyStep } from "./api";
import { answerPath } from "./answers";
import { previewEdition } from "./previewAnswers";
import { decodeStudy, pageRequest, restorePage, savePage, type StudyHeader } from "./studyProgress";

const sessionId = crypto.randomUUID();
const study: StudyHeader = { title: "Footpaths", language: "en", pageCount: 3, expiresAt: "2027-04-01T00:00:00Z" };
const step: SurveyStep = {
  revision: 4, pageIndex: 2, answers: { comment: "From the server" }, canBack: true, quoteTitles: ["Comments"],
  page: { title: "Finish", questions: [
    { id: "comment", type: "short", title: "Comments", required: false },
    { id: "rating", type: "rating", title: "Distance", required: false },
    { id: "reason", type: "long", title: "Why?", required: false, when: { question: "rating", op: "lte", value: 2 } },
  ] },
};

describe("study recovery", () => {
  it("recovers a cleared response and a voluntary refusal on the same revision only", () => {
    const data = savePage(study, sessionId, step.revision, {}, "deny");
    const saved = decodeStudy(JSON.parse(JSON.stringify(data)), 0)!;
    expect(saved.request).toEqual({ sessionId, action: "resume" });
    expect(restorePage(study, step, saved.draft)).toMatchObject({ path: { answers: {} }, quote: "deny" });
    expect(restorePage(study, { ...step, revision: 6 }, saved.draft)).toMatchObject({
      path: { answers: { comment: "From the server" } }, quote: undefined,
    });
    expect(decodeStudy(data, Date.parse(study.expiresAt))).toBeNull();
  });

  it("drops out-of-page, hidden and stale values while resuming, then sends only eligible nonblank answers", () => {
    const answers = { comment: "   ", rating: "5", reason: "hidden", earlier: "locked" };
    const { path, quote } = restorePage(study, { ...step, quoteTitles: undefined }, { revision: step.revision, answers, quote: "allow" });
    expect(path.answers).toEqual({ comment: "   ", rating: "5" });
    expect(quote).toBeUndefined();
    expect(pageRequest(sessionId, step, "back", path.answers, "allow")).toEqual({
      sessionId, revision: step.revision, requestId: expect.any(String), action: "back", answers: { rating: "5" },
    });
  });

  it("retains the exact operation across a lost acknowledgement without granting permission by default", () => {
    for (const action of ["next", "back", "submit"] as const) {
      const request = pageRequest(sessionId, step, action, { comment: "  Very short.\n" }, "allow");
      const saved = decodeStudy(JSON.parse(JSON.stringify({ study, request })), 0)!;
      expect(saved.request).toEqual({ sessionId, action, revision: 4, requestId: request.requestId,
        answers: { comment: "Very short." }, ...(action === "submit" ? { quote: "allow" } : {}) });
      expect(pageRequest(sessionId, step, action, {}).requestId).not.toBe(request.requestId);
    }
    expect(pageRequest(sessionId, step, "submit", {}).quote).toBeUndefined();
    expect(pageRequest(sessionId, { ...step, quoteTitles: undefined }, "submit", {}, "allow").quote).toBeUndefined();
    expect(pageRequest(sessionId, step, "submit", {}, "deny").quote).toBe("deny");
  });

  it("preserves an unacknowledged start but never replays a display confirmation before rendering", () => {
    const request = { sessionId, action: "start", consented: true } as const;
    expect(decodeStudy({ study, request }, 0)?.request).toEqual(request);
    expect(decodeStudy({ study, request: { action: "start", sessionId } }, 0)).toBeNull();
    expect(decodeStudy({ study, request: { sessionId, revision: 4, action: "shown" } }, 0)).toBeNull();
    expect(decodeStudy({ study, request: { sessionId, revision: 4, action: "submit", answers: {} } }, 0)).toBeNull();
  });
});

it("uses the selected passage for reading and review without overwriting either language", () => {
  const definition: SurveyDefinition = {
    format: "noel-survey/3", title: "步道", pages: [{ title: "漫步", questions: [{ id: "distance", title: "距离", type: "rating", required: false }] }],
    english: { title: "Footpaths", pages: [
      { title: "Start", questions: [{ id: "distance", title: "Distance", type: "rating", required: false }] },
      { title: "Route", questions: [
        { id: "text", title: "A walk", type: "material", required: false, body: "A wooded hill.", alternative: "A leafy canal." },
        { id: "walk", title: "Which path?", type: "short", required: false },
      ] },
    ] },
  };
  const edition = previewEdition(definition, "en", "B");
  const path = answerPath(edition.pages[1].questions, {}, "en");
  expect(path.visible[0].question.body).toBe("A leafy canal.");
  expect(path.visible[1].material?.body).toBe("A leafy canal.");
  expect(previewEdition(definition, "en", "A").pages[1].questions[0].body).toBe("A wooded hill.");
  expect(previewEdition(definition, "zh", "B").title).toBe("步道");
});
