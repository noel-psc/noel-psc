import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyBatch, type SurveyDefinition, type SurveyOriginals, type SurveyRecord } from "./api";
import { studyFile, type StudyFileFormat } from "./studyData";
import { surveyWorkbook } from "./surveyWorkbook";
import { analysisBundle } from "./analysisBundle";

export interface RecordExport {
  code: string;
  batch: SurveyBatch;
  definition: SurveyDefinition;
  format: StudyFileFormat | "xlsx" | "bundle";
  internal: boolean;
}
export type ExportUpdate = { count: number; packing?: boolean } | { file: Blob | string[] } | { error: number };

interface Writer {
  append(records: SurveyRecord[], originals?: SurveyOriginals): void;
  finish(): Promise<Blob> | string[];
}

async function exportRecords({ code, batch, definition, format, internal }: RecordExport) {
  const prose = new Map<string, string[]>();
  if (internal) {
    if (!batch.individual || (format !== "xlsx" && format !== "json")) throw new Error("Invalid internal export");
    for (const language of ["zh", "en"] as const) {
      const edition = language === "zh" ? definition : definition.english;
      if (!edition) continue;
      const keys: string[] = [];
      for (const p of edition.pages) for (const q of p.questions) if (q.type === "short" || q.type === "long") keys.push(q.id);
      prose.set(language, keys);
    }
  }
  let out: Writer | undefined;
  let before: number | undefined;
  let count = 0;
  do {
    const page = await surveyApi.analysis(code, batch.id, format === "quotes", before);
    if (!out) {
      const options = { asOf: page.asOf, internal };
      if (format === "bundle") out = analysisBundle(batch, definition, page.asOf);
      else if (format === "xlsx") out = surveyWorkbook(batch, definition, options);
      else out = studyFile(batch, definition, format, options);
    }
    let originals: SurveyOriginals | undefined;
    if (internal) {
      const requested = page.items.filter(record => prose.get(record.language)!.some(key => record.fields[key].status === "answered"));
      if (requested.length) {
        originals = await surveyApi.originals(code, batch.id, requested.map(r => r.id));
        for (const record of requested) {
          for (const key of prose.get(record.language)!) {
            if (record.fields[key].status === "answered" && !Object.hasOwn(originals[record.id], key)) {
              throw new Error("Missing original answer");
            }
          }
        }
      }
    }
    out.append(page.items, originals);
    count += page.items.length;
    before = page.nextBefore;
    postMessage({ count, packing: before === undefined } satisfies ExportUpdate);
  } while (before !== undefined);
  const file = await out.finish();
  postMessage({ file } satisfies ExportUpdate);
}

// One download owns one worker. Terminating it cancels both network and file generation.
self.onmessage = (event: MessageEvent<RecordExport>) => {
  void exportRecords(event.data).catch(cause => {
    postMessage({ error: cause instanceof ApiError ? cause.status : 0 } satisfies ExportUpdate);
  });
};
