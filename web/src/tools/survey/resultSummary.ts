import type { SurveyBatch, SurveyLanguage, SurveyQuestion, SurveyResults, SurveyRow } from "./api";
import { answerKey } from "./core/fields";
import { typeNames } from "./questionLabels";
import { purposeNames } from "./studyData";
import { allQuestions, blockLabel, editionFor } from "./surveyModel";

export const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
type Statistic = SurveyResults["questions"][number];

interface ChoiceCount { id: string; title: string; count: number; score?: number }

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
  stats?: { mean?: number; median?: number; deviation?: number };
}

export interface EditionSummary {
  title: string;
  language: SurveyLanguage;
  asOf: string;
  total: number;
  questions: SurveyQuestion[];
  groups: { question: SurveyQuestion; label: string; fields: FieldSummary[] }[];
}

// Score bins are in frozen scale order, not option ID or display-text order.
// Walk the frequencies rather than constructing an observation per respondent.
function scoreStats(bins: { count: number }[], n: number) {
  if (!n) return { mean: undefined, median: undefined, deviation: undefined };
  const mean = bins.reduce((sum, bin, i) => sum + (i + 1) * bin.count, 0) / n;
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
  return { mean, median: middle / 2, deviation: n > 1 ? Math.sqrt(residual / (n - 1)) : undefined };
}

function summarizeField(q: SurveyQuestion, row: SurveyRow | undefined, stat: Statistic, total: number): FieldSummary {
  const { id, eligible, answered, optionCounts, distribution } = stat;
  const special = row?.special && { id: row.special.id, title: row.special.title, count: optionCounts![row.special.id] };
  const base = answered - (special?.count ?? 0);
  const options = distribution ? distribution.map((count, i) => ({ id: String(i + 1), title: `${i + 1} 分`, count, score: i + 1 })) :
    q.options?.map(({ id, title }, i) => ({ id, title, count: optionCounts![id], score: q.type === "scale" ? i + 1 : undefined })) ?? [];
  const stats = q.type === "rating" || q.type === "scale" ? scoreStats(options, base) : undefined;
  return { id, row, eligible, answered, blank: eligible - answered, skipped: total - eligible, base, special, options, stats };
}

export function summarizeEdition(value: SurveyResults, language: SurveyLanguage): EditionSummary {
  const edition = editionFor(value.definition, language);
  const questions = allQuestions(edition);
  const counts = new Map(value.questions.map(item => [item.id, item]));
  const groups = [];
  for (const [index, question] of questions.entries()) {
    if (question.type === "material") continue;
    const summarize = (row?: SurveyRow) => summarizeField(question, row, counts.get(answerKey(question, row))!, value.total);
    groups.push({ question, label: blockLabel(questions, index), fields: question.rows ? question.rows.map(summarize) : [summarize()] });
  }
  return { title: edition.title, language, questions, groups, asOf: value.asOf, total: value.total };
}

// Author text may contain commas, quotes, line breaks or spreadsheet formulas.
// The tab remains inside the quoted cell and only guards formula-like prefixes.
function cell(text: string) {
  const prefix = /^[\s\p{Cc}\p{Cf}]*[=+@＝＋－＠-]/u.test(text) ? "\t" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

const measures = ["已回收", "适用", "已答", "留空", "未触发", "作答率", "有效评分", "均分", "中位数", "样本标准差"];
const choices = ["选项标识", "选项文字", "分值", "选择人数", "占比分母", "占比"];

export function summaryCsv(batch: Pick<SurveyBatch, "id" | "revision" | "purpose">, summary: EditionSummary) {
  const header = ["行类型", "批次尾号", "修订号", "用途", "语言", "统计时间", "问卷标题", "作答项标识", "题号", "题型", "题干", "行标题", ...measures, ...choices];
  const lines = [`\ufeff${header.join(",")}\r\n`];
  const meta = [batch.id.slice(-5), batch.revision, batch.purpose ? purposeNames[batch.purpose] : "", summary.language,
    summary.asOf, cell(summary.title)].join(",");
  const emptyMeasures = ",".repeat(measures.length);
  const emptyChoices = ",".repeat(choices.length);
  for (const { question, label, fields } of summary.groups) {
    const block = [cell(label), typeNames[question.type], cell(question.title)].join(",");
    for (const field of fields) {
      const { id, row, eligible, answered, blank, skipped, base, stats, special } = field;
      const common = `${meta},${id},${block},${row ? cell(row.title) : ""}`;
      const numbers = [summary.total, eligible, answered, blank, skipped, eligible ? percent.format(answered / eligible) : "",
        stats && base, stats?.mean?.toFixed(2), stats?.median?.toFixed(2), stats?.deviation?.toFixed(2)];
      lines.push(`作答项,${common},${numbers.join(",")}${emptyChoices}\r\n`);
      for (const option of field.options) {
        const values = [option.id, cell(option.title), option.score, option.count, base, base ? percent.format(option.count / base) : ""];
        lines.push(`选项,${common}${emptyMeasures},${values.join(",")}\r\n`);
      }
      if (special) lines.push(`特殊选项,${common}${emptyMeasures},${special.id},${cell(special.title)},,${special.count},,\r\n`);
    }
  }
  return lines;
}
