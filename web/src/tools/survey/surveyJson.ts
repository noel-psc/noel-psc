import { printParseErrorCode, visit, type JSONPath } from "jsonc-parser";
import { SurveyFileError, type FileSource } from "./fileSource";

const syntaxHints: Record<string, string> = {
  InvalidSymbol: "请使用标准 JSON 语法，字段名和字符串用双引号包围。",
  InvalidNumberFormat: "请检查 JSON 数字的写法。",
  PropertyNameExpected: "请用双引号写出 JSON 字段名。",
  ValueExpected: "请补全 JSON 值，删除多余的逗号。",
  ColonExpected: "请在字段名和值之间加上半角冒号。",
  CommaExpected: "请在相邻字段或数组项之间加上半角逗号。",
  CloseBraceExpected: "请用 } 结束 JSON 对象。",
  CloseBracketExpected: "请用 ] 结束 JSON 数组。",
  EndOfFileExpected: "一份文件只能有一份问卷，请删除 JSON 末尾的多余内容。",
  InvalidCommentToken: "标准 JSON 不支持注释，请删除注释。",
  UnexpectedEndOfString: "请补全字符串末尾的双引号，原文换行需要转义。",
  UnexpectedEndOfNumber: "请补全 JSON 数字的小数或指数部分。",
  InvalidUnicode: "请在 \\u 后写四位十六进制数字。",
  InvalidEscapeCharacter: "请检查字符串中的转义字符，反斜杠本身写成 \\\\。",
  InvalidCharacter: "请将字符串中的控制字符写成 JSON 转义形式。",
};

function fieldPath(segments: JSONPath) {
  let path = "";
  for (const segment of segments) {
    if (typeof segment === "number") path += `[${segment}]`;
    else if (/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(segment)) path += path ? `.${segment}` : segment;
    else path += `[${JSON.stringify(segment)}]`;
  }
  return path;
}

function readJson(text: string, lines?: Map<string, number>): unknown {
  const objects: Set<string>[] = [];
  // Bound repeated long prefixes in the diagnostic index. Duplicate checks always run.
  let remainingPathChars = lines ? 1024 * 1024 : 0;
  let commaLine = 0;

  function record(path: string, line: number) {
    lines?.set(path, line + 1);
    remainingPathChars -= path.length + 1;
  }

  function valueStart(segments: JSONPath, line: number) {
    commaLine = 0;
    // Object members already point to their key, even when the value starts on a new line.
    if (remainingPathChars > 0 && typeof segments.at(-1) !== "string") record(fieldPath(segments), line);
  }

  function begin(segments: JSONPath, line: number) {
    if (segments.length >= 32) {
      throw new SurveyFileError("JSON 嵌套过深，请移除问卷定义之外的嵌套结构。", fieldPath(segments), line + 1);
    }
    valueStart(segments, line);
  }

  visit(text, {
    onObjectBegin(_offset, _length, line, _column, path) {
      begin(path(), line);
      objects.push(new Set());
    },
    onObjectProperty(key, _offset, _length, line, _column, path) {
      commaLine = 0;
      const keys = objects.at(-1)!;
      if (keys.has(key)) {
        throw new SurveyFileError("JSON 字段名重复，请在同一对象中只保留一个同名字段。", fieldPath([...path(), key]), line + 1);
      }
      keys.add(key);
      if (remainingPathChars > 0) record(fieldPath([...path(), key]), line);
    },
    onObjectEnd() {
      objects.pop();
    },
    onArrayBegin(_offset, _length, line, _column, path) {
      begin(path(), line);
    },
    onLiteralValue(_value, _offset, _length, line, _column, path) {
      valueStart(path(), line);
    },
    onSeparator(separator, _offset, _length, line) {
      if (separator === ",") commaLine = line + 1;
    },
    onError(code, offset, _length, line) {
      if (commaLine && (text[offset] === "}" || text[offset] === "]")) {
        throw new SurveyFileError("请删除 JSON 对象或数组末尾的尾随逗号。", "", commaLine);
      }
      if (lines?.size === 0 && offset === text.length) {
        throw new SurveyFileError("JSON 内容为空，请填写问卷定义。", "", line + 1);
      }
      const hint = syntaxHints[printParseErrorCode(code)] ?? "请检查 JSON 语法，删除注释和多余的符号。";
      throw new SurveyFileError(hint, "", line + 1);
    },
  }, { disallowComments: true, allowTrailingComma: false, allowEmptyContent: false });

  return JSON.parse(text);
}

export function readSurveyJson(text: string): FileSource {
  const lines = new Map<string, number>();
  return { value: readJson(text, lines), lines };
}

// A Markdown directive occupies one physical line, including nested JSON fields.
export function readSurveyMetadata(text: string, path: string, line: number) {
  try {
    return readJson(text);
  } catch (error) {
    if (!(error instanceof SurveyFileError)) throw error;
    const separator = error.path && !error.path.startsWith("[") ? "." : "";
    throw new SurveyFileError(error.message, path + separator + error.path, line);
  }
}
