import type { SurveyDefinition } from "./api";
import { optionLimit, questionLimit } from "./choiceEditing";
import { SurveyFileError } from "./fileSource";
import { typeNames } from "./questionLabels";

const identifier = /^[a-z][a-z0-9_]{0,63}$/;

function fields(value: unknown, path: string, allowed: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SurveyFileError("这里需要一个 JSON 对象，请对照模板检查字段。", path);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      const display = key.length > 80 ? `${key.slice(0, 80)}…` : key;
      const name = /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(display) ? (path ? `.${display}` : display) : `[${JSON.stringify(display)}]`;
      throw new SurveyFileError("问卷文件不支持此字段，请按模板核对，勿带入答卷或管理信息。", path + name);
    }
  }
  return value as Record<string, unknown>;
}

function checkId(value: unknown, path: string, label: string): asserts value is string {
  if (typeof value !== "string" || !identifier.test(value)) {
    throw new SurveyFileError(`${label}的标识请用小写字母开头，只含小写字母、数字和下划线，最多 64 个字符。`, path);
  }
}

function checkOptions(value: unknown, path: string, label: string, file: boolean) {
  if (!Array.isArray(value) || value.length < 2 || value.length > optionLimit) {
    throw new SurveyFileError(`${label}需要 2 至 ${optionLimit} 个选项。`, path);
  }
  const ids = new Set<string>();
  const titles = new Map<string, number>();
  for (const [i, raw] of value.entries()) {
    const at = `${path}[${i}]`;
    const option = fields(raw, at, ["id", "title"]);
    const name = `${label}第 ${i + 1} 个选项`;
    checkId(option.id, `${at}.id`, name);
    if (ids.has(option.id)) throw new SurveyFileError(`${name}的标识重复，请在同一题内使用不同标识。`, `${at}.id`);
    ids.add(option.id);
    const title = checkText(option.title, `${at}.title`, name, 120, file);
    const first = titles.get(title);
    if (first !== undefined) throw new SurveyFileError(`${name}和第 ${first} 个选项文字重复，请修改其中一项。`, `${at}.title`);
    titles.set(title, i + 1);
  }
  return ids;
}

function checkText(value: unknown, path: string, label: string, limit: number, file: boolean) {
  if (typeof value !== "string" || !value.trim()) throw new SurveyFileError(`请填写${label}。`, path);
  if (value.length > limit && (value.length > limit * 2 || Array.from(value).length > limit)) {
    throw new SurveyFileError(`${label}最多 ${limit} 字，请缩短。`, path);
  }
  if (file && /[\r\n\u0085\u2028\u2029]/u.test(value)) {
    throw new SurveyFileError(`${label}包含换行，文件只支持单行文字，请先合并为一行。`, path);
  }
  if (/[\uD800-\uDFFF]/u.test(value)) throw new SurveyFileError(`${label}含有无效字符，请重新输入。`, path);
  return value.trim();
}

type Source = { type: string; options?: Set<string> };
function checkCondition(value: unknown, path: string, label: string, previous: Map<string, Source>) {
  const when = fields(value, path, ["question", "op", "value"]);
  checkId(when.question, `${path}.question`, `${label}的来源题`);
  const source = previous.get(when.question);
  if (!source) throw new SurveyFileError(`${label}找不到来源题「${when.question}」，请检查标识，并把来源题放在本题之前。`, `${path}.question`);
  if (when.op === "eq" && source.type === "single") {
    if (typeof when.value !== "string" || !source.options?.has(when.value)) {
      throw new SurveyFileError(`${label}的条件请填写来源单选题中已有的选项标识。`, `${path}.value`);
    }
  } else if (when.op === "lte" && source.type === "rating") {
    if (typeof when.value !== "number" || !Number.isInteger(when.value) || when.value < 1 || when.value > 5) {
      throw new SurveyFileError(`${label}的评分阈值请填写 1 至 5 的整数。`, `${path}.value`);
    }
  } else {
    throw new SurveyFileError(`${label}只能按单选题的选项（=）或评分题的上限（<=）显示，请核对来源题和条件。`, `${path}.op`);
  }
}

// Both file formats and the publish screen check the same definition. Incomplete
// drafts remain editable; interactive editing also permits multi-line prompts.
export function validateDefinition(value: unknown, usage: "file" | "publish"): asserts value is SurveyDefinition {
  const file = usage === "file";
  const root = fields(value, "", ["format", "title", "pages"]);
  if (root.format !== "noel-survey/1") throw new SurveyFileError("请使用版本为 noel-survey/1 的问卷定义。", "format");
  checkText(root.title, "title", "问卷标题", 100, file);
  if (!Array.isArray(root.pages) || root.pages.length !== 1) throw new SurveyFileError("当前只支持单页问卷，请提供一页。", "pages");
  const page = fields(root.pages[0], "pages[0]", ["title", "questions"]);
  checkText(page.title, "pages[0].title", "页标题", 100, file);
  if (!Array.isArray(page.questions) || !page.questions.length || page.questions.length > questionLimit) {
    throw new SurveyFileError(`请提供 1 至 ${questionLimit} 道题。`, "pages[0].questions");
  }
  const previous = new Map<string, Source>();
  for (const [index, raw] of page.questions.entries()) {
    const path = `pages[0].questions[${index}]`;
    const label = `第 ${index + 1} 题`;
    const q = fields(raw, path, ["id", "type", "title", "required", "options", "when"]);
    checkId(q.id, `${path}.id`, label);
    if (previous.has(q.id)) throw new SurveyFileError(`${label}的标识「${q.id}」重复，请使用不同的题目标识。`, `${path}.id`);
    if (typeof q.type !== "string" || !Object.hasOwn(typeNames, q.type)) {
      throw new SurveyFileError(`${label}的题型无效，请使用 single、multiple、rating、short 或 long。`, `${path}.type`);
    }
    checkText(q.title, `${path}.title`, `${label}的题干`, 300, file);
    if (typeof q.required !== "boolean") throw new SurveyFileError(`${label}的 required 请填写 true 或 false。`, `${path}.required`);
    const source: Source = { type: q.type };
    if (q.type === "single" || q.type === "multiple") {
      source.options = checkOptions(q.options, `${path}.options`, label, file);
    } else if (q.options !== undefined) {
      throw new SurveyFileError(`${label}不是选择题，请删除选项或修改题型。`, `${path}.options`);
    }
    if (q.when !== undefined) checkCondition(q.when, `${path}.when`, label, previous);
    previous.set(q.id, source);
  }
}

export function publishIssue(definition: SurveyDefinition) {
  try {
    validateDefinition(definition, "publish");
  } catch (error) {
    if (error instanceof SurveyFileError) return error.message;
    throw error;
  }
}
