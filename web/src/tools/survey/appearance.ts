import type { SurveyAppearance, SurveyDefinition, SurveyEdition, SurveyStyle } from "./api";
import { imageCount } from "./surveyModel";

export const designNames = { album: "选片", walk: "漫步", letter: "回信" } satisfies Record<NonNullable<SurveyStyle["design"]>, string>;

// Recommendations are resolved when the author chooses a design, not at display time.
export const paperDesigns: readonly SurveyStyle[] = [
  {},
  { design: "album", palette: "cyanotype", progress: "bar" },
  { design: "walk", layout: "focus" },
  { design: "letter", palette: "letter", font: "serif", progress: "hidden" },
];

export function applyPaperDesign(current: SurveyAppearance | undefined, style: SurveyStyle) {
  const next: SurveyAppearance = { ...style };
  if (current?.cover) next.cover = current.cover;
  if (current?.englishCover) next.englishCover = current.englishCover;
  return Object.keys(next).length ? next : undefined;
}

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
