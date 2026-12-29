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

// A short label can fit under a score in roughly two lines. A shared key
// keeps longer wording intact without breaking a scale into multiple tracks.
function exceedsLabelWidth(title: string, limit: number) {
  let width = 0;
  for (const char of title) {
    width += char >= " " && char <= "~" ? 1 : 2;
    if (width > limit || /[\r\n\v\f\u0085\u2028\u2029]/.test(char)) return true;
  }
  return false;
}

export function scaleLayout({ type, options, rows }: SurveyQuestion, visibleRows: number): "inline" | "shared" | "list" {
  if (type !== "scale" || !options || options.length < 2 || options.length > 6 ||
    rows?.some(row => row.special?.image) || options.some(option => option.image)) return "list";
  if (options.some(option => exceedsLabelWidth(option.title, 10))) return visibleRows > 1 ? "shared" : "list";
  return "inline";
}

// Repeated categorical answers keep their own words, never invented scores.
// Leave mixed rows and incomplete groups in the ordinary list.
export function matrixColumns({ type, options, rows }: SurveyQuestion): 1 | 2 | 3 {
  if (type !== "matrix" || !options?.length || rows?.some(r => r.special || r.image) ||
    options.some(o => o.image || exceedsLabelWidth(o.title, 18))) return 1;
  if (options.length % 3 === 0) return 3;
  return options.length % 2 === 0 ? 2 : 1;
}
