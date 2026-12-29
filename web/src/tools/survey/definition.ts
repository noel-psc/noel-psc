import type { SurveyDefinition, SurveyEdition, SurveyRow } from "./api";
import { coverConflict, designNames } from "./appearance";
import { optionLimit, questionLimit } from "./choiceEditing";
import { SurveyFileError } from "./fileSource";
import { typeNames } from "./questionLabels";
import { maxDimensions, maxDimensionTitle, scoringIssue } from "./scoring";
import { shuffleIssue } from "./shuffle";
import { isGridType, isMultipleType } from "./core/fields";
import {
  materialLimit, maxFields, maxImages, maxPages, maxRows, maxScale,
  optionTitleLimit, questionLabelLimit, questionTitleLimit,
} from "./surveyModel";

const identifier = /^[a-z][a-z0-9_]{0,63}$/;

type Choices = { codeById: Map<string, 96 | 97 | undefined>; titles: Map<string, number> };
type Source = { type: string; options?: Choices; special?: string };
type Version = 1 | 2 | 3;
type Context = {
  file: boolean;
  version: Version;
  previous: Map<string, Source>;
  ids: Set<string>;
  materials: number;
  images: number;
  hasAlternative: boolean;
};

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
  if (singleLine && /[\r\n\v\f\u0085\u2028\u2029]/u.test(value)) {
    throw new SurveyFileError(`${label}包含换行，文件中只有材料正文可分行，请先合并为一行。`, path);
  }
  if (/[\uD800-\uDFFF]/u.test(value)) throw new SurveyFileError(`${label}含有无效字符，请重新输入。`, path);
  return value.trim();
}

function checkBody(value: unknown, path: string, label: string) {
  const text = checkText(value, path, label, materialLimit, false);
  if (typeof value === "string" && /[\r\v\f\u0085\u2028\u2029]/u.test(value)) {
    throw new SurveyFileError(`${label}请用 LF（\\n）分行。`, path);
  }
  return text;
}

function checkMarks(value: unknown, text: unknown, path: string, label: string, ctx: Context) {
  if (value === undefined) return;
  if (ctx.version !== 3) throw new SurveyFileError(`${label}的文字样式需要第 3 版问卷。`, path);
  if (typeof text !== "string") throw new SurveyFileError(`${label}缺少对应的正文，请补全正文或删除样式。`, path);
  if (!Array.isArray(value) || !value.length || value.length > 48) {
    throw new SurveyFileError(`${label}的文字样式需要 1 至 48 个区间，不设样式时请省略。`, path);
  }
  // Offsets refer to the original text, including whitespace and material line breaks.
  let length = 0;
  for (let i = 0; i < text.length; i++, length++) if (text.codePointAt(i)! > 0xffff) i++;
  let previousEnd = 0;
  for (const [i, raw] of value.entries()) {
    const at = `${path}[${i}]`;
    const { start, end, style } = fields(raw, at, ["start", "end", "style"]);
    const name = `${label}的第 ${i + 1} 个样式区间`;
    if (typeof start !== "number" || !Number.isInteger(start) || start < 0 || start >= length) {
      throw new SurveyFileError(`${name}的起点应为 0 至 ${length - 1} 的整数。`, `${at}.start`);
    }
    if (start < previousEnd) throw new SurveyFileError(`${name}与前面的区间重叠或顺序有误，请按原文顺序填写。`, `${at}.start`);
    if (typeof end !== "number" || !Number.isInteger(end) || end <= start || end > length) {
      throw new SurveyFileError(`${name}的终点须为大于起点且不超过 ${length} 的整数。`, `${at}.end`);
    }
    if (style !== "bold" && style !== "italic" && style !== "underline") {
      throw new SurveyFileError(`${name}的样式只能填 bold、italic 或 underline。`, `${at}.style`);
    }
    previousEnd = end;
  }
}

function checkImage(value: unknown, path: string, label: string, ctx: Context) {
  if (value === undefined) return;
  if (ctx.version !== 3) throw new SurveyFileError(`${label}的插图需要第 3 版问卷。`, path);
  if (++ctx.images > maxImages) throw new SurveyFileError(`每个语言版本最多 ${maxImages} 处插图，同一张图重复使用也计数。`, path);
  checkImageFields(value, path, label);
}

function checkImageFields(value: unknown, path: string, label: string) {
  const { id, alt, caption } = fields(value, path, ["id", "alt", "caption"]);
  if (typeof id !== "string" || !/^[a-z2-9]{24}$/.test(id)) {
    throw new SurveyFileError(`${label}请填写本站问卷插图的 24 位标识，不能使用图片网址。`, `${path}.id`);
  }
  if (checkText(alt, `${path}.alt`, `${label}的插图替代文字`, 160, true) !== alt) {
    throw new SurveyFileError(`${label}的插图替代文字首尾不能有空白。`, `${path}.alt`);
  }
  if (caption !== undefined && checkText(caption, `${path}.caption`, `${label}的图注`, 240, true) !== caption) {
    throw new SurveyFileError(`${label}的图注首尾不能有空白。`, `${path}.caption`);
  }
}

function checkAppearance(value: unknown, version: Version) {
  if (version !== 3) throw new SurveyFileError("填写外观需要第 3 版问卷。", "appearance");
  const settings = fields(value, "appearance", ["design", "palette", "font", "progress", "layout", "cover", "englishCover"]);
  const { design, palette, font, progress, layout, cover, englishCover } = settings;
  if (design === undefined && palette === undefined && font === undefined && progress === undefined &&
    layout === undefined && cover === undefined && englishCover === undefined) {
    throw new SurveyFileError("填写外观至少需要一项设置。使用默认外观时请省略 appearance。", "appearance");
  }
  if (design !== undefined && (typeof design !== "string" || !Object.hasOwn(designNames, design))) {
    throw new SurveyFileError("版式只能填 album（选片）、walk（漫步）或 letter（回信）。标准版式请省略 design。", "appearance.design");
  }
  if (palette !== undefined && palette !== "cyanotype" && palette !== "letter") {
    throw new SurveyFileError("色板只能填 cyanotype（蓝晒）或 letter（信笺）。素纸请省略 palette。", "appearance.palette");
  }
  if (font !== undefined && font !== "serif") {
    throw new SurveyFileError("标题字体只能填 serif（宋体）。使用默认字体时请省略 font。", "appearance.font");
  }
  if (progress !== undefined && progress !== "bar" && progress !== "hidden") {
    throw new SurveyFileError("进度只能填 bar（加进度条）或 hidden（隐藏本页已答数）。只显示数字时请省略 progress。", "appearance.progress");
  }
  if (layout !== undefined && layout !== "focus") {
    throw new SurveyFileError("逐题显示请填 focus。页内连续显示时省略 layout。", "appearance.layout");
  }
  if (cover !== undefined) checkImageFields(cover, "appearance.cover", "中文版封面");
  if (englishCover !== undefined) checkImageFields(englishCover, "appearance.englishCover", "英文版封面");
}

function checkContent(item: Record<string, unknown>, path: string, label: string, ctx: Context) {
  checkMarks(item.marks, item.title, `${path}.marks`, label, ctx);
  checkImage(item.image, `${path}.image`, label, ctx);
}

function checkCode(value: unknown, path: string, label: string, allowed: boolean): 96 | 97 | undefined {
  if (value === undefined) return;
  if (!allowed || (value !== 96 && value !== 97)) {
    throw new SurveyFileError(`${label}的分析码无效。第 3 版仅单选题、单选矩阵和行内特殊选项可标记 96 或 97。`, path);
  }
  return value;
}

function checkOptions(value: unknown, path: string, label: string, type: string, scored: boolean, ctx: Context) {
  const limit = type === "scale" ? maxScale : optionLimit;
  if (!Array.isArray(value) || value.length < 2 || value.length > limit) {
    throw new SurveyFileError(`${label}需要 2 至 ${limit} 个选项。`, path);
  }
  const codeById: Choices["codeById"] = new Map();
  const titles = new Map<string, number>();
  for (const [i, raw] of value.entries()) {
    const at = `${path}[${i}]`;
    const option = fields(raw, at, ["id", "title", "exclusive", "code", "when", "marks", "image"]);
    const name = `${label}第 ${i + 1} 个选项`;
    checkId(option.id, `${at}.id`, name);
    if (codeById.has(option.id)) throw new SurveyFileError(`${name}的标识重复，请在同一题内使用不同标识。`, `${at}.id`);
    codeById.set(option.id, checkCode(option.code, `${at}.code`, name, ctx.version === 3 && (type === "single" || type === "matrix")));
    const title = checkText(option.title, `${at}.title`, name, optionTitleLimit, ctx.file);
    checkContent(option, at, name, ctx);
    const first = titles.get(title);
    if (first !== undefined) throw new SurveyFileError(`${name}和第 ${first} 个选项文字重复，请修改其中一项。`, `${at}.title`);
    titles.set(title, i + 1);
    if (option.when !== undefined) {
      if (ctx.version !== 3 || type !== "single" || scored) {
        throw new SurveyFileError(`${name}不能设置显示条件。只有第 3 版不计分的普通单选题可为选项设置条件。`, `${at}.when`);
      }
      checkCondition(option.when, `${at}.when`, name, ctx);
    }
    if (option.exclusive !== undefined && (ctx.version === 1 || !isMultipleType(type) || option.exclusive !== true)) {
      throw new SurveyFileError(`${name}的互斥设置无效。第 2 版起多选题或多选矩阵可标为互斥，exclusive 只能填 true 或省略。`, `${at}.exclusive`);
    }
  }
  return { codeById, titles };
}

function checkCondition(value: unknown, path: string, label: string, ctx: Context, nested = false) {
  if (value && typeof value === "object" && "op" in value && (value.op === "any" || value.op === "all")) {
    if (ctx.version === 1 || nested) throw new SurveyFileError(`${label}从第 2 版起可用 any 或 all，且不能嵌套。`, `${path}.op`);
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
    if (typeof when.value !== "string" || !(choices.codeById.has(when.value) || when.value === source.special)) {
      throw new SurveyFileError(`${label}的条件请填写来源题或行中已有的选项标识。`, `${path}.value`);
    }
    return;
  }
  if (ctx.version >= 2 && choices && when.op === "in") {
    if (!Array.isArray(when.value) || when.value.length < 1 || when.value.length > 31) {
      throw new SurveyFileError(`${label}的 in 条件需要 1 至 31 个选项标识。`, `${path}.value`);
    }
    const seen = new Set<string>();
    for (const [i, id] of when.value.entries()) {
      if (typeof id !== "string" || !(choices.codeById.has(id) || id === source.special) || seen.has(id)) {
        throw new SurveyFileError(`${label}的第 ${i + 1} 个触发选项无效，请使用来源题或行中已有且不重复的选项标识。`, `${path}.value[${i}]`);
      }
      seen.add(id);
    }
    return;
  }
  const rule = ctx.version >= 2 ? "评分题用 <=，单选或量表用 = 或 in，多选只用 in。" : "第 1 版只支持单选题的选项（=）或评分题的上限（<=）。";
  throw new SurveyFileError(`${label}的显示条件与来源题不符。${rule}`, `${path}.op`);
}

function checkReverse(value: unknown, path: string, label: string, eligible: boolean, version: Version) {
  if (value !== undefined && (version !== 3 || !eligible || value !== true)) {
    throw new SurveyFileError(`${label}的反向设置无效。仅第 3 版评分题和量表行可写 reverse，填 true 或省略。`, `${path}.reverse`);
  }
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
    const row = fields(raw, at, ["id", "title", "required", "when", "reverse", "special", "marks", "image"]);
    checkReverse(row.reverse, at, name, type === "scale", ctx.version);
    checkId(row.id, `${at}.id`, name);
    if (ids.has(row.id)) throw new SurveyFileError(`${name}的标识重复，请为每行使用不同标识。`, `${at}.id`);
    ids.add(row.id);
    const title = checkText(row.title, `${at}.title`, `${name}的标题`, 300, ctx.file);
    checkContent(row, at, name, ctx);
    if (titles.has(title)) throw new SurveyFileError(`${name}的标题重复，请为每行填写不同的标题。`, `${at}.title`);
    titles.add(title);
    if (row.required !== undefined && typeof row.required !== "boolean") {
      throw new SurveyFileError(`${name}的 required 请填写 true 或 false，省略时沿用整题设置。`, `${at}.required`);
    }
    if (row.when !== undefined) checkCondition(row.when, `${at}.when`, name, ctx);
    if (row.special !== undefined) {
      if (type === "matrix_multiple") throw new SurveyFileError(`${name}不支持特殊选项，请移除或改用单选矩阵。`, `${at}.special`);
      const special = fields(row.special, `${at}.special`, ["id", "title", "code", "marks", "image"]);
      checkId(special.id, `${at}.special.id`, `${name}特殊选项`);
      checkCode(special.code, `${at}.special.code`, `${name}特殊选项`, ctx.version === 3);
      if (options.codeById.has(special.id)) throw new SurveyFileError(`${name}的特殊选项标识与共用选项重复，请另取标识。`, `${at}.special.id`);
      const text = checkText(special.title, `${at}.special.title`, `${name}的特殊选项`, optionTitleLimit, ctx.file);
      checkContent(special, `${at}.special`, `${name}的特殊选项`, ctx);
      if (options.titles.has(text)) throw new SurveyFileError(`${name}的特殊选项文字与共用选项重复，请修改文字。`, `${at}.special.title`);
    }
  }
}

function checkQuestion(raw: unknown, path: string, pageIndex: number, ctx: Context) {
  const q = fields(raw, path, [
    "id", "type", "title", "label", "required", "options", "when", "rows", "body", "maxSelections", "alternative", "correct", "quote",
    "reverse", "shuffleGroup", "shuffleOptions", "marks", "image", "bodyMarks", "alternativeMarks", "alternativeImage",
  ]);
  const type = q.type;
  let label = type === "material" ? `材料 ${++ctx.materials}` : `第 ${ctx.ids.size + 1 - ctx.materials} 题`;
  if (q.label !== undefined) {
    if (ctx.version !== 3 || type === "material") {
      throw new SurveyFileError(`${label}不能填写原卷题号。仅第 3 版题目可用，阅读材料请省略题号。`, `${path}.label`);
    }
    const number = checkText(q.label, `${path}.label`, `${label}的原卷题号`, questionLabelLimit, true);
    if (number !== q.label) throw new SurveyFileError(`${label}的原卷题号首尾不能有空白。`, `${path}.label`);
    label = number;
  }
  checkId(q.id, `${path}.id`, label);
  if (ctx.ids.has(q.id)) throw new SurveyFileError(`${label}的标识「${q.id}」重复，请使用不同的标识。`, `${path}.id`);
  ctx.ids.add(q.id);
  if (typeof type !== "string" || !Object.hasOwn(typeNames, type)) {
    throw new SurveyFileError(`${label}的题型无效，请对照问卷模板检查题型。`, `${path}.type`);
  }
  const grid = isGridType(type);
  if (ctx.version === 1 && (grid || type === "material")) throw new SurveyFileError(`${label}需要第 2 版或第 3 版问卷，请修改文稿版本。`, `${path}.type`);
  checkText(q.title, `${path}.title`, type === "material" ? `${label}的标题` : `${label}的题干`, questionTitleLimit, ctx.file);
  checkContent(q, path, label, ctx);
  if (typeof q.required !== "boolean") throw new SurveyFileError(`${label}的 required 请填写 true 或 false。`, `${path}.required`);
  if (q.when !== undefined) checkCondition(q.when, `${path}.when`, label, ctx);
  checkReverse(q.reverse, path, label, type === "rating", ctx.version);
  if (!grid && q.rows !== undefined) throw new SurveyFileError(`${label}不支持行，请改用矩阵或量表。`, `${path}.rows`);
  if (type !== "material" && q.body !== undefined) throw new SurveyFileError(`${label}不支持正文，只有阅读材料可用 body。`, `${path}.body`);
  const choice = grid || type === "single" || type === "multiple";
  if (!choice && q.options !== undefined) throw new SurveyFileError(`${label}不支持选项，请删除选项或修改题型。`, `${path}.options`);
  const options = choice ? checkOptions(q.options, `${path}.options`, label, type, q.correct !== undefined, ctx) : undefined;
  if (q.maxSelections !== undefined && (ctx.version === 1 || !isMultipleType(type) || typeof q.maxSelections !== "number" ||
      !Number.isInteger(q.maxSelections) || q.maxSelections < 1 || q.maxSelections > options!.codeById.size)) {
    throw new SurveyFileError(`${label}的限选数无效。第 2 版起多选题或多选矩阵可限选，数值应为 1 至选项总数之间的整数。`, `${path}.maxSelections`);
  }
  if (q.correct !== undefined) {
    if (ctx.version !== 3 || type !== "single" || !q.required || q.when !== undefined) {
      throw new SurveyFileError(`${label}不能计分。仅第 3 版必答单选题可指定正确选项，整题和选项都不能有显示条件。`, `${path}.correct`);
    }
    if (typeof q.correct !== "string" || !options!.codeById.has(q.correct) || options!.codeById.get(q.correct) !== undefined) {
      throw new SurveyFileError(`${label}的正确答案请填写本题中未标分析码的选项标识。`, `${path}.correct`);
    }
  }
  if (q.quote !== undefined && (ctx.version !== 3 || (type !== "short" && type !== "long") || q.quote !== true)) {
    throw new SurveyFileError(`${label}的摘引设置无效。第 3 版短答或长答题的 quote 可填 true 或省略。`, `${path}.quote`);
  }
  if (q.shuffleGroup !== undefined) {
    if (ctx.version !== 3) throw new SurveyFileError(`${label}的随机题序需要第 3 版问卷。`, `${path}.shuffleGroup`);
    checkId(q.shuffleGroup, `${path}.shuffleGroup`, `${label}的随机组`);
  }
  if (q.shuffleOptions !== undefined) {
    const at = `${path}.shuffleOptions`;
    if (ctx.version !== 3) throw new SurveyFileError(`${label}的随机选项需要第 3 版问卷。`, at);
    if (!Array.isArray(q.shuffleOptions) || q.shuffleOptions.length > optionLimit) {
      throw new SurveyFileError(`${label}的随机选项请用数组列出，最多 ${optionLimit} 项。`, at);
    }
    for (const [i, id] of q.shuffleOptions.entries()) checkId(id, `${at}[${i}]`, `${label}第 ${i + 1} 个随机选项`);
  }
  if (q.alternative !== undefined && (ctx.version !== 3 || type !== "material" || q.when !== undefined || !pageIndex || ctx.hasAlternative)) {
    throw new SurveyFileError(`${label}不能设置第二份正文。第 3 版每个语言版本限一份随机材料，须放在第二页或之后，且不能有显示条件。`, `${path}.alternative`);
  }
  checkMarks(q.bodyMarks, q.body, `${path}.bodyMarks`, `${label}的第一份正文`, ctx);
  checkMarks(q.alternativeMarks, q.alternative, `${path}.alternativeMarks`, `${label}的第二份正文`, ctx);
  if (q.alternativeImage !== undefined) {
    if (ctx.version !== 3 || q.alternative === undefined) {
      throw new SurveyFileError(`${label}仅在第 3 版材料含有第二份正文时可设置 alternativeImage。`, `${path}.alternativeImage`);
    }
    checkImage(q.alternativeImage, `${path}.alternativeImage`, `${label}的第二份正文`, ctx);
  }
  if (type === "material") {
    if (q.required) throw new SurveyFileError(`${label}不收答案，请将 required 设为 false。`, `${path}.required`);
    const body = checkBody(q.body, `${path}.body`, `${label}的正文`);
    if (q.alternative !== undefined) {
      ctx.hasAlternative = true;
      if (body === checkBody(q.alternative, `${path}.alternative`, `${label}的第二份正文`)) {
        throw new SurveyFileError(`${label}的两份正文去掉首尾空白后内容相同，请修改其中一份。`, `${path}.alternative`);
      }
    }
  } else if (grid) {
    // Register all rows together so no condition can see another row in this block.
    checkRows(q.rows, `${path}.rows`, label, type, options!, ctx);
    for (const [i, row] of q.rows.entries()) {
      if (ctx.previous.size === maxFields) throw new SurveyFileError(`每版最多 ${maxFields} 个作答项，请删减题目或行。`, `${path}.rows[${i}]`);
      ctx.previous.set(`${q.id}.${row.id}`, { type, options, special: row.special?.id });
    }
  } else {
    if (ctx.previous.size === maxFields) throw new SurveyFileError(`每版最多 ${maxFields} 个作答项，请删减题目或行。`, path);
    ctx.previous.set(q.id, { type, options });
  }
}

function checkDimensions(value: unknown, path: string, version: Version) {
  if (version !== 3) throw new SurveyFileError("研究维度需要第 3 版问卷。", path);
  if (!Array.isArray(value) || !value.length || value.length > maxDimensions) {
    throw new SurveyFileError(`每个语言版本可设 1 至 ${maxDimensions} 个维度，不设时请省略 dimensions。`, path);
  }
  for (const [i, raw] of value.entries()) {
    const at = `${path}[${i}]`;
    const name = `第 ${i + 1} 个维度`;
    const { id, title, method, minimum, items } = fields(raw, at, ["id", "title", "method", "minimum", "items"]);
    checkId(id, `${at}.id`, name);
    checkText(title, `${at}.title`, `${name}的名称`, maxDimensionTitle, true);
    if (method !== "mean" && method !== "sum") {
      throw new SurveyFileError(`${name}的算法请填 mean（均分）或 sum（总分）。`, `${at}.method`);
    }
    if (minimum !== undefined && typeof minimum !== "number") {
      throw new SurveyFileError(`${name}的最低有效项数请填整数或省略。`, `${at}.minimum`);
    }
    if (!Array.isArray(items) || items.length < 2 || items.length > maxFields) {
      throw new SurveyFileError(`${name}需要 2 至 ${maxFields} 个计分项。`, `${at}.items`);
    }
    for (const [j, item] of items.entries()) {
      const member = `${at}.items[${j}]`;
      const { field, weight } = fields(item, member, ["field", "weight"]);
      if (typeof field !== "string" || !/^[a-z][a-z0-9_]{0,63}(\.[a-z][a-z0-9_]{0,63})?$/.test(field)) {
        throw new SurveyFileError(`${name}第 ${j + 1} 项请写评分题标识或「量表标识.行标识」。`, `${member}.field`);
      }
      if (weight !== undefined && typeof weight !== "number") {
        throw new SurveyFileError(`${name}第 ${j + 1} 项的权重请填整数或省略。`, `${member}.weight`);
      }
    }
  }
}

function checkEdition(edition: Record<string, unknown>, prefix: string, version: Version, file: boolean) {
  checkText(edition.title, `${prefix}title`, "问卷标题", 100, file);
  const { pages } = edition;
  if (!Array.isArray(pages) || !pages.length || pages.length > (version === 3 ? maxPages : 1)) {
    throw new SurveyFileError(version === 3 ? `每版需要 1 至 ${maxPages} 页。` : "第 1、2 版只支持单页问卷。", `${prefix}pages`);
  }
  const ctx: Context = { file, version, previous: new Map(), ids: new Set(), materials: 0, images: 0, hasAlternative: false };
  for (const [index, raw] of pages.entries()) {
    const path = `${prefix}pages[${index}]`;
    const page = fields(raw, path, ["title", "questions", "lockAfter"]);
    checkText(page.title, `${path}.title`, "页标题", 100, file);
    if (page.lockAfter !== undefined && (version !== 3 || page.lockAfter !== true || index === pages.length - 1)) {
      throw new SurveyFileError("只有第 3 版的非末页可锁答，lockAfter 请填 true 或省略。", `${path}.lockAfter`);
    }
    if (!Array.isArray(page.questions) || !page.questions.length) {
      throw new SurveyFileError("每页至少需要一道题或一份材料。", `${path}.questions`);
    }
    if (ctx.ids.size + page.questions.length > questionLimit) {
      throw new SurveyFileError(`每版题目和材料合计最多 ${questionLimit} 个，请删减。`, `${path}.questions`);
    }
    for (const [i, question] of page.questions.entries()) {
      checkQuestion(question, `${path}.questions[${i}]`, index, ctx);
    }
  }
  if (!ctx.previous.size) throw new SurveyFileError("问卷只有阅读材料，请至少添加一道可作答的题目。", `${prefix}pages[0].questions`);
  const issue = shuffleIssue(pages);
  if (issue) throw new SurveyFileError(issue.message, prefix + issue.path);
  if (edition.dimensions !== undefined) {
    checkDimensions(edition.dimensions, `${prefix}dimensions`, version);
    const scoring = scoringIssue(edition as SurveyEdition);
    if (scoring) throw new SurveyFileError(scoring.message, prefix + scoring.path);
  }
}

// File exchange and publication require a complete definition. Interactive editing
// also permits multi-line prompts, which the file notation cannot represent.
export function validateDefinition(value: unknown, usage: "file" | "publish"): asserts value is SurveyDefinition {
  if (value && typeof value === "object" && "format" in value && value.format === "noel-survey-analysis/1") {
    throw new SurveyFileError("这是答卷分析包，不能直接导入。请在问卷编辑器中导出 Markdown 或 JSON 文稿。", "format");
  }
  const root = fields(value, "", ["format", "title", "pages", "english", "appearance", "dimensions"]);
  const version = root.format === "noel-survey/3" ? 3 : root.format === "noel-survey/2" ? 2 : root.format === "noel-survey/1" ? 1 : 0;
  if (!version) throw new SurveyFileError("问卷版本请填写 noel-survey/1、noel-survey/2 或 noel-survey/3。", "format");
  if (root.english !== undefined && version !== 3) throw new SurveyFileError("英文版需要第 3 版问卷。", "english");
  if (root.appearance !== undefined) checkAppearance(root.appearance, version);
  try {
    checkEdition(root, "", version, usage === "file");
    if (root.english !== undefined) checkEdition(fields(root.english, "english", ["title", "pages", "dimensions"]), "english.", version, usage === "file");
  } catch (error) {
    if (version !== 3 || !(error instanceof SurveyFileError)) throw error;
    const language = error.path.startsWith("english") ? "英文版" : "中文版";
    const page = /^(?:english\.)?pages\[(\d+)\]/.exec(error.path);
    const location = page ? `${language}第 ${Number(page[1]) + 1} 页` : language;
    throw new SurveyFileError(`${location}，${error.message}`, error.path);
  }
  if (root.appearance !== undefined) {
    const issue = coverConflict(value as SurveyDefinition);
    if (issue) throw new SurveyFileError(issue.message, issue.path);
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
