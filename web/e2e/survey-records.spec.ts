import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import type { SurveyAnalysis, SurveyDefinition, SurveySubmission } from "../src/tools/survey/api";
import { expectPageToFit } from "./layout";
import { button, consent, downloadText, unlock } from "./surveyFlow";

const feedback: SurveyDefinition = {
  format: "noel-survey/2", title: "小剧场回访", pages: [{ title: "散场后", questions: [
    { id: "sound", type: "rating", title: "听得清吗？", required: true },
    { id: "why", type: "short", title: "哪一段没听清？", required: false, when: { question: "sound", op: "lte", value: 2 } },
    { id: "shows", type: "multiple", title: "想看哪些节目？", required: true, options: [
      { id: "comedy", title: "即兴剧" }, { id: "solo", title: "独角戏" }, { id: "none", title: "都不想看", exclusive: true },
    ] },
    { id: "visit", type: "matrix", title: "到过哪些场地？", required: false, options: [
      { id: "yes", title: "去过" }, { id: "no", title: "没去过" },
    ], rows: [{ id: "east", title: "东厅" }, { id: "west", title: "西厅", special: { id: "unknown", title: "记不清" } }] },
    { id: "constructor", type: "long", title: "还有什么建议？", required: false },
  ] }],
};

async function publish(page: Page, definition = feedback) {
  await unlock(page);
  await page.goto("/tools/survey");
  await button(page, "导入问卷").click();
  await page.getByLabel("文稿内容").fill(JSON.stringify(definition));
  await button(page, "预览导入").click();
  await button(page, "导入为新问卷").click();
  await button(page, "发放管理").click();
  if (definition.format === "noel-survey/3") await page.getByLabel("批次用途").selectOption("demo");
  await page.getByLabel("用途与联系方式").fill("用于改进演出，联系场务。仅供虚构演练。");
  await expect(page.getByText(/参与前将告知填写者/)).toBeVisible();
  await button(page, "确认发布").click();
  return page.getByLabel("填写链接", { exact: true }).inputValue();
}

async function answer(browser: Browser, link: string, first: boolean) {
  const t = await browser.newPage({ viewport: { width: 390, height: 820 } });
  try {
    await t.goto(link);
    await expect(t.getByText(/逐份查看和导出回答/)).toBeVisible();
    await expect(consent(t)).not.toBeChecked();
    await consent(t).check();
    await t.getByRole("radio", { name: "2 分", exact: true }).check();
    await t.getByRole("textbox", { name: "哪一段没听清？" }).fill(first ? "要被撤销的追问" : "第二幕靠窗一侧");
    if (first) {
      await t.getByRole("radio", { name: "5 分", exact: true }).check();
      await t.getByRole("checkbox", { name: /都不想看/ }).check();
    } else {
      await t.getByRole("checkbox", { name: "独角戏" }).check();
      await t.getByRole("checkbox", { name: "即兴剧" }).check();
      await t.locator('[data-row="east"] input[value="yes"]').check();
      await t.getByRole("radio", { name: "记不清" }).check();
    }
    await t.getByRole("textbox", { name: "还有什么建议？" }).fill(first ? "开场早一点" : "=1+1\n请保留第二行");
    await t.reload();
    await expect(consent(t)).toBeChecked();
    await button(t, "提交问卷").click();
    await expect(t.getByRole("heading", { name: "提交成功" })).toBeVisible();
  } finally { await t.close(); }
}

async function workbook(page: Page, internal: boolean) {
  const done = page.waitForEvent("download");
  await button(page, internal ? "下载内部存档" : "下载文件").click();
  const file = await done;
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
  const xml = execFileSync("unzip", ["-p", await file.path(), "*.xml"], { encoding: "utf8" });
  expect(xml).toContain("原始答卷");
  expect(xml).toContain("变量说明");
  expect(xml).toContain("发放信息");
  expect(xml).not.toMatch(/<f[ >]|<hyperlink|要被撤销的追问|sessionId|submissionId|receipt/);
  return xml;
}

test("ordinary records read only the requested prose, clear it on navigation and download private text only on demand", async ({ page, browser, context }) => {
  test.setTimeout(45_000);
  const link = await publish(page);
  await answer(browser, link, true);
  await answer(browser, link, false);
  const requests: number[] = [];
  context.on("request", req => { if (req.url().endsWith("/originals")) requests.push(req.postDataJSON().records.length); });
  await button(page, "回收数据").click();
  await expect(page.getByText("已回收 2 份", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 685 });
  await button(page, "查看答卷").click();
  const dialog = page.getByRole("dialog", { name: "查看答卷" });
  const raw = dialog.getByRole("region", { name: "原始回答" });
  await expect(raw).toContainText("即兴剧、独角戏");
  await expect(raw).toContainText("东厅");
  await expect(raw).toContainText("记不清");
  await expect(raw).toContainText("已填写文字");
  await expect(raw).not.toContainText("第二幕靠窗一侧");
  await expect(button(page, "计分明细")).toHaveCount(0);
  expect(requests).toEqual([]);
  await button(page, "查看本份原话").click();
  await expect(raw).toContainText("第二幕靠窗一侧");
  await expect(raw).toContainText("请保留第二行");
  await expect(raw).toContainText("不可摘引");
  expect(requests).toEqual([1]);
  await button(page, "下一份").click();
  await expect(raw).not.toContainText("请保留第二行");
  await expect(raw).toContainText("都不想看");
  await expect(raw).toContainText("未触发");
  await expect(raw).toContainText("留空");
  await button(page, "查看本份原话").click();
  await expect(raw).toContainText("开场早一点");
  await expect(raw).not.toContainText("要被撤销的追问");
  await button(page, "收起原话").click();
  await expect(raw).not.toContainText("开场早一点");
  await expectPageToFit(page);
  await page.keyboard.press("Escape");
  await expect(button(page, "导出数据")).toHaveCount(1);
  await button(page, "导出数据").click();
  await expect(page.getByRole("radio", { name: "分析包 ZIP" })).toBeChecked();
  await expect(page.getByLabel("包含开放题原文")).toHaveCount(0);
  await page.getByRole("radio", { name: "答卷 Excel" }).check();
  const include = page.getByLabel("包含开放题原文");
  await expect(include).not.toBeChecked();
  const clean = await workbook(page, false);
  expect(clean).toMatch(/即兴剧、独角戏/);
  expect(clean).not.toMatch(/开场早一点|请保留第二行|第二幕靠窗一侧|计分结果/);
  expect(requests).toEqual([1, 1]);
  await button(page, "导出数据").click();
  await page.getByRole("radio", { name: "答卷 Excel" }).check();
  await include.check();
  const internal = await workbook(page, true);
  expect(internal).toContain("开场早一点");
  expect(internal).toContain("第二幕靠窗一侧");
  expect(internal).toContain("=1+1");
  expect(internal).toContain("请保留第二行");
  expect(internal.includes(new URL(link).pathname.slice(1))).toBe(false);
  expect(requests).toEqual([1, 1, 2]);
  await button(page, "导出数据").click();
  await page.getByRole("radio", { name: "答卷 Excel" }).check();
  await include.check();
  await page.getByText("其他格式", { exact: true }).click();
  await page.getByRole("radio", { name: "答卷表 CSV" }).check();
  await expect(include).toHaveCount(0);
  const csv = (await downloadText(page, "下载文件")).text;
  expect(csv).toContain("comedy|solo");
  expect(csv).not.toMatch(/开场早一点|请保留第二行|第二幕靠窗一侧|,score,|variant|duration_ms/);
  await button(page, "导出数据").click();
  await page.getByText("其他格式", { exact: true }).click();
  await page.getByRole("radio", { name: "分析包 JSON" }).check();
  await expect(include).not.toBeChecked();
  await include.check();
  const archive = JSON.parse((await downloadText(page, "下载内部存档")).text);
  expect(archive.format).toBe("noel-survey-archive/1");
  expect(archive.records[0].fields.constructor.value).toBe("=1+1\n请保留第二行");
  expect(archive.records[1].fields.why).toEqual({ status: "skipped", code: 98 });
});

// This fixture's labels and codes contain no embedded commas or line breaks.
function csvRows(text: string) {
  const [keys, ...rows] = text.trim().split(/\r?\n/).map(line => line.split(",").map(value => value.replace(/^"|"$/g, "")));
  return rows.map(row => Object.fromEntries(keys.map((key, index) => [key, row[index]])));
}

// Resolve named sheets, shared strings and sparse cells without assuming a sheet or column order.
async function workbookRows(page: Page, files: Record<string, string>) {
  return page.evaluate(files => {
    const xml = (name: string) => new DOMParser().parseFromString(files[name], "application/xml");
    const strings = Array.from(xml("xl/sharedStrings.xml").querySelectorAll("si"), node => node.textContent!);
    const links = xml("xl/_rels/workbook.xml.rels");
    const sheets: Record<string, Record<string, string>[]> = {};
    for (const sheet of xml("xl/workbook.xml").querySelectorAll("sheet")) {
      const link = links.querySelector(`[Id="${sheet.getAttribute("r:id")}"]`)!;
      const path = new URL(link.getAttribute("Target")!, "https://xlsx.invalid/xl/workbook.xml").pathname.slice(1);
      const [header, ...rows] = Array.from(xml(path).querySelectorAll("row"), row =>
        Object.fromEntries(Array.from(row.querySelectorAll("c"), (cell): [string, string] => {
          const column = cell.getAttribute("r")!.replace(/\d+$/, "");
          const value = cell.textContent!;
          return [column, cell.getAttribute("t") === "s" ? strings[Number(value)] : value];
        })));
      sheets[sheet.getAttribute("name")!] = rows.map(row => Object.fromEntries(
        Object.entries(row).map(([column, value]) => [header[column], value])));
    }
    return sheets;
  }, files);
}

test("a mobile analysis bundle retries a failed page and keeps Excel and AI on the first page's anonymous snapshot", async ({ page, context, request }) => {
  const publication = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/batches"));
  const form = new URL(await publish(page));
  const { revision } = await (await publication).json();
  const submit = async (answers: SurveySubmission["answers"]) => {
    const data: SurveySubmission = { submissionId: crypto.randomUUID(), consented: true, individual: true, client: "web",
      answers: { ...answers, constructor: "虚构的内部反馈，勿摘引" } };
    const response = await request.post(`/api/v1/forms${form.pathname}/responses`, {
      headers: { host: form.host, origin: form.origin }, data,
    });
    expect(response.status()).toBe(200);
    return { submissionId: data.submissionId, receipt: (await response.json()).receipt };
  };
  // Only the oldest record, on page two, carries these two choices and the special matrix answer.
  const privateKeys = await submit({ sound: "2", why: "虚构的第二幕追问", shows: ["comedy", "solo"], "visit.west": "unknown" });
  const ordinary = { sound: "5", shows: ["none"] };
  for (let i = 0; i < 49; i++) await submit(ordinary);
  await button(page, "回收数据").click();
  await expect(page.getByText("已回收 50 份", { exact: true })).toBeVisible();
  await submit(ordinary); // The dashboard is already stale when the export starts.
  await page.setViewportSize({ width: 320, height: 685 });
  await button(page, "导出数据").click();
  const dialog = page.getByRole("dialog", { name: "导出数据" });
  const bundle = button(page, "下载分析包");
  const downloads: string[] = [];
  const unexpected: string[] = [];
  page.on("download", file => downloads.push(file.suggestedFilename()));
  context.on("request", req => { if (/\/(originals|results)(\?|$)/.test(req.url())) unexpected.push(req.url()); });
  await context.route(/\/analysis\?.*\bbefore=/, route => route.abort(), { times: 1 });
  await bundle.click();
  await expect(dialog.getByRole("alert")).toContainText("未保存文件");
  expect(downloads).toEqual([]);

  const pages: SurveyAnalysis[] = [];
  const queries: URLSearchParams[] = [];
  await context.route("**/analysis?*", async route => {
    queries.push(new URL(route.request().url()).searchParams);
    const response = await route.fetch();
    pages.push(await response.json());
    if (pages.length === 1) await submit({ sound: "1", shows: ["solo"] });
    await route.fulfill({ response });
  });
  await page.getByRole("radio", { name: "答卷 Excel" }).check();
  await page.getByLabel("包含开放题原文").check();
  await expect(button(page, "下载内部存档")).toBeVisible();
  await page.getByRole("radio", { name: "统计汇总 CSV" }).check();
  await expect(page.getByLabel("包含开放题原文")).toHaveCount(0);
  await page.getByRole("radio", { name: "答卷 Excel" }).check();
  await expect(page.getByLabel("包含开放题原文")).not.toBeChecked();
  await page.getByRole("radio", { name: "分析包 ZIP" }).check();
  await bundle.scrollIntoViewIfNeeded();
  await expect(bundle).toBeInViewport({ ratio: .99 });
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expectPageToFit(page);
  const done = page.waitForEvent("download", { timeout: 15_000 });
  await bundle.click();
  const file = await done;
  await expect(dialog).toHaveCount(0);
  expect(downloads).toEqual([expect.stringMatching(/\.zip$/)]);
  expect(unexpected).toEqual([]);
  expect(pages.map(p => p.items.length)).toEqual([50, 1]);
  expect(queries.map(q => q.get("quotes"))).toEqual(["false", "false"]);
  expect(queries.map(q => q.get("before"))).toEqual([null, String(pages[0].nextBefore)]);
  const ids = pages.flatMap(p => p.items.map(item => item.id)).sort();
  expect(new Set(ids).size).toBe(51);
  const oldest = pages[1].items[0].id;

  const bytes = await readFile(await file.path());
  expect(bytes.length).toBeLessThan(1024 * 1024);
  const { "答卷.xlsx": excel, ...other } = unzipSync(bytes);
  function decode(entries: Record<string, Uint8Array>) {
    const decoder = new TextDecoder();
    return Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, decoder.decode(data)]));
  }
  const files = decode(other);
  const xml = decode(unzipSync(excel));
  const contents = [file.suggestedFilename(), ...Object.values(files), ...Object.values(xml)].join("\n");
  for (const secret of [form.pathname.slice(1), privateKeys.receipt, privateKeys.submissionId, "联系场务", "虚构的内部反馈", "虚构的第二幕追问"]) {
    expect(contents).not.toContain(secret);
  }
  expect(files["README.md"]).toContain("answers.csv");
  expect(files["ai/scores.csv"]).toBeUndefined();
  const manifest = JSON.parse(files["ai/manifest.json"]);
  expect(manifest).toMatchObject({ revision, batchSuffix: form.pathname.slice(-5), asOf: pages[0].asOf, count: 51, languages: { zh: 51 } });
  expect(JSON.parse(files["ai/questionnaire.json"])).toMatchObject(feedback);
  expect(csvRows(files["ai/variables.csv"])).toContainEqual(expect.objectContaining({ field: "shows", option: "solo", option_text: "独角戏" }));
  const responses = csvRows(files["ai/responses.csv"]);
  expect(responses.map(row => row.record).sort()).toEqual(ids);
  expect(responses.find(row => row.record === oldest)).toMatchObject({
    "selected.shows.comedy": "1", "selected.shows.solo": "1", "selected.shows.none": "0", "value.visit.west": "unknown",
  });
  const answers = csvRows(files["ai/answers.csv"]);
  expect(answers.map(row => [row.record, row.field, row.option]).sort()).toEqual([
    ...pages[0].items.flatMap(({ id }) => [[id, "sound", "5"], [id, "shows", "none"]]),
    [oldest, "sound", "2"], [oldest, "shows", "comedy"], [oldest, "shows", "solo"], [oldest, "visit.west", "unknown"],
  ].sort());
  const summary = csvRows(files["ai/summary.csv"]);
  expect(summary.find(row => row.kind === "field" && row.field === "shows")).toMatchObject({ total: "51", answered: "51" });
  expect(summary.find(row => row.field === "shows" && row.option === "solo")).toMatchObject({ count: "1", base: "51" });

  const sheets = await workbookRows(page, xml);
  const overview = Object.fromEntries(sheets["调查概览"].map(row => [row.项目, row.内容]));
  expect(overview).toMatchObject({ 答卷份数: "51", 数据截止时间: manifest.asOf, 导出时间: manifest.exportedAt });
  expect(sheets["原始答卷"].map(row => row.答卷编号).sort()).toEqual(ids);
  expect(Object.values(sheets["原始答卷"].find(row => row.答卷编号 === oldest)!)).toContain("即兴剧、独角戏");
  expect(sheets["选项统计"].find(row => row.字段 === "shows" && row.选项编码 === "solo"))
    .toMatchObject({ 选项: "独角戏", 人数: "1", 分母: "51" });
});

test("individual notice does not transfer an earlier choice, and a locked workspace cannot finish an in-flight export", async ({ page, browser, context }) => {
  const link = await publish(page);
  const reader = await browser.newPage();
  try {
    await reader.goto(link);
    await expect(consent(reader)).toBeVisible();
    await reader.evaluate(() => localStorage.setItem(`noel_psc:survey:${location.pathname.slice(1)}`, JSON.stringify({
      expiresAt: new Date(Date.now() + 60_000).toISOString(), response: { consented: true, answers: { sound: "5", shows: ["solo"] } },
    })));
    await reader.reload();
    await expect(consent(reader)).not.toBeChecked();
    await expect(reader.getByRole("checkbox", { name: "独角戏" })).toBeChecked();
    await consent(reader).check();
    await reader.getByRole("textbox", { name: "还有什么建议？" }).fill("内部演练字句");
    await button(reader, "提交问卷").click();
    await expect(reader.getByRole("heading", { name: "提交成功" })).toBeVisible();
  } finally { await reader.close(); }
  const peer = await context.newPage();
  await peer.goto("/tools/survey");
  await button(page, "回收数据").click();
  await button(page, "查看答卷").click();
  const pending = page.waitForRequest("**/originals");
  await page.route("**/originals", async route => {
    const response = await route.fetch();
    await button(page, "查看本份原话").waitFor();
    await route.fulfill({ response });
  }, { times: 1 });
  await button(page, "查看本份原话").click();
  await pending;
  const late = page.waitForResponse("**/originals");
  await button(page, "收起原话").click();
  await (await late).finished();
  await expect(page.getByRole("dialog")).not.toContainText("内部演练字句");
  await page.keyboard.press("Escape");
  const saved: string[] = [];
  page.on("download", download => saved.push(download.suggestedFilename()));
  await button(page, "导出数据").click();
  await page.getByRole("radio", { name: "答卷 Excel" }).check();
  await page.getByLabel("包含开放题原文").check();
  const locked = page.getByLabel("站长口令");
  await context.route("**/originals", async route => {
    await locked.waitFor();
    await route.abort();
  });
  const reading = context.waitForEvent("request", request => request.url().endsWith("/originals"));
  await button(page, "下载内部存档").click();
  await reading;
  await button(peer, "锁定工作台").click();
  await expect(locked).toBeVisible();
  await context.unrouteAll({ behavior: "wait" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(saved).toEqual([]);
});
