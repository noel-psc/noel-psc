import type { SurveyOption, SurveyQuestion, SurveyRow } from "../api";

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

export function compactScale({ type, options, rows }: SurveyQuestion): boolean {
  return type === "scale" && !!options && options.length >= 2 && options.length <= 6 &&
    !rows?.some(row => row.special?.image) &&
    options.every(option => !option.image && /^[^\r\n\v\f\u0085\u2028\u2029]{0,28}$/u.test(option.title));
}
