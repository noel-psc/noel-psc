import type { SurveyEdition, SurveyQuestion, SurveyRecord, SurveyRow } from "./api";
import { answerKey, fieldOptions } from "./core/fields";
import { triggerLabel } from "./questionLabels";
import { allQuestions, blockLabel } from "./surveyModel";

export interface RecordField {
  key: string;
  question: SurveyQuestion;
  row?: SurveyRow;
  label: string;
  page: number;
}

// A shared identifier is meaningful only within its own frozen language edition.
export function recordFields(edition: SurveyEdition): RecordField[] {
  const questions = allQuestions(edition);
  const fields: RecordField[] = [];
  let index = 0;
  for (const [p, page] of edition.pages.entries()) for (const q of page.questions) {
    const label = blockLabel(questions, index++);
    if (q.type === "material") continue;
    if (q.rows) {
      for (const [i, row] of q.rows.entries()) {
        fields.push({ key: answerKey(q, row), question: q, row, label: `${label} 第 ${i + 1} 行`, page: p + 1 });
      }
    } else fields.push({ key: q.id, question: q, label, page: p + 1 });
  }
  return fields;
}

// Text is loaded separately only for an explicit internal read. Never infer
// permission to reproduce it from an answer or quotation status.
export function answerText(q: SurveyQuestion, field: SurveyRecord["fields"][string], row?: SurveyRow) {
  if (field.status === "skipped") return "未触发";
  if (field.status === "blank") return "留空";
  if (q.type === "short" || q.type === "long") return "已填写文字";
  const { value } = field;
  if (q.type === "rating") return `${value} 分`;
  const options = fieldOptions(q, row);
  if (Array.isArray(value)) {
    const selected: string[] = [];
    for (const [i, option] of options.entries()) if (value.includes(option.id)) selected.push(triggerLabel(option, i, row));
    return selected.join("、");
  }
  const at = options.findIndex(o => o.id === value);
  const title = triggerLabel(options[at], at, row);
  if (q.type !== "scale") return title;
  if (row?.special?.id === value) return `${title}（不计分）`;
  return title === String(at + 1) ? `${at + 1} 分` : `${at + 1} 分 · ${title}`;
}
