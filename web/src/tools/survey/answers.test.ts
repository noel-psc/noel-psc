import { describe, expect, it } from "vitest";
import type { SurveyQuestion } from "./api";
import { answerPath, decodeResponse, submission } from "./answers";

const questions: SurveyQuestion[] = [
  { id: "constructor", title: "整体体验", type: "rating", required: true },
  { id: "venue", title: "场地", type: "rating", required: false, when: { question: "constructor", op: "lte", value: 3 } },
  { id: "detail", title: "场地问题", type: "long", required: true, when: { question: "venue", op: "lte", value: 2 } },
  { id: "note", title: "其他建议", type: "long", required: false },
];

describe("respondent answers", () => {
  it("discards an entire branch immediately and never revives the previous follow-up", () => {
    const low = answerPath(questions, { constructor: "3", venue: "2", detail: "太热", note: "保留这条" });
    expect(low.answered).toBe(4);
    const high = answerPath(questions, { ...low.answers, constructor: "4" });
    expect(high.answers).toEqual({ constructor: "4", note: "保留这条" });
    expect(high.visible.map(item => item.question.id)).toEqual(["constructor", "note"]);
    const again = answerPath(questions, { ...high.answers, constructor: "1" });
    expect(again.visible.map(item => item.question.id)).toEqual(["constructor", "venue", "note"]);
    expect(again.answers).toEqual({ constructor: "1", note: "保留这条" });
  });

  it("does not let an inherited or invalid rating expose stale text when resuming", () => {
    const inherited = Object.create({ constructor: "1" });
    for (const input of [inherited, { constructor: "0" }, { constructor: "" }]) {
      input.venue = "2";
      input.detail = "旧答案";
      const path = answerPath(questions, input);
      expect(path.answers).toEqual({});
      expect(path.visible[0].error).toBeTruthy();
      expect(path.visible.map(item => item.question.id)).toEqual(["constructor", "note"]);
    }
  });

  it("counts Unicode code points and rejects whitespace only for required answers", () => {
    const ratings = { constructor: "1", venue: "1" };
    const empty = answerPath(questions, { ...ratings, detail: " \n", note: "\t" });
    expect(empty.answered).toBe(2);
    expect(empty.visible.filter(item => item.error).map(item => item.question.id)).toEqual(["detail"]);
    const detail = "𠮷".repeat(2000);
    expect(answerPath(questions, { ...ratings, detail }).visible[2].error).toBe("");
    expect(answerPath(questions, { ...ratings, detail: `${detail}字` }).visible[2].error).toBeTruthy();
  });

  it("clears single-choice follow-ups when the source is cleared, changed or removed", () => {
    const options = [{ id: "here", title: "线下" }, { id: "away", title: "线上" }];
    const source: SurveyQuestion = { id: "mode", title: "参加方式", type: "single", required: false, options };
    const follow: SurveyQuestion = { id: "site", title: "场地", type: "rating", required: true,
      when: { question: "mode", op: "eq", value: "here" } };
    const detail: SurveyQuestion = { id: "reason", title: "场地问题", type: "short", required: true,
      when: { question: "site", op: "lte", value: 2 } };
    const form = [source, follow, detail];
    const previous = answerPath(form, { mode: "here", site: "1", reason: "太热" });
    expect(previous.answered).toBe(3);
    for (const mode of ["", "away", "线下", ["here"]]) {
      const changed = answerPath(form, { ...previous.answers, mode });
      expect(changed.visible.map(item => item.question.id)).toEqual(["mode"]);
      expect(changed.answers).toEqual(mode === "away" ? { mode } : {});
      const again = answerPath(form, { ...changed.answers, mode: "here" });
      expect(again.answers).toEqual({ mode: "here" });
      expect(again.visible[1].error).toBeTruthy();
    }
    const edited = { ...source, options: [options[1], { id: "both", title: "混合" }] };
    expect(answerPath([edited, follow, detail], previous.answers).answers).toEqual({});
    expect(answerPath([{ ...source, type: "short", options: undefined }, follow], previous.answers).answers)
      .toEqual({ mode: "here" });
  });

  it("keeps multiple choices in definition order and retries the same selection after a reload", () => {
    const options = [{ id: "z", title: "展览" }, { id: "constructor", title: "讲座" }, { id: "a", title: "讨论" }];
    const events: SurveyQuestion = { id: "activities", title: "参加的活动", type: "multiple", required: true, options };
    const path = answerPath([events], { activities: ["a", "removed", "constructor", "z", "a"] });
    expect(path.answered).toBe(1);
    expect(path.answers.activities).toEqual(["z", "constructor", "a"]);
    const edited = answerPath([{ ...events, options: [options[2], options[0]] }], path.answers);
    expect(edited.answers.activities).toEqual(["a", "z"]);
    const body = submission(edited.answers);
    const raw = JSON.stringify({ expiresAt: "2027-01-01T00:00:00Z", response: body });
    expect(decodeResponse(raw, 0)?.response).toEqual({
      submissionId: body.submissionId, consented: true, answers: { activities: ["a", "z"] },
    });
    for (const activities of [[], ["removed"], "a"]) {
      const cleared = answerPath([events], { activities });
      expect(cleared.answers).toEqual({});
      expect(cleared.answered).toBe(0);
      expect(cleared.visible[0].error).toBeTruthy();
    }
  });

  it("validates short answers as one line of at most 200 Unicode code points", () => {
    const form: SurveyQuestion[] = [{ id: "note", title: "一句话建议", type: "short", required: true }];
    const note = "𠮷".repeat(200);
    expect(answerPath(form, { note }).visible[0].error).toBe("");
    expect(answerPath(form, { note: `${note}字` }).visible[0].error).toContain("200 字");
    for (const invalid of ["前\r\n后", "前\u2028后", "前\u0085后", "   ", ["a"]]) {
      const path = answerPath(form, { note: invalid });
      expect(path.visible[0].error).toBeTruthy();
      expect(submission(path.answers).answers).toEqual({});
    }
  });

  it("keeps the exact pending submission across reloads, omitting blanks and expired data", () => {
    const path = answerPath(questions, { constructor: "4", detail: "已隐藏", note: "\n " });
    const body = submission(path.answers);
    const expiresAt = "2027-01-01T00:00:00Z";
    const raw = JSON.stringify({ expiresAt, response: body });
    expect(decodeResponse(raw, Date.parse(expiresAt) - 1)?.response).toEqual({
      submissionId: body.submissionId, consented: true, answers: { constructor: "4" },
    });
    expect(decodeResponse(raw, Date.parse(expiresAt))).toBeNull();
  });
});
