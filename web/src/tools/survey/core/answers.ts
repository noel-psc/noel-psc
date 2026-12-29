import type { SurveyCondition, SurveyLanguage, SurveyOption, SurveyPage, SurveyPredicate, SurveyQuestion, SurveyRow, SurveySubmission } from "../api";
import { answerKey, fieldOptions, isGridType, isMultipleType } from "./fields";

type Answers = SurveySubmission["answers"];
export type ResponseDraft = { answers: Answers; consented: boolean; individual?: true };

export const textLimits = { short: 200, long: 2000 };

function tooLong(text: string, limit: number) {
  if (text.length <= limit) return false;
  let count = 0;
  for (const _char of text) if (++count > limit) return true;
  return false;
}

// An explicit click can replace an exclusive answer. A restored or edited draft
// has no such ordering, so never guess which side of a conflict to retain.
export function toggleChoice({ options, maxSelections }: SurveyQuestion, selected: string[], option: SurveyOption) {
  if (selected.includes(option.id)) return selected.filter(id => id !== option.id);
  if (option.exclusive || options?.some(item => item.exclusive && selected.includes(item.id))) return [option.id];
  if (maxSelections && selected.length >= maxSelections) return undefined;
  return [...selected, option.id];
}

function currentAnswer(question: SurveyQuestion, row: SurveyRow | undefined, raw: Answers[string]) {
  const { type, maxSelections } = question;
  if (isMultipleType(type)) {
    if (!Array.isArray(raw)) return "";
    // Follow the current option order, dropping removed, foreign and duplicate choices.
    const selected: string[] = [];
    let exclusive = false;
    for (const option of fieldOptions(question, row)) {
      if (!raw.includes(option.id)) continue;
      if (option.exclusive) exclusive = true;
      selected.push(option.id);
      if ((exclusive && selected.length > 1) || (maxSelections && selected.length > maxSelections)) return "";
    }
    return selected;
  }
  if (typeof raw !== "string") return "";
  if (type === "single" || row) return fieldOptions(question, row).some(option => option.id === raw) ? raw : "";
  if (type === "rating") return /^[1-5]$/.test(raw) ? raw : "";
  if (type === "short" && /[\r\n\v\f\u0085\u2028\u2029]/.test(raw)) return "";
  return raw;
}

type Sources = Record<string, number | string | string[]>;

function matches(sources: Sources, { question, op, value }: SurveyPredicate) {
  const prior = sources[question];
  if (op === "lte") return typeof prior === "number" && prior <= value;
  if (op === "eq") return prior === value;
  return Array.isArray(prior) ? prior.some(id => value.includes(id)) : typeof prior === "string" && value.includes(prior);
}

function applies(sources: Sources, when?: SurveyCondition) {
  if (!when) return true;
  if (!("rules" in when)) return matches(sources, when);
  return when.op === "any" ? when.rules.some(rule => matches(sources, rule)) : when.rules.every(rule => matches(sources, rule));
}

// Render and validate the same choices. Keep the original definition intact
// so a change to an earlier answer can reveal options again.
function applicableQuestion(question: SurveyQuestion, sources: Sources) {
  if (!applies(sources, question.when)) return;
  if (question.type !== "single") return question;
  const options = question.options;
  if (!options?.length) return;
  let available: SurveyOption[] | undefined;
  for (let i = 0; i < options.length; i++) {
    const option = options[i];
    if (!applies(sources, option.when)) available ??= options.slice(0, i);
    else available?.push(option);
  }
  if (!available) return question;
  return available.length ? { ...question, options: available } : undefined;
}

type Field = { key: string; row?: SurveyRow; required: boolean; error: string; tooLong?: true };

export interface AnswerPath {
  answers: Answers;
  visible: { question: SurveyQuestion; fields: Field[]; error: string; number: number; material?: SurveyQuestion }[];
  eligible: number;
  answered: number;
}

// In a preview the whole edition supplies conditions and retains valid answers.
// Numbering, validation, progress and passage review belong only to this page.
export function answerPath(questions: SurveyQuestion[], input: Answers, language: SurveyLanguage = "zh", page?: SurveyPage): AnswerPath {
  const answers: Answers = Object.create(null);
  const sources: Sources = Object.create(null);
  const visible: AnswerPath["visible"] = [];
  let eligible = 0;
  let answered = 0;
  let number = 0;
  let material: SurveyQuestion | undefined;
  for (const original of questions) {
    const question = applicableQuestion(original, sources);
    if (!question) continue;
    const { type, required } = question;
    // Resolve all row conditions before adding any sources from this block.
    const fields: Field[] = [];
    if (isGridType(type)) {
      for (const row of question.rows ?? []) {
        if (applies(sources, row.when)) {
          fields.push({ key: answerKey(question, row), row, required: row.required ?? required, error: "" });
        }
      }
      if (!fields.length) continue;
    } else if (type !== "material") {
      fields.push({ key: question.id, required, error: "" });
    }
    const here = !page || page.questions.includes(original);
    const limit = type === "short" || type === "long" ? textLimits[type] : 0;
    for (const field of fields) {
      const { key, row } = field;
      const value = Object.prototype.hasOwnProperty.call(input, key) ? currentAnswer(question, row, input[key]) : "";
      if (value.length) {
        answers[key] = value;
        if (type === "rating") sources[key] = Number(value);
        else if (row || type === "single" || type === "multiple") sources[key] = value;
      }
      if (!here) continue;
      const filled = typeof value === "string" ? Boolean(value.trim()) : value.length > 0;
      if (filled) answered++;
      if (limit && typeof value === "string" && tooLong(value, limit)) {
        field.tooLong = true;
        field.error = language === "en" ? `Please use no more than ${limit} characters.` : `请将回答缩短到 ${limit} 字以内`;
      } else if (field.required && !filled) {
        field.error = language === "en" ? row ? "Please answer this row." : "Please answer this question."
          : row ? "请回答这一行" : "请回答这道题";
      }
    }
    if (!here) continue;
    eligible += fields.length;
    if (type === "material") material = question;
    else number++;
    visible.push({ question, fields, number, material, error: fields.find(field => field.error)?.error ?? "" });
  }
  return { visible, answers, eligible, answered };
}

export function submittedAnswers(answers: Answers): Answers {
  const result: Answers = {};
  for (const id in answers) {
    if (!Object.prototype.hasOwnProperty.call(answers, id)) continue;
    const answer = answers[id];
    const value = typeof answer === "string" ? answer.trim() : answer;
    if (value.length) result[id] = value;
  }
  return result;
}

export function submission(answers: Answers, submissionId: string, client?: SurveySubmission["client"], individual?: true): SurveySubmission {
  const body: SurveySubmission = { submissionId, consented: true, answers: submittedAnswers(answers) };
  if (individual) {
    body.individual = true;
    if (client) body.client = client;
  }
  return body;
}

export type SavedResponse = { expiresAt: string; response: ResponseDraft | SurveySubmission };

export function decodeResponse(raw: string | SavedResponse, now: number): SavedResponse | null {
  const record = typeof raw === "string" ? JSON.parse(raw) as SavedResponse : raw;
  if (!(Date.parse(record?.expiresAt) > now)) return null;
  const value = record.response;
  if (!value?.answers || typeof value.answers !== "object" || Array.isArray(value.answers)) return null;
  if (typeof value.consented !== "boolean") return null;
  if (value.individual !== undefined && (value.individual !== true || !value.consented)) return null;
  if ("submissionId" in value) {
    if (!value.consented || typeof value.submissionId !== "string") return null;
    if (value.client !== undefined && value.client !== "web" && value.client !== "wechat") return null;
  }
  return record;
}
