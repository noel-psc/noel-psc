import { describe, expect, it } from "vitest";
import type { SurveyDefinition, SurveyProgressRequest, SurveyQuestion, SurveyStep } from "./api";
import { answerPath } from "./core/answers";
import {
  decodeStudy, failed, initialStage, pageRequest, pending, received, restorePage, retry, savedStage, savePage,
  startRequest, studyHeader, type ActivePage, type Outcome, type Stage, type StudyHeader,
} from "./core/progress";
import { previewEdition, previewRecord } from "./previewAnswers";
import { allQuestions } from "./surveyModel";
import { studyExample } from "./studyExample";

const sessionId = "695c724c-e2fd-45a3-9adf-1682f9e782ac";
const requestId = "dbc55016-f6b1-47ca-ac8c-4931f9c173f7";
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
    expect(pageRequest(sessionId, step, "back", path.answers, requestId, "allow")).toEqual({
      sessionId, revision: step.revision, requestId, action: "back", answers: { rating: "5" },
    });
  });

  it("retains the exact operation across a lost acknowledgement without granting permission by default", () => {
    for (const action of ["next", "back", "submit"] as const) {
      const request = pageRequest(sessionId, step, action, { comment: "  Very short.\n" }, requestId, "allow");
      const saved = decodeStudy(JSON.parse(JSON.stringify({ study, request })), 0)!;
      expect(saved.request).toEqual({ sessionId, action, revision: 4, requestId,
        answers: { comment: "Very short." }, ...(action === "submit" ? { quote: "allow" } : {}) });
    }
    expect(pageRequest(sessionId, step, "submit", {}, requestId).quote).toBeUndefined();
    expect(pageRequest(sessionId, { ...step, quoteTitles: undefined }, "submit", {}, requestId, "allow").quote).toBeUndefined();
    expect(pageRequest(sessionId, step, "submit", {}, requestId, "deny").quote).toBe("deny");
  });

  it("preserves an unacknowledged start but never replays a display confirmation before rendering", () => {
    const request = { sessionId, action: "start", consented: true } as const;
    expect(decodeStudy({ study, request }, 0)?.request).toEqual(request);
    expect(decodeStudy({ study, request: { action: "start", sessionId } }, 0)).toBeNull();
    expect(decodeStudy({ study, request: { sessionId, revision: 4, action: "shown" } }, 0)).toBeNull();
    expect(decodeStudy({ study, request: { sessionId, revision: 4, action: "submit", answers: {} } }, 0)).toBeNull();
  });
});

function waiting(request: SurveyProgressRequest): Stage {
  return { kind: "waiting", transfer: { request } };
}

function active(outcome: Outcome): Stage {
  if (outcome.kind === "finish") throw new Error("Expected to continue the survey");
  return outcome;
}

function page(outcome: Outcome): ActivePage {
  if (outcome.kind !== "page") throw new Error("Expected a survey page");
  return outcome;
}

describe("study progress", () => {
  const passage: SurveyStep = {
    ...step, confirmDisplay: true, page: { title: "Walk", questions: [
      { id: "text", title: "A walk", type: "material", required: false, body: "A wooded hill." },
      ...step.page.questions,
    ] },
  };
  const receipt = { receipt: "delivered", submittedAt: "2027-01-01T09:00:00Z" };

  it("restores only known presentation settings and drops private cover data", () => {
    const style = { design: "walk", palette: "cyanotype", font: "serif", progress: "bar" } as const;
    const invitation = { ...study, style, notice: "Only on entry", cover: { id: "a".repeat(24), alt: "Cover", caption: "Shore" } };
    const header = studyHeader(invitation);
    expect(header).toEqual({ ...study, style });
    const saved = savePage(header, sessionId, 4, { rating: "3" });
    const restored = decodeStudy(JSON.parse(JSON.stringify(saved)), 0)!;
    expect(studyHeader(restored)).toEqual(header);
    expect(JSON.stringify(saved)).not.toMatch(/cover|Shore|Only on entry|a{24}/i);
    const untrusted = { ...invitation, style: { ...style, design: "unknown", palette: "url(bad)", cover: invitation.cover } };
    expect(decodeStudy(JSON.parse(JSON.stringify({ ...saved, study: untrusted })), 0)?.study).toEqual({
      ...study, style: { font: "serif", progress: "bar" },
    });
  });

  it("retries an interrupted start with its original client, including a pre-client start", () => {
    const invitation = { ...study, notice: "Read this first." };
    expect(studyHeader(invitation)).toEqual(study);
    expect(savedStage(study, initialStage(invitation))).toBeNull();
    for (const client of [undefined, "web", "wechat"] as const) {
      const original = { sessionId, action: "start", consented: true } as const;
      const request = client ? startRequest(sessionId, client) : original;
      const saved = decodeStudy(JSON.parse(JSON.stringify(savedStage(study, waiting(request)))), 0)!;
      const restored = initialStage(saved);
      expect(pending(restored)?.failure).toBe("unknown");
      const again = retry(restored);
      expect(pending(again)?.request).toStrictEqual(client ? { ...original, client } : original);
      const current = page(received(studyHeader(saved), again, pending(again)!, step));
      expect(savedStage(study, current)?.request).toEqual({ sessionId, action: "resume" });
    }
    const unknown = JSON.parse(JSON.stringify({ study, request: { ...startRequest(sessionId, "web"), client: "elsewhere" } }));
    expect(decodeStudy(unknown, 0)).toBeNull();
    expect(decodeStudy({ study, request: { sessionId, action: "resume", client: "wechat" } }, 0)).toBeNull();
  });

  it("preserves individual consent only in a pending start, not as an editable progress field", () => {
    const request = startRequest(sessionId, "wechat", true);
    const restored = decodeStudy({ study, request }, 0);
    expect(restored?.request).toEqual({ sessionId, action: "start", consented: true, individual: true, client: "wechat" });
    expect(decodeStudy(JSON.parse(JSON.stringify({ study, request: { ...request, individual: false } })), 0)).toBeNull();
    expect(decodeStudy({ study, request: { action: "resume", sessionId, individual: true } }, 0)).toBeNull();
  });

  it("keeps edits and quote decisions made during display confirmation, even after a disconnect", () => {
    const start = waiting(startRequest(sessionId, "web"));
    const reading = page(received(study, start, pending(start)!, passage));
    const shown = pending(reading)!;
    expect(shown.request).toEqual({ action: "shown", sessionId, revision: 4 });
    const path = answerPath(passage.page.questions, { rating: "2", reason: "Too far." }, study.language);
    const edited: ActivePage = { ...reading, path, quote: "allow" };
    const offline = page(failed(edited, shown, 0));
    expect(offline.display?.failure).toBe("unknown");
    const saved = savedStage(study, offline)!;
    expect(saved.request).toEqual({ sessionId, action: "resume" });
    expect(saved.draft).toEqual({ revision: 4, answers: { rating: "2", reason: "Too far." }, quote: "allow" });
    const again = page(retry(offline));
    const latest = answerPath(passage.page.questions, { ...again.path.answers, rating: "5" }, study.language);
    const changed: ActivePage = { ...again, path: latest, quote: "deny" };
    expect(received(study, changed, shown, passage)).toBe(changed);
    expect(failed(changed, shown, 410)).toBe(changed);
    const confirmed = page(received(study, changed, pending(again)!, { ...passage, confirmDisplay: undefined }));
    expect(pending(confirmed)).toBeUndefined();
    expect(savedStage(study, confirmed)?.draft).toEqual({ revision: 4, answers: { rating: "5" }, quote: "deny" });
    expect(confirmed.path.visible.some(block => block.question.id === "reason")).toBe(false);
  });

  it("resumes a visible page before reporting it again and never confirms a hidden passage", () => {
    const restored = initialStage(savePage(study, sessionId, 4, { comment: "My draft" }, "deny"));
    expect(pending(restored)?.failure).toBeUndefined();
    const reading = page(received(study, restored, pending(restored)!, passage));
    expect(reading.path.answers).toEqual({ comment: "My draft" });
    expect(pending(reading)?.request.action).toBe("shown");
    const hidden = { ...passage.page.questions[0], when: { question: "rating", op: "lte" as const, value: 1 } };
    const conditional = { ...passage, page: { ...step.page, questions: [...step.page.questions, hidden] } };
    expect(pending(page(received(study, restored, pending(restored)!, conditional)))).toBeUndefined();
  });

  it("replays one submit after a lost receipt, reload and rate limit, ignoring earlier attempts", () => {
    const request = pageRequest(sessionId, step, "submit", { comment: "  River  " }, requestId, "deny");
    const sent = waiting(request);
    const lost = active(failed(sent, pending(sent)!, 0));
    const saved = decodeStudy(JSON.parse(JSON.stringify(savedStage(study, lost))), 0)!;
    const again = retry(initialStage(saved));
    const limited = active(failed(again, pending(again)!, 429));
    expect(pending(limited)?.failure).toBe("limit");
    const final = retry(limited);
    expect(pending(final)?.request).toEqual({ sessionId, action: "submit", revision: 4, requestId,
      answers: { comment: "River" }, quote: "deny" });
    expect(received(study, final, pending(again)!, receipt)).toBe(final);
    expect(failed(final, pending(again)!, 409)).toBe(final);
    expect(received(study, final, pending(final)!, receipt)).toEqual({ kind: "finish", result: receipt });
  });

  it("corrects a rejected page only if the server still holds the same revision", () => {
    const sent = waiting(pageRequest(sessionId, step, "submit", { rating: "2", reason: "A hill" }, requestId, "allow"));
    const recovery = active(failed(sent, pending(sent)!, 400));
    expect(pending(recovery)?.request).toEqual({ sessionId, action: "resume" });
    const current = page(received(study, recovery, pending(recovery)!, step));
    expect(current).toMatchObject({ rejected: true, errors: true, quote: "allow", path: { answers: { rating: "2", reason: "A hill" } } });
    const advanced = page(received(study, recovery, pending(recovery)!, { ...step, revision: 6 }));
    expect(advanced.errors).toBe(false);
    expect(advanced.quote).toBeUndefined();
    expect(advanced.path.answers).toEqual(step.answers);
  });

  it("drops stale local answers and permission before resuming, including across a reload", () => {
    const saved = savePage(study, sessionId, 4, { comment: "Stale" }, "allow");
    const restore = initialStage(saved);
    const conflict = active(failed(restore, pending(restore)!, 409));
    expect(pending(conflict)?.failure).toBe("stale");
    const disk = JSON.parse(JSON.stringify(savedStage(study, conflict)));
    expect(disk).toEqual({ study, request: { sessionId, action: "resume" } });
    const latest = initialStage(decodeStudy(disk, 0)!);
    const current = page(received(study, latest, pending(latest)!, step));
    expect(current.path.answers).toEqual(step.answers);
    expect(current.quote).toBeUndefined();
    expect(received(study, current, pending(restore)!, receipt)).toBe(current);
  });

  it("ends an invalid or closed session without retrying it", () => {
    const restore = initialStage(savePage(study, sessionId, 4, {}));
    for (const status of [400, 403, 404, 410]) {
      expect(failed(restore, pending(restore)!, status)).toEqual({ kind: "finish", result: status });
    }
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

it("previews final eligibility, special codes and objective scores without inventing metadata or exporting prose", () => {
  const questions = allQuestions(previewEdition(studyExample, "en", "B"));
  const path = answerPath(questions, {
    map_use: "ask", expectation: "Do not export", ferry: "uncertain", sign: "Old sign", stop: "pine", fare: "fee", shelter: "unsure",
    "clarity.time": "yes", "clarity.familiar": "unknown", compare: "1", suggestion: "  ",
  }, "en");
  expect(previewRecord(studyExample.english!, path, "en", "B", "allow")).toEqual({
    language: "en", variant: "B", quote: "allow", score: 1, scores: { stop: 1, fare: 0, shelter: 0 },
    fields: {
      map_use: { status: "answered", value: "ask" }, expectation: { status: "answered" },
      ferry: { status: "answered", value: "uncertain", code: 96 }, sign: { status: "skipped", code: 98 },
      stop: { status: "answered", value: "pine" }, fare: { status: "answered", value: "fee" }, shelter: { status: "answered", value: "unsure" },
      "clarity.time": { status: "answered", value: "yes" }, "clarity.weather": { status: "blank", code: 99 },
      "clarity.familiar": { status: "answered", value: "unknown", code: 97 }, compare: { status: "skipped", code: 98 },
      suggestion: { status: "blank", code: 99 },
    },
  });
});

it("preserves order for multi-select rows and does not mistake inherited names or hidden rows for answers", () => {
  const questions: SurveyQuestion[] = [
    { id: "constructor", title: "体验", type: "rating", required: false },
    { id: "topics", title: "主题", type: "matrix_multiple", required: false,
      options: [{ id: "city", title: "城市" }, { id: "river", title: "河流" }],
      rows: [{ id: "first", title: "第一天" }, { id: "last", title: "最后一天", when: { question: "constructor", op: "lte", value: 2 } }] },
  ];
  const path = answerPath(questions, { "topics.first": ["river", "city"], "topics.last": ["city"] });
  const edition = { title: "反馈", pages: [{ title: "主题", questions }] };
  expect(previewRecord(edition, path, "zh", "A")).toEqual({ language: "zh", quote: "unset", score: 0, scores: {}, fields: {
    constructor: { status: "blank", code: 99 }, "topics.first": { status: "answered", value: ["city", "river"] },
    "topics.last": { status: "skipped", code: 98 },
  } });
});
