import type { SurveyDefinition } from "./api";
import { validateDefinition } from "./definition";
import { SurveyFileError } from "./fileSource";
import { saveSurveyFile } from "./saveSurveyFile";
import { readSurveyJson } from "./surveyJson";
import { readSurveyMarkdown, writeSurveyMarkdown } from "./surveyMarkdown";

export type SurveyFormat = "md" | "json";
const limit = 1024 * 1024;
const tooLarge = "问卷文稿不能超过 1 MiB，请缩短后重试。";

// Syntax hints contain only parser vocabulary. Validation messages can quote
// author labels, identifiers and dimension titles, even in Markdown.
class DocumentError extends SurveyFileError {
  constructor(message: string, path = "", line?: number, readonly validationPath?: string) {
    super(message, path, line);
  }
}

function exceedsLimit(text: string) {
  return text.length > limit || (text.length * 3 > limit && new Blob([text]).size > limit);
}

export async function readSurveyText(file: File) {
  if (!/\.(md|json)$/i.test(file.name)) throw new DocumentError("请选择 .md 或 .json 问卷文件。");
  if (file.size > limit) throw new DocumentError(tooLarge);
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) throw new DocumentError("文件不是有效的 UTF-8 文本，请转换编码后重试。");
    throw error;
  }
}

function lineAt(text: string, index: number) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === "\n") line++;
  return line;
}

function unwrap(text: string, format?: SurveyFormat) {
  const fence = /(?:^|\n)[ \t]*```([^\n]*)/g;
  const opening = fence.exec(text);
  if (!opening) return { input: text, offset: 0 };

  const line = lineAt(text, fence.lastIndex);
  const first = text.slice(0, opening.index).search(/[^ \t\n]/);
  if (first >= 0) {
    const at = "#[{".includes(text[first]) ? line : lineAt(text, first);
    throw new DocumentError("代码围栏只能包住整份文稿，请移除围栏外的说明或多余的围栏。", "", at);
  }
  const tag = /^[ \t]*(md|markdown|json)?[ \t]*$/i.exec(opening[1]);
  if (!tag) throw new DocumentError("开头的代码围栏请单独写三个反引号，可跟 md、markdown 或 json。", "", line);
  const language = tag[1]?.toLowerCase();
  const declared = language === "markdown" ? "md" : language;
  if (declared && format && declared !== format) {
    throw new DocumentError("代码围栏的语言和文件扩展名不符，请统一为 Markdown（.md）或 JSON（.json）。", "", line);
  }

  const start = fence.lastIndex + 1;
  const closing = fence.exec(text);
  if (!closing || /[^ \t]/.test(closing[1])) {
    throw new DocumentError("代码围栏未正确闭合，请在文稿末尾另起一行只写三个反引号。", "", closing ? lineAt(text, closing.index + 1) : line);
  }
  const extra = text.slice(fence.lastIndex).search(/[^ \t\n]/);
  if (extra >= 0) {
    throw new DocumentError("一次只能导入一份问卷，请移除围栏后的说明或其他文稿。", "", lineAt(text, fence.lastIndex + extra));
  }
  // Skip whole blank lines only. Indentation and trailing spaces can be data.
  const body = text.slice(start, closing.index);
  const skip = body.lastIndexOf("\n", body.search(/[^ \t\n]/)) + 1;
  const offset = lineAt(text, start + skip) - 1;
  return { input: body.slice(skip), offset, declared, line };
}

export function parseSurveyFile(text: string, format?: SurveyFormat): SurveyDefinition {
  if (exceedsLimit(text)) throw new DocumentError(tooLarge);
  const { input, offset, declared, line } = unwrap(text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n"), format);
  const start = input.trimStart()[0];
  if (!start) throw new DocumentError("文稿为空，请选择文件或粘贴问卷内容。", "", line);
  const detected = start === "{" || start === "[" ? "json" : start === "#" ? "md" : undefined;
  if (declared && detected && declared !== detected) {
    throw new DocumentError("代码围栏的语言与内容不符，请改为对应的 md 或 json，或去掉语言标记。", "", line);
  }
  if (format && detected && format !== detected) {
    const at = offset + lineAt(input, input.search(/\S/));
    throw new DocumentError("内容和文件扩展名不符，请选择正确的 .md 或 .json 文件。", "", at);
  }
  const json = (detected ?? declared ?? format) === "json";
  let source;
  try {
    source = json ? readSurveyJson(input) : readSurveyMarkdown(input);
  } catch (error) {
    if (!(error instanceof SurveyFileError)) throw error;
    throw new DocumentError(error.message, error.path, error.line && offset + error.line);
  }
  const { value, lines } = source;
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
    const at = lines.get(path);
    throw new DocumentError(error.message, json ? error.path : "", at && offset + at, error.path);
  }
  checkSaveSize(value);
  return value;
}

// A JSON key may itself be a credential or a whole sentence. Only disclose
// known names and numeric array positions, stopping before the first other key.
const reportFields: Record<string, true> = {
  format: true, title: true, english: true, pages: true, lockAfter: true, questions: true, id: true, type: true, label: true,
  required: true, options: true, rows: true, special: true, exclusive: true, maxSelections: true, code: true, when: true,
  question: true, op: true, value: true, rules: true, correct: true, quote: true, reverse: true, shuffleGroup: true,
  shuffleOptions: true, body: true, alternative: true, marks: true, bodyMarks: true, alternativeMarks: true, start: true,
  end: true, style: true, image: true, alternativeImage: true, alt: true, caption: true, appearance: true, cover: true,
  englishCover: true, design: true, palette: true, font: true, progress: true, layout: true, dimensions: true, method: true, minimum: true,
  items: true, field: true, weight: true,
};

function reportPath(path: string) {
  let end = 0;
  for (const part of path.matchAll(/(?:^|\.)(\w+)(?:\[\d{1,6}\])?/gy)) {
    if (!Object.hasOwn(reportFields, part[1])) break;
    end += part[0].length;
  }
  return path.slice(0, end);
}

function validationHint(message: string, path: string) {
  if (message.includes("不支持此字段")) return "文稿含有不支持的字段。请对照模板核对字段名，删除多余的字段。";
  if (message.includes("答卷分析包")) return "请使用问卷编辑器导出的文稿，勿导入答卷分析包。";
  if (message.includes("需要一个 JSON 对象")) return "请按模板补全 JSON 对象，不能使用数组、空值或字符串代替。";
  if (message.endsWith("需要第 3 版问卷。")) return "使用第 3 版功能时须声明 survey:3 或 noel-survey/3。";
  if (message.endsWith("请先合并为一行。")) return "请合并为单行，只有材料正文允许分行。";
  if (message.includes("封面在同意前可见")) return "请另选封面，不能复用卷内插图。";
  if (/\.(image|alternativeImage|cover|englishCover)(\.|$)/.test(path)) return "请核对插图的站内标识和替代文字，不要填写图片网址或文件路径。";
  if (/\.(marks|bodyMarks|alternativeMarks)(\[|$)/.test(path)) return "请核对文字样式和原文字数，按顺序填写互不重叠的起止位置。";
  if (path.includes(".when")) return "请核对显示条件。只能引用前面题目或行的标识，选项须属于来源题，评分阈值须为 1 至 5 的整数。";
  if (path.includes(".shuffle")) return "请核对随机组和可随机的选项。每组至少两项，题目不能跨页或跨材料，来源题须始终先于追问。";
  if (path.includes("dimensions")) return "请核对计分维度、权重和引用。各项须引用本版已有且档数相同的评分题或量表行。";
  if (message.includes("重复") && path.endsWith(".id")) return "标识重复。请确保同一版的题目标识各不相同，同一题内的选项和行也各自使用不同的标识。";
  if (message.includes("重复")) return "文字重复。请核对本题的选项或行标题，去掉首尾空白后应各不相同。";
  if (path.endsWith(".id")) return "标识请用小写字母开头，只含小写字母、数字和下划线，最多 64 个字符。";
  if (path.endsWith(".required")) return "required 请填写 true 或 false，阅读材料须为 false。";
  if (path.endsWith(".type")) return "请使用当前文稿版本支持的题型，矩阵、量表和材料需第 2 版或第 3 版。";
  if (path.endsWith(".options")) return "请核对题型与选项数。选择题和矩阵需要 2 至 30 个选项，量表需要 2 至 10 列。";
  if (path.endsWith(".rows")) return "只有矩阵和量表可设置行，每题需 1 至 20 行。";
  if (path.endsWith(".maxSelections")) return "仅第 2 版起的多选题和多选矩阵可限选，请填写 1 至选项总数之间的整数。";
  if (path.endsWith(".correct")) return "仅第 3 版无显示条件的必答单选题可计分，请引用本题未标分析码的选项。";
  if (path === "pages" || path === "english.pages") return "请核对页数。第 1、2 版限一页，第 3 版每个语言版本需要 1 至 12 页。";
  if (path.endsWith(".questions")) return "每页至少需要一道题或材料，整卷至少有一道可作答的题目。请核对题目数量。";
  if (path === "format") return "问卷版本请填写 noel-survey/1、noel-survey/2 或 noel-survey/3。";
  if (/\b(title|label|body|alternative)$/.test(path)) return "请补全非空文字，核对字数限制、换行和首尾空白。";
  return "请对照问卷文稿规范核对该处的必填字段、取值和适用题型。";
}

export function surveyRepairReport(problem: SurveyFileError): string {
  const parsed = problem instanceof DocumentError;
  const path = reportPath(parsed ? problem.validationPath ?? problem.path : problem.path);
  const line = problem.line && Number.isSafeInteger(problem.line) && problem.line > 0 ? `原文第 ${problem.line} 行` : "";
  const hint = parsed && problem.validationPath === undefined ? problem.message : validationHint(problem.message, path);
  return [
    [line, path].filter(Boolean).join(" · "), hint,
    "请只修正上述问题，保留未要求修改的内容和原有的题目、行、选项标识。仅返回一份完整的问卷文稿，不附加说明。",
  ].filter(Boolean).join("\n");
}

// A compact source can exceed the HTTP limit after conversion. Underestimate
// the remaining bytes on small documents to avoid encoding every keystroke.
export function checkSaveSize(definition: SurveyDefinition, revision = 0) {
  const text = JSON.stringify({ revision, definition });
  if (text.length * 3 < limit) return limit - text.length * 3;
  const size = text.length > limit ? text.length : new Blob([text]).size;
  if (size > limit) throw new DocumentError("转换后的问卷超过 1 MiB，无法保存，请缩短题目、选项或材料正文。");
  return limit - size;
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
  saveSurveyFile(definition.title, format, content);
}
