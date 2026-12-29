import { expect, test, type Page } from "@playwright/test";
import { studyExample } from "../src/tools/survey/studyExample";
import { expectPageToFit } from "./layout";
import { button, downloadText, saveDraft, unlock } from "./surveyFlow";

async function importForm(page: Page, text: string) {
  await unlock(page);
  await page.goto("/tools/survey");
  await button(page, "导入问卷").click();
  await page.getByLabel("文稿内容").fill(text);
  await button(page, "预览导入").click();
  await button(page, "导入为新问卷").click();
  await button(page, "编辑问卷").click();
  await expect(button(page, "发放管理")).toBeEnabled();
}

async function saveCheck(page: Page, name: string) {
  await button(page, "保存为检查").click();
  const dialog = page.getByRole("dialog", { name: "保存为路径检查" });
  await expect(dialog).toContainText("不保存原话");
  await dialog.getByLabel("检查名称").fill(name);
  await button(page, "保存检查").click();
}

async function review(page: Page) {
  await button(page, "问卷操作").click();
  await button(page, "路径检查").click();
  return page.getByRole("dialog", { name: "路径检查" });
}

const feedback = ["# 课程反馈", "> survey:1", "## 课后回访", "### [rating rate required] 满意吗？",
  "### [long reason] 哪些地方需要改进？", "> when rate <= 2"].join("\n");

test("saved trials survive a lost acknowledgement and flag only the changed threshold without leaking text", async ({ page, context }) => {
  await importForm(page, feedback);
  const original = page.url();
  await page.setViewportSize({ width: 320, height: 710 });
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/checks")) writes.push(request.postData()!);
  });
  await button(page, "预览与试填").click();
  await page.getByRole("radio", { name: "2 分", exact: true }).check();
  await page.getByRole("textbox", { name: "哪些地方需要改进？" }).fill("试填自由文字不离开本页");
  await button(page, "提交试填").click();
  await expect(button(page, "保存为检查")).toBeVisible();
  expect(writes).toEqual([]);
  await page.route("**/checks", async route => {
    expect((await route.fetch()).status()).toBe(204);
    await route.abort();
  }, { times: 1 });
  await saveCheck(page, "2 分追问");
  await expect(page.getByLabel("检查名称")).toHaveValue("2 分追问");
  await button(page, "重试保存检查").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[0]).toBe(writes[1]);
  expect(writes[0]).not.toContain("试填自由文字");
  expect(JSON.parse(writes[0]).answers).toEqual({ rate: "2", reason: true });
  await button(page, "重新试填").click();
  await page.getByRole("radio", { name: "3 分", exact: true }).check();
  await button(page, "提交试填").click();
  await saveCheck(page, "3 分跳过");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button(page, "返回编辑").click();
  await button(page, "回收数据").click();
  await expect(page.getByText(/还没有发放批次/)).toBeVisible();
  await page.reload();
  const report = await review(page);
  await expect(report).toContainText("2 条路径与预期一致");
  await page.keyboard.press("Escape");
  await button(page, "第 2 题显示条件").click();
  await page.getByRole("radio", { name: "不超过 3 分" }).check();
  await button(page, "应用").click();
  await saveDraft(page);
  await button(page, "发放管理").click();
  await expect(page.getByText("1 条路径需要核对")).toBeVisible();
  await button(page, "查看路径检查").click();
  const row = (name: string) => report.getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
  await expect(row("2 分追问")).toContainText("与预期一致");
  await expect(row("3 分跳过")).toContainText("哪些地方需要改进？");
  await expect(row("3 分跳过")).toContainText(/未触发.*留空/);
  await expectPageToFit(page);
  await button(page, "重新检查").click();
  await expect(row("3 分跳过")).toContainText("未触发");
  await button(page, "移除检查：3 分跳过").click();
  await button(page, "取消").click();
  await expect(row("3 分跳过")).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "设计问卷").click();
  await button(page, "问卷操作").click();
  expect((await downloadText(page, "导出 JSON")).text).not.toMatch(/2 分追问|3 分跳过|试填自由文字/);
  await button(page, "问卷操作").click();
  await button(page, "复制问卷").click();
  await button(page, "创建副本").click();
  await expect(page).not.toHaveURL(original);
  await review(page);
  await expect(report).toContainText("还没有路径检查");
  await page.goto(original);
  await review(page);
  await button(page, "移除检查：3 分跳过").click();
  await button(page, "确认移除").click();
  await expect(report).toContainText("1 条路径与预期一致");
  await expect(row("3 分跳过")).toHaveCount(0);
  const peer = await context.newPage();
  await peer.goto("/tools/survey");
  await button(peer, "锁定工作台").click();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await expect(report).toHaveCount(0);
  await expect(page.getByText("2 分追问")).toHaveCount(0);
});

test("an unavailable or superseded check report never certifies the draft on screen", async ({ page, context }) => {
  await importForm(page, feedback);
  await button(page, "预览与试填").click();
  await page.getByRole("radio", { name: "4 分", exact: true }).check();
  await button(page, "提交试填").click();
  await saveCheck(page, "高分跳过");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button(page, "返回编辑").click();
  await page.route("**/checks", route => route.abort(), { times: 1 });
  const report = await review(page);
  await expect(report).toContainText("读取失败");
  await expect(report).not.toContainText("与预期一致");
  await button(page, "重新检查").click();
  await expect(report).toContainText("1 条路径与预期一致");
  const peer = await context.newPage();
  await peer.goto(page.url());
  await peer.getByLabel("问卷标题", { exact: true }).fill("他处已修改的反馈");
  await saveDraft(peer);
  await peer.close();
  await page.bringToFront();
  await expect(report).toBeVisible();
  await button(page, "重新检查").click();
  await expect(report).toContainText("问卷已在别处修改");
  await expect(report).not.toContainText("与预期一致");
});
test("an English B rehearsal checks only its passage and follows the original scoring key and lock", async ({ page }) => {
  await importForm(page, JSON.stringify(studyExample));
  const click = async (name: string) => button(page, name).click();
  const choose = async (name: string) => page.getByRole("radio", { name, exact: true }).check();
  await click("预览与试填");
  await click("English");
  await click("材料 B");
  await choose("Using a map");
  await click("Lock answers and continue");
  await expect(page.getByRole("heading", { name: "Reading a ferry guide" })).toBeFocused();
  await choose("I cannot remember");
  await click("Next page");
  await choose("Pine Island");
  await choose("It is free");
  await choose("Inside the clock tower");
  await choose("I have not seen one and cannot judge");
  await click("Next page");
  await click("Finish preview");
  await saveCheck(page, "英文材料 B 与客观题");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await click("返回编辑");
  await click("编辑英文版");
  await page.getByLabel("材料 1正文", { exact: true }).fill("Other material A.");
  await saveDraft(page);
  const dialog = await review(page);
  await expect(dialog).toContainText("英文 · 材料 B");
  await expect(dialog).toContainText("1 条路径与预期一致");
  await page.keyboard.press("Escape");
  await page.getByLabel("材料 1 第二份正文").fill("New passage for B only.");
  await page.getByLabel("第 1 页翻页后锁答").click();
  await click("移除锁答");
  await click("第 5 题选项");
  await page.getByLabel("正确选项", { exact: true }).selectOption({ label: "East pier" });
  await page.keyboard.press("Escape");
  await saveDraft(page);
  await review(page);
  await expect(dialog).toContainText("需要核对");
  await expect(dialog).toContainText("Blue Lantern ferry");
  await expect(dialog).toContainText("Where does the trip end?");
  await expect(dialog).toContainText(/锁答|锁定/);
  await page.keyboard.press("Escape");
  await click("移除英文版");
  await page.getByRole("dialog").getByRole("button", { name: "移除英文版" }).click();
  await saveDraft(page);
  await review(page);
  await expect(dialog).toContainText("无法检查");
  await expect(dialog).not.toContainText("与预期一致");
});
