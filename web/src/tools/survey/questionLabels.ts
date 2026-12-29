import type { SurveyCondition, SurveyOption, SurveyPredicate, SurveyQuestion, SurveyRow } from "./api";
import { fieldOptions } from "./core/fields";
import { blockLabel } from "./surveyModel";

export const typeNames = {
  single: "单选", multiple: "多选", rating: "评分", short: "短答", long: "长答",
  matrix: "单选矩阵", matrix_multiple: "多选矩阵", scale: "量表", material: "阅读材料",
};

export function triggerLabel(option: SurveyOption, index: number, row?: SurveyRow) {
  return option.title.trim() || (row?.special?.id === option.id ? "特殊选项（未填写）" : `选项 ${index + 1}（未填写）`);
}

function predicateText(rule: SurveyPredicate, questions: SurveyQuestion[]) {
  const [id, rowId] = rule.question.split(".");
  const index = questions.findIndex(source => source.id === id);
  const source = questions[index];
  let label = blockLabel(questions, index);
  if (rule.op === "lte") {
    const range = rule.value === 1 ? "1" : `1–${rule.value}`;
    return `${label}选 ${range} 分`;
  }
  const rowIndex = source.rows?.findIndex(item => item.id === rowId) ?? -1;
  const row = source.rows?.[rowIndex];
  if (row) {
    const title = row.title.trim();
    label += `第 ${rowIndex + 1} 行${title ? `「${title}」` : ""}`;
  }
  const options = fieldOptions(source, row);
  function choice(id: string) {
    const at = options.findIndex(option => option.id === id);
    return `「${triggerLabel(options[at], at, row)}」`;
  }
  return `${label}选${rule.op === "eq" ? choice(rule.value) : rule.value.map(choice).join("或")}`;
}

export function conditionText(when: SurveyCondition, questions: SurveyQuestion[]) {
  if (!("rules" in when)) return `${predicateText(when, questions)}时显示`;
  const rules = when.rules.map(rule => predicateText(rule, questions)).join("，");
  return `${when.op === "any" ? "满足任一条件" : "条件全部满足"}时显示（${rules}）`;
}
