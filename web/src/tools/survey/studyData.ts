import type { SurveyBatch, SurveyDefinition, SurveyEdition, SurveyPurpose, SurveyRecord } from "./api";
import { answerKey } from "./core/fields";
import { scoredKeys } from "./scoring";

export const purposeNames: Record<SurveyPurpose, string> = { pilot: "预调查", live: "正式调查", demo: "演示" };
export type StudyFileFormat = "json" | "csv" | "quotes";
type StudyBatch = Pick<SurveyBatch, "id" | "revision" | "purpose" | "createdAt">;

const codes = { 96: "记不清或不确定", 97: "无法判断", 98: "未触发", 99: "展示后留空" };

function variables(definition: SurveyDefinition) {
  const fields = new Set<string>();
  const scores = new Set<string>();
  const items = scoredKeys(definition);
  if (definition.english) for (const key of scoredKeys(definition.english)) items.add(key);
  const dimensions = new Set<string>();
  const orderedOptions = new Set<string>();
  let orderedPages = 0;
  function add({ pages, dimensions: rules }: SurveyEdition) {
    if (rules) for (const rule of rules) dimensions.add(rule.id);
    const prose = new Set<string>();
    for (const page of pages) {
      for (const q of page.questions) {
        if (q.type === "material") continue;
        if (q.shuffleGroup || q.shuffleOptions) orderedPages = Math.max(orderedPages, pages.length);
        if (q.shuffleOptions) orderedOptions.add(q.id);
        if (q.rows) for (const row of q.rows) fields.add(answerKey(q, row));
        else fields.add(q.id);
        if (q.correct) scores.add(q.id);
        if (q.type === "short" || q.type === "long") prose.add(q.id);
      }
    }
    return prose;
  }
  const prose = { zh: add(definition), en: definition.english && add(definition.english) };
  return { fields, scores, prose, orderedPages, orderedOptions, items, dimensions };
}

// The CSV contains only restricted identifiers, numeric values and enums.
// Neither respondent prose nor author-supplied labels enter spreadsheet cells.
function table(batch: StudyBatch, definition: SurveyDefinition) {
  const { fields, scores, prose, orderedPages, orderedOptions, items, dimensions } = variables(definition);
  const header = ["record", "purpose", "revision", "language", "client", "variant", "duration_ms", "assigned_ms", "shown_ms", "quote", "score"];
  for (const key of scores) header.push(`score.${key}`);
  for (const key of fields) header.push(`value.${key}`, `status.${key}`, `code.${key}`);
  for (const key of items) header.push(`rawScore.${key}`, `itemScore.${key}`);
  for (const key of dimensions) header.push(`dimension.${key}.valid`, `dimension.${key}.weight`,
    `dimension.${key}.weightedSum`, `dimension.${key}.score`);
  for (let i = 1; i <= orderedPages; i++) header.push(`order.page.${i}`);
  for (const key of orderedOptions) header.push(`order.options.${key}`);
  const lines = [`\ufeff${header.join(",")}\r\n`];
  return {
    append(records: SurveyRecord[]) {
      for (const record of records) {
        const row: (string | number | undefined)[] = [record.id, batch.purpose, batch.revision, record.language, record.client,
          record.variant, record.durationMs, record.assignedMs, record.shownMs, record.quote, record.score];
        for (const key of scores) row.push(Object.hasOwn(record.scores, key) ? record.scores[key] : undefined);
        for (const key of fields) {
          const item = Object.hasOwn(record.fields, key) ? record.fields[key] : undefined;
          const value = prose[record.language]?.has(key) ? undefined : item?.value;
          row.push(Array.isArray(value) ? value.join("|") : value, item?.status, item?.code);
        }
        for (const key of items) {
          const item = Object.hasOwn(record.fields, key) ? record.fields[key] : undefined;
          row.push(item?.rawScore, item?.itemScore);
        }
        for (const key of dimensions) {
          const facts = record.dimensions && Object.hasOwn(record.dimensions, key) ? record.dimensions[key] : undefined;
          row.push(facts?.valid, facts?.weight, facts?.weightedSum, facts?.score);
        }
        for (let i = 0; i < orderedPages; i++) {
          const page = record.order?.pages[i];
          row.push(page?.length === 0 ? "[]" : page?.join("|"));
        }
        const options = record.order?.options;
        for (const key of orderedOptions) row.push(options && Object.hasOwn(options, key) ? options[key].join("|") : undefined);
        lines.push(row.join(",") + "\r\n");
      }
    },
    finish: () => lines,
  };
}

function quotationKeys({ pages }: SurveyEdition) {
  const ids = new Set<string>();
  for (const page of pages) for (const q of page.questions) if (q.quote) ids.add(q.id);
  return ids;
}

// Encode records a page at a time so that an entire cohort of decoded answers
// doesn't have to stay in memory. No file is emitted until the last page arrives.
export function studyFile(batch: StudyBatch, definition: SurveyDefinition, format: StudyFileFormat) {
  if (format === "csv") return table(batch, definition);
  const meta = { purpose: batch.purpose, revision: batch.revision, releasedAt: batch.createdAt, batchSuffix: batch.id.slice(-5) };
  const quotes = format === "quotes";
  const scope = quotes ? { zh: quotationKeys(definition), en: definition.english && quotationKeys(definition.english) } : undefined;
  const header = quotes ? { format: "noel-survey-quotes/1", ...meta } : {
    format: "noel-survey-analysis/1", ...meta, definition, codes,
    scope: "仅含本批次已交回的答卷，未排除任何样本。不含开放原话。时长单位为毫秒，分配与呈现从开始作答计时。",
    scoring: "客观题只合计带 correct 的单选题，匹配得 1 分，否则 0 分。原分从 1 起，反向题项分为档数加 1 减原分。维度另计：只用有效项，均分按有效权重和相除，总分须全部有效。缺分不补零。",
  };
  const parts = [JSON.stringify(header).slice(0, -1) + (quotes ? ',"quotes":[' : ',"records":[')];
  function appendItem(item: unknown) {
    parts.push((parts.length === 1 ? "\n" : ",\n") + JSON.stringify(item));
  }
  return {
    append(records: SurveyRecord[]) {
      for (const record of records) {
        if (!scope) { appendItem(record); continue; }
        const keys = scope[record.language];
        if (record.quote !== "allow" || !keys) continue;
        for (const question of keys) {
          const text = record.fields[question]?.value;
          if (typeof text === "string" && text.trim()) appendItem({ id: record.id, language: record.language, question, text });
        }
      }
    },
    finish() { parts.push("\n]}\n"); return parts; },
  };
}
