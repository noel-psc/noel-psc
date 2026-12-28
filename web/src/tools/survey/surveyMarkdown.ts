import type { SurveyCondition, SurveyDefinition, SurveyOption, SurveyPredicate, SurveyQuestion, SurveyRow } from "./api";
import { optionLimit, questionLimit } from "./choiceEditing";
import { SurveyFileError, type FileSource } from "./fileSource";
import { materialLimit, maxRows, maxScale } from "./surveyModel";

type MarkdownQuestion = Omit<SurveyQuestion, "type"> & { type: string };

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
  const match = /^- ([^\s:]+)( exclusive)?: (.*)$/s.exec(text);
  if (!match) throw new SurveyFileError("选项请写成「- 标识: 选项文字」，冒号后留一个空格。", path, line);
  const [, id, exclusive, title] = match;
  return exclusive ? { id, title, exclusive: true } : { id, title };
}

function unexpected(text: string, line: number): never {
  let hint = "无法识别这一行，请按模板核对标记和缩进，或删除多余段落。";
  if (text.startsWith("##")) hint = "当前只支持单页问卷，请只保留一个「## 页名」。";
  else if (text.startsWith("> when")) hint = "每题只能有一条显示条件，请放在题干后、限选数和选项前。行条件需缩进两个空格。";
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
  if (version !== "> survey:1" && version !== "> survey:2") {
    throw new SurveyFileError("请在卷名下一行写明版本「> survey:1」或「> survey:2」。", "format", row);
  }
  lines.set("format", row);
  const page = nextLine();
  if (!page?.startsWith("## ")) throw new SurveyFileError("请在版本之后用「## 页名」填写页名。", "pages[0].title", row);
  lines.set("pages", row);
  lines.set("pages[0].title", row);
  const questions: MarkdownQuestion[] = [];
  const questionsPath = "pages[0].questions";
  lines.set(questionsPath, row);

  let line = nextLine();
  while (line !== undefined) {
    if (!line.startsWith("###")) unexpected(line, row);
    const path = `${questionsPath}[${questions.length}]`;
    if (questions.length >= questionLimit) {
      throw new SurveyFileError(`题目和材料合计最多 ${questionLimit} 个，请删减。`, path, row);
    }
    const match = /^### \[([^\s\]]+) ([^\s\]]+)( required)?\] (.*)$/s.exec(line);
    if (!match) throw new SurveyFileError("题目请写成「### [题型 标识] 题干」，必答时在标识后加 required。", path, row);
    const [, type, id, required, title] = match;
    const q: MarkdownQuestion = { type, id, title, required: Boolean(required) };
    questions.push(q);
    lines.set(path, row);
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
    if (line?.startsWith("-")) {
      const limit = type === "scale" ? maxScale : optionLimit;
      const options: SurveyOption[] = [];
      lines.set(`${path}.options`, row);
      while (line?.startsWith("-")) {
        const at = `${path}.options[${options.length}]`;
        if (options.length >= limit) throw new SurveyFileError(`本题最多 ${limit} 个选项，请删减选项。`, at, row);
        lines.set(at, row);
        options.push(readOption(line, at, row));
        line = nextLine();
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
        if (line?.startsWith("  -")) {
          lines.set(`${at}.special`, row);
          entry.special = readOption(line.slice(2), `${at}.special`, row);
          line = nextLine();
        }
      }
      q.rows = entries;
    }
    if (line?.startsWith("| ")) {
      const body: string[] = [];
      let length = 0;
      lines.set(`${path}.body`, row);
      while (line?.startsWith("| ")) {
        const part = line.slice(2);
        if (body.length) length++;
        for (let i = 0; i < part.length && length <= materialLimit; i++) {
          if (part.codePointAt(i)! > 0xffff) i++;
          length++;
        }
        if (length > materialLimit) throw new SurveyFileError(`材料正文最多 ${materialLimit} 字，请缩短。`, `${path}.body`, row);
        body.push(part);
        line = nextLine();
      }
      q.body = body.join("\n");
    }
  }
  const format = version === "> survey:2" ? "noel-survey/2" : "noel-survey/1";
  return { value: { format, title: heading.slice(2), pages: [{ title: page.slice(3), questions }] }, lines };
}

function writePredicate(rule: SurveyPredicate) {
  if (rule.op === "in") return `${rule.question} in ${rule.value.join(",")}`;
  return `${rule.question} ${rule.op === "lte" ? "<=" : "="} ${rule.value}`;
}

function writeCondition(when: SurveyCondition) {
  const text = "rules" in when ? `${when.op}: ${when.rules.map(writePredicate).join(" | ")}` : writePredicate(when);
  return `> when ${text}`;
}

export function writeSurveyMarkdown(definition: SurveyDefinition): string {
  const [page] = definition.pages;
  const version = definition.format === "noel-survey/2" ? 2 : 1;
  const lines = [`# ${definition.title}`, `> survey:${version}`, "", `## ${page.title}`];
  for (const q of page.questions) {
    lines.push("", `### [${q.type} ${q.id}${q.required ? " required" : ""}] ${q.title}`);
    if (q.when) lines.push(writeCondition(q.when));
    if (q.maxSelections !== undefined) lines.push(`> max ${q.maxSelections}`);
    if (q.options) {
      for (const option of q.options) lines.push(`- ${option.id}${option.exclusive ? " exclusive" : ""}: ${option.title}`);
    }
    if (q.rows) {
      for (const row of q.rows) {
        const setting = row.required === undefined ? "" : row.required ? " required" : " optional";
        lines.push(`+ ${row.id}${setting}: ${row.title}`);
        if (row.when) lines.push(`  ${writeCondition(row.when)}`);
        if (row.special) lines.push(`  - ${row.special.id}: ${row.special.title}`);
      }
    }
    if (q.body !== undefined) lines.push(`| ${q.body.replaceAll("\n", "\n| ")}`);
  }
  return lines.join("\n") + "\n";
}
