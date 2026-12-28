import type { SurveyCondition, SurveyQuestion } from "./api";

export const typeNames = { single: "单选", multiple: "多选", rating: "评分", short: "短答", long: "长答" };

export function conditionText(when: SurveyCondition, questions: SurveyQuestion[]) {
  const index = questions.findIndex(source => source.id === when.question);
  if (when.op === "lte") {
    const range = when.value === 1 ? "1" : `1–${when.value}`;
    return `第 ${index + 1} 题选 ${range} 分时显示`;
  }
  const options = questions[index].options!;
  const choice = options.findIndex(option => option.id === when.value);
  const label = options[choice].title.trim() || `选项 ${choice + 1}（未填写）`;
  return `第 ${index + 1} 题选「${label}」时显示`;
}
