import type { SurveyBatch, SurveyDimensionStats, SurveyLanguage, SurveyQuestion, SurveyResults, SurveyRow } from "./api";
import { answerKey } from "./core/fields";
import { typeNames } from "./questionLabels";
import { scoredKeys, scoringItems, type ScoringItem } from "./scoring";
import { purposeNames } from "./studyData";
import { allQuestions, blockLabel, editionFor } from "./surveyModel";

export const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
type Statistic = SurveyResults["questions"][number];

interface ChoiceCount { id: string; title: string; count: number; score?: number }
type Direction = "正向" | "反向";

function direction(item: ScoringItem): Direction {
  return item.reverse ? "反向" : "正向";
}

export interface FieldSummary {
  id: string;
  row?: SurveyRow;
  eligible: number;
  answered: number;
  blank: number;
  skipped: number;
  base: number;
  special?: ChoiceCount;
  options: ChoiceCount[];
  stats?: { mean?: number; median?: number; deviation?: number; direction?: Direction; itemMean?: number };
}

export interface EditionSummary {
  title: string;
  language: SurveyLanguage;
  asOf: string;
  total: number;
  questions: SurveyQuestion[];
  groups: { question: SurveyQuestion; label: string; fields: FieldSummary[] }[];
  hasScoring: boolean;
  dimensions: {
    id: string;
    title: string;
    method: string;
    minimum: number;
    members: { field: string; label: string; title: string; weight: number; direction: Direction }[];
    stats?: SurveyDimensionStats;
  }[];
}

// Score bins are in frozen scale order, not option ID or display-text order.
// Walk the frequencies rather than constructing an observation per respondent.
function scoreStats(bins: { count: number }[], n: number, item?: ScoringItem): FieldSummary["stats"] {
  if (!n) return { direction: item && direction(item) };
  const sum = bins.reduce((sum, bin, i) => sum + (i + 1) * bin.count, 0);
  const mean = sum / n;
  const left = Math.floor((n - 1) / 2);
  const right = Math.floor(n / 2);
  let seen = 0, middle = 0, residual = 0;
  for (const [i, { count }] of bins.entries()) {
    const score = i + 1;
    if (seen <= left && left < seen + count) middle += score;
    if (seen <= right && right < seen + count) middle += score;
    seen += count;
    residual += count * (score - mean) ** 2;
  }
  const itemMean = item && (item.reverse ? ((item.levels + 1) * n - sum) / n : mean);
  return { mean, median: middle / 2, deviation: n > 1 ? Math.sqrt(residual / (n - 1)) : undefined,
    direction: item && direction(item), itemMean };
}

function summarizeField(q: SurveyQuestion, row: SurveyRow | undefined, stat: Statistic, total: number, item?: ScoringItem): FieldSummary {
  const { id, eligible, answered, optionCounts, distribution } = stat;
  const special = row?.special && { id: row.special.id, title: row.special.title, count: optionCounts![row.special.id] };
  const base = answered - (special?.count ?? 0);
  const options = distribution ? distribution.map((count, i) => ({ id: String(i + 1), title: `${i + 1} 分`, count, score: i + 1 })) :
    q.options?.map(({ id, title }, i) => ({ id, title, count: optionCounts![id], score: q.type === "scale" ? i + 1 : undefined })) ?? [];
  const stats = q.type === "rating" || q.type === "scale" ? scoreStats(options, base, item) : undefined;
  return { id, row, eligible, answered, blank: eligible - answered, skipped: total - eligible, base, special, options, stats };
}

export function summarizeEdition(value: SurveyResults, language: SurveyLanguage): EditionSummary {
  const stats = value.study?.dimensions;
  return summarizeCounts(value, language, id => stats && Object.hasOwn(stats, id) ? stats[id] : undefined);
}

export function summarizeCounts(value: Pick<SurveyResults, "definition" | "asOf" | "total" | "questions">,
  language: SurveyLanguage, dimensionStats: (id: string) => SurveyDimensionStats | undefined): EditionSummary {
  const edition = editionFor(value.definition, language);
  const questions = allQuestions(edition);
  const counts = new Map(value.questions.map(item => [item.id, item]));
  const keys = scoredKeys(edition);
  const items = new Map<string, ScoringItem>();
  if (keys.size) for (const item of scoringItems(edition)) if (keys.has(item.field)) items.set(item.field, item);
  const groups = [];
  for (const [index, question] of questions.entries()) {
    if (question.type === "material") continue;
    const summarize = (row?: SurveyRow) => {
      const key = answerKey(question, row);
      return summarizeField(question, row, counts.get(key)!, value.total, items.get(key));
    };
    groups.push({ question, label: blockLabel(questions, index), fields: question.rows ? question.rows.map(summarize) : [summarize()] });
  }
  const dimensions = edition.dimensions?.map(d => ({
    id: d.id, title: d.title, method: d.method === "mean" ? "加权均分" : "加权总分", minimum: d.minimum ?? d.items.length,
    members: d.items.map(({ field, weight = 1 }) => {
      const item = items.get(field)!;
      return { field, label: item.label, title: item.title, weight, direction: direction(item) };
    }),
    stats: dimensionStats(d.id),
  })) ?? [];
  return { title: edition.title, language, questions, groups, asOf: value.asOf, total: value.total, hasScoring: keys.size > 0, dimensions };
}

// Author text may contain commas, quotes, line breaks or spreadsheet formulas.
// The tab remains inside the quoted cell and only guards formula-like prefixes.
export function cell(text: string) {
  const prefix = /^[\s\p{Cc}\p{Cf}]*[=+@＝＋－＠-]/u.test(text) ? "\t" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

// Each group includes its leading comma. Sparse rows keep the same width without
// duplicating counts on option or member rows.
function columns(headers: string[], ...values: (string | number | undefined)[]) {
  return (values.length ? `,${values.join(",")}` : "") + ",".repeat(headers.length - values.length);
}

export function summaryCsv(batch: Pick<SurveyBatch, "id" | "revision" | "purpose">, summary: EditionSummary) {
  const { hasScoring, dimensions } = summary;
  const fieldNames = ["作答项标识", "题号", "题型", "题干", "行标题"];
  const measures = ["已回收", "适用", "已答", "留空", "未触发", "作答率", "有效评分",
    ...hasScoring ? ["原分均值", "原分中位数", "原分样本标准差"] : ["均分", "中位数", "样本标准差"]];
  const choices = ["选项标识", "选项文字", hasScoring ? "原分" : "分值", "选择人数", "占比分母", "占比"];
  const scores = hasScoring ? ["计分方向", "题项分均值"] : [];
  const rules = dimensions.length ? ["维度标识", "维度名称", "权重", "计分方法", "题项数", "最低有效项数",
    "已出分份数", "未出分份数", "维度均分", "维度中位数", "维度样本标准差"] : [];
  const header = ["行类型", "批次尾号", "修订号", "用途", "语言", "统计时间", "问卷标题", ...fieldNames, ...measures, ...choices, ...scores, ...rules];
  const lines = [`\ufeff${header.join(",")}\r\n`];
  const meta = [batch.id.slice(-5), batch.revision, batch.purpose ? purposeNames[batch.purpose] : "", summary.language,
    summary.asOf, cell(summary.title)].join(",");
  const emptyMeasures = columns(measures);
  const emptyChoices = columns(choices);
  const emptyRules = columns(rules);
  const emptyScoring = columns(scores) + emptyRules;
  for (const { id, title, method, minimum, members, stats } of dimensions) {
    const name = cell(title);
    const values = columns(rules, id, name, undefined, method, members.length, minimum, stats?.scored, stats?.missing,
      stats?.mean?.toFixed(2), stats?.median?.toFixed(2), stats?.deviation?.toFixed(2));
    lines.push(`维度,${meta}${columns(fieldNames)}${columns(measures, summary.total)}${emptyChoices}${columns(scores)}${values}\r\n`);
    for (const member of members) {
      const item = columns(fieldNames, member.field, cell(member.label));
      const rule = columns(rules, id, name, member.weight);
      lines.push(`维度成员,${meta}${item}${emptyMeasures}${emptyChoices}${columns(scores, member.direction)}${rule}\r\n`);
    }
  }
  for (const { question, label, fields } of summary.groups) {
    const block = [cell(label), typeNames[question.type], cell(question.title)].join(",");
    for (const field of fields) {
      const { id, row, eligible, answered, blank, skipped, base, stats, special } = field;
      const common = `${meta},${id},${block},${row ? cell(row.title) : ""}`;
      const numbers = [summary.total, eligible, answered, blank, skipped, eligible ? percent.format(answered / eligible) : "",
        stats && base, stats?.mean?.toFixed(2), stats?.median?.toFixed(2), stats?.deviation?.toFixed(2)];
      const scoring = stats?.direction ? columns(scores, stats.direction, stats.itemMean?.toFixed(2)) + emptyRules : emptyScoring;
      lines.push(`作答项,${common},${numbers.join(",")}${emptyChoices}${scoring}\r\n`);
      for (const option of field.options) {
        const values = [option.id, cell(option.title), option.score, option.count, base, base ? percent.format(option.count / base) : ""];
        lines.push(`选项,${common}${emptyMeasures},${values.join(",")}${emptyScoring}\r\n`);
      }
      if (special) lines.push(`特殊选项,${common}${emptyMeasures},${special.id},${cell(special.title)},,${special.count},,${emptyScoring}\r\n`);
    }
  }
  return lines;
}
