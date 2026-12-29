import type { SurveyImage, SurveyMark } from "../api";
import type { AnswerPath } from "./answers";

export interface TextRun { text: string; style?: SurveyMark["style"] }

// Ranges use Unicode code points in the original text, never UTF-16 offsets or
// escaped HTML. Unmarked text stays literal, including Markdown punctuation.
export function textRuns(text: string, marks?: SurveyMark[]): TextRun[] {
  if (!marks?.length) return [{ text }];
  const runs: TextRun[] = [];
  let offset = 0;
  let at = 0;
  function append(until: number, style?: TextRun["style"]) {
    if (until === at) return;
    const start = offset;
    while (at < until) {
      offset += text.codePointAt(offset)! > 0xffff ? 2 : 1;
      at++;
    }
    runs.push({ text: text.slice(start, offset), style });
  }
  for (const mark of marks) {
    append(mark.start);
    append(mark.end, mark.style);
  }
  if (offset < text.length) runs.push({ text: text.slice(offset) });
  return runs;
}

// AnswerPath has already filtered conditional options and inactive rows.
// A shared scale column can appear many times, but has one image to load.
export function visibleImages(path: AnswerPath, position?: string): Set<string> {
  const ids = new Set<string>();
  function add(image?: SurveyImage) {
    if (image) ids.add(image.id);
  }
  for (const { question, fields } of path.visible) {
    if (position && position !== question.id) continue;
    add(question.image);
    for (const option of question.options ?? []) add(option.image);
    for (const { row } of fields) {
      add(row?.image);
      add(row?.special?.image);
    }
  }
  return ids;
}
