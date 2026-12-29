import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { SurveyDefinition } from "../src/tools/survey/api";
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
  await button(page, "导出答卷").click();
  await expect(page.getByRole("radio", { name: "答卷 Excel" })).toBeChecked();
  const include = page.getByLabel("包含开放题原文");
  await expect(include).not.toBeChecked();
  const clean = await workbook(page, false);
  expect(clean).toMatch(/即兴剧、独角戏/);
  expect(clean).not.toMatch(/开场早一点|请保留第二行|第二幕靠窗一侧|计分结果/);
  expect(requests).toEqual([1, 1]);
  await button(page, "导出答卷").click();
  await include.check();
  const internal = await workbook(page, true);
  expect(internal).toContain("开场早一点");
  expect(internal).toContain("第二幕靠窗一侧");
  expect(internal).toContain("=1+1");
  expect(internal).toContain("请保留第二行");
  expect(internal.includes(new URL(link).pathname.slice(1))).toBe(false);
  expect(requests).toEqual([1, 1, 2]);
  await button(page, "导出答卷").click();
  await include.check();
  await page.getByRole("radio", { name: "答卷表 CSV" }).check();
  await expect(include).toHaveCount(0);
  const csv = (await downloadText(page, "下载文件")).text;
  expect(csv).toContain("comedy|solo");
  expect(csv).not.toMatch(/开场早一点|请保留第二行|第二幕靠窗一侧|,score,|variant|duration_ms/);
  await button(page, "导出答卷").click();
  await page.getByRole("radio", { name: "分析包 JSON" }).check();
  await expect(include).not.toBeChecked();
  await include.check();
  const archive = JSON.parse((await downloadText(page, "下载内部存档")).text);
  expect(archive.format).toBe("noel-survey-archive/1");
  expect(archive.records[0].fields.constructor.value).toBe("=1+1\n请保留第二行");
  expect(archive.records[1].fields.why).toEqual({ status: "skipped", code: 98 });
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
  await button(page, "导出答卷").click();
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
