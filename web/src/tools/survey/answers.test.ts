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
