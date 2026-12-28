import { describe, expect, it } from "vitest";
import type { SurveyDefinition } from "./api";
import { workshopExample } from "./example";
import { SurveyFileError } from "./fileSource";
import { parseSurveyFile, serializeSurvey, readSurveyText } from "./surveyFiles";

const feedback: SurveyDefinition = {
  format: "noel-survey/1", title: "工作坊反馈", pages: [{ title: "活动体验", questions: [
    { id: "satisfaction", type: "rating", title: "你对这次工作坊的整体体验满意吗？", required: true },
    { id: "reason", type: "long", title: "哪里没达到你的预期？", required: false,
      when: { question: "satisfaction", op: "lte", value: 2 } },
  ] }],
};
const markdown = `# 工作坊反馈
> survey:1

## 活动体验

### [rating satisfaction required] 你对这次工作坊的整体体验满意吗？

### [long reason] 哪里没达到你的预期？
> when satisfaction <= 2
`;

function issue(text: string) {
  try { parseSurveyFile(text); } catch (error) {
    if (error instanceof SurveyFileError) return error;
    throw error;
  }
  throw new Error("Invalid document was accepted");
}

describe("survey file exchange", () => {
  it("reads the two documented notations identically and preserves the physical line of a bad rule", () => {
    const windows = "\ufeff" + markdown.replaceAll("\n", "\r\n");
    expect(parseSurveyFile(windows)).toEqual(feedback);
    expect(parseSurveyFile(JSON.stringify(feedback))).toEqual(feedback);
    expect(issue(windows.replace("when satisfaction", "when satisfation"))).toMatchObject({ line: 9 });
    expect(issue(JSON.stringify(feedback).replace('"question":"satisfaction"', '"question":"absent"')).path)
      .toBe("pages[0].questions[1].when.question");
  });

  it("keeps author text, stable IDs, both branches and option order through JSON → Markdown → JSON", () => {
    const sample = structuredClone(workshopExample);
    const [first, follow] = sample.pages[0].questions;
    first.id = "constructor";
    follow.when!.question = first.id;
    first.options![0].title = "  沿河: 街拍 #1: [桥](https://example.org)  ";
    const fromJson = parseSurveyFile(JSON.stringify(sample));
    const text = serializeSurvey(fromJson, "md");
    expect(text).toContain("> when constructor = walk");
    expect(text).toContain("- walk:   沿河: 街拍 #1: [桥](https://example.org)  \n");
    const fromMarkdown = parseSurveyFile(text);
    expect(fromMarkdown).toEqual(sample);
    expect(JSON.parse(serializeSurvey(fromMarkdown, "json"))).toEqual(sample);
  });

  it("stops at the first unconsumed line, duplicate condition or unknown marker", () => {
    for (const extra of ["仅线下参加者作答", "> when satisfaction <= 1", "## 另一页", "```", "- other: 额外选项"]) {
      expect(issue(markdown + extra).line).toBe(10);
    }
    expect(issue("\n" + markdown).line).toBe(1);
    expect(issue(markdown.replace("> survey:1", "\n> survey:1")).line).toBe(2);
    expect(issue(markdown.replace("survey:1", "survey:2")).line).toBe(2);
    expect(issue(markdown.replace("rating satisfaction required", "rating satisfaction mandatory")).line).toBe(6);
    expect(issue(markdown.replace("rating satisfaction", "matrix satisfaction")).line).toBe(6);
    expect(issue(markdown.replace("long reason", "long satisfaction")).line).toBe(8);
    expect(issue(markdown.replace("<= 2", "<= 0")).line).toBe(9);
    expect(issue(markdown.replace("<= 2", "<= 2.5")).line).toBe(9);
    expect(issue(markdown.replace("when satisfaction", "when reason")).line).toBe(9);
    const options = serializeSurvey(workshopExample, "md");
    expect(issue(options.replace("- review: 线上讲评", "- review:   沿河街拍 ")).line).toBe(8);
    expect(issue(options.replace("- review: 线上讲评", "- walk: 线上讲评")).line).toBe(8);
    expect(issue(options.replace("- review: 线上讲评", "- review: 线上讲评\n> when session = walk")).line).toBe(9);
  });

  it("rejects duplicate keys even when escaped, annotations, trailing data and excessive nesting", () => {
    const json = JSON.stringify(feedback);
    const duplicate = json.replace('"op":"lte"', '"op":"eq",\n"\\u006fp":"lte"');
    expect(issue(duplicate)).toMatchObject({ line: 2, path: "pages[0].questions[1].when.op" });
    for (const bad of [json + " {}", json.replace("{", "{/* 备注 */"), json.slice(0, -1) + ",}", "[".repeat(30000),
      json.replace('"工作坊反馈"', '"\\ud800"'), "```json\n" + json + "\n```", "   "]) {
      expect(() => parseSurveyFile(bad)).toThrow(SurveyFileError);
    }
  });

  it("rejects unknown fields, invalid types, missing answers settings and dangling references at their paths", () => {
    const source = JSON.stringify(workshopExample);
    const first = "pages[0].questions[0]";
    for (const [part, replacement, path] of [
      ['"noel-survey/1"', '"noel-survey/2"', "format"],
      ['"title":', '"answers":{},"title":', "answers"],
      ['"pages":', '"__proto__":{},"pages":', "__proto__"],
      ['"questions":', '"code":"abc","questions":', "pages[0].code"],
      ['"session"', '"1bad"', first + ".id"],
      ['"required":true', '"required":"true"', first + ".required"],
      ['"required":true,', '', first + ".required"],
      ['"options":', '"when":null,"options":', first + ".when"],
      ['"walk"', '"renamed"', "pages[0].questions[1].when.value"],
      ['"review"', '"walk"', first + ".options[1].id"],
      ['"线上讲评"', '"  沿河街拍 "', first + ".options[1].title"],
      ['"沿河街拍"', '"沿河\\n街拍"', first + ".options[0].title"],
      ['"value":2', '"value":"2"', "pages[0].questions[4].when.value"],
      ['"value":2', '"value":6', "pages[0].questions[4].when.value"],
    ]) expect(issue(source.replace(part, replacement)).path).toBe(path);
  });

  it("counts characters rather than UTF-16 units and stops at the file limits", () => {
    const data = structuredClone(workshopExample);
    const page = data.pages[0];
    data.title = "𠮷".repeat(100);
    const first = page.questions[0];
    first.title = "𠮷".repeat(300);
    first.options = Array.from({ length: 30 }, (_, i) => ({ id: i ? `choice_${i}` : "walk", title: String(i).padStart(120, "中") }));
    const extra = Array.from({ length: 35 }, (_, i) => ({ ...page.questions[3], id: `s_${i}` }));
    page.questions.push(...extra);
    expect(parseSurveyFile(serializeSurvey(data, "md"))).toEqual(data);
    first.options.push({ id: "extra", title: "多出来的" });
    expect(() => serializeSurvey(data, "md")).toThrow(SurveyFileError);
    first.options.pop();
    first.title += "字";
    expect(issue(JSON.stringify(data)).path).toBe("pages[0].questions[0].title");
    page.questions.push({ ...extra[0], id: "extra" });
    expect(issue(JSON.stringify(data)).path).toBe("pages[0].questions");
  });

  it("does not guess a different format, source type or operator to admit an invalid document", () => {
    expect(() => parseSurveyFile(markdown, "json")).toThrow(/扩展名/);
    expect(() => parseSurveyFile(JSON.stringify(feedback), "md")).toThrow(/扩展名/);
    expect(issue(markdown.replace("rating satisfaction", "short satisfaction")).line).toBe(9);
    expect(issue(markdown.replace("<= 2", "= good")).line).toBe(9);
    expect(issue(markdown.replace("rating satisfaction", "single satisfaction")).line).toBe(6);
    expect(issue(markdown.replace("long reason", "long " + "a".repeat(65))).line).toBe(8);
    expect(issue(JSON.stringify({ ...feedback, pages: [...feedback.pages, ...feedback.pages] })).path).toBe("pages");
    expect(issue(JSON.stringify({ ...feedback, pages: [{ title: "无题", questions: [] }] })).path).toBe("pages[0].questions");
    const badOption = serializeSurvey(workshopExample, "md").replace("- review: 线上讲评", "- review: " + "甲".repeat(121));
    expect(issue(badOption).line).toBe(8);
  });

  it("does not truncate invalid drafts or export unrelated data", () => {
    for (const format of ["md", "json"] as const) {
      for (const bad of [{ ...feedback, title: "缺少\n单行" }, { ...feedback, title: "" }, { ...feedback, batches: [] }]) {
        expect(() => serializeSurvey(bad, format)).toThrow(SurveyFileError);
      }
    }
  });

  it("requires a UTF-8 file of the expected kind and enforces the byte cap on both paths", async () => {
    await expect(readSurveyText(new File([markdown], "示例.MD"))).resolves.toBe(markdown);
    await expect(readSurveyText(new File([markdown], "示例.txt"))).rejects.toThrow(/\.md/);
    await expect(readSurveyText(new File([new Uint8Array([0xff])], "示例.json"))).rejects.toThrow(/UTF-8/);
    const big = "中".repeat(350000);
    await expect(readSurveyText(new File([big], "过大.md"))).rejects.toThrow(/1 MiB/);
    expect(() => parseSurveyFile(big)).toThrow(/1 MiB/);
  });
});
