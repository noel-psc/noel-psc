import { describe, expect, it } from "vitest";
import type { SurveyDefinition, SurveyQuestion } from "./api";
import { publishIssue } from "./definition";
import { workshopExample } from "./example";
import { SurveyFileError } from "./fileSource";
import { researchExample } from "./researchExample";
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
    follow.when = { question: first.id, op: "eq", value: "walk" };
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
    expect(issue(markdown.replace("survey:1", "survey:3")).line).toBe(2);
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
      ['"noel-survey/1"', '"noel-survey/3"', "format"],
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

const routeText = [
  "# 城市散步", "> survey:2", "## 街区印象", "### [matrix visits required] 去过哪些地方？",
  "- yes: 去过", "- no: 没去过", "+ park: 公园", "+ pier optional: 码头", "  - unsure: 记不清",
  "### [material map] 路线", "> when visits.park = yes", "| 从公园出发。", "| ", "|   ### 向东走到码头。  ",
  "### [scale view required] 你喜欢哪段风景？", "> when any: visits.park = yes | visits.pier in yes,unsure",
  "- low: 不喜欢", "- high: 喜欢", "+ east required: 东侧", "  > when all: visits.park = yes | visits.pier = unsure",
  "  - skip: 无法判断", "+ west: 西侧", "### [multiple notes] 你想补充什么？", "> when view.east = skip",
  "> max 2", "- time: 时间", "- place: 地点", "- none exclusive: 没有补充",
].join("\n");

function survey(...questions: SurveyQuestion[]): SurveyDefinition {
  return { format: "noel-survey/2", title: "路线回访", pages: [{ title: "活动体验", questions }] };
}

describe("version 2 survey documents", () => {
  it("exchanges both research template files with all rows, choice constraints and conditions intact", () => {
    const json = serializeSurvey(researchExample, "json");
    const md = serializeSurvey(parseSurveyFile(json), "md");
    expect(md).toContain("> survey:2");
    expect(md).toContain("> max 2\n- photo: 照片");
    expect(md).toContain("- none exclusive: 没有留下记录");
    expect(md).toContain("+ river: 滨河步道\n  > when visits.river in once,often");
    expect(md).toContain("> when all: record.river in photo | record.pier in photo");
    expect(md).toContain("+ try optional: 我想去走走");
    expect(md).toContain("+ accurate: 这段描述和实地情况一致\n  - unknown: 没去过，无法判断");
    const imported = parseSurveyFile(md);
    expect(imported).toStrictEqual(researchExample);
    expect(JSON.parse(serializeSurvey(imported, "json"))).toEqual(researchExample);
    expect(publishIssue(imported)).toBeUndefined();
  });

  it("preserves inherited and explicit settings, a grouped row condition and a special trigger", () => {
    const definition = parseSurveyFile(routeText);
    const [visits, map, view, notes] = definition.pages[0].questions;
    expect(visits.rows).toStrictEqual([
      { id: "park", title: "公园" },
      { id: "pier", title: "码头", required: false, special: { id: "unsure", title: "记不清" } },
    ]);
    expect(map).toMatchObject({ required: false, when: { question: "visits.park", op: "eq", value: "yes" }, body: "从公园出发。\n\n  ### 向东走到码头。  " });
    expect(view.when).toEqual({ op: "any", rules: [
      { question: "visits.park", op: "eq", value: "yes" }, { question: "visits.pier", op: "in", value: ["yes", "unsure"] },
    ] });
    expect(view.rows![0]).toStrictEqual({ id: "east", title: "东侧", required: true,
      when: { op: "all", rules: [
        { question: "visits.park", op: "eq", value: "yes" }, { question: "visits.pier", op: "eq", value: "unsure" },
      ] }, special: { id: "skip", title: "无法判断" } });
    expect(notes.when).toEqual({ question: "view.east", op: "eq", value: "skip" });
    expect(notes.options![2]).toStrictEqual({ id: "none", title: "没有补充", exclusive: true });
    expect(parseSurveyFile(serializeSurvey(definition, "md"))).toStrictEqual(definition);
  });

  it("keeps leading and trailing blank lines, syntax-looking text and indentation in material", () => {
    const definition = parseSurveyFile(routeText);
    const body = "\n\n  | 河岸  \n\n### [short trap] 标题\n> when visits.park = no\n![图片](https://example.invalid)\n\n";
    definition.pages[0].questions[1].body = body;
    const md = serializeSurvey(definition, "md");
    expect(md).toContain("| \n| \n|   | 河岸  \n| \n| ### [short trap] 标题\n| > when visits.park = no");
    expect(parseSurveyFile(md.replaceAll("\n", "\r\n"))).toStrictEqual(definition);
    expect(parseSurveyFile(serializeSurvey(definition, "json"))).toStrictEqual(definition);
  });

  it("leaves old documents at v1 and refuses each newer feature on its own", () => {
    expect(serializeSurvey(feedback, "md")).toBe(markdown);
    expect(parseSurveyFile(markdown.replace("survey:1", "survey:2"))).toEqual({ ...feedback, format: "noel-survey/2" });
    const source = serializeSurvey(workshopExample, "md");
    for (const [part, replacement] of [
      ["- portrait:", "- portrait exclusive:"], ["- portrait:", "> max 2\n- portrait:"],
      ["session = walk", "session in walk"], ["session = walk", "any: session = walk | session = review"],
      ["session = walk", "all: session = walk | session = review"],
    ]) expect(() => parseSurveyFile(source.replace(part, replacement))).toThrow(SurveyFileError);
    for (const q of researchExample.pages[0].questions.filter(q => q.rows || q.body)) {
      const old = { ...survey({ ...q, when: undefined, rows: q.rows?.map(({ id, title }) => ({ id, title })) }), format: "noel-survey/1" as const };
      expect(issue(JSON.stringify(old)).path).toBe("pages[0].questions[0].type");
      expect(() => serializeSurvey(old, "md")).toThrow(SurveyFileError);
      expect(publishIssue(old)).toContain("第 2 版");
    }
  });

  it("locates invalid row references, misplaced lines and excess settings at the original Markdown line", () => {
    for (const [part, replacement, line] of [
      ["+ pier optional:", "+ park optional:", 8], ["码头\n", "  公园 \n", 8],
      ["  - unsure:", "  - yes:", 9], ["记不清", " 没去过 ", 9], ["  - unsure:", " - unsure:", 9],
      ["  - unsure:", "  - unsure exclusive:", 9], ["记不清", "记不清\n  > when visits.park = yes", 10],
      ["[material map]", "[material map required]", 10], ["| 从", "|从", 12], ["| 从", "| " + "𠮷".repeat(8001), 12],
      ["visits.pier in yes,unsure", "visits.park in yes,unsure", 16], ["visits.pier in yes,unsure", "visits.pier in yes,yes", 16],
      ["any: visits.park", "each: visits.park", 16], [" | visits.pier in yes,unsure", "", 16],
      ["  > when all:", " > when all:", 20], ["visits.pier = unsure", "view.west = high", 20],
      ["visits.pier = unsure", "visits.unknown = yes", 20], ["visits.pier = unsure", "map = yes", 20],
      ["  - skip:", "  - high:", 21], ["无法判断", "无法判断\n  - second: 不知道", 22],
      ["+ west:", "- late: 额外列\n+ west:", 22], ["view.east = skip", "view = skip", 24],
      ["view.east = skip", "view.west = skip", 24], ["view.east = skip", "view.east <= 2", 24],
      ["> max 2", "> max 4", 25], ["> max 2", "> max 1.5", 25], ["> max 2", "> max 2\n> max 1", 26],
      ["- none exclusive:", "> max 1\n- none exclusive:", 28],
    ] as const) expect(issue(routeText.replace(part, replacement)).line, replacement).toBe(line);
  });

  it("checks nested JSON fields, duplicate keys and malformed groups without discarding data", () => {
    const source = JSON.stringify(parseSurveyFile(routeText));
    for (const [part, replacement, path] of [
      ['"rows":', '"unused":', "[0].unused"],
      ['"rows":[', '"rows":[null,', "[0].rows[0]"],
      ['"id":"park"', '"id":"park","lock":false', "[0].rows[0].lock"],
      ['"required":false,"special":', '"required":null,"special":', "[0].rows[1].required"],
      ['"special":{', '"special":{"exclusive":true,', "[0].rows[1].special.exclusive"],
      ['"special":{', '"special":{"\\u0069d":"maybe",', "[0].rows[1].special.id"],
      ['"body":"从', '"body":"\\r从', "[1].body"],
      ['"op":"any"', '"op":"any","value":0', "[2].when.value"],
      ['"op":"all"', '"op":"all","question":"visits"', "[2].rows[0].when.question"],
      ['"op":"all"', '"op":"all","\\u0072ules":[]', "[2].rows[0].when.rules"],
      ['"value":["yes","unsure"]', '"value":["yes",null]', "[2].when.rules[1].value[1]"],
      ['"value":["yes","unsure"]', '"value":[]', "[2].when.rules[1].value"],
      ['"value":"unsure"', '"value":"missing"', "[2].rows[0].when.rules[1].value"],
      ['"maxSelections":2', '"maxSelections":null', "[3].maxSelections"],
      ['"exclusive":true', '"exclusive":false', "[3].options[2].exclusive"],
    ]) expect(issue(source.replace(part, replacement)).path, replacement).toBe(`pages[0].questions${path}`);
    const definition = parseSurveyFile(routeText);
    const view = definition.pages[0].questions[2];
    const rule = { question: "visits.park", op: "eq", value: "yes" } as const;
    for (const rules of [[], [rule], Array(9).fill(rule), null]) {
      const invalid = { ...view, when: { op: "all", rules } };
      const page = { title: "路线", questions: [definition.pages[0].questions[0], invalid] };
      expect(issue(JSON.stringify({ ...definition, pages: [page] })).path).toBe("pages[0].questions[1].when.rules");
    }
    const nested = source.replace('"rules":[', '"rules":[{"op":"any","rules":[]},');
    expect(issue(nested).path).toBe("pages[0].questions[2].when.rules[0].op");
  });

  it("enforces the same structural and completeness checks for export and publication", () => {
    const [visits, map, view, notes] = parseSurveyFile(routeText).pages[0].questions;
    const east = { ...view.rows![0], when: undefined };
    for (const bad of [
      survey({ ...map, when: undefined }), survey(visits, { ...map, body: "\n  " }), survey(visits, { ...map, body: "一\r二" }),
      survey(visits, { ...map, body: "字".repeat(8001) }), survey(visits, { ...map, options: visits.options }),
      survey({ ...visits, rows: [] }), survey({ ...visits, rows: [{ ...east, title: " " }] }),
      survey({ ...visits, rows: [east, { ...east, id: "west", title: "  东侧 " }] }),
      survey({ ...visits, rows: [{ ...east, special: { id: "skip", title: " " } }] }),
      survey({ ...visits, type: "matrix_multiple" }), survey({ ...visits, maxSelections: 1 }),
      survey({ ...visits, options: notes.options }), survey({ ...visits, body: "多余的正文" }),
      survey({ ...notes, when: undefined, maxSelections: 0 }), survey({ ...notes, when: undefined, maxSelections: 1.5 }),
      survey({ ...notes, when: undefined }, { ...map, when: { question: "notes", op: "eq", value: "none" } }),
    ]) {
      expect(publishIssue(bad)).toBeTruthy();
      expect(() => serializeSurvey(bad, "md")).toThrow(SurveyFileError);
      expect(() => serializeSurvey(bad, "json")).toThrow(SurveyFileError);
      expect(() => parseSurveyFile(JSON.stringify(bad))).toThrow(SurveyFileError);
    }
    const valid = survey({ ...visits, rows: [east, { ...east, id: "west", title: "西侧" }] }, { ...map, when: undefined, body: "𠮷".repeat(8000) });
    expect(publishIssue(valid)).toBeUndefined();
    expect(parseSurveyFile(serializeSurvey(valid, "md"))).toEqual(valid);
    valid.pages[0].questions[0].title = "可在编辑器中\n换行";
    expect(publishIssue(valid)).toBeUndefined();
    expect(() => serializeSurvey(valid, "json")).toThrow(/第 1 题的题干包含换行/);
  });

  it("counts 200 answer fields independently of material and enforces row and scale limits", () => {
    const options = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, title: `等级 ${i}` }));
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, title: `路段 ${i}` }));
    const grids = Array.from({ length: 10 }, (_, i): SurveyQuestion => ({ id: `g${i}`, type: "scale", title: "评价", required: true, options, rows }));
    const note: SurveyQuestion = { id: "intro", type: "material", title: "沿途介绍", required: false, body: "向东行走" };
    const limit = survey(...grids, note);
    expect(parseSurveyFile(serializeSurvey(limit, "md"))).toStrictEqual(limit);
    expect(issue(JSON.stringify(survey(...grids, note, feedback.pages[0].questions[0]))).path).toBe("pages[0].questions[11]");
    expect(issue(JSON.stringify(survey({ ...grids[0], rows: [...rows, { id: "more", title: "更多" }] }))).path).toBe("pages[0].questions[0].rows");
    expect(issue(JSON.stringify(survey({ ...grids[0], options: [...options, { id: "more", title: "更多" }] }))).path).toBe("pages[0].questions[0].options");
  });

  it("can reference all thirty columns plus the row's own special option", () => {
    const options = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, title: `选项 ${i}` }));
    const rows = [{ id: "pier", title: "码头", special: { id: "other", title: "其他" } }];
    const value = [...options.map(o => o.id), "other"];
    const definition = survey({ type: "matrix", id: "view", title: "景色", required: false, options, rows },
      { type: "short", id: "detail", title: "细节", required: false, when: { op: "in", question: "view.pier", value } });
    expect(parseSurveyFile(serializeSurvey(definition, "md"))).toStrictEqual(definition);
    value.push("extra");
    expect(issue(JSON.stringify(definition)).path).toBe("pages[0].questions[1].when.value");
  });
});
