import { describe, expect, it } from "vitest";
import type { SurveyDefinition, SurveyQuestion } from "./api";
import { publishIssue } from "./definition";
import { workshopExample } from "./example";
import { SurveyFileError } from "./fileSource";
import { researchExample } from "./researchExample";
import { studyExample } from "./studyExample";
import { parseSurveyFile, serializeSurvey, readSurveyText } from "./surveyFiles";
import { optionTitleLimit, questionLabelLimit, questionTitleLimit } from "./surveyModel";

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
    expect(issue(markdown.replace("survey:1", "survey:4")).line).toBe(2);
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
      json.replace('"工作坊反馈"', '"\\ud800"'), "   "]) {
      expect(() => parseSurveyFile(bad)).toThrow(SurveyFileError);
    }
  });

  it("rejects unknown fields, invalid types, missing answers settings and dangling references at their paths", () => {
    const source = JSON.stringify(workshopExample);
    const first = "pages[0].questions[0]";
    for (const [part, replacement, path] of [
      ['"noel-survey/1"', '"noel-survey/4"', "format"],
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
    first.title = "𠮷".repeat(questionTitleLimit);
    first.options = Array.from({ length: 30 }, (_, i) => ({ id: i ? `choice_${i}` : "walk", title: String(i).padStart(optionTitleLimit, "中") }));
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
    const badOption = serializeSurvey(workshopExample, "md").replace("- review: 线上讲评", "- review: " + "甲".repeat(optionTitleLimit + 1));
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

  it("allows long material titles and special choices without changing the row title limit", () => {
    const draft = parseSurveyFile(routeText);
    const [visits, map] = draft.pages[0].questions;
    const row = visits.rows![1];
    map.title = "𠮷".repeat(questionTitleLimit);
    row.title = "𠮷".repeat(300);
    row.special!.title = "𠮷".repeat(optionTitleLimit);
    expect(parseSurveyFile(serializeSurvey(draft, "md"))).toStrictEqual(draft);
    expect(publishIssue(draft)).toBeUndefined();
    for (const [field, path] of [
      [map, "[1].title"], [row, "[0].rows[1].title"], [row.special!, "[0].rows[1].special.title"],
    ] as const) {
      const title = field.title;
      field.title += "字";
      expect(issue(JSON.stringify(draft)).path).toBe(`pages[0].questions${path}`);
      expect(publishIssue(draft)).toContain("最多");
      field.title = title;
    }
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

const exhibition = [
  "# 展览回访", "> survey:3", "## 参观经历",
  "### [matrix visits] 你去过哪些展厅？", "> label A 1.", "- yes: 去过", "- no: 没去过", "+ east: 东厅", "+ west: 西厅",
  "### [rating score] 体验如何？", "## 回顾",
  "### [single hall required] 你最想再去哪个展厅？", "> label P2(b).", "> when score <= 4",
  "- east: 东厅", "  > when visits.east = yes",
  "- west: 西厅", "  > when all: visits.west in yes | score <= 3",
  "### [long reason] 为什么？", "> label P2(b).", "> when hall = east",
].join("\n");

describe("version 3 source labels and conditional single choices", () => {
  it("round-trips repeated labels, cross-page option rules and a follow-up without changing identifiers", () => {
    const draft = parseSurveyFile(exhibition);
    expect(draft.pages[0].questions[0].label).toBe("A 1.");
    expect(draft.pages[1].questions).toStrictEqual([
      { id: "hall", type: "single", required: true, title: "你最想再去哪个展厅？", label: "P2(b).",
        when: { question: "score", op: "lte", value: 4 }, options: [
          { id: "east", title: "东厅", when: { question: "visits.east", op: "eq", value: "yes" } },
          { id: "west", title: "西厅", when: { op: "all", rules: [
            { question: "visits.west", op: "in", value: ["yes"] }, { question: "score", op: "lte", value: 3 },
          ] } },
        ] },
      { id: "reason", type: "long", required: false, title: "为什么？", label: "P2(b).", when: { question: "hall", op: "eq", value: "east" } },
    ]);
    const fromJson = parseSurveyFile(serializeSurvey(draft, "json"));
    expect(fromJson).toStrictEqual(draft);
    const md = serializeSurvey(fromJson, "md");
    expect(md).toContain("> label P2(b).\n> when score <= 4\n- east: 东厅\n  > when visits.east = yes");
    expect(parseSurveyFile(md)).toStrictEqual(draft);
    expect(publishIssue(draft)).toBeUndefined();
  });

  it("locates malformed, misplaced and duplicate markers and invalid nested rules on the original line", () => {
    for (const [part, replacement, line] of [
      ["> label A 1.", "> label", 5], ["> label A 1.", "> label  A 1.", 5], ["> label A 1.", "> label A 1. ", 5],
      ["> label A 1.", "> label A\n> label B", 6], ["> label A 1.", "\n> label A", 6],
      ["> when score <= 4", "> when score <= 4\n> label A", 15], ["> label P2(b).", "  > label P2(b).", 13],
      ["  > when visits.east", " > when visits.east", 16], ["  > when visits.east", "\n  > when visits.east", 17],
      ["  > when visits.east", "  > when score <= 2\n  > when visits.east", 17],
      ["visits.east = yes", "visits.east == yes", 16], ["visits.east = yes", "hall = west", 16],
      ["visits.east = yes", "reason = yes", 16], ["visits.east = yes", "A.east = yes", 16],
      ["visits.west in yes", "visits.west in yes,yes", 18], ["score <= 3", "score <= 6", 18],
      ["single hall", "multiple hall", 16], ["> when score <= 4", "> correct west", 16],
    ] as const) expect(issue(exhibition.replace(part, replacement)).line, replacement).toBe(line);
    expect(issue(exhibition + "\n> english\n# Visit\n## Rooms\n### [single pick] Which?\n- east: East\n  > when visits.east = yes\n- west: West"))
      .toMatchObject({ line: 27, message: expect.stringContaining("英文版第 1 页") });
  });

  it("reports the exact JSON member and rejects invalid drafts before export or publication", () => {
    const draft = parseSurveyFile(exhibition);
    const [hall] = draft.pages[1].questions;
    const at = "pages[1].questions[0]";
    const label = "𠮷".repeat(questionLabelLimit);
    hall.label = label;
    hall.title = "𠮷".repeat(questionTitleLimit);
    hall.options![0].title = "𠮷".repeat(optionTitleLimit);
    const json = serializeSurvey(draft, "json");
    expect(parseSurveyFile(serializeSurvey(parseSurveyFile(json), "md"))).toStrictEqual(draft);
    for (const invalid of [null, 12, "", "  ", " A", "A　", "A\nB", "A\u2028B", label + "字"]) {
      expect(issue(json.replace(JSON.stringify(label), JSON.stringify(invalid))).path).toBe(`${at}.label`);
    }
    const source = JSON.stringify(draft);
    for (const [part, replacement, path] of [
      ['"question":"visits.east"', '"question":"hall"', "options[0].when.question"],
      ['"question":"visits.east"', '"question":"visits.east","hidden":true', "options[0].when.hidden"],
      ['"op":"eq","value":"yes"', '"op":"eq","value":"missing"', "options[0].when.value"],
      ['"value":["yes"]', '"value":["yes","yes"]', "options[1].when.rules[0].value[1]"],
      ['"value":3', '"value":false', "options[1].when.rules[1].value"],
      ['"when":{"question":"visits.east"', '"when":null,"when":{"question":"visits.east"', "options[0].when"],
      ['"when":{"question":"visits.east"', '"when":{"question":"visits.east","op":"all"', "options[0].when.op"],
    ]) expect(issue(source.replace(part, replacement)).path, replacement).toBe(`${at}.${path}`);

    const condition = hall.options![0].when!;
    const [visits] = draft.pages[0].questions;
    const special = { id: "skip", title: "记不清", when: condition };
    const invalid: [SurveyQuestion, string][] = [
      [{ ...hall, label: "A\nB" }, "label"], [{ ...hall, label: "A " }, "label"],
      [{ ...hall, title: hall.title + "字" }, "title"],
      [{ ...hall, options: [{ ...hall.options![0], title: hall.options![0].title + "字" }, hall.options![1]] }, "options[0].title"],
      [{ ...hall, when: undefined, correct: "west" }, "options[0].when"],
      [{ type: "material", title: "展厅", id: "map", label: "A", body: "请从东门入场。", required: false }, "label"],
      [{ ...visits, id: "recall", rows: [{ id: "visit", title: "上次参观", special }] }, "rows[0].special.when"],
    ];
    for (const type of ["multiple", "matrix", "matrix_multiple", "scale"] as const) {
      invalid.push([{ ...hall, type, rows: type === "multiple" ? undefined : visits.rows }, "options[0].when"]);
    }
    for (const [question, path] of invalid) {
      draft.pages[1].questions = [question];
      expect(issue(JSON.stringify(draft)).path).toBe(`${at}.${path}`);
      expect(publishIssue(draft)).toContain("中文版第 2 页");
      expect(() => serializeSurvey(draft, "md")).toThrow(SurveyFileError);
      expect(() => serializeSurvey(draft, "json")).toThrow(SurveyFileError);
    }
  });

  it("keeps both features out of older versions even with a valid source", () => {
    for (const version of [1, 2]) {
      const base = `# 展览\n> survey:${version}\n## 体验\n### [rating score] 满意吗？\n### [single room] 想去哪里？`;
      for (const [body, line, field] of [
        ["> label A.\n- east: 东厅\n- west: 西厅", 6, "label"],
        ["- east: 东厅\n  > when score <= 2\n- west: 西厅", 7, "options[0].when"],
      ] as const) {
        const text = `${base}\n${body}`;
        expect(issue(text)).toMatchObject({ line, message: expect.stringContaining("第 3 版") });
        const legacy = parseSurveyFile(text.replace(`survey:${version}`, "survey:3"));
        legacy.format = version === 1 ? "noel-survey/1" : "noel-survey/2";
        expect(issue(JSON.stringify(legacy)).path).toBe(`pages[0].questions[1].${field}`);
        expect(publishIssue(legacy)).toContain("第 3 版");
        expect(() => serializeSurvey(legacy, "md")).toThrow(SurveyFileError);
      }
    }
  });
});

describe("version 3 randomized question and option order", () => {
  const group = "> shuffleGroup sights";
  const choices = "> shuffleOptions east,west";
  const marks = '> marks [{"start":0,"end":2,"style":"bold"}]';
  const source = [
    "# 展览回访", "> survey:3", "## 展区印象", "### [rating score] 满意吗？",
    "### [single hall] 想再去哪里？", "> label Q2.", "> when score <= 4", group, choices, marks,
    "- east: 东厅", "  > when score <= 2", "- unsure 96: 不确定", "- west: 西厅",
    "### [multiple guide] 哪里有导览？", "> max 2", "> shuffleGroup routes", choices,
    "- east: 东厅", "- none exclusive: 都没有", "- west: 西厅",
    "### [long memory] 哪件展品印象最深？", "> quote", group,
    "### [single exit required] 出口在哪边？", "> correct west", "> shuffleGroup routes", choices,
    "- east: 东边", "- west: 西边",
    "> english", "# Visit", "## Halls", "### [short name] Which hall?", group,
    "### [rating score] Your rating?", group,
  ].join("\n");

  it("retains independent groups, fixed positions, scoring and conditions across formats", () => {
    const draft = parseSurveyFile(source);
    expect(draft.pages[0].questions.map(q => q.shuffleGroup)).toEqual([undefined, "sights", "routes", "sights", "routes"]);
    expect(draft.pages[0].questions[1]).toMatchObject({
      shuffleOptions: ["east", "west"], options: [
        { id: "east", when: { question: "score", op: "lte", value: 2 } }, { id: "unsure", code: 96 }, { id: "west" },
      ],
    });
    expect(publishIssue(draft)).toBeUndefined();
    const json = parseSurveyFile(serializeSurvey(draft, "json"));
    expect(json).toStrictEqual(draft);
    const markdown = serializeSurvey(json, "md");
    expect(markdown.replaceAll("\n\n", "\n").trimEnd()).toBe(source);
    expect(parseSurveyFile(markdown)).toStrictEqual(draft);
  });

  it("locates malformed, misplaced, repeated and unknown directives on their own lines", () => {
    for (const [part, replacement, line] of [
      [group, "> shuffleGroup", 8], [group, "> shuffleGroup  sights", 8], [group, "> shuffleGroup A", 8],
      [group, `  ${group}`, 8], [group, `${group}\n${group}`, 9], [choices, `${choices}\n${choices}`, 10],
      [choices, "> shuffleOption east,west", 9], [choices, "> shuffleOptions east, west", 9],
      [choices, "> shuffleOptions east,west,", 9], [choices, "> shuffleOptions east,missing", 9],
      [choices, "> shuffleOptions east,east", 9], [choices, "> shuffleOptions east,unsure", 9],
      [`${choices}\n${marks}`, `${marks}\n${choices}`, 10], ["- west: 西厅", `- west: 西厅\n${choices}`, 15],
      ["- east: 东厅", `- east: 东厅\n  ${choices}`, 12],
    ] as const) expect(issue(source.replace(part, replacement)).line, replacement).toBe(line);
  });

  it("pinpoints malformed JSON settings, including individual identifiers and duplicate fields", () => {
    const json = JSON.stringify(parseSurveyFile(source));
    const at = "pages[0].questions[1]";
    const list = '"shuffleOptions":["east","west"]';
    const pool = '"shuffleGroup":"sights"';
    for (const invalid of [null, true, ["sights"], "", "bad-id", "a".repeat(65)]) {
      expect(issue(json.replace(pool, `"shuffleGroup":${JSON.stringify(invalid)}`)).path).toBe(`${at}.shuffleGroup`);
    }
    for (const invalid of [null, "east,west", {}, [], ["east"], Array(31).fill("east")]) {
      expect(issue(json.replace(list, `"shuffleOptions":${JSON.stringify(invalid)}`)).path).toBe(`${at}.shuffleOptions`);
    }
    for (const [part, replacement, field] of [
      [pool, `${pool},${pool}`, "shuffleGroup"], [list, `${list},${list}`, "shuffleOptions"],
      [list, '"shuffleOption":["east","west"]', "shuffleOption"],
      [list, '"shuffleOptions":["east",null]', "shuffleOptions[1]"],
      [list, '"shuffleOptions":["East","west"]', "shuffleOptions[0]"],
    ]) expect(issue(json.replace(part, replacement)).path).toBe(`${at}.${field}`);
  });

  it("rejects unsafe arrangements at the same field on import, export and publication", () => {
    const draft = parseSurveyFile(source);
    const [score, hall, guide, memory, exit] = draft.pages[0].questions;
    const material: SurveyQuestion = { id: "map", type: "material", title: "指南", required: false, body: "从东门进。" };
    const invalid: [SurveyQuestion[][], string][] = [
      [[[{ ...score, shuffleGroup: "sights" }]], "[0].questions[0].shuffleGroup"],
      [[[score, hall], [memory]], "[1].questions[0].shuffleGroup"],
      [[[score, hall, material, memory]], "[0].questions[3].shuffleGroup"],
      [[[score, { ...material, shuffleGroup: "sights" }, memory]], "[0].questions[1].shuffleGroup"],
      [[[memory, score, { ...hall, when: undefined }]], "[0].questions[2].shuffleGroup"],
      [[[score, { ...hall, shuffleOptions: ["east", "unsure"] }, memory]], "[0].questions[1].shuffleOptions"],
      [[[{ ...guide, shuffleOptions: ["none", "west"] }, exit]], "[0].questions[0].shuffleOptions"],
      [[[{ ...score, shuffleOptions: ["east", "west"] }]], "[0].questions[0].shuffleOptions"],
    ];
    for (const [pages, path] of invalid) {
      draft.english!.pages = pages.map(questions => ({ title: "Test", questions }));
      const error = issue(JSON.stringify(draft));
      expect(error.path).toBe(`english.pages${path}`);
      expect(error.message).toContain("英文版");
      expect(publishIssue(draft)).toBe(error.message);
      for (const format of ["md", "json"] as const) expect(() => serializeSurvey(draft, format)).toThrow(error.message);
    }
    expect(issue(source.replace("### [rating score] Your rating?", "## Rating\n### [rating score] Your rating?")))
      .toMatchObject({ line: 38, message: expect.stringContaining("英文版第 2 页") });
  });

  it("requires version 3 for either setting independently", () => {
    for (const format of ["noel-survey/1", "noel-survey/2"] as const) {
      for (const directive of [group, choices]) {
        const text = ["# 回访", "> survey:3", "## 展区", "### [single hall] 去哪里？", directive,
          "- east: 东厅", "- west: 西厅", "### [short note] 为什么？", directive === group ? group : ""].join("\n");
        const draft = parseSurveyFile(text);
        draft.format = format;
        const field = directive === group ? "shuffleGroup" : "shuffleOptions";
        expect(issue(text.replace("survey:3", `survey:${format.at(-1)}`))).toMatchObject({ line: 5, message: expect.stringContaining("第 3 版") });
        expect(issue(JSON.stringify(draft)).path).toBe(`pages[0].questions[0].${field}`);
        expect(publishIssue(draft)).toContain("第 3 版");
        expect(() => serializeSurvey(draft, "md")).toThrow(SurveyFileError);
      }
    }
  });
});

describe("version 3 text styles and private images", () => {
  const image = { id: "abcdefghijkmnpqrstuvwxyz", alt: "从东门进入", caption: "路线 A" };
  const other = { id: "234567892345678923456789", alt: "从西门进入" };
  const marks = [{ start: 0, end: 2, style: "bold" }] as const;
  const bold = `> marks ${JSON.stringify(marks)}`;
  const picture = `> image ${JSON.stringify(image)}`;
  const base = "# 参观\n> survey:3\n## 问卷\n### [short place] 𠮷野";

  it("keeps the original text and attaches each directive to its own title or body", () => {
    const source = [
      "# 参观", "> survey:3", "", "## 到访经历", "", "### [rating rate] 满意吗？", "",
      "### [matrix visit] 𠮷野 **展厅** <b>入口</b>", "> label Q2.", "> when rate <= 4", bold, picture,
      "- yes: 到过", `  ${bold}`, `  ${picture}`, "- no: 没到过",
      "+ east: 东厅", "  > when rate <= 2", `  ${bold}`, `  ${picture}`,
      "  - skip 97: 记不清", `    ${bold}`, `    ${picture}`, "",
      "## 阅读", "", "### [material guide] 导览", bold, picture,
      '> bodyMarks [{"start":1,"end":3,"style":"italic"},{"start":3,"end":5,"style":"underline"}]',
      '> alternativeMarks [{"start":0,"end":1,"style":"bold"}]', `> alternativeImage ${JSON.stringify(other)}`,
      "|  𠮷野", "| 东", "> alternative", "| 西", "",
      "### [single gate] 入口在哪里？", "- east: 东门", "  > when visit.east = yes", `  ${picture}`, "- west: 西门", "",
      "> english", "# Visit", "", "## Guide", "", "### [long note] Notes", "> quote", bold, "",
    ].join("\n");
    const draft = parseSurveyFile(source.replaceAll("\n", "\r\n"));
    const matrix = draft.pages[0].questions[1];
    expect(matrix).toMatchObject({ title: "𠮷野 **展厅** <b>入口</b>", marks, image });
    expect(matrix.options![0]).toMatchObject({ marks, image });
    expect(matrix.rows![0]).toMatchObject({ marks, image, special: { marks, image } });
    const [material, choice] = draft.pages[1].questions;
    expect(material).toMatchObject({
      title: "导览", marks, image, body: " 𠮷野\n东", alternative: "西", alternativeImage: other,
      bodyMarks: [{ start: 1, end: 3, style: "italic" }, { start: 3, end: 5, style: "underline" }],
      alternativeMarks: [{ start: 0, end: 1, style: "bold" }],
    });
    expect(choice.options![0]).toMatchObject({ image, when: { question: "visit.east" } });
    expect(draft.english!.pages[0].questions[0].marks).toEqual(marks);
    expect(publishIssue(draft)).toBeUndefined();
    const json = parseSurveyFile(serializeSurvey(draft, "json"));
    expect(json).toStrictEqual(draft);
    expect(serializeSurvey(json, "md")).toBe(source);
    delete material.image;
    delete material.bodyMarks;
    expect(parseSurveyFile(serializeSurvey(draft, "md"))).toStrictEqual(draft);
  });

  it("locates duplicate keys, syntax errors, unknown fields and misplaced directives on their physical lines", () => {
    const grid = "# 问卷\n> survey:3\n## 页面\n### [matrix q] 到过吗？\n- y: 到过\n- n: 没到过\n+ east: 东厅\n  - skip: 记不清";
    for (const [text, line] of [
      [`${base}\n${bold}\n${picture}\n${bold}`, 7], [`${grid}\n    ${picture}\n    ${picture}`, 10],
      [`${grid}\n  ${picture}`, 9], [`${base}\n  ${bold}`, 5], [`${base}\n${bold}\n> label A.`, 6],
      [`${base}\n> image`, 5], [`${base}\n> image {\n}`, 5], [`${base}\n${picture} {}`, 5],
      [`${base}\n${picture.replace('"alt":', '"\\u0061lt":"甲","alt":')}`, 5],
      [`${grid}\n    ${bold.replace('"end":', '"e\\u006ed":1,"end":')}`, 9],
      [`${base}\n${picture.replace("}", ",}")}`, 5], [`${base}\n${bold} /* 注 */`, 5],
      [`${base}\n> style bold`, 5], [`${grid}\n    ${picture.replace('"caption"', '"url"')}`, 9],
      [`${grid}\n    > bodyMarks ${JSON.stringify(marks)}`, 9], [`${base}\n${picture.replace(image.id, "https://example.org/a")}`, 5],
      [`${base}\n> english\n# Visit\n## Page\n### [short name] A\n${bold}`, 9],
      [`${base}\n## 导览\n### [material guide] 导览\n| 原文\n${picture}`, 8],
      [`${base}\n## 导览\n### [material guide] 导览\n> alternativeMarks ${JSON.stringify(marks)}\n| 东门\n> alternative\n| 西`, 7],
    ] as const) expect(issue(text.replaceAll("\n", "\r\n")).line, text).toBe(line);
    const json = JSON.stringify(parseSurveyFile(`${grid}\n    ${picture}`));
    expect(issue(json.replace('"alt":', '"alt":"甲",\n"\\u0061lt":'))).toMatchObject({
      line: 2, path: "pages[0].questions[0].rows[0].special.image.alt",
    });
  });

  it("validates Unicode boundaries, styles, image references and material-only fields before import, export and publication", () => {
    const draft = parseSurveyFile(base);
    const question = draft.pages[0].questions[0];
    const mark = marks[0];
    for (const [field, path] of [
      [{ marks: null }, "marks"], [{ marks: [] }, "marks"], [{ marks: [null] }, "marks[0]"],
      [{ marks: [{ ...mark, start: -1 }] }, "marks[0].start"], [{ marks: [{ ...mark, start: 0.5 }] }, "marks[0].start"],
      [{ marks: [{ ...mark, end: 3 }] }, "marks[0].end"], [{ marks: [{ ...mark, end: 0 }] }, "marks[0].end"],
      [{ marks: [{ ...mark, end: 1.5 }] }, "marks[0].end"], [{ marks: [{ ...mark, style: "link" }] }, "marks[0].style"],
      [{ marks: [mark, { ...mark, start: 1 }] }, "marks[1].start"], [{ marks: [{ ...mark, color: "red" }] }, "marks[0].color"],
      [{ marks: [{ ...mark, start: 1 }, { ...mark, end: 1 }] }, "marks[1].start"],
      [{ image: null }, "image"], [{ image: { ...image, url: "https://example.org/a" } }, "image.url"],
      [{ image: { ...image, id: "https://example.org/a" } }, "image.id"], [{ image: { ...image, id: "1".repeat(24) } }, "image.id"],
      [{ image: { id: image.id } }, "image.alt"], [{ image: { ...image, alt: " 入口" } }, "image.alt"],
      [{ image: { ...image, alt: "𠮷".repeat(161) } }, "image.alt"], [{ image: { ...image, alt: "图\n示" } }, "image.alt"],
      [{ image: { ...image, caption: "" } }, "image.caption"], [{ image: { ...image, caption: "图 " } }, "image.caption"],
      [{ image: { ...image, caption: "图\u2028注" } }, "image.caption"], [{ image: { ...image, caption: "图".repeat(241) } }, "image.caption"],
      [{ bodyMarks: marks }, "bodyMarks"], [{ alternativeMarks: marks }, "alternativeMarks"], [{ alternativeImage: image }, "alternativeImage"],
    ] as const) {
      const invalid = { ...question, ...field } as SurveyQuestion;
      draft.pages[0].questions = [invalid];
      expect(issue(JSON.stringify(draft)).path, path).toBe(`pages[0].questions[0].${path}`);
      expect(publishIssue(draft)).toContain("中文版第 1 页");
      for (const format of ["json", "md"] as const) expect(() => serializeSurvey(draft, format)).toThrow(SurveyFileError);
    }
    const ranges = Array.from({ length: 49 }, (_, start) => ({ start, end: start + 1, style: "bold" as const }));
    question.title = "𠮷".repeat(49);
    question.marks = ranges;
    question.image = { ...image, alt: "𠮷".repeat(160), caption: "𠮷".repeat(240) };
    draft.pages[0].questions = [question];
    expect(issue(JSON.stringify(draft)).path).toBe("pages[0].questions[0].marks");
    ranges.pop();
    expect(parseSurveyFile(serializeSurvey(draft, "md"))).toStrictEqual(draft);
    const fixed = `${base}\n### [material guide] 路线`;
    for (const key of ["alternativeMarks", "alternativeImage"]) {
      expect(issue(`${fixed}\n> ${key} ${JSON.stringify(key === "alternativeMarks" ? marks : image)}\n| 东门`).line).toBe(6);
    }
  });

  it("requires version 3 even on titles and options supported by earlier formats", () => {
    for (const version of [1, 2] as const) {
      for (const directive of [bold, picture]) {
        const text = `${base}\n### [single gate] 入口\n- east: 东门\n  ${directive}\n- west: 西门`;
        expect(issue(text.replace("survey:3", `survey:${version}`))).toMatchObject({ line: 7, message: expect.stringContaining("第 3 版") });
        const legacy = parseSurveyFile(`${base}\n${directive}`);
        legacy.format = `noel-survey/${version}`;
        expect(issue(JSON.stringify(legacy)).message).toContain("第 3 版");
        expect(() => serializeSurvey(legacy, "md")).toThrow(/第 3 版/);
      }
    }
  });

  it("counts every image placement independently across the pages of each edition", () => {
    const options = [{ id: "yes", title: "到过", image }, { id: "no", title: "没到过", image }];
    const rows = Array.from({ length: 18 }, (_, i) => ({ id: `r${i}`, title: `地点 ${i}`, image, special: { id: "na", title: "未知", image } }));
    const pages = [
      { title: "出发", questions: [{ type: "matrix" as const, id: "visit", title: "经历", required: false, options, rows }] },
      { title: "导览", questions: [{ type: "material" as const, id: "guide", title: "入口", required: false, body: "东", alternative: "西", image, alternativeImage: image }] },
    ];
    const draft: SurveyDefinition = {
      format: "noel-survey/3", title: "展厅", pages, english: { title: "Visit", pages: structuredClone(pages) },
      appearance: { cover: other, englishCover: other },
    };
    const md = serializeSurvey(draft, "md");
    expect(parseSurveyFile(md)).toStrictEqual(draft);
    draft.english!.pages[0].questions[0].image = image;
    const bad = md.replace(/(> english[\s\S]*?### .*?\n)/, `$1${picture}\n`);
    const line = bad.slice(0, bad.lastIndexOf("> alternativeImage")).split("\n").length;
    expect(issue(bad)).toMatchObject({ line, message: expect.stringContaining("40") });
    expect(issue(JSON.stringify(draft)).path).toBe("english.pages[1].questions[0].alternativeImage");
    expect(publishIssue(draft)).toContain("英文版第 2 页");
    expect(() => serializeSurvey(draft, "json")).toThrow(/40/);
  });
});

const libraryStudy = [
  "# 图书馆路线", "> survey:3", "## 到访经历", "> lock",
  "### [matrix visits required] 你去过哪些地方？", "- yes: 去过", "- no: 没去过", "- unsure 96: 不确定",
  "+ hall: 阅览室", "  - na 97: 无法判断",
  "## 导览", "### [material leaflet] 借书路线", "| ", "|   从东门入馆。  ", "| ", "| > english", "| ",
  "> alternative", "| ", "| 从西门入馆。", "| ", "| > lock", "| ",
  "## 理解", "### [single location required] 服务台在哪里？", "> correct east", "- east: 东侧", "- west: 西侧", "- unsure 96: 不确定",
  "### [scale view] 看懂了哪些信息？", "- low: 没看懂", "- high: 看懂了", "+ entry optional: 入口",
  "  > when any: visits.hall = na | location = west", "  - other 97: 无法判断",
  "### [long note] 想补充什么？", "> when all: visits.hall in yes,unsure | view.entry = other", "> quote",
  "> english", "# Library route", "## Background", "### [rating prior] How well do you know the library?",
  "## Guide", "### [material leaflet] Finding the desk", "| East door.", "> alternative", "| West door.",
  "### [short note] Any comments?", "> when prior <= 2", "> quote",
].join("\n");

describe("version 3 research scoring documents", () => {
  const mean = {
    id: "constructor", title: "寻路体验", method: "mean", minimum: 2,
    items: [{ field: "constructor", weight: 2 }, { field: "route.signs" }, { field: "route.turns" }],
  };
  const sum = { id: "signs", title: "路标指引", method: "sum", items: [{ field: "route.turns" }, { field: "route.signs", weight: 100 }] };
  const english = { ...sum, title: "Signage", items: [{ field: "effort" }, { field: "distance" }] };
  const directive = (d: unknown) => `> dimension ${JSON.stringify(d)}`;
  const marks = '> marks [{"start":0,"end":1,"style":"bold"}]';
  const text = [
    "# 纸月岛寻路体验", "> survey:3", '> appearance {"font":"serif"}', directive(mean), directive(sum),
    "## 上岛", "### [single trip] 去过灯塔吗？", "- yes: 去过", "- no: 没去过",
    "### [rating constructor] 有多费力？", "> label Q2.", "> when trip = yes", "> reverse", "> shuffleGroup feedback", marks,
    "### [short story] 沿途见闻", "> shuffleGroup feedback",
    "## 路标", "### [scale route] 你有多同意？", "- a: 1", "- b: 2", "- c: 3", "- d: 4", "- e: 5",
    "+ signs: 箭头清晰", "+ turns: 容易走错", "  > when constructor <= 2", "  > reverse", `  ${marks}`, "  - na: 没经过",
    "> english", "# Paper Moon", directive(english), "## Lighthouse", "### [rating effort] Effort", "### [rating distance] Distance", "> reverse",
  ].join("\n");

  it("preserves declaration order, references and both reverse positions across languages and formats", () => {
    const draft = parseSurveyFile(text.replaceAll("\n", "\r\n"));
    expect(draft.dimensions).toStrictEqual([mean, sum]);
    expect(draft.english!.dimensions).toStrictEqual([english]);
    expect(draft.pages[0].questions[1].reverse).toBe(true);
    expect(draft.pages[1].questions[0].rows![1]).toMatchObject({
      reverse: true, when: { question: "constructor", op: "lte", value: 2 }, special: { id: "na" },
    });
    expect(draft.english!.pages[0].questions[1].reverse).toBe(true);
    expect(publishIssue(draft)).toBeUndefined();
    const json = parseSurveyFile(serializeSurvey(draft, "json"));
    expect(json).toStrictEqual(draft);
    const markdown = serializeSurvey(json, "md");
    expect(markdown.replaceAll("\n\n", "\n").trimEnd()).toBe(text);
    expect(parseSurveyFile(markdown)).toStrictEqual(draft);
  });

  it("allows standalone reversal but refuses it on earlier versions, other question types or invalid JSON values", () => {
    const rating = "# 灯塔\n> survey:3\n## 寻路\n### [rating effort] 费力吗？\n> reverse";
    const scale = "# 灯塔\n> survey:3\n## 寻路\n### [scale route] 路标\n- a: 1\n- b: 2\n+ turns: 容易走错\n  > reverse";
    for (const [source, path, line] of [[rating, "pages[0].questions[0].reverse", 5], [scale, "pages[0].questions[0].rows[0].reverse", 8]] as const) {
      const draft = parseSurveyFile(source);
      expect(draft.dimensions).toBeUndefined();
      expect(serializeSurvey(draft, "md").replaceAll("\n\n", "\n").trimEnd()).toBe(source);
      for (const bad of [null, false, 1, "true", {}, []]) {
        expect(issue(JSON.stringify(draft).replace('"reverse":true', `\n"reverse":${JSON.stringify(bad)}`))).toMatchObject({ line: 2, path });
      }
      expect(issue(source.replace("survey:3", "survey:2"))).toMatchObject({ line, message: expect.stringContaining("第 3 版") });
      expect(issue(source.replace("rating", "long").replace("scale", "matrix")).line).toBe(line);
    }
    expect(issue(rating.replace("survey:3", "survey:1")).line).toBe(5);
    expect(issue(scale.replace("路标\n", "路标\n> reverse\n")).line).toBe(5);
    expect(issue(scale.replace("- a: 1", "- a: 1\n  > reverse")).line).toBe(6);
    for (const version of [1, 2] as const) {
      const source = `# 灯塔\n> survey:${version}\n${directive(english)}\n## 体验\n### [rating effort] 难度\n### [rating distance] 距离`;
      expect(issue(source)).toMatchObject({ line: 3, message: expect.stringContaining("第 3 版") });
      const draft = parseSurveyFile(source.replace(`survey:${version}`, "survey:3"));
      draft.format = `noel-survey/${version}`;
      expect(issue(JSON.stringify(draft)).path).toBe("dimensions");
      expect(() => serializeSurvey(draft, "md")).toThrow(/第 3 版/);
    }
  });

  it("rejects malformed metadata, repeated keys and misplaced directives on their physical lines", () => {
    for (const bad of ["", "null", "[]", "{\n}", '{"items":[],}', '{/*comment*/}', '{} {}',
      '{"id":"a","\\u0069d":"b"}', JSON.stringify(mean).replace('"weight":2', '"weight":2,"weight":3')]) {
      expect(issue(text.replace(directive(mean), `> dimension ${bad}`)).line, bad).toBe(4);
    }
    for (const [before, extra, line] of [
      ["> survey:3", `  ${directive(sum)}`, 3], [directive(sum), '> appearance {"font":"serif"}', 6],
      ["## 上岛", directive(sum), 7], ["## Lighthouse", directive(english), 35],
      ["> reverse", "> reverse", 14], ["> shuffleGroup feedback", "> reverse", 15], [marks, "> reverse", 16],
      ["  > reverse", "  > reverse", 29], ["  - na: 没经过", "  > reverse", 31],
    ] as const) expect(issue(text.replace(before, `${before}\n${extra}`)).line, extra).toBe(line);
    expect(issue(text.replace("> reverse", "  > reverse")).line).toBe(13);
    expect(issue(text.replace("  > reverse", "> reverse")).line).toBe(28);
    expect(issue(text.replace("> reverse", "> reverse true")).line).toBe(13);
    expect(issue(text.replace("  > reverse\n", "").replace("  - na", "  > reverse\n  - na")).line).toBe(29);
  });

  it("points to the invalid member in the correct language, including in the second declaration", () => {
    const draft = parseSurveyFile(text);
    draft.english!.dimensions![0].items[1].field = "route.turns";
    const json = JSON.stringify(draft, null, 2);
    const line = json.slice(0, json.lastIndexOf('"route.turns"')).split("\n").length;
    const error = issue(json);
    expect(error).toMatchObject({ line, path: "english.dimensions[0].items[1].field", message: expect.stringContaining("英文版") });
    expect(issue(text.replace('"field":"distance"', '"field":"route.turns"'))).toMatchObject({ line: 33, message: error.message });
    expect(publishIssue(draft)).toBe(error.message);
    for (const format of ["md", "json"] as const) expect(() => serializeSurvey(draft, format)).toThrow(error.message);
    for (const invalid of [{ ...sum, id: mean.id }, { ...sum, title: mean.title }, { ...sum, minimum: 2 }]) {
      expect(issue(text.replace(directive(sum), directive(invalid))).line).toBe(5);
    }
    expect(issue(text.replace("- e: 5\n", "")).line).toBe(4);
  });

  it("validates closed dimension and item objects before semantic checks", () => {
    const draft = parseSurveyFile(text);
    const badPath = (dimensions: unknown) => issue(JSON.stringify({ ...draft, dimensions })).path;
    for (const value of [null, false, {}, [], Array(33).fill(mean)]) expect(badPath(value)).toBe("dimensions");
    expect(badPath([null])).toBe("dimensions[0]");
    expect(badPath([{ ...mean, items: [null, {}] }])).toBe("dimensions[0].items[0]");
    for (const [key, values] of [
      ["id", [undefined, null, "Bad", "x".repeat(65)]], ["title", [null, [], "", " 空白", "换\n行", "𠮷".repeat(81)]],
      ["method", [undefined, null, "average"]], ["minimum", [null, "1", 0, 1.5, 4]],
      ["items", [null, {}, [], [mean.items[0]]]], ["other", [null]],
    ] as const) {
      for (const value of values) {
        const dimension = { ...mean, [key]: value };
        expect(badPath([dimension])).toBe(`dimensions[0].${key}`);
        expect(issue(text.replace(directive(mean), directive(dimension))).line).toBe(4);
      }
    }
    for (const [key, values] of [
      ["field", [undefined, null, "route.", "route.signs.extra", "trip", "story", "route", "route.turns", "unknown", "distance"]],
      ["weight", [null, "2", 0, 1.5, 101]], ["reverse", [true]],
    ] as const) {
      for (const value of values) {
        const dimension = { ...mean, items: [{ ...mean.items[0], [key]: value }, mean.items[2]] };
        const index = value === "route.turns" ? 1 : 0;
        expect(badPath([dimension])).toBe(`dimensions[0].items[${index}].${key}`);
      }
    }
    const title = "𠮷".repeat(80);
    expect(parseSurveyFile(text.replace(directive(mean), directive({ ...mean, title }))).dimensions![0].title).toBe(title);
  });
});

describe("version 3 survey appearance", () => {
  const cover = { id: "abcdefghijkmnpqrstuvwxyz", alt: "图书馆的拱门", caption: "东门" };
  const englishCover = { id: "234567892345678923456789", alt: "West gate" };
  const source = (json: string) => libraryStudy.replace("> survey:3", `> survey:3\n> appearance ${json}`);

  it("keeps one shared appearance and independent covers through both formats", () => {
    const study = parseSurveyFile(libraryStudy);
    for (const appearance of [
      { palette: "cyanotype", font: "serif", progress: "bar", layout: "focus", cover, englishCover }, { layout: "focus" },
      { design: "album", palette: "letter", font: "serif", cover, englishCover }, { design: "walk" }, { design: "letter", layout: "focus" },
      { palette: "letter", progress: "hidden" }, { cover }, { englishCover },
      { cover, englishCover: { ...cover, alt: "Archway" } },
    ] as const) {
      const text = source(JSON.stringify(appearance));
      const draft = parseSurveyFile(text.replaceAll("\n", "\r\n"));
      expect(draft).toStrictEqual({ ...study, appearance });
      expect(publishIssue(draft)).toBeUndefined();
      const json = parseSurveyFile(serializeSurvey(draft, "json"));
      const md = serializeSurvey(json, "md");
      expect(md.replaceAll("\n\n", "\n").trimEnd()).toBe(text);
      expect(parseSurveyFile(md)).toStrictEqual(draft);
    }
  });

  it("locates malformed, repeated and misplaced appearance directives", () => {
    const directive = '> appearance {"font":"serif"}';
    for (const bad of ["", "{\n}", '{"font":"serif",}', '{"font":"serif"} {}', '{/* note */}',
      '{"font":"serif","\\u0066ont":"serif"}', `{"cover":{"alt":"x","alt":"y","id":"${cover.id}"}}`]) {
      expect(issue(source(bad)).line, bad).toBe(3);
    }
    for (const [before, extra, line] of [
      ["> survey:3", "> appearance", 3], ["> survey:3", `  ${directive}`, 3], ["> survey:3", `${directive}\n${directive}`, 4],
      ["> lock", directive, 5], ["+ hall: 阅览室", `  ${directive}`, 10], ["# Library route", directive, 41],
    ] as const) {
      expect(issue(libraryStudy.replace(before, `${before}\n${extra}`)).line).toBe(line);
    }
    const draft = parseSurveyFile(libraryStudy);
    const json = JSON.stringify(draft);
    expect(issue(json.replace("{", '{"appearance":{"font":"serif"},\n"appearance":{},')))
      .toMatchObject({ path: "appearance", line: 2 });
    expect(issue(json.replace('"english":{', '"english":{"appearance":{"font":"serif"},')).path).toBe("english.appearance");
    expect(issue(json.replace('"pages":[{', '"pages":[{"appearance":{"font":"serif"},')).path).toBe("pages[0].appearance");
  });

  it("rejects empty or unsupported settings and external resources before import, export or publication", () => {
    const study = parseSurveyFile(libraryStudy);
    for (const [appearance, suffix] of [
      [null, ""], [[], ""], [{}, ""], [{ css: "color:red" }, ".css"], [{ palette: "plain" }, ".palette"],
      [{ palette: null }, ".palette"], [{ font: "url(https://example.org/font)" }, ".font"], [{ font: [] }, ".font"],
      [{ progress: "numeric" }, ".progress"], [{ progress: false }, ".progress"], [{ cover: [cover] }, ".cover"],
      [{ layout: "flow" }, ".layout"], [{ layout: null }, ".layout"],
      [{ design: "standard" }, ".design"], [{ design: "constructor" }, ".design"], [{ design: null }, ".design"],
      [{ cover: { ...cover, id: "https://example.org/picture" } }, ".cover.id"], [{ cover: { id: cover.id } }, ".cover.alt"],
      [{ cover: { ...cover, alt: "东\n门" } }, ".cover.alt"], [{ englishCover: null }, ".englishCover"],
      [{ englishCover: { ...englishCover, url: "data:image/png;base64," } }, ".englishCover.url"],
      [{ englishCover: { ...englishCover, caption: " " } }, ".englishCover.caption"],
    ] as const) {
      const draft = { ...study, appearance } as SurveyDefinition;
      const error = issue(JSON.stringify(draft));
      expect(error.path).toBe(`appearance${suffix}`);
      expect(issue(source(JSON.stringify(appearance)))).toMatchObject({ line: 3, message: error.message });
      expect(publishIssue(draft)).toBe(error.message);
      for (const format of ["md", "json"] as const) expect(() => serializeSurvey(draft, format)).toThrow(error.message);
    }
    const invalid = JSON.stringify({ ...study, appearance: { cover } }).replace('"caption":"东门"', '\n"caption":""');
    expect(issue(invalid)).toMatchObject({ line: 2, path: "appearance.cover.caption" });
  });

  it("requires an English edition and keeps covers separate from either edition's illustrations", () => {
    const text = source(JSON.stringify({ cover, englishCover }));
    const study = parseSurveyFile(text);
    const single = { ...study, english: undefined };
    expect(issue(JSON.stringify(single)).path).toBe("appearance.englishCover");
    expect(issue(text.split("\n> english\n")[0])).toMatchObject({ line: 3, message: expect.stringContaining("英文版") });
    for (const [key, title, marker] of [
      ["cover", "How well do you know the library?", "> image"], ["cover", "Finding the desk", "> alternativeImage"],
      ["englishCover", "- yes: 去过", "  > image"], ["englishCover", "+ hall: 阅览室", "  > image"],
      ["englishCover", "  - na 97: 无法判断", "    > image"], ["cover", "借书路线", "> image"],
    ] as const) {
      const image = { id: study.appearance![key]!.id, alt: "正文示意图" };
      const body = libraryStudy.replace(title, `${title}\n${marker} ${JSON.stringify(image)}`);
      const draft = { ...parseSurveyFile(body), appearance: study.appearance };
      const error = issue(JSON.stringify(draft));
      expect(error.path).toBe(`appearance.${key}.id`);
      expect(issue(body.replace("> survey:3", `> survey:3\n> appearance ${JSON.stringify(draft.appearance)}`)))
        .toMatchObject({ line: 3, message: error.message });
      expect(publishIssue(draft)).toBe(error.message);
      for (const format of ["md", "json"] as const) expect(() => serializeSurvey(draft, format)).toThrow(error.message);
    }
  });

  it("preserves plain documents and never upgrades earlier versions to apply an appearance", () => {
    for (const version of [1, 2, 3] as const) {
      const plain = markdown.replace("survey:1", `survey:${version}`);
      const draft = parseSurveyFile(plain);
      expect(draft).toStrictEqual({ ...feedback, format: `noel-survey/${version}` });
      expect(serializeSurvey(draft, "md")).toBe(plain);
      if (version === 3) continue;
      draft.appearance = { cover };
      expect(issue(plain.replace("\n\n", `\n> appearance ${JSON.stringify(draft.appearance)}\n\n`)))
        .toMatchObject({ line: 3, message: expect.stringContaining("第 3 版") });
      expect(issue(JSON.stringify(draft)).path).toBe("appearance");
      expect(publishIssue(draft)).toContain("第 3 版");
      expect(() => serializeSurvey(draft, "md")).toThrow(/第 3 版/);
    }
  });
});

describe("version 3 study documents", () => {
  it("keeps each edition's pages, branch sources and private settings through either notation", () => {
    const study = parseSurveyFile(libraryStudy.replaceAll("\n", "\r\n"));
    expect(study.pages[0]).toMatchObject({ lockAfter: true, questions: [{
      options: [{ id: "yes" }, { id: "no" }, { id: "unsure", code: 96 }],
      rows: [{ special: { id: "na", code: 97 } }],
    }] });
    expect(study.pages[1].questions).toStrictEqual([{
      type: "material", id: "leaflet", title: "借书路线", required: false,
      body: "\n  从东门入馆。  \n\n> english\n", alternative: "\n从西门入馆。\n\n> lock\n",
    }]);
    const [scored, scale, note] = study.pages[2].questions;
    expect(scored.correct).toBe("east");
    expect(scored.options![2].code).toBe(96);
    expect(scale.rows![0]).toMatchObject({ required: false, special: { code: 97 }, when: { op: "any", rules: [
      { op: "eq", question: "visits.hall", value: "na" }, { op: "eq", question: "location", value: "west" },
    ] } });
    expect(note).toMatchObject({ quote: true, when: { op: "all", rules: [
      { op: "in", question: "visits.hall", value: ["yes", "unsure"] }, { op: "eq", question: "view.entry", value: "other" },
    ] } });
    expect(study.english).toMatchObject({ title: "Library route", pages: [
      { title: "Background", questions: [{ id: "prior", type: "rating" }] },
      { title: "Guide", questions: [{ id: "leaflet", alternative: "West door." },
        { type: "short", quote: true, when: { question: "prior", op: "lte", value: 2 } }] },
    ] });
    for (const sample of [study, studyExample, { ...feedback, format: "noel-survey/3" as const }]) {
      const fromJson = parseSurveyFile(serializeSurvey(sample, "json"));
      expect(fromJson).toStrictEqual(sample);
      const md = serializeSurvey(fromJson, "md");
      expect(md).toContain("> survey:3\n");
      expect(parseSurveyFile(md)).toStrictEqual(sample);
      expect(publishIssue(sample)).toBeUndefined();
    }
  });

  it("points to misplaced markers, forbidden settings and references across pages and editions", () => {
    for (const [part, replacement, line] of [
      ["> lock\n", "> lock\n> lock\n", 5], ["> lock\n", "\n> lock\n", 5], ["## 理解", "## 理解\n> lock", 25],
      ["- unsure 96:", "- unsure 98:", 8], ["  - na 97:", "  - na 96 97:", 10],
      ["> alternative", "> alternative true", 18], ["> alternative", "> alternative\n> alternative", 19],
      ["| 从西门入馆。", "| " + "𠮷".repeat(8000), 20],
      ["> correct east", "> correct unsure", 26], ["> correct east", "> correct", 26],
      ["> correct east", "> correct east\n> correct west", 27], ["- west: 西侧", "- west: 西侧\n> correct east", 29],
      ["- low:", "- low 96:", 31], ["visits.hall = na", "view.entry = high", 34],
      ["long note", "long leaflet", 36], ["visits.hall in", "prior in", 37], ["> quote", "> quote false", 38],
      ["> quote", "> quote\n> quote", 39], ["> english\n# Library", "> english\n\n# Library", 40],
      ["# Library route", "# Library route\n> survey:3", 41], ["## Guide", "## Guide\n> lock", 44],
      ["| West door.", "|   East door.  ", 46], ["when prior <= 2", "when location = east", 49],
    ] as const) expect(issue(libraryStudy.replace(part, replacement)).line, replacement).toBe(line);
    expect(issue(libraryStudy + "\n> english\n# Another edition").line).toBe(51);
    expect(issue(libraryStudy.replace("prior <= 2", "visits.hall = yes")).message).toContain("英文版第 2 页");
  });

  it("rejects malformed and extra JSON fields at their paths, including in the second edition", () => {
    const source = JSON.stringify(parseSurveyFile(libraryStudy));
    const matrix = "pages[0].questions[0]";
    const guide = "english.pages[1].questions";
    for (const [part, replacement, path] of [
      ['"lockAfter":true', '"lockAfter":false', "pages[0].lockAfter"], ['"lockAfter":true', '"lockAfter":null', "pages[0].lockAfter"],
      ['"code":96', '"code":"96"', `${matrix}.options[2].code`], ['"code":96', '"code":98', `${matrix}.options[2].code`],
      ['"code":97', '"code":null', `${matrix}.rows[0].special.code`], ['"code":97', '"code":99', `${matrix}.rows[0].special.code`],
      ['"code":97', '"score":97', `${matrix}.rows[0].special.score`], ['"correct":"east"', '"correct":null', "pages[2].questions[0].correct"],
      ['"english":{', '"english":{"format":"noel-survey/3",', "english.format"],
      ['"Library route"', '"Library route", "english":{}', "english.english"],
      ['"Guide"', '"Guide", "lock":true', "english.pages[1].lock"],
      ['"West door."', 'null', `${guide}[0].alternative`], ['"West door."', '"West door.", "group":"B"', `${guide}[0].group`],
      ['"West door."', '"West door.",\n"\\u0061lternative":"Other"', `${guide}[0].alternative`],
      ['"Any comments?"', '"Any comments?", "permit":true', `${guide}[1].permit`],
      ['"quote":true', '"quote":false', "pages[2].questions[2].quote"], ['"quote":true', '"quote":null', "pages[2].questions[2].quote"],
    ]) expect(issue(source.replace(part, replacement)).path, replacement).toBe(path);
    const badRule = JSON.stringify(parseSurveyFile(libraryStudy), null, 2).replace('"question": "prior"', '"question": "location"');
    const line = badRule.slice(0, badRule.lastIndexOf('"question": "location"')).split("\n").length;
    expect(issue(badRule)).toMatchObject({ path: `${guide}[1].when.question`, line });
  });

  it("prevents publication and export of drafts that would change scoring, privacy or branching", () => {
    const { pages, english } = parseSurveyFile(libraryStudy);
    const [matrix] = pages[0].questions;
    const [material] = pages[1].questions;
    const [scored, scale, note] = pages[2].questions;
    const firstPage = { title: "出发", questions: [matrix] };
    const condition = { question: "visits.hall", op: "eq", value: "yes" } as const;
    const second = (...questions: SurveyQuestion[]) => [firstPage, { title: "抵达", questions }];
    for (const invalid of [
      [], second(), [{ ...firstPage, lockAfter: true as const }], [{ title: "首页", questions: [matrix, material] }],
      [{ title: "说明", questions: [{ ...material, alternative: undefined }] }],
      second({ ...material, when: condition }), second(material, { ...material, id: "another" }),
      second({ ...material, alternative: `  ${material.body}\n` }), second({ ...material, alternative: "\n  " }),
      second({ ...material, alternative: "字".repeat(8001) }), second({ ...material, alternative: "甲\r乙" }),
      second({ ...material, body: "第一行\u2028第二行" }), second({ ...scored, alternative: "文字" }),
      second({ ...scored, required: false }), second({ ...scored, when: condition }), second({ ...scored, correct: "absent" }),
      second({ ...scored, correct: "unsure" }), second({ ...scored, quote: true }), second({ ...scored, type: "multiple", correct: undefined }),
      second({ ...matrix, id: "other", correct: "yes" }), second(scored, { ...scale, options: scored.options }),
      second({ ...note, when: undefined, correct: "east" }), second({ ...scored, id: "visits" }),
      second({ ...note, when: { op: "eq", question: "location", value: "east" } }, scored),
    ]) {
      const draft: SurveyDefinition = { format: "noel-survey/3", title: "图书馆", pages, english: { ...english!, pages: invalid } };
      expect(publishIssue(draft)).toContain("英文版");
      expect(() => serializeSurvey(draft, "json")).toThrow(SurveyFileError);
      expect(() => serializeSurvey(draft, "md")).toThrow(SurveyFileError);
      expect(() => parseSurveyFile(JSON.stringify(draft))).toThrow(SurveyFileError);
    }
  });

  it("keeps page, block and answer budgets independent per language, with material-only pages", () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, title: `段落 ${i}` }));
    const options = [{ id: "a", title: "易读" }, { id: "b", title: "难读" }];
    const pages = Array.from({ length: 12 }, (_, i) => ({ title: `章节 ${i}`, questions: i < 10
      ? [{ id: `chapter${i}`, type: "matrix" as const, required: true, title: "阅读感受", rows, options }]
      : Array.from({ length: 15 }, (_, j) => ({ type: "material" as const, id: `m${i}_${j}`, title: "注解", required: false, body: "文字" })),
    }));
    const full: SurveyDefinition = { format: "noel-survey/3", title: "阅读", pages, english: { title: "Reading", pages } };
    expect(parseSurveyFile(serializeSurvey(full, "md"))).toStrictEqual(full);
    const extra = feedback.pages[0].questions[0];
    const overflow = { ...full, english: structuredClone(full.english!) };
    overflow.english.pages.push({ title: "Added", questions: [extra] });
    expect(issue(JSON.stringify(overflow)).path).toBe("english.pages");
    overflow.english.pages.pop();
    overflow.english.pages[11].questions.push(extra);
    expect(issue(JSON.stringify(overflow)).path).toBe("english.pages[11].questions");
    overflow.english.pages[11].questions.shift();
    expect(issue(JSON.stringify(overflow)).path).toBe("english.pages[11].questions[14]");
  });

  it("keeps legacy versions strict and never imports a research export as a questionnaire", () => {
    const study = parseSurveyFile(libraryStudy);
    const [scored] = study.pages[2].questions;
    const source = JSON.stringify({ format: "noel-survey-analysis/1", definition: study, purpose: "demo", revision: 1, records: [] });
    expect(issue(source).message).toContain("分析包");
    expect(issue(JSON.stringify({ ...study, records: [] })).path).toBe("records");
    for (const version of [1, 2] as const) {
      const format = `noel-survey/${version}` as const;
      for (const definition of [
        { ...feedback, english: study.english }, { ...feedback, pages: [feedback.pages[0], { title: "更多", questions: [scored] }] },
        { ...feedback, pages: [{ ...feedback.pages[0], lockAfter: true as const }] },
        survey({ ...scored, options: scored.options!.slice(0, 2) }), survey({ ...scored, correct: undefined }),
        survey({ type: "short", id: "explain", title: "解释", required: false, quote: true }),
      ]) {
        const bad = { ...definition, format };
        expect(() => serializeSurvey(bad, "md")).toThrow(SurveyFileError);
        expect(() => parseSurveyFile(JSON.stringify(bad))).toThrow(SurveyFileError);
      }
      expect(issue(markdown.replace("survey:1", `survey:${version}`) + "> quote").line).toBe(10);
    }
    expect(issue(routeText.replace("  - unsure:", "  - unsure 96:")).line).toBe(9);
    expect(issue(routeText.replace("| 从公园出发。", "| 从公园出发。\n> alternative\n| 去码头。")).line).toBe(13);
  });
});
