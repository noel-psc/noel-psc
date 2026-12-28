import type { SurveyDefinition } from "./api";
import { validateDefinition } from "./definition";
import { SurveyFileError } from "./fileSource";
import { readSurveyJson } from "./surveyJson";
import { readSurveyMarkdown, writeSurveyMarkdown } from "./surveyMarkdown";

export type SurveyFormat = "md" | "json";
const limit = 1024 * 1024;
const tooLarge = "问卷文稿不能超过 1 MiB，请缩短后重试。";

function exceedsLimit(text: string) {
  return text.length > limit || (text.length * 3 > limit && new Blob([text]).size > limit);
}

export async function readSurveyText(file: File) {
  if (!/\.(md|json)$/i.test(file.name)) throw new SurveyFileError("请选择 .md 或 .json 问卷文件。");
  if (file.size > limit) throw new SurveyFileError(tooLarge);
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) throw new SurveyFileError("文件不是有效的 UTF-8 文本，请转换编码后重试。");
    throw error;
  }
}

export function parseSurveyFile(text: string, format?: SurveyFormat): SurveyDefinition {
  if (exceedsLimit(text)) throw new SurveyFileError(tooLarge);
  const input = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  const start = input.trimStart()[0];
  if (!start) throw new SurveyFileError("文稿为空，请选择文件或粘贴问卷内容。");
  const json = start === "{" || start === "[";
  if (format && (format === "json") !== json && (json || start === "#")) {
    throw new SurveyFileError("内容和文件扩展名不符，请选择正确的 .md 或 .json 文件。");
  }
  const { value, lines } = json || format === "json" ? readSurveyJson(input) : readSurveyMarkdown(input);
  try {
    validateDefinition(value, "file");
  } catch (error) {
    if (!(error instanceof SurveyFileError)) throw error;
    // The key may be missing, or one Markdown line may define several fields.
    let path = error.path;
    while (path && !lines.has(path)) {
      const parent = Math.max(path.lastIndexOf("."), path.lastIndexOf("["));
      path = parent < 0 ? "" : path.slice(0, parent);
    }
    throw new SurveyFileError(error.message, json ? error.path : "", lines.get(path));
  }
  checkSaveSize(value);
  return value;
}

// A compact Markdown document can exceed the HTTP limit after conversion.
function checkSaveSize(definition: SurveyDefinition) {
  if (exceedsLimit(JSON.stringify({ revision: 0, definition }))) {
    throw new SurveyFileError("转换后的问卷超过 1 MiB，无法保存，请缩短题目、选项或材料正文。");
  }
}

export function serializeSurvey(definition: SurveyDefinition, format: SurveyFormat): string {
  validateDefinition(definition, "file");
  const output = format === "md" ? writeSurveyMarkdown(definition) : JSON.stringify(definition, null, 2) + "\n";
  if (exceedsLimit(output)) throw new SurveyFileError(tooLarge);
  if (format === "md") checkSaveSize(definition);
  return output;
}

export function downloadSurvey(definition: SurveyDefinition, format: SurveyFormat) {
  const content = serializeSurvey(definition, format);
  const type = format === "md" ? "text/markdown" : "application/json";
  const link = document.createElement("a");
  const name = Array.from(definition.title.trim()).slice(0, 52).join("").replace(/[\\/:*?"<>|]/g, "_");
  link.download = `${name}.${format}`;
  link.href = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  link.click();
  URL.revokeObjectURL(link.href);
}
