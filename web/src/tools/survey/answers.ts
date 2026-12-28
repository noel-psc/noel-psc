import type { SurveyQuestion, SurveySubmission } from "./api";

type Answers = SurveySubmission["answers"];
export type ResponseDraft = { answers: Answers; consented: boolean };

export const textLimits = { short: 200, long: 2000 };

function tooLong(text: string, limit: number) {
  if (text.length <= limit) return false;
  let count = 0;
  for (const _char of text) if (++count > limit) return true;
  return false;
}

function currentAnswer({ type, options }: SurveyQuestion, raw: Answers[string]) {
  if (type === "multiple") {
    if (!Array.isArray(raw)) return "";
    // Follow the current option order, dropping removed, foreign and duplicate choices.
    const selected: string[] = [];
    for (const { id } of options ?? []) if (raw.includes(id)) selected.push(id);
    return selected;
  }
  if (typeof raw !== "string") return "";
  if (type === "single") return options?.some(option => option.id === raw) ? raw : "";
  if (type === "rating") return /^[1-5]$/.test(raw) ? raw : "";
  if (type === "short" && /[\r\n\v\f\u0085\u2028\u2029]/.test(raw)) return "";
  return raw;
}

export interface AnswerPath {
  answers: Answers;
  visible: { question: SurveyQuestion; error: string }[];
  answered: number;
}

export function answerPath(questions: SurveyQuestion[], input: Answers): AnswerPath {
  const answers: Answers = Object.create(null);
  const sources: Record<string, number | string> = Object.create(null);
  const visible: AnswerPath["visible"] = [];
  let answered = 0;
  for (const question of questions) {
    const { id, when, type, required } = question;
    // Only earlier, still-visible answers can open a branch, including nested follow-ups.
    if (when) {
      const prior = sources[when.question];
      if (when.op === "eq" ? prior !== when.value : typeof prior !== "number" || prior > when.value) continue;
    }
    const value = Object.hasOwn(input, id) ? currentAnswer(question, input[id]) : "";
    if (value.length) {
      answers[id] = value;
      if (type === "rating") sources[id] = Number(value);
      if (type === "single" && typeof value === "string") sources[id] = value;
    }
    const filled = typeof value === "string" ? Boolean(value.trim()) : value.length > 0;
    if (filled) answered++;
    const limit = type === "short" || type === "long" ? textLimits[type] : 0;
    const error = limit && typeof value === "string" && tooLong(value, limit)
      ? `请将回答缩短到 ${limit} 字以内` : required && !filled ? "请回答这道题" : "";
    visible.push({ question, error });
  }
  return { visible, answers, answered };
}

export function submission(answers: Answers): SurveySubmission {
  const body: SurveySubmission = { submissionId: crypto.randomUUID(), consented: true, answers: {} };
  for (const id in answers) {
    if (!Object.hasOwn(answers, id)) continue;
    const answer = answers[id];
    const value = typeof answer === "string" ? answer.trim() : answer;
    if (value.length) body.answers[id] = value;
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
