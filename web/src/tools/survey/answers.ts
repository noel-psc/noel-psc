import type { SurveyQuestion, SurveySubmission } from "./api";

type Answers = SurveySubmission["answers"];
export type ResponseDraft = { answers: Answers; consented: boolean };

function tooLong(text: string) {
  if (text.length <= 2000) return false;
  let count = 0;
  for (const _char of text) if (++count > 2000) return true;
  return false;
}

export function answerPath(questions: SurveyQuestion[], input: Answers) {
  const answers: Answers = Object.create(null);
  const visible: { question: SurveyQuestion; error: string }[] = [];
  let answered = 0;
  for (const question of questions) {
    const { id, when, type, required } = question;
    // Only earlier, still-visible answers can open a branch, including nested follow-ups.
    if (when) {
      const prior = answers[when.question];
      if (!prior || Number(prior) > when.value) continue;
    }
    const raw = Object.hasOwn(input, id) ? input[id] : "";
    const value = typeof raw === "string" && (type === "long" || /^[1-5]$/.test(raw)) ? raw : "";
    if (value) answers[id] = value;
    const filled = Boolean(value.trim());
    if (filled) answered++;
    const error = tooLong(value) ? "请将回答缩短到 2000 字以内" : required && !filled ? "请回答这道题" : "";
    visible.push({ question, error });
  }
  return { visible, answers, answered };
}

export function submission(answers: Answers): SurveySubmission {
  const body: SurveySubmission = { submissionId: crypto.randomUUID(), consented: true, answers: {} };
  for (const id in answers) {
    const value = answers[id].trim();
    if (value) body.answers[id] = value;
  }
  return body;
}

export type SavedResponse = { expiresAt: string; response: ResponseDraft | SurveySubmission };

export function decodeResponse(raw: string, now: number): SavedResponse | null {
  const record = JSON.parse(raw) as SavedResponse;
  if (!(Date.parse(record?.expiresAt) > now)) return null;
  const value = record.response;
  if (!value?.answers || typeof value.answers !== "object" || Array.isArray(value.answers)) return null;
  if (typeof value.consented !== "boolean") return null;
  if ("submissionId" in value && (!value.consented || typeof value.submissionId !== "string")) return null;
  return record;
}
