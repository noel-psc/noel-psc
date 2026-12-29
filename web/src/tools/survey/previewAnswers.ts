import type { SurveyDefinition, SurveyEdition, SurveyLanguage, SurveyRecord } from "./api";
import { submittedAnswers, type AnswerPath } from "./core/answers";
import { answerKey, fieldOptions } from "./core/fields";
import { hasShuffle } from "./shuffle";
import { scoreTrial } from "./scoring";
import { editionFor } from "./surveyModel";

// The workspace owns both passages. Use the chosen one for the page and its
// review dialog, without modifying the editable document or starting a session.
export function previewEdition(definition: SurveyDefinition, language: SurveyLanguage, variant: "A" | "B",
  edition = editionFor(definition, language)): SurveyEdition {
  if (variant === "A") return edition;
  const index = edition.pages.findIndex(page => page.questions.some(q => q.alternative !== undefined));
  if (index === -1) return edition;
  const pages = edition.pages.slice();
  const page = pages[index];
  pages[index] = { ...page, questions: page.questions.map(q => q.alternative === undefined ? q : {
    ...q, body: q.alternative, bodyMarks: q.alternativeMarks, image: q.alternativeImage,
  }) };
  return { ...edition, pages };
}

export type TrialRecord = Pick<SurveyRecord, "language" | "variant" | "quote" | "fields" | "scores" | "score" | "order" | "dimensions">;

// The source edition supplies page boundaries and frozen choice order. The final
// path is in display order after removing any branches invalidated by edits.
// A trial has no receipt, client, timings or real assignment. Even quoted text
// contributes only its answer status to the standard analysis record.
export function previewRecord(edition: SurveyEdition, path: AnswerPath, language: SurveyLanguage,
  variant: "A" | "B", quote: TrialRecord["quote"] = "unset"): TrialRecord {
  const fields: TrialRecord["fields"] = Object.create(null);
  const scores: TrialRecord["scores"] = Object.create(null);
  const record: TrialRecord = { language, quote, fields, scores, score: 0 };
  const answers = submittedAnswers(path.answers);
  const pageById = hasShuffle(edition) ? new Map<string, string[]>() : undefined;
  if (pageById) record.order = { pages: edition.pages.map(() => []), options: Object.create(null) };
  for (const [page, { questions }] of edition.pages.entries()) for (const q of questions) {
    pageById?.set(q.id, record.order!.pages[page]);
    if (q.type === "material") continue;
    if (q.rows) for (const row of q.rows) fields[answerKey(q, row)] = { status: "skipped", code: 98 };
    else fields[q.id] = { status: "skipped", code: 98 };
    // The service stores multi-select values in published option order. Only
    // order.options should reveal the draw, never the values saved for a check.
    const value = answers[q.id];
    if (q.shuffleOptions && Array.isArray(value) && value.length > 1) {
      const selected: string[] = [];
      for (const option of q.options!) if (value.includes(option.id)) selected.push(option.id);
      answers[q.id] = selected;
    }
  }
  for (const { question: q, fields: visible } of path.visible) {
    if (record.order) {
      pageById!.get(q.id)!.push(q.id);
      if (q.shuffleOptions) record.order.options[q.id] = q.options!.map(o => o.id);
    }
    if (q.alternative !== undefined) record.variant = variant;
    for (const { key, row } of visible) {
      if (!Object.hasOwn(answers, key)) {
        fields[key] = { status: "blank", code: 99 };
        continue;
      }
      const value = answers[key];
      const field: TrialRecord["fields"][string] = { status: "answered" };
      if (q.type !== "short" && q.type !== "long") {
        field.value = value;
        const code = typeof value === "string" && fieldOptions(q, row).find(o => o.id === value)?.code;
        if (code) field.code = code;
      }
      fields[key] = field;
      if (q.correct) {
        scores[key] = value === q.correct ? 1 : 0;
        record.score += scores[key];
      }
    }
  }
  const dimensions = scoreTrial(edition, fields);
  if (dimensions) record.dimensions = dimensions;
  return record;
}
