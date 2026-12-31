import type { SurveyBatch, SurveyDefinition, SurveyEdition, SurveyOriginals, SurveyPurpose, SurveyQuestion, SurveyRecord } from "./api";
import { recordFields } from "./recordFields";
import { scoredKeys } from "./scoring";

export const purposeNames: Record<SurveyPurpose, string> = { pilot: "预调查", live: "正式调查", demo: "演示" };
export type StudyFileFormat = "json" | "csv" | "quotes";
type StudyBatch = Pick<SurveyBatch, "id" | "revision" | "purpose" | "createdAt" | "individual">;

export const codes = { 96: "记不清或不确定", 97: "无法判断", 98: "未触发", 99: "展示后留空" };

function isText(q: SurveyQuestion) {
  return q.type === "short" || q.type === "long";
}

function variables(definition: SurveyDefinition) {
  const fields = new Set<string>();
  const scores = new Set<string>();
  const items = new Set<string>();
  const dimensions = new Set<string>();
  const orderedOptions = new Set<string>();
  let orderedPages = 0;
  function add(edition: SurveyEdition) {
    const questions = new Map<string, SurveyQuestion>();
    const variant = edition.pages.some(page => page.questions.some(q => q.alternative));
    let objective = false;
    let quote = false;
    for (const key of scoredKeys(edition)) items.add(key);
    for (const rule of edition.dimensions ?? []) dimensions.add(rule.id);
    for (const { key, question: q } of recordFields(edition)) {
      questions.set(key, q);
      fields.add(key);
      if (q.shuffleGroup || q.shuffleOptions) orderedPages = Math.max(orderedPages, edition.pages.length);
      if (q.shuffleOptions) orderedOptions.add(q.id);
      if (q.correct) {
        scores.add(q.id);
        objective = true;
      }
      if (q.quote) quote = true;
    }
    return { questions, variant, objective, quote };
  }
  const editions = { zh: add(definition), en: definition.english && add(definition.english) };
  return { fields, scores, editions, orderedPages, orderedOptions, items, dimensions };
}

// The CSV contains only restricted identifiers, numeric values and enums.
// Neither respondent prose nor author-supplied labels enter spreadsheet cells.
export function recordTable(batch: StudyBatch, definition: SurveyDefinition) {
  const { fields, scores, editions, orderedPages, orderedOptions, items, dimensions } = variables(definition);
  const variant = editions.zh.variant || editions.en?.variant;
  const quote = editions.zh.quote || editions.en?.quote;
  const duration = definition.format === "noel-survey/3";
  const header = ["record"];
  if (batch.purpose) header.push("purpose");
  header.push("revision", "language", "client");
  if (variant) header.push("variant");
  if (duration) header.push("duration_ms");
  if (variant) header.push("assigned_ms", "shown_ms");
  if (quote) header.push("quote");
  if (scores.size) header.push("score");
  for (const key of scores) header.push(`score.${key}`);
  for (const key of fields) header.push(`value.${key}`, `status.${key}`, `code.${key}`);
  for (const key of items) header.push(`rawScore.${key}`, `itemScore.${key}`);
  for (const key of dimensions) header.push(`dimension.${key}.valid`, `dimension.${key}.weight`,
    `dimension.${key}.weightedSum`, `dimension.${key}.score`);
  for (let i = 1; i <= orderedPages; i++) header.push(`order.page.${i}`);
  for (const key of orderedOptions) header.push(`order.options.${key}`);
  function values(record: SurveyRecord) {
    const edition = editions[record.language];
    const row: (string | number | undefined)[] = [record.id];
    if (batch.purpose) row.push(batch.purpose);
    row.push(batch.revision, record.language, record.client);
    if (variant) row.push(edition?.variant ? record.variant : undefined);
    if (duration) row.push(record.durationMs);
    if (variant) row.push(edition?.variant ? record.assignedMs : undefined, edition?.variant ? record.shownMs : undefined);
    if (quote) row.push(edition?.quote ? record.quote : undefined);
    if (scores.size) row.push(edition?.objective ? record.score : undefined);
    for (const key of scores) row.push(edition?.questions.get(key)?.correct && Object.hasOwn(record.scores, key) ? record.scores[key] : undefined);
    for (const key of fields) {
      const q = edition?.questions.get(key);
      const item = q && Object.hasOwn(record.fields, key) ? record.fields[key] : undefined;
      const value = q && !isText(q) ? item?.value : undefined;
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
    for (const key of orderedOptions) {
      row.push(options && Object.hasOwn(options, key) ? options[key].join("|") : undefined);
    }
    return row;
  }
  return { header, values };
}

function table(batch: StudyBatch, definition: SurveyDefinition) {
  const { header, values } = recordTable(batch, definition);
  const lines = [`\ufeff${header.join(",")}\r\n`];
  return {
    append(records: SurveyRecord[]) {
      for (const record of records) lines.push(values(record).join(",") + "\r\n");
    },
    finish: () => lines,
  };
}

function jsonFields(edition: SurveyEdition, quotes: boolean) {
  const fields = new Map<string, SurveyQuestion>();
  for (const { key, question } of recordFields(edition)) {
    if (!quotes || (isText(question) && question.quote)) fields.set(key, question);
  }
  return fields;
}

// Keep analysis IDs and measured data only. Joined quotation text never grants
// archive access, even when the same answer is eligible for both exports.
function jsonRecord(record: SurveyRecord, questions: Map<string, SurveyQuestion>, originals?: SurveyOriginals) {
  const { id, language, client, durationMs, variant, assignedMs, shownMs, quote, scores, score, dimensions, order } = record;
  const texts = originals && Object.hasOwn(originals, id) ? originals[id] : undefined;
  const fields: SurveyRecord["fields"] = {};
  for (const [key, q] of questions) {
    if (!Object.hasOwn(record.fields, key)) continue;
    const field = record.fields[key];
    if (!isText(q)) {
      fields[key] = field;
      continue;
    }
    const text = field.status === "answered" && texts && Object.hasOwn(texts, key) ? texts[key] : undefined;
    fields[key] = { status: field.status, code: field.code, value: text?.trim() ? text : undefined };
  }
  return { id, language, client, durationMs, variant, assignedMs, shownMs, quote, scores, score, dimensions, order, fields };
}

// Encode records a page at a time so that an entire cohort of decoded answers
// doesn't have to stay in memory. No file is emitted until the last page arrives.
export function studyFile(batch: StudyBatch, definition: SurveyDefinition, format: StudyFileFormat,
  options?: { asOf: string; internal: boolean }): {
  append(records: SurveyRecord[], originals?: SurveyOriginals): void;
  finish(): string[];
} {
  if (format === "csv") return table(batch, definition);
  const meta = { purpose: batch.purpose, revision: batch.revision, releasedAt: batch.createdAt, batchSuffix: batch.id.slice(-5), asOf: options?.asOf };
  const quotes = format === "quotes";
  const internal = !quotes && options?.internal && batch.individual;
  const editions = { zh: jsonFields(definition, quotes), en: definition.english && jsonFields(definition.english, quotes) };
  const header = quotes ? { format: "noel-survey-quotes/1", ...meta } : {
    format: internal ? "noel-survey-archive/1" : "noel-survey-analysis/1", ...meta, definition, codes,
    scope: "本批次首次读取时已交回的全部答卷，未筛选样本。" + (internal
      ? "含已答开放题原话，仅供本次用途内部存档。请妥善保管，不得转发答卷。对外匿名摘引须另获许可，且仅限指定题目。"
      : "不含开放题原话。") + (definition.format === "noel-survey/3" ? "时长单位为毫秒，分配与呈现从开始作答计时。" : ""),
    scoring: "客观题只合计带 correct 的单选题，匹配得 1 分，否则 0 分。原分从 1 起，反向题项分为档数加 1 减原分。维度另计：只用有效项，均分按有效权重和相除，总分须全部有效。缺分不补零。",
  };
  const parts = [JSON.stringify(header).slice(0, -1) + (quotes ? ',"quotes":[' : ',"records":[')];
  function appendItem(item: unknown) {
    parts.push((parts.length === 1 ? "\n" : ",\n") + JSON.stringify(item));
  }
  return {
    append(records: SurveyRecord[], originals?: SurveyOriginals) {
      for (const record of records) {
        const questions = editions[record.language];
        if (!questions) throw new Error("答卷语言与发布版本不符");
        if (!quotes) {
          appendItem(jsonRecord(record, questions, internal ? originals : undefined));
          continue;
        }
        if (record.quote !== "allow") continue;
        for (const question of questions.keys()) {
          const field = record.fields[question];
          if (field?.status !== "answered") continue;
          const text = field.value;
          if (typeof text === "string" && text.trim()) appendItem({ id: record.id, language: record.language, question, text });
        }
      }
    },
    finish() { parts.push("\n]}\n"); return parts; },
  };
}
