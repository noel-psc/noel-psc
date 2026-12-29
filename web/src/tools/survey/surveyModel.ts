import type { SurveyCondition, SurveyDefinition, SurveyEdition, SurveyLanguage, SurveyOption, SurveyPredicate, SurveyQuestion, SurveyRow } from "./api";

export const maxRows = 20;
export const maxFields = 200;
export const maxScale = 10;
export const materialLimit = 8000;
export const maxPages = 12;
export const questionTitleLimit = 600;
export const optionTitleLimit = 240;
export const questionLabelLimit = 24;
export const noticeLimit = 2000;

export function editionFor(definition: SurveyDefinition, language: SurveyLanguage): SurveyEdition {
  return language === "en" && definition.english ? definition.english : definition;
}

export function allQuestions({ pages }: SurveyEdition): SurveyQuestion[] {
  return pages.length === 1 ? pages[0].questions : pages.flatMap(page => page.questions);
}

export function isGridType(type: string): type is "matrix" | "matrix_multiple" | "scale" {
  return type === "matrix" || type === "matrix_multiple" || type === "scale";
}

export function isMultipleType(type: string): type is "multiple" | "matrix_multiple" {
  return type === "multiple" || type === "matrix_multiple";
}

// A dot cannot occur in either ID. The same key names a condition source,
// a response field and its frozen statistic; the block itself has no answer.
export function answerKey(q: SurveyQuestion, row?: SurveyRow) {
  return row ? `${q.id}.${row.id}` : q.id;
}

export function fieldOptions(q: SurveyQuestion, row?: SurveyRow): SurveyOption[] {
  const options = q.options ?? [];
  return row?.special ? [...options, row.special] : options;
}

export function answerFieldCount(questions: SurveyQuestion[]) {
  let count = 0;
  for (const q of questions) if (q.type !== "material") count += q.rows?.length ?? 1;
  return count;
}

export function predicates(when?: SurveyCondition): SurveyPredicate[] {
  return !when ? [] : "rules" in when ? when.rules : [when];
}

export function blockPosition(questions: SurveyQuestion[], index: number) {
  const material = questions[index].type === "material";
  let number = 1;
  for (let i = 0; i < index; i++) if ((questions[i].type === "material") === material) number++;
  return { number, label: questions[index].label ?? (material ? `材料 ${number}` : `第 ${number} 题`) };
}

export function blockLabel(questions: SurveyQuestion[], index: number) {
  return blockPosition(questions, index).label;
}

export function questionCount(questions: SurveyQuestion[]) {
  return questions.reduce((count, q) => q.type === "material" ? count : count + 1, 0);
}

export function surveySize(questions: SurveyQuestion[]) {
  const count = questionCount(questions);
  const materials = questions.length - count;
  const fields = answerFieldCount(questions);
  const noun = questions.some(q => q.label) ? "个题块" : "题";
  return `${count} ${noun}${fields !== count ? `，${fields} 个作答项` : ""}${materials ? `，${materials} 份材料` : ""}`;
}

export function needsVersionTwo(q: SurveyQuestion) {
  return isGridType(q.type) || q.type === "material" || q.maxSelections !== undefined ||
    q.when?.op === "in" || q.when?.op === "any" || q.when?.op === "all" ||
    q.options?.some(option => option.exclusive) === true;
}
