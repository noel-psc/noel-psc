import type { SurveyDefinition, SurveyEdition, SurveyLanguage, SurveyOption, SurveyQuestion, SurveyRow } from "./api";
import { pastedTitles } from "./contentEditing";
import { isGridType } from "./core/fields";
import { imageCount, maxFields, maxImages, maxRows, maxScale, needsVersionTwo, optionTitleLimit } from "./surveyModel";

export const optionLimit = 30;
export const questionLimit = 40;

function needsVersionThree(q: SurveyQuestion) {
  return q.reverse || q.shuffleGroup || q.shuffleOptions || q.label !== undefined || q.alternative !== undefined || q.correct || q.quote || q.marks || q.image || q.bodyMarks ||
    q.options?.some(option => option.code || option.when || option.marks || option.image) ||
    q.rows?.some(row => row.reverse || row.marks || row.image || row.special?.code || row.special?.marks || row.special?.image);
}

// Existing files keep their format until the author actually uses a new feature.
// Starting an English edition reuses the immutable pages and their original IDs.
export function replaceEdition(definition: SurveyDefinition, language: SurveyLanguage, { title, pages, dimensions }: SurveyEdition): SurveyDefinition {
  if (language === "en") {
    const english: SurveyEdition = { title, pages };
    if (dimensions) english.dimensions = dimensions;
    return { ...definition, format: "noel-survey/3", english };
  }
  let format = definition.format;
  if (format !== "noel-survey/3") {
    const { questions } = pages[0];
    if (dimensions || pages.length > 1 || questions.some(needsVersionThree)) format = "noel-survey/3";
    else if (format === "noel-survey/1" && questions.some(needsVersionTwo)) format = "noel-survey/2";
  }
  const next = { ...definition, format, title, pages };
  if (dimensions) next.dimensions = dimensions;
  else delete next.dimensions;
  return next;
}

export function makeOption(title = ""): SurveyOption {
  return { id: `o_${crypto.randomUUID().replaceAll("-", "")}`, title };
}

export function makeRow(title = ""): SurveyRow {
  return { id: `r_${crypto.randomUUID().replaceAll("-", "")}`, title };
}

type Model = SurveyQuestion["type"] | SurveyQuestion;

export function insertionIssue(model: Model, count: number, remaining: number, images = 0) {
  if (count >= questionLimit) return `题目和材料合计最多 ${questionLimit} 个内容块。`;
  if (typeof model !== "string") {
    if (model.alternative !== undefined) return "每个语言版本只能有一处双正文材料，不能复制这份材料。";
    if (images + imageCount([model]) > maxImages) return `复制后图片超过 ${maxImages} 处，请先移除部分图片。`;
  }
  const type = typeof model === "string" ? model : model.type;
  if (type === "material") return;
  if (!remaining) return `全卷已达 ${maxFields} 个作答项。`;
  const needed = typeof model === "string" ? 1 : model.rows?.length ?? 1;
  if (needed > remaining) return `全卷最多 ${maxFields} 个作答项，还可添加 ${remaining} 个。`;
}

export function makeQuestion(model: Model, language: SurveyLanguage = "zh"): SurveyQuestion {
  const id = `q_${crypto.randomUUID().replaceAll("-", "")}`;
  // Row and option identities are scoped to their question. A new parent ID
  // isolates the copy while its own conditions still point to earlier blocks.
  if (typeof model !== "string") {
    const copy = { ...model, id };
    delete copy.shuffleGroup;
    return copy;
  }
  const grid = isGridType(model);
  const choice = model === "single" || model === "multiple" || grid;
  const options = model === "scale" ? (language === "en"
    ? ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"]
    : ["完全不同意", "不同意", "中立", "同意", "完全同意"]).map(makeOption) :
    choice ? [makeOption(), makeOption()] : undefined;
  return {
    id, type: model, title: "", required: model === "rating" || choice,
    ...(options && { options }),
    ...(grid && { rows: [makeRow()] }),
    ...(model === "material" && { body: "" }),
  };
}

export function rowIssue(count: number, remaining: number, added = 1) {
  if (count + added > maxRows) return `每题最多 ${maxRows} 行。`;
  if (added && !remaining) return `全卷已达 ${maxFields} 个作答项。`;
  if (added > remaining) return `全卷最多 ${maxFields} 个作答项，还可添加 ${remaining} 行。`;
}

export function optionIssue(type: SurveyQuestion["type"], count: number) {
  if (type === "scale" && count > maxScale) return `量表最多 ${maxScale} 列。`;
  if (count > optionLimit) return isGridType(type) ? `每题最多 ${optionLimit} 列。` : `每题最多 ${optionLimit} 个选项。`;
}

// Reuse blank slots without disturbing their identities, settings or incoming
// references. Check the whole edit before generating IDs or changing any data.
function pastePlan(items: { title: string }[], index: number, text: string, start: number, end: number,
  label: string, limit: number) {
  const current = items[index];
  const lines = text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length) return;
  lines[0] = current.title.slice(0, start) + lines[0];
  lines[lines.length - 1] += current.title.slice(end);
  if (lines.some(line => line.length > limit && (line.length > 2 * limit || Array.from(line).length > limit))) {
    return `有${label}超过 ${limit} 字。请缩短后重新粘贴。`;
  }
  let reuse = 1;
  while (reuse < lines.length && index + reuse < items.length && !items[index + reuse].title.trim()) reuse++;
  return { lines, reuse };
}

export function pasteOptions(options: SurveyOption[], index: number, text: string, start: number, end: number,
  type: SurveyQuestion["type"] = "single") {
  const plan = pastePlan(options, index, text, start, end, "选项", optionTitleLimit);
  if (!plan || typeof plan === "string") return plan;
  const { lines, reuse } = plan;
  const issue = optionIssue(type, options.length + lines.length - reuse);
  if (issue) return `${issue}本次粘贴未生效。`;
  const inserted = pastedTitles(options, index, lines, reuse, start, end, makeOption);
  return { options: options.toSpliced(index, reuse, ...inserted), last: inserted[inserted.length - 1].id };
}

export function pasteRows(rows: SurveyRow[], index: number, text: string, start: number, end: number, remaining: number) {
  const plan = pastePlan(rows, index, text, start, end, "行标题", 300);
  if (!plan || typeof plan === "string") return plan;
  const { lines, reuse } = plan;
  const issue = rowIssue(rows.length, remaining, lines.length - reuse);
  if (issue) return `${issue}本次粘贴未生效。`;
  const inserted = pastedTitles(rows, index, lines, reuse, start, end, makeRow);
  return { rows: rows.toSpliced(index, reuse, ...inserted), last: inserted[inserted.length - 1].id };
}
