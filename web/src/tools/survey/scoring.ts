import type { SurveyDimensionScore, SurveyEdition, SurveyQuestion, SurveyRecord, SurveyRow } from "./api";
import { answerKey } from "./core/fields";
import { allQuestions, blockLabel } from "./surveyModel";

export const maxDimensions = 32;
export const maxReferences = 400;
export const maxDimensionTitle = 80;
export const maxWeight = 100;

export interface ScoringItem {
  field: string;
  label: string;
  title: string;
  question: SurveyQuestion;
  row?: SurveyRow;
  levels: number;
  reverse: boolean;
}

// Do not infer a numeric scale from text, a matrix column or a choice ID.
export function scoringItems(edition: SurveyEdition): ScoringItem[] {
  const items: ScoringItem[] = [];
  const questions = allQuestions(edition);
  for (const [index, question] of questions.entries()) {
    if (question.type !== "rating" && question.type !== "scale") continue;
    const label = blockLabel(questions, index);
    if (question.type === "rating") {
      items.push({ field: question.id, label, title: question.title, question, levels: 5, reverse: !!question.reverse });
    } else {
      for (const [i, row] of question.rows!.entries()) {
        items.push({ field: answerKey(question, row), label: `${label}第 ${i + 1} 行`, title: row.title,
          question, row, levels: question.options!.length, reverse: !!row.reverse });
      }
    }
  }
  return items;
}

export function scoredKeys({ pages, dimensions }: SurveyEdition) {
  const keys = new Set<string>();
  if (dimensions) for (const d of dimensions) for (const item of d.items) keys.add(item.field);
  for (const page of pages) for (const q of page.questions) {
    if (q.reverse) keys.add(q.id);
    if (q.type === "scale") for (const row of q.rows!) if (row.reverse) keys.add(answerKey(q, row));
  }
  return keys;
}

// Resizing a scale is safe when a dimension consists solely of rows of that scale.
export function scoringConflict({ dimensions }: SurveyEdition, id: string, change: "resize" | "remove" | SurveyRow) {
  if (!dimensions) return;
  const prefix = `${id}.`;
  const affected = dimensions.filter(({ items }) => {
    if (typeof change !== "string") return items.some(({ field }) => field === prefix + change.id);
    if (change === "resize") return items.some(({ field }) => field.startsWith(prefix)) &&
      items.some(({ field }) => !field.startsWith(prefix));
    return items.some(({ field }) => field === id || field.startsWith(prefix));
  });
  if (!affected.length) return;
  const names = affected.slice(0, 3).map(d => `「${d.title}」`).join("、");
  const list = affected.length > 3 ? `${names}等 ${affected.length} 个维度` : names;
  const reason = change === "resize" ? `改变列数后，${list}中的题项档数将不一致` :
    `${change === "remove" ? "本题" : "本行"}参与${list}`;
  return `${reason}。请先在「问卷操作 → 研究计分」中移除引用。`;
}

// The same validation runs when a file is read, a dimension is edited and a
// change elsewhere in the questionnaire would make a reference invalid.
export function scoringIssue(edition: SurveyEdition): { path: string; message: string } | undefined {
  const { dimensions } = edition;
  if (!dimensions) return;
  if (!dimensions.length || dimensions.length > maxDimensions) {
    return { path: "dimensions", message: `每版可设置 1 至 ${maxDimensions} 个维度，不设维度时请省略 dimensions。` };
  }
  const fields = new Map(scoringItems(edition).map(item => [item.field, item.levels]));
  const titles = new Set<string>();
  const ids = new Set<string>();
  let references = 0;
  for (const [i, d] of dimensions.entries()) {
    function issue(at: string, reason: string) {
      return { path: `dimensions[${i}].${at}`, message: `${d.title ? `维度「${d.title}」` : `第 ${i + 1} 个维度`}：${reason}` };
    }
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(d.id)) return issue("id", "标识请用小写字母开头，只含小写字母、数字和下划线，最多 64 个字符。");
    if (ids.has(d.id)) return issue("id", "标识在本版重复，请另取一个标识。");
    if (!d.title || d.title.trim() !== d.title || /[\r\n\v\f\u0085\u2028\u2029\uD800-\uDFFF]/u.test(d.title) ||
        (d.title.length > maxDimensionTitle && Array.from(d.title).length > maxDimensionTitle)) {
      return issue("title", `名称需为 1 至 ${maxDimensionTitle} 字，不能换行或在首尾留空白。`);
    }
    if (titles.has(d.title)) return issue("title", "名称在本版重复，请换一个名称。");
    ids.add(d.id);
    titles.add(d.title);
    if (d.method !== "mean" && d.method !== "sum") return issue("method", "请选择均分或总分。");
    if (d.items.length < 2 || d.items.length > 200) return issue("items", "每个维度需要 2 至 200 个不同的作答项。");
    references += d.items.length;
    if (references > maxReferences) return issue("items", `本版各维度合计最多引用 ${maxReferences} 次作答项。`);
    if (d.minimum !== undefined) {
      if (d.method !== "mean") return issue("minimum", "总分要求全部有效，请省略最低有效项数。");
      if (!Number.isInteger(d.minimum) || d.minimum < 1 || d.minimum > d.items.length) {
        return issue("minimum", `最低有效项数为 1 至 ${d.items.length} 的整数，省略时要求全部有效。`);
      }
    }
    let levels: number | undefined;
    const seen = new Set<string>();
    for (const [j, { field, weight }] of d.items.entries()) {
      const at = `items[${j}]`;
      if (seen.has(field)) return issue(`${at}.field`, `第 ${j + 1} 项重复引用同一个作答项，请用权重调整占比。`);
      seen.add(field);
      const count = fields.get(field);
      if (!count) return issue(`${at}.field`, `第 ${j + 1} 项只能引用本版已有的评分题或量表行。请核对题目或行标识。`);
      if (levels !== undefined && count !== levels) {
        return issue(`${at}.field`, `第 ${j + 1} 项为 ${count} 档，与第一项的 ${levels} 档不一致。请改选相同档数的题目或行。`);
      }
      levels = count;
      if (weight !== undefined && (!Number.isInteger(weight) || weight < 1 || weight > maxWeight)) {
        return issue(`${at}.weight`, `第 ${j + 1} 项的权重须为 1 至 ${maxWeight} 的整数。`);
      }
    }
  }
}

// The caller owns fresh, redacted fields. Annotate them without changing the
// selected IDs used by conditions, objective scoring or the saved path check.
export function scoreTrial(edition: SurveyEdition, fields: SurveyRecord["fields"]): SurveyRecord["dimensions"] {
  const keys = scoredKeys(edition);
  if (!keys.size) return;
  for (const { field, row, levels, question, reverse } of scoringItems(edition)) {
    if (!keys.has(field)) continue;
    const entry = fields[field];
    if (typeof entry.value !== "string") continue;
    const raw = row ? question.options!.findIndex(option => option.id === entry.value) + 1 : Number(entry.value);
    if (!raw) continue; // A row special has no numeric level, with or without an analysis code.
    entry.rawScore = raw;
    entry.itemScore = reverse ? levels + 1 - raw : raw;
  }
  if (!edition.dimensions) return;
  const result: Record<string, SurveyDimensionScore> = Object.create(null);
  for (const d of edition.dimensions) {
    const facts: SurveyDimensionScore = { valid: 0, weight: 0, weightedSum: 0 };
    for (const { field, weight = 1 } of d.items) {
      const score = fields[field].itemScore;
      if (score === undefined) continue;
      facts.valid++;
      facts.weight += weight;
      facts.weightedSum += score * weight;
    }
    if (facts.valid >= (d.minimum ?? d.items.length)) {
      facts.score = d.method === "sum" ? facts.weightedSum : facts.weightedSum / facts.weight;
    }
    result[d.id] = facts;
  }
  return result;
}
