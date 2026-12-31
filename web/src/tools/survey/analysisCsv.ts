import type { SurveyBatch, SurveyDefinition, SurveyEdition, SurveyLanguage, SurveyOption, SurveyRecord } from "./api";
import { fieldOptions, isMultipleType } from "./core/fields";
import { recordFields } from "./recordFields";
import { cell, type EditionSummary } from "./resultSummary";
import { scoredKeys } from "./scoring";
import { recordTable } from "./studyData";

type Value = string | number | undefined;
type CsvFile = (name: string, header: string[]) => (values: Value[]) => void;

// Only the frozen questionnaire supplies text. Raw answers below are restricted
// choice IDs and numbers; open questions have a status but no value or indicator.
function dictionary(definition: SurveyDefinition, csv: CsvFile) {
  const write = csv("variables", ["language", "field", "question", "row", "page", "label", "type", "question_text", "row_text",
    "required", "option", "option_text", "code", "special", "exclusive", "raw_score", "reverse", "indicator"]);
  const indicators = new Map<string, number>();
  function edition(source: SurveyEdition, language: SurveyLanguage) {
    const scored = scoredKeys(source);
    return recordFields(source).flatMap(({ key, question: q, row, page, label }) => {
      const common = [language, key, q.id, row?.id, page, cell(label), q.type, cell(q.title), row && cell(row.title),
        Number(row?.required ?? q.required)];
      if (q.type === "short" || q.type === "long") {
        write(common);
        return [];
      }
      const multiple = isMultipleType(q.type);
      const options: SurveyOption[] = q.type === "rating"
        ? Array.from({ length: 5 }, (_, i) => ({ id: String(i + 1), title: `${i + 1} 分` }))
        : fieldOptions(q, row);
      const choices = new Map<string, { label: string; indicator?: number; raw?: number }>();
      for (const [i, option] of options.entries()) {
        const special = row?.special?.id === option.id;
        const raw = !special && (q.type === "scale" || q.type === "rating") ? i + 1 : undefined;
        const indicator = multiple ? `selected.${key}.${option.id}` : undefined;
        if (indicator && !indicators.has(indicator)) indicators.set(indicator, indicators.size);
        const title = cell(option.title);
        choices.set(option.id, { label: title, indicator: indicator ? indicators.get(indicator) : undefined, raw });
        write([...common, option.id, title, option.code, Number(special), Number(!!option.exclusive), raw,
          scored.has(key) ? Number(!!(q.reverse || row?.reverse)) : undefined, indicator]);
      }
      return [{ key, multiple, choices }];
    });
  }
  const zh = edition(definition, "zh");
  const en = definition.english && edition(definition.english, "en");
  return { indicators, zh, en };
}

export function analysisTables(batch: SurveyBatch, definition: SurveyDefinition, csv: CsvFile) {
  const dictionaryRows = dictionary(definition, csv);
  const table = recordTable(batch, definition);
  const raw: number[] = [], scores: number[] = [];
  for (const [index, name] of table.header.entries()) {
    if (/^(?:score(?:\.|$)|rawScore\.|itemScore\.|dimension\.)/.test(name)) scores.push(index);
    else raw.push(index);
  }
  const response = csv("responses", [...raw.map(i => table.header[i]), ...dictionaryRows.indicators.keys()]);
  const answer = csv("answers", ["record", "language", "field", "option", "option_text", "code", "raw_score", "item_score"]);
  const score = scores.length ? csv("scores", ["record", "language", ...scores.map(i => table.header[i])]) : undefined;

  return {
    hasScores: !!score,
    append(records: SurveyRecord[]) {
      for (const record of records) {
        const values = table.values(record);
        const row = raw.map(i => values[i]);
        const start = row.length;
        row.length += dictionaryRows.indicators.size;
        for (const { key, multiple, choices } of dictionaryRows[record.language]!) {
          const field = record.fields[key];
          if (field.status !== "answered") continue;
          // A zero means the respondent answered this field without choosing this
          // option. Never manufacture zeros for a skipped field or another edition.
          if (multiple) for (const option of choices.values()) row[start + option.indicator!] = 0;
          const selected = Array.isArray(field.value) ? field.value : [field.value];
          for (const id of selected) {
            const option = id && choices.get(id);
            if (!option) throw new Error("答卷中的选择与发布时的题本不符。");
            if (option.indicator !== undefined) row[start + option.indicator] = 1;
            answer([record.id, record.language, key, id, option.label, field.code, option.raw, field.itemScore]);
          }
        }
        response(row);
        if (score) score([record.id, record.language, ...scores.map(i => values[i])]);
      }
    },
  };
}

// One schema across languages, even if an item or dimension only exists in one.
// Keep machine values numeric rather than formatting a percentage or rounding a mean.
export function analysisSummary(summaries: EditionSummary[], csv: CsvFile) {
  const headers = ["kind", "language", "field", "option", "total", "eligible", "answered", "blank", "skipped",
    "count", "base", "proportion", "mean", "median", "sample_sd", "item_mean", "dimension", "scored", "missing"] as const;
  const write = csv("summary", [...headers]);
  function row(values: Partial<Record<typeof headers[number], Value>>) {
    write(headers.map(h => values[h]));
  }
  for (const { language, total, groups, dimensions } of summaries) {
    for (const group of groups) for (const field of group.fields) {
      const { id, eligible, answered, blank, skipped, base, stats, special } = field;
      row({ kind: "field", language, field: id, total, eligible, answered, blank, skipped,
        base: stats ? base : undefined, mean: stats?.mean, median: stats?.median, sample_sd: stats?.deviation, item_mean: stats?.itemMean });
      for (const option of field.options) {
        row({ kind: "option", language, field: id, option: option.id, count: option.count, base,
          proportion: base ? option.count / base : undefined });
      }
      if (special) row({ kind: "special", language, field: id, option: special.id, count: special.count });
    }
    for (const { id, stats } of dimensions) {
      row({ kind: "dimension", language, dimension: id, total, scored: stats?.scored, missing: stats?.missing,
        mean: stats?.mean, median: stats?.median, sample_sd: stats?.deviation });
    }
  }
}
