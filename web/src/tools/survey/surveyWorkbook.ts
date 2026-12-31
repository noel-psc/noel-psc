import writeExcelFile, { type Cell, type CellObject, type Row } from "write-excel-file/universal-single-thread";
import { getCellAddress } from "write-excel-file/utility";
import type { SurveyBatch, SurveyCondition, SurveyDefinition, SurveyEdition, SurveyLanguage, SurveyOriginals,
  SurveyQuestion, SurveyRecord } from "./api";
import { fieldOptions } from "./core/fields";
import { conditionText, typeNames } from "./questionLabels";
import { answerText, recordFields, type RecordField } from "./recordFields";
import { recordStatistics } from "./recordStatistics";
import type { EditionSummary } from "./resultSummary";
import { scoredKeys } from "./scoring";
import { hasShuffle } from "./shuffle";
import { purposeNames } from "./studyData";
import { allQuestions, blockLabel, predicates } from "./surveyModel";

const languages = { zh: "中文", en: "英文" };
const clients = { web: "网页", wechat: "微信小程序", unknown: "未记录" };
const permission = { allow: "同意", deny: "不同意", unset: "未选择" };

interface Edition {
  source: SurveyEdition;
  language: SurveyLanguage;
  questions: SurveyQuestion[];
  fields: Map<string, RecordField>;
  objective: boolean;
  quotes: boolean;
  variants?: { A: number; B: number };
  scored: Set<string>;
}

function edition(source: SurveyEdition, language: SurveyLanguage): Edition {
  const questions = allQuestions(source);
  return {
    source, language, questions,
    fields: new Map(recordFields(source).map(field => [field.key, field])),
    objective: questions.some(q => q.correct),
    quotes: questions.some(q => q.quote),
    variants: questions.some(q => q.alternative) ? { A: 0, B: 0 } : undefined,
    scored: scoredKeys(source),
  };
}

type ReadCell = (record: SurveyRecord, version: Edition, originals?: SurveyOriginals) => Cell;
type Column = [title: string, width: number, read?: ReadCell];
type RecordColumn = [title: string, width: number, read: ReadCell];

// String cells keep formula prefixes, URLs and line breaks as literal text.
function text(value: string): CellObject {
  return { type: String, format: "@", value, wrap: true, alignVertical: "top" };
}

function table(sheet: string, columns: Column[], height = 32) {
  const header: Row = columns.map(([title]) => ({
    type: String, value: title, fontWeight: "bold", textColor: "#FFFFFF", backgroundColor: "#235458",
    wrap: true, alignVertical: "center", height,
  }));
  return { sheet, data: [header], columns: columns.map(([, width]) => ({ width })), stickyRowsCount: 1, stickyColumnsCount: 1 };
}

function short(value: string, limit: number) {
  let result = "";
  for (const char of value.replace(/\s+/g, " ").trim()) {
    if (limit-- === 0) return result + "…";
    result += char;
  }
  return result;
}

function own<T>(entries: Record<string, T> | undefined, key: string) {
  return entries && Object.hasOwn(entries, key) ? entries[key] : undefined;
}

const absent = { ...text("本版无此题"), textColor: "#647478" };
const withheld = { ...text("已填写文字（不含原文）"), textColor: "#647478" };

function original(field: RecordField, record: SurveyRecord, originals?: SurveyOriginals): Cell {
  const { key, question, row } = field;
  const answer = record.fields[key];
  if (answer.status !== "answered") return answerText(question, answer, row);
  if (question.type === "short" || question.type === "long") {
    if (!originals) return withheld;
    const value = own(own(originals, record.id), key);
    if (value === undefined) throw new Error("缺少本份答卷的文字原文。");
    return text(value);
  }
  if (question.type === "rating") return Number(answer.value);
  return text(answerText(question, answer, row));
}

// Each condition gets its own column. For very long option lists refer to
// their codes, so even eight rules with 31 choices fit in a single cell.
function condition(when: SurveyCondition | undefined, questions: SurveyQuestion[]) {
  if (!when) return;
  const rules = predicates(when).map(rule => {
    const description = conditionText(rule, questions);
    if (description.length <= 200) return `${rule.question} · ${description}`;
    const value = rule.op === "in" ? rule.value.join("、") : rule.value;
    return `${rule.question} 选 ${value}`;
  });
  if ("rules" in when) rules.unshift(when.op === "any" ? "满足任一条件" : "满足全部条件");
  return text(rules.join("\n"));
}

function scoreRule({ key, question, row }: RecordField, version: Edition) {
  if (question.correct) return "客观题，答对 1 分，答错 0 分";
  if (!version.scored.has(key)) return;
  const levels = row ? question.options!.length : 5;
  const rules = [row?.reverse || question.reverse ? `反向，${levels + 1} 减原分` : "正向"];
  for (const d of version.source.dimensions ?? []) {
    const member = d.items.find(item => item.field === key);
    if (!member) continue;
    const method = d.method === "mean" ? "均分" : "总分";
    rules.push(`${d.title}（${d.id}）${method}，权重 ${member.weight ?? 1}，至少 ${d.minimum ?? d.items.length}/${d.items.length} 项有效`);
  }
  return text(rules.join("\n"));
}

function dictionary(versions: Edition[], addresses: Map<string, string>) {
  const sheet = table("变量说明", [
    ["语言", 12], ["主表列", 12], ["题号", 16], ["字段", 25], ["题型", 15], ["题干", 42], ["行名", 32], ["页码", 10], ["必答", 10],
    ["选项编码", 20], ["选项内容", 32], ["原分", 10], ["分析码", 13], ["选项说明", 20], ["缺失码", 22],
    ["题目条件", 38], ["行条件", 38], ["选项条件", 38], ["计分规则", 38], ["匿名摘引", 22],
  ]);
  const missing = text("98 未触发\n99 展示后留空");
  for (const version of versions) {
    const { language, questions, fields } = version;
    for (const field of fields.values()) {
      const { key, question: q, row, page } = field;
      const label = blockLabel(questions, questions.indexOf(q));
      const common: Row = [languages[language], addresses.get(key), text(label), text(key), typeNames[q.type], text(q.title),
        row && text(row.title), page, (row?.required ?? q.required) ? "是" : "否"];
      const questionRule = condition(q.when, questions);
      const rowRule = condition(row?.when, questions);
      const scoring = scoreRule(field, version);
      const quote = q.quote ? "仅限本人同意时" : undefined;
      const options = fieldOptions(q, row);
      if (!options.length) {
        const rating = q.type === "rating";
        sheet.data.push([...common, rating ? "1–5" : undefined, rating ? "1 至 5 分" : "文字", rating ? "1–5" : undefined,
          undefined, undefined, missing, questionRule, rowRule, undefined, scoring, quote]);
      }
      for (const [i, option] of options.entries()) {
        const special = row?.special?.id === option.id;
        const detail = special ? "本行特有，不计分" : option.exclusive ? "互斥" : q.maxSelections ? `最多选 ${q.maxSelections} 项` : undefined;
        sheet.data.push([...common, text(option.id), text(option.title), q.type === "scale" && !special ? i + 1 : undefined,
          option.code, detail, missing, questionRule, rowRule, condition(option.when, questions), scoring, quote]);
      }
    }
  }
  return sheet;
}

function ratio(count: number, base: number): Cell {
  return base ? { type: Number, value: count / base, format: "0.0%" } : undefined;
}

function decimal(value?: number): Cell {
  return value === undefined ? undefined : { type: Number, value, format: "0.00" };
}

function optionStatistics(summaries: EditionSummary[]) {
  const columns: Column[] = [
    ["语言", 10], ["题号", 15], ["题文", 34], ["行", 22], ["统计项", 19], ["选项", 26], ["人数", 10], ["分母", 10], ["比例", 12],
    ["字段", 24], ["选项编码", 18], ["留空", 10], ["未触发", 10],
  ];
  if (summaries.some(s => s.groups.some(g => g.question.type === "rating" || g.question.type === "scale"))) {
    columns.push(["原分", 10], ["有效评分", 13], ["均值", 12], ["中位数", 12], ["样本标准差", 16]);
  }
  const sheet = table("选项统计", columns);
  sheet.stickyColumnsCount = 2;
  const answeredLabel: Cell = { type: String, value: "已答 / 适用", fontWeight: "bold", textColor: "#235458" };
  const specialLabel = text("特殊选项（不计分）");
  for (const { language, groups } of summaries) for (const { label, question, fields } of groups) {
    const number = text(label);
    const title = text(question.title);
    for (const { id, row, eligible, answered, blank, skipped, base, stats, options, special } of fields) {
      const common: Row = [languages[language], number, title, row && text(row.title)];
      const key = text(id);
      const status: Row = [...common, answeredLabel, undefined, answered, eligible || undefined, ratio(answered, eligible),
        key, undefined, blank, skipped];
      if (stats) status.push(undefined, base, decimal(stats.mean), decimal(stats.median), decimal(stats.deviation));
      sheet.data.push(status);
      for (const option of options) {
        const choice: Row = [...common, "选项", text(option.title), option.count, base || undefined, ratio(option.count, base),
          key, text(option.id)];
        if (option.score !== undefined) choice.push(undefined, undefined, option.score);
        sheet.data.push(choice);
      }
      if (special) sheet.data.push([...common, specialLabel, text(special.title), special.count, undefined, undefined, key, text(special.id)]);
    }
  }
  return sheet;
}

function batchRows(batch: SurveyBatch, definition: SurveyDefinition, count: number, asOf: string, exportedAt: string): Row[] {
  const rows: Row[] = [["问卷", text(definition.title)]];
  if (definition.english) rows.push(["英文版", text(definition.english.title)]);
  rows.push(
    ["答卷份数", { type: Number, value: count, align: "left", fontWeight: "bold", textColor: "#235458" }],
    ["用途", batch.purpose ? purposeNames[batch.purpose] : "单页问卷"], ["批次尾号", text(batch.id.slice(-5))],
    ["修订号", { type: Number, value: batch.revision, align: "left" }], ["数据截止时间", asOf], ["导出时间", exportedAt],
  );
  return rows;
}

function details(batch: SurveyBatch, definition: SurveyDefinition, metadata: Row[], internal: boolean) {
  const sheet = table("发放信息", [["项目", 23], ["内容", 86]]);
  sheet.data.push(
    ...metadata, ["问卷格式", definition.format], ["发布时间", batch.createdAt], ["站内保留至", batch.expiresAt],
    ["范围", "本批次全部语言的已交答卷，按交回时间从新到旧排列，未排除样本。"],
    ["告知范围", batch.individual ? "参与前已告知可逐份查阅和内部存档。" : "本批次仅导出结构化答卷，不能随卷导出原文。"],
    ["文字原文", text(internal ? "含开放题原文，仅供本次用途内部存档。请限制文件访问并按约定清理。" : "不含原文，已填写的文字仅标明作答状态。")],
    ["匿名摘引", text("内部使用不等于允许公开摘引。仅可匿名摘引本人明确同意且列入许可范围的题目。")],
    ["变量对照", text("按语言和主表列查阅变量说明。同一字段共用一列，选项按各版原文显示。本版无此题表示该语言版本没有此字段。")],
    ["缺失与特殊值", text("96 记不清或不确定，97 无法判断，98 未触发，99 展示后留空。分析码不作为分值。")],
    ["选项统计", text("作答率按适用人数计算。多选按作答人数计算，比例之和可能超过 100%。评分按原分统计，特殊选项只计人数。")],
  );
  return sheet;
}

function addOrder(columns: RecordColumn[], versions: Edition[]) {
  let pages = 0;
  const options = new Map<string, RecordField>();
  for (const { source, fields } of versions) {
    if (!hasShuffle(source)) continue;
    pages = Math.max(pages, source.pages.length);
    for (const field of fields.values()) if (field.question.shuffleOptions) options.set(field.key, field);
  }
  for (let i = 0; i < pages; i++) {
    columns.push([`第 ${i + 1} 页\n最终题序`, 38, record => {
      const page = record.order?.pages[i];
      return page && text(page.length ? page.join(" → ") : "本页未显示题目");
    }]);
  }
  for (const [id, field] of options) {
    columns.push([`${field.label} · 选项顺序\n${id}`, 38, record => {
      const shown = own(record.order?.options, id);
      return shown && text(shown.join(" → "));
    }]);
  }
}

function scoreColumns(versions: Edition[], fields: Map<string, RecordField>, addresses: Map<string, string>) {
  const columns: RecordColumn[] = [];
  if (versions.some(v => v.objective)) {
    columns.push(["客观题总分", 17, (record, version) => version.objective ? record.score : undefined]);
  }
  for (const [key, field] of fields) {
    const name = `${short(field.label, 18)} · 主表 ${addresses.get(key)} 列`;
    if (versions.some(v => v.fields.get(key)?.question.correct)) {
      columns.push([`客观题得分\n${name}`, 26, record => own(record.scores, key)]);
    }
    if (versions.some(v => v.scored.has(key))) {
      columns.push([`原分\n${name}`, 26, record => own(record.fields, key)?.rawScore],
        [`题项分\n${name}`, 26, record => own(record.fields, key)?.itemScore]);
    }
  }
  const dimensions = new Map<string, string>();
  for (const version of versions) for (const d of version.source.dimensions ?? []) {
    if (!dimensions.has(d.id)) dimensions.set(d.id, d.title);
  }
  for (const [key, title] of dimensions) {
    const name = `${short(title, 15)}\n${key}`;
    const facts = { valid: "有效项数", weight: "有效权重和", weightedSum: "加权和", score: "维度分" } as const;
    for (const fact of ["valid", "weight", "weightedSum", "score"] as const) {
      columns.push([`${facts[fact]} · ${name}`, 32, record => own(record.dimensions, key)?.[fact]]);
    }
  }
  return columns;
}

export function surveyWorkbook(batch: SurveyBatch, definition: SurveyDefinition, options: { asOf: string; exportedAt?: string; internal: boolean }) {
  const internal = options.internal && batch.individual === true;
  const statistics = recordStatistics(definition, options.asOf);
  const clientCounts = new Map<string, number>();
  const zh = edition(definition, "zh");
  const en = definition.english && edition(definition.english, "en");
  const versions = en ? [zh, en] : [zh];
  const identity: RecordColumn[] = [["答卷编号", 30, record => record.id], ["语言", 12, record => languages[record.language]]];
  const columns: RecordColumn[] = [...identity, ["填写端", 16, record => clients[record.client]]];
  if (definition.format === "noel-survey/3") columns.push(["作答时长（毫秒）", 21, record => record.durationMs]);
  if (versions.some(v => v.variants)) {
    columns.push(["材料组", 12, record => record.variant], ["开始至分配（毫秒）", 22, record => record.assignedMs],
      ["开始至呈现（毫秒）", 22, record => record.shownMs]);
  }
  if (versions.some(v => v.quotes)) {
    columns.push(["匿名摘引许可", 18, (record, version) => version.quotes ? permission[record.quote] : "本版未征询"]);
  }

  // Join by stable field ID, never by printed question number or translated title.
  const fields = new Map(zh.fields);
  if (en) for (const [key, field] of en.fields) if (!fields.has(key)) fields.set(key, field);
  const addresses = new Map<string, string>();
  for (const [key, { question, label, row }] of fields) {
    const address = getCellAddress(0, columns.length).slice(0, -1);
    addresses.set(key, address);
    const title = row ? `${short(question.title, 14)}\n${short(row.title, 16)}` : short(question.title, 28);
    const name = `${short(label, 24)}\n${title}\n${key.length <= 30 ? key : `${key.slice(0, 18)}…（${address} 列）`}`;
    const width = internal && versions.some(v => {
      const type = v.fields.get(key)?.question.type;
      return type === "short" || type === "long";
    }) ? 52 : 36;
    columns.push([name, width, (record, version, originals) => {
      const field = version.fields.get(key);
      return field ? original(field, record, originals) : absent;
    }]);
  }
  addOrder(columns, versions);
  const scores = scoreColumns(versions, fields, addresses);
  if (scores.length) scores.unshift(...identity);
  const raw = table("原始答卷", columns, 84);
  const scored = scores.length ? table("计分结果", scores, 72) : undefined;
  return {
    append(records: SurveyRecord[], originals?: SurveyOriginals) {
      const permitted = internal ? originals ?? {} : undefined;
      for (const record of records) {
        const version = record.language === "en" ? en! : zh;
        const client = clients[record.client];
        clientCounts.set(client, (clientCounts.get(client) ?? 0) + 1);
        if (version.variants && record.variant) version.variants[record.variant]++;
        raw.data.push(columns.map(([, , read]) => read(record, version, permitted)));
        if (scored) scored.data.push(scores.map(([, , read]) => read(record, version)));
      }
      statistics.append(records);
    },
    finish(onSummaries?: (summaries: EditionSummary[]) => void): Promise<Blob> {
      const summaries = statistics.finish();
      onSummaries?.(summaries);
      const metadata = batchRows(batch, definition, raw.data.length - 1, options.asOf, options.exportedAt ?? new Date().toISOString());
      const overview = table("调查概览", [["项目", 22], ["内容", 72]]);
      overview.data.push(...metadata, ["语言分布", summaries.map(s => `${languages[s.language]} ${s.total} 份`).join(" · ")]);
      if (clientCounts.size) overview.data.push(["填写端", Array.from(clientCounts, ([name, n]) => `${name} ${n} 份`).join(" · ")]);
      for (const { language, variants } of versions) {
        if (variants) overview.data.push([`${languages[language]}材料组`, `A 组 ${variants.A} 份 · B 组 ${variants.B} 份`]);
      }
      overview.data.push(
        ["数据范围", text("本批次所有语言在首次读取时已交回的答卷，未剔除样本。")],
        ["隐私", text(internal ? "含开放题原文，仅供内部存档。请限制文件访问。" : "不含开放题原文。对外提供前请核对题文、样本和授权范围。")],
      );
      const info = details(batch, definition, metadata, internal);
      const sheets = [overview, raw, optionStatistics(summaries), dictionary(versions, addresses), info];
      if (versions.some(v => hasShuffle(v.source))) {
        info.data.push(["最终顺序", text("题序按题目和材料标识记录。选项顺序按编码记录，仅含交卷时仍可见的内容。未换序的版本不记录顺序。")]);
      }
      if (scored) {
        info.data.push(["计分结果", text("客观题总分只合计客观题。维度按题项分和权重计算，有效项数不足时分数留空，缺分不补零。")]);
        sheets.push(scored);
      }
      return writeExcelFile(sheets.map(sheet => ({
        ...sheet, autoFilter: { from: { row: 1, column: 1 }, to: { row: sheet.data.length, column: sheet.columns.length } },
      })), { fontFamily: "Microsoft YaHei", fontSize: 10 }).toBlob();
    },
  };
}
