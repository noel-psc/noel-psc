import type { SurveyDefinition, SurveyEdition } from "./api";
import { imageCount } from "./surveyModel";

// A cover is visible before consent. Check both editions even when a draft
// edit only inserts a group of questions into the currently active one.
export function coverConflict(definition: SurveyDefinition) {
  const { appearance, english } = definition;
  if (!appearance?.cover && !appearance?.englishCover) return;
  if (appearance.englishCover && !english) return { path: "appearance.englishCover", message: "添加英文封面前请先建立英文版。" };
  function used(edition: SurveyEdition, id: string) {
    return edition.pages.some(page => imageCount(page.questions, id) > 0);
  }
  for (const key of ["cover", "englishCover"] as const) {
    const image = appearance[key];
    if (image && (used(definition, image.id) || english && used(english, image.id))) {
      return { path: `appearance.${key}.id`, message: `${key === "cover" ? "中文" : "英文"}封面在同意前可见，不能使用题目或材料里的插图。请另选一张封面。` };
    }
  }
}

export function removeEnglishEdition(definition: SurveyDefinition) {
  const next = { ...definition };
  delete next.english;
  if (next.appearance?.englishCover) {
    next.appearance = { ...next.appearance };
    delete next.appearance.englishCover;
    if (!Object.keys(next.appearance).length) delete next.appearance;
  }
  return next;
}
