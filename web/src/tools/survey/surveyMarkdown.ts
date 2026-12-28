import type { SurveyCondition, SurveyDefinition, SurveyQuestion } from "./api";
import { optionLimit, questionLimit } from "./choiceEditing";
import { SurveyFileError, type FileSource } from "./fileSource";

type MarkdownQuestion = Omit<SurveyQuestion, "type"> & { type: string };

function readCondition(line: string, path: string, row: number): SurveyCondition {
  const match = /^> when (\S+) (=|<=) (\S+)$/.exec(line);
  if (!match) {
    throw new SurveyFileError("条件请写成「> when 评分题标识 <= 2」或「> when 单选题标识 = 选项标识」。", path, row);
  }
  const [, question, operator, value] = match;
  if (operator === "=") return { question, op: "eq", value };
  if (!/^\d+$/.test(value)) {
    throw new SurveyFileError("评分条件的阈值请写成 1–5 的整数。", path, row);
  }
  return { question, op: "lte", value: Number(value) };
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
  if (!heading.startsWith("# ")) {
    throw new SurveyFileError("请在开头用「# 卷名」填写问卷标题。", "title", row);
  }
  lines.set("title", row);
  if (rows[row++] !== "> survey:1") {
    throw new SurveyFileError("请在卷名下一行写明版本「> survey:1」。", "format", row);
  }
  lines.set("format", row);
  const page = nextLine();
  if (!page?.startsWith("## ")) {
    throw new SurveyFileError("请在版本之后用「## 页名」填写页名。", "pages[0].title", row);
  }
  lines.set("pages", row);
  lines.set("pages[0].title", row);
  const questions: MarkdownQuestion[] = [];
  const questionsPath = "pages[0].questions";
  lines.set(questionsPath, row);

  let current: MarkdownQuestion | undefined;
  let path = questionsPath;
  for (let line = nextLine(); line !== undefined; line = nextLine()) {
    if (line.startsWith("###")) {
      path = `${questionsPath}[${questions.length}]`;
      if (questions.length >= questionLimit) {
        throw new SurveyFileError(`每份问卷最多 ${questionLimit} 题，请删减题目。`, path, row);
      }
      const match = /^### \[([^\s\]]+) ([^\s\]]+)( required)?\] (.*)$/s.exec(line);
      if (!match) {
        throw new SurveyFileError("题目请写成「### [题型 标识] 题干」，必答时在标识后加 required。", path, row);
      }
      const [, type, id, required, title] = match;
      current = { type, id, title, required: Boolean(required) };
      questions.push(current);
      lines.set(path, row);
    } else if (line.startsWith("##")) {
      throw new SurveyFileError("当前只支持单页问卷，请只保留一个「## 页名」。", "pages", row);
    } else if (line.startsWith("> when")) {
      if (!current) throw new SurveyFileError("请将条件写在对应题干之后。", path, row);
      const whenPath = `${path}.when`;
      if (current.when) throw new SurveyFileError("每题只能有一条显示条件，请删除多余的条件。", whenPath, row);
      if (current.options) throw new SurveyFileError("请将条件移到题干之后、选项之前。", whenPath, row);
      current.when = readCondition(line, whenPath, row);
      lines.set(whenPath, row);
    } else if (line.startsWith("-")) {
      if (!current) throw new SurveyFileError("请将选项写在对应题干之后。", path, row);
      if (!current.options) {
        current.options = [];
        lines.set(`${path}.options`, row);
      }
      const options = current.options;
      const optionPath = `${path}.options[${options.length}]`;
      if (options.length >= optionLimit) {
        throw new SurveyFileError(`每题最多 ${optionLimit} 个选项，请删减选项。`, optionPath, row);
      }
      const separator = line.indexOf(": ", 2);
      if (!line.startsWith("- ") || separator < 0) {
        throw new SurveyFileError("选项请写成「- 标识: 选项文字」，冒号后留一个空格。", optionPath, row);
      }
      options.push({ id: line.slice(2, separator), title: line.slice(separator + 2) });
      lines.set(optionPath, row);
    } else {
      throw new SurveyFileError("无法识别这一行，请按规范填写题目、条件或选项，或删除多余段落。", "", row);
    }
  }

  const value = { format: "noel-survey/1", title: heading.slice(2), pages: [{ title: page.slice(3), questions }] };
  return { value, lines };
}

export function writeSurveyMarkdown(definition: SurveyDefinition): string {
  const [page] = definition.pages;
  const lines = [`# ${definition.title}`, "> survey:1", "", `## ${page.title}`];
  for (const { type, id, title, required, when, options } of page.questions) {
    lines.push("", `### [${type} ${id}${required ? " required" : ""}] ${title}`);
    if (when) lines.push(`> when ${when.question} ${when.op === "lte" ? "<=" : "="} ${when.value}`);
    if (options) {
      for (const option of options) lines.push(`- ${option.id}: ${option.title}`);
    }
  }
  return lines.join("\n") + "\n";
}
