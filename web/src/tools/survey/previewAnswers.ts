import type { SurveyDefinition, SurveyEdition, SurveyLanguage } from "./api";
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
  pages[index] = { ...page, questions: page.questions.map(q => q.alternative === undefined ? q : { ...q, body: q.alternative }) };
  return { title: edition.title, pages };
}
