import type { SurveyDefinition, SurveyEdition, SurveyLanguage, SurveyQuestion, SurveyRecord } from "./api";
import { submittedAnswers, type AnswerPath } from "./core/answers";
import { answerKey, fieldOptions } from "./core/fields";
import { editionFor } from "./surveyModel";

// The workspace owns both passages. Use the chosen one for the page and its
// review dialog, without modifying the editable document or starting a session.
export function previewEdition(definition: SurveyDefinition, language: SurveyLanguage, variant: "A" | "B"): SurveyEdition {
  const edition = editionFor(definition, language);
  if (variant === "A") return edition;
  const index = edition.pages.findIndex(page => page.questions.some(q => q.alternative !== undefined));
  if (index === -1) return edition;
  const pages = edition.pages.slice();
  const page = pages[index];
  pages[index] = { ...page, questions: page.questions.map(q => q.alternative === undefined ? q : {
    ...q, body: q.alternative, bodyMarks: q.alternativeMarks, image: q.alternativeImage,
  }) };
  return { title: edition.title, pages };
}

export type TrialRecord = Pick<SurveyRecord, "language" | "variant" | "quote" | "fields" | "scores" | "score">;

// Project the final path, never the editable inputs or an earlier page's answers.
// A trial has no receipt, client, timings or real assignment. Even quoted text
// contributes only its answer status to the standard analysis record.
export function previewRecord(questions: SurveyQuestion[], path: AnswerPath, language: SurveyLanguage,
  variant: "A" | "B", quote: TrialRecord["quote"] = "unset"): TrialRecord {
  const fields: TrialRecord["fields"] = Object.create(null);
  const scores: TrialRecord["scores"] = Object.create(null);
  const record: TrialRecord = { language, quote, fields, scores, score: 0 };
  const answers = submittedAnswers(path.answers);
  for (const q of questions) {
    if (q.type === "material") continue;
    if (q.rows) for (const row of q.rows) fields[answerKey(q, row)] = { status: "skipped", code: 98 };
    else fields[q.id] = { status: "skipped", code: 98 };
  }
  for (const { question: q, fields: visible } of path.visible) {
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
  return record;
}
