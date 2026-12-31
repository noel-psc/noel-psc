import type { SurveyDefinition, SurveyDimensionStats, SurveyEdition, SurveyLanguage, SurveyRecord, SurveyResults } from "./api";
import { type RecordField, recordFields } from "./recordFields";
import { type EditionSummary, summarizeCounts } from "./resultSummary";

type Statistic = SurveyResults["questions"][number];

function emptyStatistic({ key, question, row }: RecordField): Statistic {
  const stat: Statistic = { id: key, eligible: 0, answered: 0 };
  if (question.type === "rating") stat.distribution = [0, 0, 0, 0, 0];
  if (question.options) {
    const counts: Record<string, number> = Object.create(null);
    for (const option of question.options) counts[option.id] = 0;
    if (row?.special) counts[row.special.id] = 0;
    stat.optionCounts = counts;
  }
  return stat;
}

function editionCounts(edition: SurveyEdition) {
  const dimensions: Record<string, number[]> = Object.create(null);
  if (edition.dimensions) for (const { id } of edition.dimensions) dimensions[id] = [];
  return { total: 0, questions: recordFields(edition).map(emptyStatistic), dimensions };
}

function countAnswer(stat: Statistic, { status, value }: SurveyRecord["fields"][string]) {
  if (status === "skipped") return;
  stat.eligible++;
  if (status === "blank") return;
  stat.answered++;
  const { distribution, optionCounts } = stat;
  if (distribution) distribution[Number(value) - 1]++;
  if (optionCounts) {
    if (Array.isArray(value)) for (const id of value) optionCounts[id]++;
    else optionCounts[value!]++;
  }
}

// Match the server's sorted Welford pass. Only dimension medians require
// retaining individual scores, since weighted means have no fixed bins.
function summarizeDimension(scores: number[], total: number): SurveyDimensionStats {
  const scored = scores.length;
  const stats: SurveyDimensionStats = { scored, missing: total - scored };
  if (!scored) return stats;
  scores.sort((a, b) => a - b);
  stats.median = (scores[Math.floor((scored - 1) / 2)] + scores[Math.floor(scored / 2)]) / 2;
  let mean = 0, squares = 0;
  for (let i = 0; i < scored; i++) {
    const delta = scores[i] - mean;
    mean += delta / (i + 1);
    squares += delta * (scores[i] - mean);
  }
  stats.mean = mean;
  if (scored > 1) stats.deviation = Math.sqrt(squares / (scored - 1));
  return stats;
}

export function recordStatistics(definition: SurveyDefinition, asOf: string) {
  const editions = { zh: editionCounts(definition), en: definition.english && editionCounts(definition.english) };

  function summary(language: SurveyLanguage) {
    const { total, questions, dimensions } = editions[language]!;
    return summarizeCounts({ definition, asOf, total, questions }, language, id => summarizeDimension(dimensions[id], total));
  }

  return {
    append(records: SurveyRecord[]) {
      for (const record of records) {
        const edition = editions[record.language]!;
        edition.total++;
        for (const stat of edition.questions) countAnswer(stat, record.fields[stat.id]);
        if (record.dimensions) for (const id in edition.dimensions) {
          const score = record.dimensions[id]?.score;
          if (score !== undefined) edition.dimensions[id].push(score);
        }
      }
    },
    finish(): EditionSummary[] {
      return editions.en ? [summary("zh"), summary("en")] : [summary("zh")];
    },
  };
}
