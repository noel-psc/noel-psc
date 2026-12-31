import { inflateRawSync } from "node:zlib";
import { expect, it } from "vitest";
import type { SurveyBatch, SurveyDefinition, SurveyQuestion, SurveyRecord } from "./api";
import { surveyWorkbook } from "./surveyWorkbook";

type Values = Record<string, string | number>;
interface Worksheet { headers: string[]; rows: Values[]; xml: string }

// Read the shared strings and numeric cells of the exported XLSX, including
// sparse rows. Assertions below use the same sheet names and labels as readers.
async function openWorkbook(result: Promise<Blob>) {
  const bytes = Buffer.from(await (await result).arrayBuffer());
  const files = new Map<string, string>();
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50;) {
    const nameEnd = at + 30 + bytes.readUInt16LE(at + 26);
    const name = bytes.toString("utf8", at + 30, nameEnd);
    const start = nameEnd + bytes.readUInt16LE(at + 28);
    const body = bytes.subarray(start, start + bytes.readUInt32LE(at + 18));
    files.set(name, (bytes.readUInt16LE(at + 8) === 0 ? body : inflateRawSync(body)).toString("utf8"));
    at = start + body.length;
  }
  const strings = Array.from(files.get("xl/sharedStrings.xml")!.matchAll(/<t\b[^>]*>(.*?)<\/t>/gs), ([, value]) =>
    value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&"));
  const sheets: Record<string, Worksheet> = {};
  const names = files.get("xl/workbook.xml")!.matchAll(/<sheet\b[^>]*name="([^"]+)"/g);
  for (const [, name] of names) {
    const xml = files.get(`xl/worksheets/sheet${Object.keys(sheets).length + 1}.xml`)!;
    const headers = new Map<string, string>();
    const rows: Values[] = [];
    for (const [, cells] of xml.matchAll(/<row\b[^>]*>(.*?)<\/row>/gs)) {
      const header = !headers.size;
      const row: Values = {};
      for (const [, column, attributes, value] of cells.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"([^>]*)><v>(.*?)<\/v>/gs)) {
        if (header) headers.set(column, strings[Number(value)]);
        else row[headers.get(column)!] = attributes.includes('t="s"') ? strings[Number(value)] : Number(value);
      }
      if (!header) rows.push(row);
    }
    sheets[name] = { headers: [...headers.values()], rows, xml };
  }
  return { sheets, contents: [...files.values()].join("\n") };
}

function column(sheet: Worksheet, part: string) {
  const matches = sheet.headers.filter(name => name.includes(part));
  expect(matches).toHaveLength(1);
  return matches[0];
}

const batch: SurveyBatch = {
  id: "private-invitation-53901", englishId: "english-invitation", revision: 8, title: "旅途", purpose: "pilot", individual: true,
  notice: "contact@example.org", englishNotice: "Private contact", createdAt: "2026-04-02T10:05:30Z",
  expiresAt: "2026-07-02T10:05:30Z", closed: false, total: 93,
};
const options = { asOf: "2026-04-05T02:10:15.957438Z", exportedAt: "2026-04-05T02:10:21.382Z", internal: false };
const bilingual: SurveyDefinition = {
  format: "noel-survey/3", title: "旅途", pages: [{ title: "出发", questions: [
    { id: "route", label: "Q1", title: "交通工具", type: "multiple", required: true, options: [
      { id: "train", title: "火车" }, { id: "walk", title: "步行" }, { id: "none", title: "都没有", exclusive: true },
    ] },
    { id: "trip", label: "Q1", title: "上次出发", type: "single", required: false, options: [
      { id: "today", title: "今天", when: { op: "in", question: "route", value: ["walk"] } },
      { id: "unknown", title: "记不清", code: 96 },
    ] },
    { id: "places", label: "Q2", title: "到访地点", type: "matrix_multiple", required: false,
      options: [{ id: "park", title: "公园" }, { id: "river", title: "河边" }], rows: [
        { id: "last", title: "上周" }, { id: "next", title: "下周", when: { question: "trip", op: "eq", value: "today" } },
      ] },
    { id: "memo", label: "Q3", title: "游记", type: "long", required: false, quote: true },
    { id: "extra", label: "Q4", title: "补充", type: "short", required: false },
  ] }],
  english: { title: "Trip", pages: [{ title: "Start", questions: [
    { id: "map", label: "Q1", title: "Which map?", type: "short", required: false },
    { id: "trip", label: "Q2", title: "When?", type: "single", required: false,
      options: [{ id: "today", title: "Today" }, { id: "unknown", title: "I cannot remember", code: 96 }] },
  ] }] },
};
const zh: SurveyRecord = {
  id: "000016", language: "zh", client: "wechat", quote: "allow", scores: {}, score: 0, durationMs: 1234,
  fields: {
    route: { status: "answered", value: ["walk", "train"] }, trip: { status: "answered", value: "unknown", code: 96 },
    "places.last": { status: "answered", value: ["park", "river"] }, "places.next": { status: "skipped", code: 98 },
    memo: { status: "answered", value: "misjoined prose" }, extra: { status: "blank", code: 99 },
  },
};
const en: SurveyRecord = {
  id: "000015", language: "en", client: "web", quote: "unset", scores: {}, score: 0, durationMs: 0,
  fields: { map: { status: "blank", code: 99 }, trip: { status: "answered", value: "unknown", code: 96 } },
};

it("keeps repeated numbers, matrix rows, edition-specific wording and collection scope intact across pages", async () => {
  const file = surveyWorkbook(batch, bilingual, options);
  file.append([zh], { [zh.id]: { memo: "unsolicited original" } });
  file.append([en]);
  const { sheets, contents } = await openWorkbook(file.finish());
  const overview = Object.fromEntries(sheets.调查概览.rows.map(row => [row.项目, row.内容]));
  expect(overview).toMatchObject({ 问卷: "旅途", 英文版: "Trip", 批次尾号: "53901", 用途: "预调查", 修订号: 8,
    答卷份数: 2, 数据截止时间: options.asOf, 导出时间: options.exportedAt, 隐私: expect.stringContaining("不含开放题原文") });
  expect(overview.语言分布).toContain("中文 1 份");
  expect(overview.语言分布).toContain("英文 1 份");
  expect(overview.填写端).toContain("网页 1 份");
  expect(overview.填写端).toContain("微信小程序 1 份");
  expect(sheets.计分结果).toBeUndefined();
  const raw = sheets.原始答卷;
  expect(raw.headers[0]).toBe("答卷编号");
  expect(raw.xml).toContain('state="frozen"');
  expect(raw.xml).toMatch(/<autoFilter ref="A1:[A-Z]+3"/);
  expect(raw.rows.map(row => row.答卷编号)).toEqual([zh.id, en.id]);
  const [first, second] = raw.rows;
  expect(first[column(raw, "交通工具")]).toBe("火车、步行");
  expect(first[column(raw, "上次出发")]).toBe("记不清");
  expect(first[column(raw, "上周")]).toBe("公园、河边");
  expect(first[column(raw, "下周")]).toBe("未触发");
  expect(first[column(raw, "游记")]).toContain("不含原文");
  expect(first[column(raw, "补充")]).toBe("留空");
  expect(first[column(raw, "Which map?")]).toBe("本版无此题");
  expect(second[column(raw, "Which map?")]).toBe("留空");
  expect(second[column(raw, "上次出发")]).toBe("I cannot remember");
  expect(second[column(raw, "交通工具")]).toBe("本版无此题");
  expect(raw.headers.join(" ")).not.toMatch(/材料组|客观题|题项分/);
  const stats = sheets.选项统计.rows;
  expect(stats).toContainEqual(expect.objectContaining({ 语言: "中文", 题号: "Q1", 题文: "交通工具", 选项: "步行", 人数: 1, 分母: 1, 比例: 1 }));
  expect(stats).toContainEqual(expect.objectContaining({ 语言: "英文", 题号: "Q2", 字段: "trip", 选项: "I cannot remember", 人数: 1, 分母: 1 }));
  expect(stats).toContainEqual(expect.objectContaining({ 题文: "到访地点", 行: "下周", 未触发: 1, 留空: 0 }));
  expect(stats).toContainEqual(expect.objectContaining({ 字段: "extra", 人数: 0, 分母: 1, 比例: 0, 留空: 1, 未触发: 0 }));
  const skipped = stats.find(row => row.字段 === "places.next" && row.选项 === "公园")!;
  expect(skipped.人数).toBe(0);
  expect(skipped.分母).toBeUndefined();
  expect(skipped.比例).toBeUndefined();
  const variables = sheets.变量说明.rows;
  expect(variables).toContainEqual(expect.objectContaining({ 语言: "英文", 题号: "Q2", 字段: "trip", 选项编码: "unknown", 选项内容: "I cannot remember", 分析码: 96 }));
  expect(variables).toContainEqual(expect.objectContaining({ 语言: "中文", 题号: "Q1", 字段: "trip", 选项编码: "today", 选项条件: expect.stringContaining("步行") }));
  expect(variables).toContainEqual(expect.objectContaining({ 字段: "places.next", 行名: "下周", 行条件: expect.stringContaining("今天"), 缺失码: expect.stringContaining("98") }));
  const info = Object.fromEntries(sheets.发放信息.rows.map(row => [row.项目, row.内容]));
  expect(info).toMatchObject({ 批次尾号: "53901", 答卷份数: 2, 用途: "预调查", 修订号: 8, 数据截止时间: options.asOf, 站内保留至: batch.expiresAt });
  expect(contents).not.toMatch(/private-invitation|english-invitation|contact@example|Private contact|misjoined prose|unsolicited original/);
});

it("writes only explicitly requested originals as literal text, independently of public quotation consent", async () => {
  const file = surveyWorkbook(batch, bilingual, { ...options, internal: true });
  const memo = '=HYPERLINK("https://example.org", "<a> & b")\n第二行';
  const extra = "+001";
  const record: SurveyRecord = { ...zh, quote: "deny", fields: { ...zh.fields, extra: { status: "answered" } } };
  file.append([record], { [record.id]: { memo, extra, route: "wrong field" }, unrelated: { memo: "other person" } });
  const { sheets, contents } = await openWorkbook(file.finish());
  const raw = sheets.原始答卷;
  expect(raw.rows[0][column(raw, "游记")]).toBe(memo);
  expect(raw.rows[0][column(raw, "补充")]).toBe(extra);
  expect(raw.rows[0].匿名摘引许可).toBe("不同意");
  expect(sheets.调查概览.rows).toContainEqual({ 项目: "隐私", 内容: expect.stringContaining("仅供内部存档") });
  expect(contents).not.toMatch(/<f\b|<hyperlink\b|TargetMode="External"|wrong field|other person|misjoined prose/);
  const legacy = surveyWorkbook({ ...batch, individual: undefined }, bilingual, { ...options, internal: true });
  legacy.append([zh], { [zh.id]: { memo } });
  expect((await openWorkbook(legacy.finish())).contents).not.toMatch(/HYPERLINK|misjoined prose/);
});

it("keeps raw scores, zero, missing scores and final shuffled paths separate across languages", async () => {
  const definition: SurveyDefinition = {
    format: "noel-survey/3", title: "旅途", english: bilingual.english,
    pages: [{ title: "出发", questions: [
      { id: "test", type: "single", title: "终点", required: true, correct: "west", shuffleOptions: ["east", "west"],
        options: [{ id: "east", title: "东" }, { id: "west", title: "西" }] },
      { id: "tired", type: "rating", title: "疲倦", required: false, reverse: true },
      { id: "ease", type: "scale", title: "便捷", required: false, rows: [
        { id: "seat", title: "座位", special: { id: "unknown", title: "无法判断", code: 97 } },
      ], options: Array.from({ length: 5 }, (_, i) => ({ id: `v${i}`, title: `档位 ${i + 1}` })) },
    ] }, { title: "追问", questions: [{ id: "reason", type: "short", title: "原因", required: false, when: { op: "lte", question: "tired", value: 1 } }] }],
    dimensions: [{ id: "constructor", title: "体验", method: "mean", items: [{ field: "tired", weight: 2 }, { field: "ease.seat" }] }],
  };
  const record: SurveyRecord = { ...zh, quote: "unset", score: 0, scores: { test: 0 }, fields: {
    test: { status: "answered", value: "east" }, tired: { status: "answered", value: "2", rawScore: 2, itemScore: 4 },
    "ease.seat": { status: "answered", value: "unknown", code: 97 }, reason: { status: "skipped", code: 98 },
  }, dimensions: { constructor: { valid: 1, weight: 2, weightedSum: 8 } },
  order: { pages: [["test", "tired", "ease"], []], options: { test: ["west", "east"] } } };
  const file = surveyWorkbook(batch, definition, options);
  file.append([record, { ...record, id: "next", fields: { ...record.fields, "ease.seat": { status: "answered", value: "v4", rawScore: 5, itemScore: 5 } },
    dimensions: { constructor: { valid: 2, weight: 3, weightedSum: 13, score: 13 / 3 } } }, en]);
  const { sheets } = await openWorkbook(file.finish());
  const raw = sheets.原始答卷;
  expect(raw.rows[0][column(raw, "疲倦")]).toBe(2);
  expect(raw.rows[0][column(raw, "座位")]).toBe("无法判断（不计分）");
  expect(raw.rows[0][column(raw, "第 2 页")]).toBe("本页未显示题目");
  expect(raw.rows[2][column(raw, "第 2 页")]).toBeUndefined();
  expect(raw.rows[0][column(raw, "选项顺序")]).toBe("west → east");
  expect(raw.rows[0][column(raw, "第 1 页")]).toBe("test → tired → ease");
  expect(raw.headers).not.toContain("匿名摘引许可");
  const stats = sheets.选项统计.rows;
  expect(stats).toContainEqual(expect.objectContaining({ 字段: "tired", 均值: 2, 中位数: 2, 样本标准差: 0 }));
  const special = stats.find(row => row.选项 === "无法判断")!;
  expect(special.人数).toBe(1);
  expect(special.原分).toBeUndefined();
  expect(special.比例).toBeUndefined();
  expect(stats).toContainEqual(expect.objectContaining({ 行: "座位", 选项: "档位 5", 原分: 5, 人数: 1, 分母: 1, 比例: 1 }));
  const scale = stats.find(row => row.行 === "座位" && row.有效评分 === 1)!;
  expect(scale).toMatchObject({ 人数: 2, 均值: 5, 中位数: 5 });
  expect(scale.样本标准差).toBeUndefined();
  const scores = sheets.计分结果;
  expect(scores.rows[0].客观题总分).toBe(0);
  expect(scores.rows[0][column(scores, "客观题得分")]).toBe(0);
  expect(scores.rows[0][column(scores, "题项分\n第 2 题")]).toBe(4);
  expect(scores.rows[0][column(scores, "题项分\n第 3 题")]).toBeUndefined();
  expect(scores.rows[0][column(scores, "有效权重和")]).toBe(2);
  expect(scores.rows[0][column(scores, "加权和")]).toBe(8);
  expect(scores.rows[0][column(scores, "维度分")]).toBeUndefined();
  expect(scores.rows[1][column(scores, "维度分")]).toBe(13 / 3);
  expect(scores.rows[2].客观题总分).toBeUndefined();
  expect(scores.rows[2][column(scores, "有效权重和")]).toBeUndefined();
});

it("reports returned groups and numeric rating statistics across pages without exporting the material", async () => {
  const definition: SurveyDefinition = { format: "noel-survey/3", title: "阅读", pages: [
    { title: "准备", questions: [{ id: "ready", type: "rating", title: "准备程度", required: true }] },
    { title: "材料", questions: [
      { id: "story", type: "material", title: "片段", required: false, body: "故事开头", alternative: "另一段故事" },
      { id: "clear", type: "rating", title: "理解程度", required: true },
    ] },
  ] };
  const file = surveyWorkbook(batch, definition, options);
  for (const [variant, value] of [["A", "1"], ["B", "4"]] as const) {
    file.append([{ ...zh, id: `record-${variant}`, client: "unknown", quote: "unset", variant, fields: {
      ready: { status: "answered", value: "5" }, clear: { status: "answered", value },
    } }]);
  }
  const { sheets, contents } = await openWorkbook(file.finish());
  const overview = Object.fromEntries(sheets.调查概览.rows.map(row => [row.项目, row.内容]));
  expect(overview.中文材料组).toContain("A 组 1 份");
  expect(overview.中文材料组).toContain("B 组 1 份");
  expect(overview.填写端).toContain("未记录 2 份");
  expect(sheets.选项统计.rows).toContainEqual(expect.objectContaining({ 字段: "clear", 选项: "4 分", 人数: 1, 分母: 2, 比例: 0.5 }));
  expect(sheets.选项统计.rows).toContainEqual(expect.objectContaining({ 字段: "clear", 均值: 2.5, 中位数: 2.5, 样本标准差: Math.sqrt(4.5) }));
  expect(contents).not.toMatch(/故事开头|另一段故事/);
});

it("exports empty batches with complete, bounded descriptions even for long grouped conditions", async () => {
  const choices = Array.from({ length: 30 }, (_, i) => ({ id: `opt${i}`, title: "长".repeat(230) + i }));
  const sources: SurveyQuestion[] = Array.from({ length: 8 }, (_, i) => ({
    id: `question${i}`, title: "题".repeat(600), type: "multiple", required: false, options: choices,
  }));
  const follow: SurveyQuestion = { id: "follow", title: "追问", type: "short", required: false, when: {
    op: "any", rules: sources.map(q => ({ question: q.id, op: "in", value: choices.map(o => o.id) })),
  } };
  const file = surveyWorkbook({ ...batch, purpose: undefined }, { format: "noel-survey/2", title: "反馈", pages: [
    { title: "", questions: [...sources, follow] },
  ] }, options);
  const { sheets } = await openWorkbook(file.finish());
  expect(sheets.原始答卷.rows).toEqual([]);
  expect(sheets.原始答卷.headers.join(" ")).not.toMatch(/时长|材料|摘引|题{40}/);
  expect(sheets.发放信息.rows).toContainEqual({ 项目: "答卷份数", 内容: 0 });
  const rule = sheets.变量说明.rows.find(row => row.字段 === "follow")!.题目条件;
  expect(rule).toContain("满足任一条件");
  expect(rule).toContain("question7");
  expect(rule).toContain("opt29");
});
