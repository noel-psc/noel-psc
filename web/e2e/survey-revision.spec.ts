import { expect, test, type Page } from "@playwright/test";
import { studyExample } from "../src/tools/survey/studyExample";
import { expectPageToFit } from "./layout";
import { button, consent, downloadText, saveDraft, unlock } from "./surveyFlow";

const original = ["# 小剧场散场回访", "> survey:3", "## 散场后", "### [rating clarity required] 今天听得清楚吗？",
  "### [short detail] 哪一段没听清？", "> when clarity <= 2", "### [long note] 还想对剧组说点什么？"].join("\n");
const revision = original.replace("哪一段没听清？", "哪个场景的台词没听清？").replace("<= 2", "<= 3");

async function importForTrial(page: Page, text = original) {
  await unlock(page);
  await page.goto("/tools/survey");
  await button(page, "导入问卷").click();
  await page.getByLabel("文稿内容").fill(text);
  await button(page, "预览导入").click();
  await button(page, "导入为新问卷").click();
  await expect(page.getByRole("heading", { name: "受访者预览" })).toBeVisible();
}

async function openRevision(page: Page, source: string) {
  await button(page, "问卷操作").click();
  await button(page, "导入修订稿").click();
  await page.getByLabel("文稿内容").fill(source);
  await button(page, "核对修订").click();
  return page.getByRole("dialog", { name: "核对修订稿" });
}

async function archiveDraft(page: Page) {
  await button(page, "问卷操作").click();
  const { text } = await downloadText(page, "导出 Markdown");
  return text.trim();
}

async function fits(page: Page) {
  await expectPageToFit(page);
  const overflow = await page.locator('dialog[open], [role="region"], .sq-trial-bar').evaluateAll(nodes =>
    nodes.filter(n => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1).map(n => n.getAttribute("aria-label") ?? n.tagName));
  expect(overflow).toEqual([]);
}

test("AI author gets a safe correction, imports a fenced draft and edits the right prompt from the first phone trial", async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await unlock(page);
  await page.goto("/tools/survey");
  const guide = button(page, "复制 AI 制卷说明");
  await expect(guide).toBeInViewport();
  await guide.click();
  await expect(guide).toContainText("已复制");
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain("> survey:3");
  expect(prompt).toContain("> when");
  await button(page, "导入问卷").click();
  const area = page.getByLabel("文稿内容");
  const draft = "```markdown\n" + original + "\n```";
  const broken = draft.replace("when clarity", "when unknown_private_value");
  await area.fill(broken);
  await button(page, "预览导入").click();
  await button(page, "第 7 行").click();
  expect(await area.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe("> when unknown_private_value <= 2");
  await button(page, "复制错误报告").click();
  await expect(button(page, "复制错误报告")).toContainText("已复制");
  const diagnostic = await page.evaluate(() => navigator.clipboard.readText());
  expect(diagnostic).toContain("第 7 行");
  expect(diagnostic).toContain("显示条件");
  expect(diagnostic).not.toMatch(/小剧场|unknown_private_value|台词|没听清/);
  await expect(area).toHaveValue(broken);
  await fits(page);
  await area.fill(draft);
  await button(page, "预览导入").click();
  await button(page, "返回修改").click();
  await expect(area).toHaveValue(draft);
  await button(page, "预览导入").click();
  await button(page, "导入为新问卷").click();
  await expect(button(page, "编辑问卷")).toBeVisible();
  await expect(button(page, "发放管理")).toBeVisible();
  await expect(button(page, "问卷操作")).not.toBeVisible();
  await page.getByRole("radio", { name: "2 分", exact: true }).check();
  await expect(page.getByRole("textbox", { name: "哪一段没听清？" })).toBeVisible();
  await fits(page);
  await page.getByRole("button", { name: /哪一段没听清/ }).click();
  const question = page.getByLabel("第 2 题题干", { exact: true });
  await expect(question).toBeFocused();
  await question.fill("散场前哪句最难听清？");
  await saveDraft(page);
  await button(page, "问卷操作").click();
  await button(page, "导入修订稿").click();
  await button(page, "复制 AI 修订说明").click();
  await expect(button(page, "复制 AI 修订说明")).toContainText("已复制");
  const instructions = await page.evaluate(() => navigator.clipboard.readText());
  expect(instructions).toContain("标识");
  expect(instructions).not.toMatch(/小剧场|散场前哪句/);
  const current = await downloadText(page, "下载当前稿");
  expect(current.text).toContain("散场前哪句最难听清？");
  await area.fill(current.text);
  await button(page, "核对修订").click();
  await expect(page.getByRole("dialog")).toContainText("没有改动");
  await expect(button(page, "应用修订稿")).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(question).toHaveValue("散场前哪句最难听清？");
});

test("revision checks run before writing, update one draft, allow undo and keep old invitations and responses frozen", async ({ page, browser }) => {
  await importForTrial(page);
  const url = page.url();
  await page.getByRole("radio", { name: "3 分", exact: true }).check();
  await page.getByRole("textbox", { name: "还想对剧组说点什么？" }).fill("不属于文稿的试答");
  await button(page, "提交试填").click();
  await button(page, "保存为检查").click();
  await page.getByLabel("检查名称").fill("3 分不追问");
  await button(page, "保存检查").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button(page, "发放管理").click();
  await page.getByLabel("批次用途").selectOption("demo");
  await page.getByLabel("用途与联系方式").fill("演练。联系剧场服务台。");
  await button(page, "确认发布").click();
  const invitation = await page.getByLabel("填写链接", { exact: true }).inputValue();
  async function answerOriginal() {
    const reader = await browser.newPage();
    try {
      await reader.goto(invitation);
      await consent(reader).check();
      await button(reader, "开始填写").click();
      await expect(reader.getByRole("group", { name: "今天听得清楚吗？" })).toBeVisible();
      await expect(reader.getByRole("button", { name: /听得清楚|编辑|发放/ })).toHaveCount(0);
      await reader.getByRole("radio", { name: "3 分", exact: true }).check();
      await expect(reader.getByRole("textbox")).toHaveCount(1);
      await button(reader, "提交问卷").click();
      await expect(reader.getByRole("heading", { name: "提交成功" })).toBeVisible();
    } finally { await reader.close(); }
  }
  await answerOriginal();
  await button(page, "设计问卷").click();
  const writes: string[] = [];
  const previews: string[] = [];
  page.on("request", request => {
    if (request.method() === "PUT") writes.push(request.postData() ?? "");
    if (request.url().endsWith("/checks/preview")) previews.push(request.postData() ?? "");
  });
  const panel = await openRevision(page, revision);
  const before = panel.getByRole("region", { name: "修订对照" });
  await expect(before).toContainText("哪一段没听清？");
  await expect(before).toContainText("哪个场景的台词没听清？");
  await expect(before).toContainText("3 分不追问");
  await expect(before).toContainText(/未触发.*留空/);
  await page.setViewportSize({ width: 320, height: 700 });
  await button(page, "核对 1 条路径").click();
  const changes = panel.getByRole("region", { name: "路径检查结果" });
  await expect(changes).toBeFocused();
  await expect(changes.getByText(/未触发.*留空/)).toBeInViewport();
  await fits(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  expect(previews).toHaveLength(1);
  expect(previews[0]).not.toMatch(/不属于文稿的试答|3 分不追问/);
  await button(page, "修订后整卷").click();
  await expect(page.getByRole("region", { name: "整卷预览" })).toContainText("第 1 题选 1–3 分时显示");
  await button(page, "改动与检查").click();
  await button(page, "返回修改").click();
  await expect(page.getByLabel("文稿内容")).toHaveValue(revision);
  await button(page, "取消").click();
  await expect(page.getByLabel("第 2 题题干", { exact: true })).toHaveValue("哪一段没听清？");
  expect(writes).toHaveLength(0);
  const initial = await archiveDraft(page);
  await openRevision(page, revision);
  await button(page, "应用修订稿").click();
  await expect(panel).toHaveCount(0);
  expect(page.url() === url).toBe(true);
  expect(writes).toHaveLength(1);
  expect(previews[1]).toEqual(writes[0]);
  await expect(page.getByLabel("第 2 题题干", { exact: true })).toHaveValue("哪个场景的台词没听清？");
  await button(page, "撤销修改").click();
  await saveDraft(page);
  expect(await archiveDraft(page)).toBe(initial);
  await button(page, "重做修改").click();
  await saveDraft(page);
  await page.reload();
  await button(page, "预览与试填").click();
  await page.getByRole("radio", { name: "3 分", exact: true }).check();
  await expect(page.getByRole("textbox", { name: "哪个场景的台词没听清？" })).toBeVisible();
  await button(page, "返回编辑").click();
  await button(page, "发放管理").click();
  await expect(page.getByText("1 条路径需要核对")).toBeVisible();
  await answerOriginal();
  await button(page, "查看结果").click();
  await expect(page.getByText("已回收 2 份", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /哪一段没听清/ })).toBeVisible();
});

test("revision protects removed identifiers, failed preflight and a lost save acknowledgement", async ({ page }) => {
  await importForTrial(page, original.replace("survey:3", "survey:1"));
  await button(page, "编辑问卷").click();
  const changed = original.replaceAll("clarity", "sound");
  const calls: string[] = [];
  page.on("request", r => { if (r.method() === "PUT") calls.push(r.postData()!); });
  await page.route("**/checks/preview", route => route.abort(), { times: 1 });
  const panel = await openRevision(page, changed);
  await expect(panel.getByRole("alert")).toContainText("没有取得路径检查结果");
  await expect(button(page, "应用修订稿")).toBeDisabled();
  await button(page, "重试核对").click();
  await expect(panel).toContainText("没有保存过试填路径");
  await page.setViewportSize({ width: 320, height: 720 });
  await fits(page);
  await expect(button(page, "应用修订稿")).toBeDisabled();
  await panel.getByRole("checkbox", { name: /核对风险/ }).check();
  expect(calls).toHaveLength(0);
  await page.route("**/workspace/surveys/*", async route => {
    expect((await route.fetch()).status()).toBe(200);
    await route.abort();
  }, { times: 1 });
  await button(page, "应用修订稿").click();
  await expect(panel.getByRole("alert")).toContainText("重试同一份修订稿");
  await button(page, "重试保存").click();
  await expect(panel).toHaveCount(0);
  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual(calls[1]);
  expect(await archiveDraft(page)).toContain("when sound <= 2");
  await button(page, "撤销修改").click();
  await saveDraft(page);
  const reverted = await archiveDraft(page);
  expect(reverted).toContain("when clarity <= 2");
  expect(reverted).toContain("> survey:1");
});

test("an abandoned path preview cannot replace a later review or confirm a cancelled import", async ({ page }) => {
  await importForTrial(page);
  await button(page, "编辑问卷").click();
  const sent = page.waitForRequest("**/checks/preview");
  const late = page.waitForResponse("**/checks/preview");
  await page.route("**/checks/preview", async route => {
    await page.getByText(/与当前草稿相同，没有改动/).waitFor();
    await route.continue();
  }, { times: 1 });
  const originalDraft = await archiveDraft(page);
  const panel = await openRevision(page, revision);
  await sent;
  await expect(panel).toContainText("正在用修订稿核对");
  await expect(button(page, "应用修订稿")).toBeDisabled();
  await button(page, "返回修改").click();
  await page.getByLabel("文稿内容").fill(original);
  await button(page, "核对修订").click();
  await expect(panel).toContainText("没有改动");
  await (await late).finished();
  await expect(button(page, "应用修订稿")).toBeDisabled();
  await expect(panel).not.toContainText("哪个场景的台词没听清");
  await page.keyboard.press("Escape");
  await page.reload();
  expect(await archiveDraft(page)).toEqual(originalDraft);
});

test("revision rebases only by explicit review after edits before or during review and undoes to the latest server draft", async ({ page, context }) => {
  await importForTrial(page);
  await button(page, "编辑问卷").click();
  const peer = await context.newPage();
  await peer.goto(page.url());
  const otherTitle = peer.getByLabel("问卷标题", { exact: true });
  await otherTitle.fill("第一次改名");
  await saveDraft(peer);
  const dialog = await openRevision(page, revision);
  await expect(button(page, "应用修订稿")).toBeDisabled();
  const reload = button(page, "读取最新稿并核对");
  await reload.click();
  await expect(dialog).toContainText("第一次改名");
  await button(page, "返回修改").click();
  await expect(page.getByLabel("文稿内容")).toHaveValue(revision);
  expect((await downloadText(page, "下载当前稿")).text).toContain("第一次改名");
  await button(page, "核对修订").click();
  await expect(button(page, "应用修订稿")).toBeEnabled();
  await otherTitle.fill("第二次改名");
  await saveDraft(peer);
  await button(page, "应用修订稿").click();
  await expect(dialog.getByRole("alert")).toContainText("原卷已在别处更新");
  await expect(button(page, "应用修订稿")).toBeDisabled();
  await reload.click();
  await expect(dialog).toContainText("第二次改名");
  await button(page, "应用修订稿").click();
  await expect(dialog).toHaveCount(0);
  await button(page, "撤销修改").click();
  await saveDraft(page);
  await peer.reload();
  await expect(otherTitle).toHaveValue("第二次改名");
  await expect(peer.getByLabel("第 2 题题干", { exact: true })).toHaveValue("哪一段没听清？");
});

test("imported English material locates its own editor, and locking removes the proposed translation", async ({ page, context }) => {
  await importForTrial(page, "```json\n" + JSON.stringify(studyExample) + "\n```");
  await button(page, "English").click();
  await button(page, "材料 B").click();
  await page.getByRole("radio", { name: "Using a map" }).check();
  await button(page, "Lock answers and continue").click();
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await button(page, "Next page").click();
  await button(page, "Blue Lantern ferry").click();
  await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue(studyExample.english!.title);
  await expect(page.locator('textarea[data-field="passage"]')).toBeFocused();
  const withoutEnglish = { ...studyExample };
  delete withoutEnglish.english;
  const removed = await openRevision(page, JSON.stringify(withoutEnglish));
  await expect(removed).toContainText("删除英文版");
  await expect(button(page, "应用修订稿")).toBeDisabled();
  await removed.getByRole("checkbox", { name: /核对风险/ }).check();
  await button(page, "应用修订稿").click();
  await expect(removed).toHaveCount(0);
  await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue(studyExample.title);
  await button(page, "撤销修改").click();
  await saveDraft(page);
  await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue(studyExample.english!.title);
  const text = JSON.stringify(studyExample).replace("Reading a ferry guide", "Private proposed title");
  const peer = await context.newPage();
  await peer.goto("/tools/survey");
  const panel = await openRevision(page, text);
  await expect(panel).toContainText("Private proposed title");
  await button(peer, "锁定工作台").click();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText("Private proposed title")).toHaveCount(0);
});
