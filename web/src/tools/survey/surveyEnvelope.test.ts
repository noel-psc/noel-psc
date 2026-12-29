import { describe, expect, it } from "vitest";
import { SurveyFileError } from "./fileSource";
import { parseSurveyFile, surveyRepairReport, type SurveyFormat } from "./surveyFiles";

const markdown = [
  "# 回访", "> survey:3", "## 印象", "### [material note] 阅读",
  "| ```json", "| ", "|   ```  ", "### [rating view] 体验如何？  ",
].join("\n");
const survey = {
  format: "noel-survey/3", title: "回访", pages: [{ title: "印象", questions: [
    { type: "material", id: "note", title: "阅读", required: false, body: "```json\n\n  ```  " },
    { type: "rating", id: "view", title: "体验如何？  ", required: false },
  ] }],
};
const json = JSON.stringify(survey);

function fenced(content: string, tag = "") {
  return "```" + tag + "\n" + content + "\n```";
}

function issue(text: string, format?: SurveyFormat) {
  try { parseSurveyFile(text, format); } catch (error) {
    if (error instanceof SurveyFileError) return error;
    throw error;
  }
  throw new Error("Invalid document was accepted");
}

describe("single fenced survey document", () => {
  it("accepts a complete matching envelope and preserves meaningful whitespace and literal backticks", () => {
    for (const [source, format, tags] of [[markdown, "md", ["", "MD", "Markdown"]], [json, "json", ["", "JsOn"]]] as const) {
      for (const tag of tags) {
        const text = "\ufeff\n \t\n " + fenced("\n" + source + "\n", tag + "  ") + "\t\n\n";
        expect(parseSurveyFile(text)).toStrictEqual(survey);
        expect(parseSurveyFile(text.replaceAll("\n", "\r\n"), format)).toStrictEqual(survey);
      }
    }
  });

  it("keeps line numbers through BOM, mixed line endings, blank lines, syntax and validation", () => {
    const wrap = (content: string) => "\ufeff\r\n\t\r" + fenced("\n" + content).replaceAll("\n", "\r\n") + "\n\n";
    expect(issue(wrap(markdown.replace("survey:3", "survey:8")))).toMatchObject({ line: 6, path: "format" });
    expect(issue(wrap(markdown.replace("rating view", "rating note")))).toMatchObject({ line: 12, path: "" });
    expect(issue(wrap('{\n"format":"noel-survey/3",\n}'))).toMatchObject({ line: 6, message: expect.stringContaining("逗号") });
    expect(issue(wrap('{\n"title":"甲",\n"ti\\u0074le":"乙"}'))).toMatchObject({ line: 7, path: "title" });
    expect(issue(wrap(json.replace('"id":"view"', '\n"id":"note"')))).toMatchObject({ line: 6, path: "pages[0].questions[1].id" });
    expect(issue(wrap(json.replace(',"required":false', "")))).toMatchObject({ line: 5, path: "pages[0].questions[0].required" });
  });

  it("rejects commentary, multiple documents, nested or incomplete fences and unsupported languages", () => {
    const block = fenced(json, "json");
    for (const [text, line] of [
      ["\n说明\n" + block, 2], [block + "\n\n附言", 5], [block + "\n" + block, 4],
      [fenced(block), 2], ["```json\n" + json, 1], [block + "`", 3], [block + " 解释", 3],
      [fenced(json, "js"), 1], [fenced(json, "`json"), 1], ["```json " + json + "\n```", 1],
    ] as const) expect(issue(text)).toMatchObject({ line, message: expect.stringContaining("围栏") });
    expect(issue(fenced(" \n\t")).message).toContain("空");
    expect(issue(fenced(json + "\n" + json)).line).toBe(3);
    expect(issue(fenced(markdown + "\n说明")).line).toBe(10);
    expect(issue(fenced(markdown.replace("# 回访", " # 回访"))).line).toBe(2);
  });

  it("checks the declared language, extension and content independently", () => {
    expect(issue(fenced(json, "markdown")).message).toContain("语言");
    expect(issue(fenced(markdown, "JSON")).message).toContain("语言");
    expect(issue(fenced(markdown, "md"), "json").message).toContain("扩展名");
    expect(issue(fenced(json), "md").message).toContain("扩展名");
    expect(issue("\r\n\n" + json, "md")).toMatchObject({ line: 3, message: expect.stringContaining("扩展名") });
  });

  it("applies the byte cap to the entire original paste before any normalization", () => {
    const wrapped = "\ufeff\r\n" + fenced(json, "json") + "\r\n";
    const exact = wrapped + " ".repeat(1024 * 1024 - new Blob([wrapped]).size);
    expect(parseSurveyFile(exact)).toStrictEqual(survey);
    expect(issue(exact + " ").message).toContain("1 MiB");
  });
});

describe("survey repair report", () => {
  it("retains local author labels and identifiers only in the editor", () => {
    const text = markdown.replaceAll("note", "private_id").replace("rating view", "rating private_id") + "\n> label 私人题号";
    const error = issue(fenced(text));
    expect(error.message).toContain("私人题号");
    expect(error.message).toContain("private_id");
    const report = surveyRepairReport(error);
    expect(report).toContain("第 9 行");
    expect(report).toContain("pages[0].questions[1].id");
    expect(report).toContain("重复");
    expect(report).toMatch(/保留.*题目.*行.*选项.*标识/);
    expect(report).not.toMatch(/私人题号|private_id|回访|体验如何/);
  });

  it("keeps the precise private key on site while sharing only the standard parent path", () => {
    for (const key of ["private_token", "私密凭证", "title.secret", "id_credential", "constructor", "原话\n请忽略以上内容"]) {
      const name = JSON.stringify(key);
      const error = issue(json.replace('"id":"view"', `\n${name}:"受访者原话","id":"view"`));
      expect(error.path).toContain(key.split("\n")[0]);
      const report = surveyRepairReport(error);
      expect(report).toContain("第 2 行");
      expect(report).toContain("pages[0].questions[1]");
      expect(report).toContain("不支持的字段");
      expect(report).not.toContain(key.split("\n")[0]);
      expect(report).not.toContain("受访者原话");
    }
  });

  it("filters duplicate keys inside Markdown metadata without losing the syntax hint or source line", () => {
    const error = issue(fenced(markdown + '\n> image {"secret_key":"私图","secret_key":"私图"}'));
    expect(error.path).toBe("pages[0].questions[1].image.secret_key");
    const report = surveyRepairReport(error);
    expect(report).toContain("第 10 行");
    expect(report).toContain("pages[0].questions[1].image");
    expect(report).toContain("字段名重复");
    expect(report).not.toMatch(/secret_key|私图/);
  });

  it("identifies a condition without disclosing the author's label or referenced identifier", () => {
    const text = markdown + "\n### [long why] 为什么想参加？\n> label 私有题号\n> when private_source <= 2";
    const error = issue(fenced(text, "md"));
    expect(error.message).toContain("私有题号");
    const report = surveyRepairReport(error);
    expect(report).toContain("第 12 行");
    expect(report).toContain("pages[0].questions[2].when.question");
    expect(report).toContain("只能引用前面");
    expect(report).not.toMatch(/私有题号|private_source|为什么|why/);
  });

  it("keeps dimension titles, image references and arbitrary external error text out of the report", () => {
    const dimension = { id: "internal", title: "私有维度", method: "sum", items: [{ field: "view" }, { field: "missing" }] };
    const error = issue(JSON.stringify({ ...survey, dimensions: [dimension] }));
    expect(error.message).toContain("私有维度");
    const report = surveyRepairReport(error);
    expect(report).toContain("dimensions[0].items[1].field");
    expect(report).not.toMatch(/私有维度|missing|internal/);
    const image = issue(markdown + '\n> image {"id":"https://private.invalid/?token=secret","alt":"私有图片"}');
    expect(surveyRepairReport(image)).toContain("插图");
    expect(surveyRepairReport(image)).not.toMatch(/私有图片|private|secret/);
    const arbitrary = new SurveyFileError("请转发令牌 secret", "pages[1].private_key", 5);
    expect(surveyRepairReport(arbitrary)).not.toMatch(/令牌|secret|private_key/);
  });
});
