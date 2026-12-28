import type { SurveyDefinition, SurveyRow } from "./api";
import { optionLimit, questionLimit } from "./choiceEditing";
import { SurveyFileError } from "./fileSource";
import { typeNames } from "./questionLabels";
import { isGridType, isMultipleType, materialLimit, maxFields, maxRows, maxScale } from "./surveyModel";

const identifier = /^[a-z][a-z0-9_]{0,63}$/;

type Choices = { ids: Set<string>; titles: Map<string, number> };
type Source = { type: string; options?: Choices; special?: string };
type Context = { file: boolean; v2: boolean; previous: Map<string, Source> };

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

function checkText(value: unknown, path: string, label: string, limit: number, singleLine: boolean) {
  if (typeof value !== "string" || !value.trim()) throw new SurveyFileError(`请填写${label}。`, path);
  if (value.length > limit && (value.length > limit * 2 || Array.from(value).length > limit)) {
    throw new SurveyFileError(`${label}最多 ${limit} 字，请缩短。`, path);
  }
  if (singleLine && /[\r\n\u0085\u2028\u2029]/u.test(value)) {
    throw new SurveyFileError(`${label}包含换行，文件中只有材料正文可分行，请先合并为一行。`, path);
  }
  if (/[\uD800-\uDFFF]/u.test(value)) throw new SurveyFileError(`${label}含有无效字符，请重新输入。`, path);
  return value.trim();
}

function checkOptions(value: unknown, path: string, label: string, type: string, ctx: Context) {
  const limit = type === "scale" ? maxScale : optionLimit;
  if (!Array.isArray(value) || value.length < 2 || value.length > limit) {
    throw new SurveyFileError(`${label}需要 2 至 ${limit} 个选项。`, path);
  }
  const ids = new Set<string>();
  const titles = new Map<string, number>();
  for (const [i, raw] of value.entries()) {
    const at = `${path}[${i}]`;
    const option = fields(raw, at, ["id", "title", "exclusive"]);
    const name = `${label}第 ${i + 1} 个选项`;
    checkId(option.id, `${at}.id`, name);
    if (ids.has(option.id)) throw new SurveyFileError(`${name}的标识重复，请在同一题内使用不同标识。`, `${at}.id`);
    ids.add(option.id);
    const title = checkText(option.title, `${at}.title`, name, 120, ctx.file);
    const first = titles.get(title);
    if (first !== undefined) throw new SurveyFileError(`${name}和第 ${first} 个选项文字重复，请修改其中一项。`, `${at}.title`);
    titles.set(title, i + 1);
    if (option.exclusive !== undefined && (!ctx.v2 || !isMultipleType(type) || option.exclusive !== true)) {
      throw new SurveyFileError(`${name}的互斥设置无效。仅第 2 版多选题或多选矩阵可标为互斥，exclusive 只能填 true 或省略。`, `${at}.exclusive`);
    }
  }
  return { ids, titles };
}

function checkCondition(value: unknown, path: string, label: string, ctx: Context, nested = false) {
  if (value && typeof value === "object" && "op" in value && (value.op === "any" || value.op === "all")) {
    if (!ctx.v2 || nested) throw new SurveyFileError(`${label}仅在第 2 版可用 any 或 all，且不能嵌套。`, `${path}.op`);
    const { rules } = fields(value, path, ["op", "rules"]);
    if (!Array.isArray(rules) || rules.length < 2 || rules.length > 8) {
      throw new SurveyFileError(`${label}的 any 或 all 需要 2 至 8 条判断。`, `${path}.rules`);
    }
    for (const [i, rule] of rules.entries()) {
      checkCondition(rule, `${path}.rules[${i}]`, `${label}第 ${i + 1} 条判断`, ctx, true);
    }
    return;
  }

  const when = fields(value, path, ["question", "op", "value"]);
  const source = typeof when.question === "string" && ctx.previous.get(when.question);
  if (!source) {
    throw new SurveyFileError(`${label}找不到来源题或行，请核对标识，只能引用前面其他题的作答项。`, `${path}.question`);
  }
  if (when.op === "lte" && source.type === "rating") {
    if (typeof when.value !== "number" || !Number.isInteger(when.value) || when.value < 1 || when.value > 5) {
      throw new SurveyFileError(`${label}的评分阈值请填写 1 至 5 的整数。`, `${path}.value`);
    }
    return;
  }
  const choices = source.options;
  if (choices && when.op === "eq" && !isMultipleType(source.type)) {
    if (typeof when.value !== "string" || !(choices.ids.has(when.value) || when.value === source.special)) {
      throw new SurveyFileError(`${label}的条件请填写来源题或行中已有的选项标识。`, `${path}.value`);
    }
    return;
  }
  if (ctx.v2 && choices && when.op === "in") {
    if (!Array.isArray(when.value) || when.value.length < 1 || when.value.length > 31) {
      throw new SurveyFileError(`${label}的 in 条件需要 1 至 31 个选项标识。`, `${path}.value`);
    }
    const seen = new Set<string>();
    for (const [i, id] of when.value.entries()) {
      if (typeof id !== "string" || !(choices.ids.has(id) || id === source.special) || seen.has(id)) {
        throw new SurveyFileError(`${label}的第 ${i + 1} 个触发选项无效，请使用来源题或行中已有且不重复的选项标识。`, `${path}.value[${i}]`);
      }
      seen.add(id);
    }
    return;
  }
  const rule = ctx.v2 ? "评分题用 <=，单选或量表用 = 或 in，多选只用 in。" : "第 1 版只支持单选题的选项（=）或评分题的上限（<=）。";
  throw new SurveyFileError(`${label}的显示条件与来源题不符。${rule}`, `${path}.op`);
}

function checkRows(value: unknown, path: string, label: string, type: string, options: Choices, ctx: Context): asserts value is SurveyRow[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxRows) {
    throw new SurveyFileError(`${label}需要 1 至 ${maxRows} 行。`, path);
  }
  const ids = new Set<string>();
  const titles = new Set<string>();
  for (const [i, raw] of value.entries()) {
    const at = `${path}[${i}]`;
    const name = `${label}第 ${i + 1} 行`;
    const row = fields(raw, at, ["id", "title", "required", "when", "special"]);
    checkId(row.id, `${at}.id`, name);
    if (ids.has(row.id)) throw new SurveyFileError(`${name}的标识重复，请为每行使用不同标识。`, `${at}.id`);
    ids.add(row.id);
    const title = checkText(row.title, `${at}.title`, `${name}的标题`, 300, ctx.file);
    if (titles.has(title)) throw new SurveyFileError(`${name}的标题重复，请为每行填写不同的标题。`, `${at}.title`);
    titles.add(title);
    if (row.required !== undefined && typeof row.required !== "boolean") {
      throw new SurveyFileError(`${name}的 required 请填写 true 或 false，省略时沿用整题设置。`, `${at}.required`);
    }
    if (row.when !== undefined) checkCondition(row.when, `${at}.when`, name, ctx);
    if (row.special !== undefined) {
      if (type === "matrix_multiple") throw new SurveyFileError(`${name}不支持特殊选项，请移除或改用单选矩阵。`, `${at}.special`);
      const special = fields(row.special, `${at}.special`, ["id", "title"]);
      checkId(special.id, `${at}.special.id`, `${name}特殊选项`);
      if (options.ids.has(special.id)) throw new SurveyFileError(`${name}的特殊选项标识与共用选项重复，请另取标识。`, `${at}.special.id`);
      const text = checkText(special.title, `${at}.special.title`, `${name}的特殊选项`, 120, ctx.file);
      if (options.titles.has(text)) throw new SurveyFileError(`${name}的特殊选项文字与共用选项重复，请修改文字。`, `${at}.special.title`);
    }
  }
}

// File exchange and publication require a complete definition. Interactive editing
// also permits multi-line prompts, which the file notation cannot represent.
export function validateDefinition(value: unknown, usage: "file" | "publish"): asserts value is SurveyDefinition {
  const file = usage === "file";
  const root = fields(value, "", ["format", "title", "pages"]);
  const v2 = root.format === "noel-survey/2";
  if (!v2 && root.format !== "noel-survey/1") throw new SurveyFileError("问卷版本请填写 noel-survey/1 或 noel-survey/2。", "format");
  checkText(root.title, "title", "问卷标题", 100, file);
  if (!Array.isArray(root.pages) || root.pages.length !== 1) throw new SurveyFileError("当前只支持单页问卷，请提供一页。", "pages");
  const page = fields(root.pages[0], "pages[0]", ["title", "questions"]);
  checkText(page.title, "pages[0].title", "页标题", 100, file);
  if (!Array.isArray(page.questions) || !page.questions.length || page.questions.length > questionLimit) {
    throw new SurveyFileError(`请提供 1 至 ${questionLimit} 道题目或材料，至少包含一道题。`, "pages[0].questions");
  }
  const ids = new Set<string>();
  const ctx: Context = { file, v2, previous: new Map() };
  let materials = 0;
  for (const [index, raw] of page.questions.entries()) {
    const path = `pages[0].questions[${index}]`;
    const q = fields(raw, path, ["id", "type", "title", "required", "options", "when", "rows", "body", "maxSelections"]);
    const label = q.type === "material" ? `材料 ${++materials}` : `第 ${index + 1 - materials} 题`;
    checkId(q.id, `${path}.id`, label);
    if (ids.has(q.id)) throw new SurveyFileError(`${label}的标识「${q.id}」重复，请使用不同的标识。`, `${path}.id`);
    ids.add(q.id);
    const type = q.type;
    if (typeof type !== "string" || !Object.hasOwn(typeNames, type)) {
      throw new SurveyFileError(`${label}的题型无效，请对照问卷模板检查题型。`, `${path}.type`);
    }
    const grid = isGridType(type);
    if (!v2 && (grid || type === "material")) throw new SurveyFileError(`${label}需要第 2 版问卷，请修改文稿版本。`, `${path}.type`);
    checkText(q.title, `${path}.title`, type === "material" ? `${label}的标题` : `${label}的题干`, 300, file);
    if (typeof q.required !== "boolean") throw new SurveyFileError(`${label}的 required 请填写 true 或 false。`, `${path}.required`);
    if (q.when !== undefined) checkCondition(q.when, `${path}.when`, label, ctx);
    if (!grid && q.rows !== undefined) throw new SurveyFileError(`${label}不支持行，请改用第 2 版的矩阵或量表。`, `${path}.rows`);
    if (type !== "material" && q.body !== undefined) throw new SurveyFileError(`${label}不支持正文，只有第 2 版的阅读材料可用 body。`, `${path}.body`);
    const choice = grid || type === "single" || type === "multiple";
    if (!choice && q.options !== undefined) throw new SurveyFileError(`${label}不支持选项，请删除选项或修改题型。`, `${path}.options`);
    const options = choice ? checkOptions(q.options, `${path}.options`, label, type, ctx) : undefined;
    if (q.maxSelections !== undefined && (!v2 || !isMultipleType(type) || typeof q.maxSelections !== "number" ||
        !Number.isInteger(q.maxSelections) || q.maxSelections < 1 || q.maxSelections > options!.ids.size)) {
      throw new SurveyFileError(`${label}的限选数无效。仅第 2 版多选题或多选矩阵可限选，数值应为 1 至选项总数之间的整数。`, `${path}.maxSelections`);
    }
    if (type === "material") {
      if (q.required) throw new SurveyFileError(`${label}不收答案，请将 required 设为 false。`, `${path}.required`);
      checkText(q.body, `${path}.body`, `${label}的正文`, materialLimit, false);
      if (typeof q.body === "string" && q.body.includes("\r")) {
        throw new SurveyFileError(`${label}的正文请用 LF（\\n）分行。`, `${path}.body`);
      }
    } else if (grid) {
      // Register all rows together so no condition can see another row in this block.
      checkRows(q.rows, `${path}.rows`, label, type, options!, ctx);
      for (const [i, row] of q.rows.entries()) {
        if (ctx.previous.size === maxFields) throw new SurveyFileError(`每卷最多 ${maxFields} 个作答项，请删减题目或行。`, `${path}.rows[${i}]`);
        ctx.previous.set(`${q.id}.${row.id}`, { type, options, special: row.special?.id });
      }
    } else {
      if (ctx.previous.size === maxFields) throw new SurveyFileError(`每卷最多 ${maxFields} 个作答项，请删减题目或行。`, path);
      ctx.previous.set(q.id, { type, options });
    }
  }
  if (!ctx.previous.size) throw new SurveyFileError("问卷只有阅读材料，请至少添加一道可作答的题目。", "pages[0].questions");
}

export function publishIssue(definition: SurveyDefinition) {
  try {
    validateDefinition(definition, "publish");
  } catch (error) {
    if (error instanceof SurveyFileError) return error.message;
    throw error;
  }
}
