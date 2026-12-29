import type { SurveyCondition, SurveyDefinition, SurveyEdition, SurveyOption, SurveyPage, SurveyPredicate, SurveyQuestion, SurveyRow } from "./api";
import { optionLimit, questionLimit } from "./choiceEditing";
import { SurveyFileError, type FileSource } from "./fileSource";
import { maxDimensions } from "./scoring";
import { readSurveyMetadata } from "./surveyJson";
import { materialLimit, maxPages, maxRows, maxScale } from "./surveyModel";

type MarkdownQuestion = Omit<SurveyQuestion, "type"> & { type: string };
type MarkdownPage = Omit<SurveyPage, "questions"> & { questions: MarkdownQuestion[] };

const contentKeys = ["marks", "image", "bodyMarks", "alternativeMarks", "alternativeImage"] as const;

function readPredicate(text: string, path: string, line: number): SurveyPredicate {
  const match = /^(\S+) (=|<=|in) (\S+)$/.exec(text);
  if (!match) {
    throw new SurveyFileError("条件请按「rating_id <= 2」「single_id = yes」或「visits.river in once,often」填写。", path, line);
  }
  const [, question, operator, value] = match;
  if (operator === "=") return { question, op: "eq", value };
  // Keep one excess entry to report the limit without expanding an unbounded list.
  if (operator === "in") return { question, op: "in", value: value.split(",", 32) };
  if (!/^\d+$/.test(value)) throw new SurveyFileError("评分条件的阈值请写成 1–5 的整数。", path, line);
  return { question, op: "lte", value: Number(value) };
}

function readCondition(text: string, path: string, line: number): SurveyCondition {
  if (!text.startsWith("> when ")) throw new SurveyFileError("请在 > when 后留一个空格再写条件。", path, line);
  const expression = text.slice(7);
  if (expression.startsWith("any: ") || expression.startsWith("all: ")) {
    const op = expression.startsWith("any:") ? "any" : "all";
    const rules = expression.slice(5).split(" | ", 9).map(rule => readPredicate(rule, path, line));
    return { op, rules };
  }
  return readPredicate(expression, path, line);
}

function readOption(text: string, path: string, line: number): SurveyOption {
  const match = /^- ([^\s:]+)(?: (exclusive|96|97))?: (.*)$/s.exec(text);
  if (!match) throw new SurveyFileError("选项请写成「- 标识: 选项文字」。标识后可按题型加 exclusive、96 或 97。", path, line);
  const [, id, setting, title] = match;
  if (setting === "exclusive") return { id, title, exclusive: true };
  if (setting) return { id, title, code: setting === "96" ? 96 : 97 };
  return { id, title };
}

function unexpected(text: string, line: number): never {
  let hint = "无法识别这一行，请按模板核对标记和缩进，或删除多余段落。";
  if (text.startsWith("##")) hint = "请用「## 页名」分页，用「### [题型 标识] 题干」开始一道题。";
  else if (text.startsWith("> lock")) hint = "锁答标记只写一行 > lock，紧跟在非末页页名的下一行。";
  else if (text.trimStart().startsWith("> dimension")) hint = "每个维度顶格写一行「> dimension 单行 JSON」，放在版本和外观或英文卷名之后、本版首个页名之前。";
  else if (text.trimStart().startsWith("> reverse")) hint = "反向计分只写一行 > reverse，放在条件后、随机设置、图文和特殊选项前。评分题顶格，量表行缩进两个空格。";
  else if (text.startsWith("> english") || text.startsWith("#")) hint = "英文版只能写一次，用 > english 开始，下一行紧接 # 英文卷名。";
  else if (text.startsWith("> correct") || text.startsWith("> quote")) hint = "计分或摘引设置只能写一次，请在题干和条件后、选项前写 > correct 选项标识 或 > quote。";
  else if (text.trimStart().startsWith("> shuffle")) hint = "随机设置请顶格写在题号、条件、限选、计分或摘引之后，图文设置、选项和正文之前。可写「> shuffleGroup sights」和「> shuffleOptions east,west」，各限一行。";
  else if (contentKeys.some(key => text.trimStart().startsWith(`> ${key}`))) hint = "图文设置请写在题号、条件和其他设置后，选项或正文前。选项和行的设置缩进两个空格，行内特殊选项缩进四个空格。";
  else if (text.startsWith("> alternative")) hint = "两份材料正文之间单独写一行 > alternative，正文每行都以竖线和空格开头。";
  else if (text.trimStart().startsWith("> label")) hint = "原卷题号只能写一次，请在题干下一行顶格写「> label P2(b).」，放在显示条件和其他设置前。";
  else if (text.trimStart().startsWith("> when")) hint = "每题、每行或每个单选项只能有一条显示条件。整题条件写在题干和题号后，行或选项的条件紧跟对应行或选项，缩进两个空格。";
  else if (text.startsWith("> max")) hint = "限选数只能写一次，请放在题干和条件后、选项前。";
  else if (text.startsWith("  >") || text.startsWith("  -")) hint = "行条件和特殊选项各限一条，请紧跟对应的行，先写条件再写特殊选项。";
  else if (text.startsWith("-")) hint = "共用选项应写在题干和显示条件后、所有行之前。";
  else if (text.startsWith("|")) hint = "材料正文的每一行都要以竖线和一个空格开头。";
  throw new SurveyFileError(hint, "", line);
}

export function readSurveyMarkdown(text: string): FileSource {
  const lines = new Map<string, number>();
  const rows = text.split("\n");
  let row = 0;
  function nextLine() {
    while (row < rows.length) {
      const line = rows[row++];
      if (!/^[ \t]*$/.test(line)) return line;
    }
    return undefined;
  }

  const heading = rows[row++];
  if (!heading.startsWith("# ")) throw new SurveyFileError("请在开头用「# 卷名」填写问卷标题。", "title", row);
  lines.set("title", row);
  const version = rows[row++];
  if (version !== "> survey:1" && version !== "> survey:2" && version !== "> survey:3") {
    throw new SurveyFileError("请在卷名下一行写明版本「> survey:1」「> survey:2」或「> survey:3」。", "format", row);
  }
  lines.set("format", row);
  const study = version === "> survey:3";
  let line = nextLine();

  function readContent(item: Record<string, unknown>, path: string, indent = "") {
    const prefix = `${indent}> `;
    while (line?.startsWith(prefix)) {
      const end = line.indexOf(" ", prefix.length);
      const key = line.slice(prefix.length, end === -1 ? undefined : end);
      if (!contentKeys.some(field => field === key)) break;
      const at = `${path}.${key}`;
      if (Object.hasOwn(item, key)) throw new SurveyFileError(`图文设置 ${key} 重复，请只保留一行。`, at, row);
      if (end === -1 || !line.slice(end + 1).trim()) throw new SurveyFileError(`请在 ${key} 后填写单行 JSON。`, at, row);
      lines.set(at, row);
      item[key] = readSurveyMetadata(line.slice(end + 1), at, row);
      line = nextLine();
    }
  }

  function readBody(path: string) {
    const body: string[] = [];
    let length = 0;
    while (line?.startsWith("| ")) {
      const part = line.slice(2);
      if (body.length) length++;
      for (let i = 0; i < part.length && length <= materialLimit; i++) {
        if (part.codePointAt(i)! > 0xffff) i++;
        length++;
      }
      if (length > materialLimit) throw new SurveyFileError(`材料正文最多 ${materialLimit} 字，请缩短。`, path, row);
      body.push(part);
      line = nextLine();
    }
    return body.join("\n");
  }

  function readQuestion(header: string, path: string): MarkdownQuestion {
    const match = /^### \[([^\s\]]+) ([^\s\]]+)( required)?\] (.*)$/s.exec(header);
    if (!match) throw new SurveyFileError("题目请写成「### [题型 标识] 题干」，必答时在标识后加 required。", path, row);
    const [, type, id, required, title] = match;
    const q: MarkdownQuestion = { type, id, title, required: Boolean(required) };
    lines.set(path, row);
    if (rows[row]?.startsWith("> label")) {
      const marker = rows[row++];
      if (!marker.startsWith("> label ")) throw new SurveyFileError("原卷题号请写成「> label P2(b).」。", `${path}.label`, row);
      lines.set(`${path}.label`, row);
      q.label = marker.slice(8);
    }
    line = nextLine();
    if (line?.startsWith("> when")) {
      lines.set(`${path}.when`, row);
      q.when = readCondition(line, `${path}.when`, row);
      line = nextLine();
    }
    if (line?.startsWith("> max")) {
      const limit = /^> max (\d+)$/.exec(line);
      if (!limit) throw new SurveyFileError("限选数请写成「> max 2」，使用正整数。", `${path}.maxSelections`, row);
      lines.set(`${path}.maxSelections`, row);
      q.maxSelections = Number(limit[1]);
      line = nextLine();
    }
    if (line?.startsWith("> correct")) {
      const key = /^> correct (\S+)$/.exec(line);
      if (!key) throw new SurveyFileError("正确选项请写成「> correct 选项标识」。", `${path}.correct`, row);
      lines.set(`${path}.correct`, row);
      q.correct = key[1];
      line = nextLine();
    } else if (line === "> quote") {
      lines.set(`${path}.quote`, row);
      q.quote = true;
      line = nextLine();
    } else if (line === "> reverse") {
      lines.set(`${path}.reverse`, row);
      q.reverse = true;
      line = nextLine();
    }
    while (line?.startsWith("> shuffle")) {
      const setting = /^> (shuffleGroup|shuffleOptions) (\S+)$/.exec(line);
      if (!setting) unexpected(line, row);
      const [, key, value] = setting;
      const at = `${path}.${key}`;
      if (Object.hasOwn(q, key)) throw new SurveyFileError(`随机设置 ${key} 重复，请只保留一行。`, at, row);
      lines.set(at, row);
      if (key === "shuffleGroup") q.shuffleGroup = value;
      else q.shuffleOptions = value.split(",", optionLimit + 1);
      line = nextLine();
    }
    readContent(q, path);
    if (line?.startsWith("-")) {
      const limit = type === "scale" ? maxScale : optionLimit;
      const options: SurveyOption[] = [];
      lines.set(`${path}.options`, row);
      while (line?.startsWith("-")) {
        const at = `${path}.options[${options.length}]`;
        if (options.length >= limit) throw new SurveyFileError(`本题最多 ${limit} 个选项，请删减选项。`, at, row);
        lines.set(at, row);
        const option = readOption(line, at, row);
        if (rows[row]?.startsWith("  > when")) {
          const condition = rows[row++];
          lines.set(`${at}.when`, row);
          option.when = readCondition(condition.slice(2), `${at}.when`, row);
        }
        line = nextLine();
        readContent(option, at, "  ");
        options.push(option);
      }
      q.options = options;
    }
    if (line?.startsWith("+")) {
      const entries: SurveyRow[] = [];
      lines.set(`${path}.rows`, row);
      while (line?.startsWith("+")) {
        const at = `${path}.rows[${entries.length}]`;
        if (entries.length >= maxRows) throw new SurveyFileError(`每题最多 ${maxRows} 行，请删减。`, at, row);
        const item = /^\+ ([^\s:]+)(?: (required|optional))?: (.*)$/s.exec(line);
        if (!item) throw new SurveyFileError("行请写成「+ 标识: 行标题」，标识后可加 required 或 optional。", at, row);
        const entry: SurveyRow = { id: item[1], title: item[3] };
        if (item[2]) entry.required = item[2] === "required";
        lines.set(at, row);
        entries.push(entry);
        line = nextLine();
        if (line?.startsWith("  > when")) {
          lines.set(`${at}.when`, row);
          entry.when = readCondition(line.slice(2), `${at}.when`, row);
          line = nextLine();
        }
        if (line === "  > reverse") {
          lines.set(`${at}.reverse`, row);
          entry.reverse = true;
          line = nextLine();
        }
        readContent(entry, at, "  ");
        if (line?.startsWith("  -")) {
          lines.set(`${at}.special`, row);
          entry.special = readOption(line.slice(2), `${at}.special`, row);
          line = nextLine();
          readContent(entry.special, `${at}.special`, "    ");
        }
      }
      q.rows = entries;
    }
    if (line?.startsWith("| ")) {
      lines.set(`${path}.body`, row);
      q.body = readBody(`${path}.body`);
      if (line === "> alternative") {
        lines.set(`${path}.alternative`, row);
        line = nextLine();
        q.alternative = readBody(`${path}.alternative`);
      }
    }
    return q;
  }

  function readEdition(edition: Record<string, unknown>, prefix: string) {
    const marker = "> dimension ";
    if (line?.startsWith(marker)) {
      const path = `${prefix}dimensions`;
      lines.set(path, row);
      const dimensions: unknown[] = [];
      while (line?.startsWith(marker)) {
        const at = `${path}[${dimensions.length}]`;
        if (dimensions.length >= maxDimensions) throw new SurveyFileError(`每个语言版本最多 ${maxDimensions} 个维度。`, at, row);
        lines.set(at, row);
        dimensions.push(readSurveyMetadata(line.slice(marker.length), at, row));
        line = nextLine();
      }
      edition.dimensions = dimensions;
    }
    if (line?.trimStart().startsWith("> dimension") || line?.trimStart().startsWith("> reverse")) unexpected(line, row);
    const pages: MarkdownPage[] = [];
    let blocks = 0;
    lines.set(`${prefix}pages`, row);
    while (line?.startsWith("## ")) {
      const path = `${prefix}pages[${pages.length}]`;
      if (!study && pages.length) throw new SurveyFileError("多页问卷请使用第 3 版。", path, row);
      if (pages.length >= maxPages) throw new SurveyFileError(`每版最多 ${maxPages} 页。`, path, row);
      const page: MarkdownPage = { title: line.slice(3), questions: [] };
      pages.push(page);
      lines.set(path, row);
      lines.set(`${path}.questions`, row);
      if (rows[row] === "> lock") {
        page.lockAfter = true;
        lines.set(`${path}.lockAfter`, ++row);
      }
      line = nextLine();
      while (line?.startsWith("###")) {
        const at = `${path}.questions[${page.questions.length}]`;
        if (++blocks > questionLimit) throw new SurveyFileError(`每版题目和材料合计最多 ${questionLimit} 个，请删减。`, at, row);
        page.questions.push(readQuestion(line, at));
      }
    }
    if (line?.trimStart().startsWith("> appearance")) {
      throw new SurveyFileError("填写外观只能写一次。请在 > survey:3 后、维度和首个页名前顶格写「> appearance 单行 JSON」。", "appearance", row);
    }
    if (!pages.length) throw new SurveyFileError("请在卷名和版本后用「## 页名」开始第一页。", `${prefix}pages`, row);
    edition.pages = pages;
  }

  const format = `noel-survey/${version.at(-1)}`;
  const value: Record<string, unknown> = { format, title: heading.slice(2) };
  const marker = "> appearance ";
  if (line?.startsWith(marker)) {
    lines.set("appearance", row);
    value.appearance = readSurveyMetadata(line.slice(marker.length), "appearance", row);
    line = nextLine();
  }
  readEdition(value, "");
  if (line !== "> english") {
    if (line !== undefined) unexpected(line, row);
    return { value, lines };
  }
  if (!study) throw new SurveyFileError("英文版需要第 3 版问卷。", "english", row);
  lines.set("english", row);
  const englishHeading = rows[row++];
  if (!englishHeading?.startsWith("# ")) throw new SurveyFileError("请在 > english 的下一行写「# 英文卷名」。", "english.title", row);
  lines.set("english.title", row);
  line = nextLine();
  const english = { title: englishHeading.slice(2) };
  readEdition(english, "english.");
  value.english = english;
  if (line !== undefined) unexpected(line, row);
  return { value, lines };
}

function writePredicate(rule: SurveyPredicate) {
  if (rule.op === "in") return `${rule.question} in ${rule.value.join(",")}`;
  return `${rule.question} ${rule.op === "lte" ? "<=" : "="} ${rule.value}`;
}

function writeCondition(when: SurveyCondition) {
  const text = "rules" in when ? `${when.op}: ${when.rules.map(writePredicate).join(" | ")}` : writePredicate(when);
  return `> when ${text}`;
}

function writeOption(option: SurveyOption) {
  const setting = option.exclusive ? " exclusive" : option.code ? ` ${option.code}` : "";
  return `- ${option.id}${setting}: ${option.title}`;
}

function writeContent(lines: string[], item: Pick<SurveyQuestion, typeof contentKeys[number]>, indent = "") {
  for (const key of contentKeys) {
    if (item[key] !== undefined) lines.push(`${indent}> ${key} ${JSON.stringify(item[key])}`);
  }
}

function writePage(lines: string[], page: SurveyPage) {
  lines.push("", `## ${page.title}`);
  if (page.lockAfter) lines.push("> lock");
  for (const q of page.questions) {
    lines.push("", `### [${q.type} ${q.id}${q.required ? " required" : ""}] ${q.title}`);
    if (q.label !== undefined) lines.push(`> label ${q.label}`);
    if (q.when) lines.push(writeCondition(q.when));
    if (q.maxSelections !== undefined) lines.push(`> max ${q.maxSelections}`);
    if (q.correct) lines.push(`> correct ${q.correct}`);
    if (q.quote) lines.push("> quote");
    if (q.reverse) lines.push("> reverse");
    if (q.shuffleGroup) lines.push(`> shuffleGroup ${q.shuffleGroup}`);
    if (q.shuffleOptions) lines.push(`> shuffleOptions ${q.shuffleOptions.join(",")}`);
    writeContent(lines, q);
    if (q.options) {
      for (const option of q.options) {
        lines.push(writeOption(option));
        if (option.when) lines.push(`  ${writeCondition(option.when)}`);
        writeContent(lines, option, "  ");
      }
    }
    if (q.rows) {
      for (const row of q.rows) {
        const setting = row.required === undefined ? "" : row.required ? " required" : " optional";
        lines.push(`+ ${row.id}${setting}: ${row.title}`);
        if (row.when) lines.push(`  ${writeCondition(row.when)}`);
        if (row.reverse) lines.push("  > reverse");
        writeContent(lines, row, "  ");
        if (row.special) {
          lines.push(`  ${writeOption(row.special)}`);
          writeContent(lines, row.special, "    ");
        }
      }
    }
    if (q.body !== undefined) lines.push(`| ${q.body.replaceAll("\n", "\n| ")}`);
    if (q.alternative !== undefined) lines.push("> alternative", `| ${q.alternative.replaceAll("\n", "\n| ")}`);
  }
}

function writeEdition(lines: string[], edition: SurveyEdition) {
  if (edition.dimensions) {
    for (const dimension of edition.dimensions) lines.push(`> dimension ${JSON.stringify(dimension)}`);
  }
  for (const page of edition.pages) writePage(lines, page);
}

export function writeSurveyMarkdown(definition: SurveyDefinition): string {
  const lines = [`# ${definition.title}`, `> survey:${definition.format.slice("noel-survey/".length)}`];
  if (definition.appearance) lines.push(`> appearance ${JSON.stringify(definition.appearance)}`);
  writeEdition(lines, definition);
  if (definition.english) {
    lines.push("", "> english", `# ${definition.english.title}`);
    writeEdition(lines, definition.english);
  }
  return lines.join("\n") + "\n";
}
