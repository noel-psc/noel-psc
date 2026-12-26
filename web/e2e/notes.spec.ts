import { expect, test, type Page } from "@playwright/test";

async function unlockNotes(page: Page) {
  await page.goto("/workspace");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await page.getByRole("button", { name: "解锁工作台" }).click();
  await page.getByRole("link", { name: "我的小记" }).click();
  await expect(page.getByRole("heading", { name: "我的小记" })).toBeVisible();
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function writeDraft(page: Page, title: string, body: string) {
  await page.getByRole("link", { name: "写小记" }).click();
  await page.getByLabel("标题", { exact: true }).fill(title);
  await page.getByLabel("正文", { exact: true }).fill(body);
  await button(page, "保存草稿").click();
  await expect(page).toHaveURL(/\/workspace\/notes\/[a-z0-9]{12}$/);
  await expect(page.getByLabel("正文", { exact: true })).toHaveValue(body);
  return new URL(page.url()).pathname.replace("/workspace", "");
}

async function confirm(page: Page, action: string, confirmation: string) {
  await button(page, action).click();
  const modal = page.getByRole("dialog");
  await modal.getByRole("button", { name: confirmation, exact: true }).click();
  await expect(modal).toHaveCount(0);
}

test("journal: only confirmed text reaches the feed, permalink and archive", async ({ page, browser }) => {
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const reader = await guest.newPage();
  const title = "门口的梧桐树";
  const first = "雨停了。\n\n树叶上还留着水。\n一辆自行车经过。";
  const revision = "这段修改还没有公开。";
  try {
    await unlockNotes(page);
    const path = await writeDraft(page, title, first);
    await reader.goto(`/workspace${path}`);
    await expect(reader.getByLabel("站长口令")).toBeVisible();
    await expect(reader.getByText(title)).toHaveCount(0);
    await reader.goto(path);
    await expect(reader.getByRole("heading", { name: "找不到这篇小记" })).toBeVisible();
    await reader.goto("/");
    await expect(reader.getByRole("main").getByRole("heading", { level: 1 })).toBeAttached();
    await expect(reader.getByRole("main")).not.toContainText(title);
    await button(page, "预览").click();
    await expect(page.locator("article")).toContainText("树叶上还留着水。");
    await button(page, "继续编辑").click();
    await button(page, "发布").click();
    await page.keyboard.press("Escape");
    expect((await reader.request.get(`/api/v1${path}`)).status()).toBe(404);
    await confirm(page, "发布", "确认发布");
    await reader.reload();
    await expect(reader.locator("article")).toContainText("一辆自行车经过。");
    await expect(reader.getByText("继续阅读")).toHaveCount(0);
    await reader.getByRole("link", { name: title }).click();
    await expect(reader).toHaveURL(path);
    await expect(reader).toHaveTitle(`${title} · Noel`);
    await expect(reader.getByRole("navigation").getByRole("link", { name: "小记" })).toHaveAttribute("aria-current", "page");
    const originalDate = await reader.locator("article time").getAttribute("datetime");
    await page.getByLabel("正文", { exact: true }).fill(revision);
    await button(page, "保存草稿").click();
    await expect(button(page, "更新公开稿")).toBeEnabled();
    await reader.reload();
    await expect(reader.locator("article")).toContainText("一辆自行车经过。");
    await expect(reader.locator("article")).not.toContainText(revision);
    await confirm(page, "更新公开稿", "确认更新");
    await reader.reload();
    await expect(reader.locator("article")).toContainText(revision);
    await expect(reader.locator("article time")).toHaveAttribute("datetime", originalDate!);

    await page.getByRole("link", { name: "我的小记", exact: true }).click();
    const longText = "我从北门沿着河岸慢慢往回走。\n\n".repeat(28) + "在桥的另一头等到了最后一班车。";
    const longPath = await writeDraft(page, "一段回程", longText);
    await confirm(page, "发布", "确认发布");
    await reader.goto("/");
    await expect(reader.getByRole("heading", { name: "更早的小记" })).toBeVisible();
    await expect(reader.locator("article")).not.toContainText("最后一班车");
    await reader.getByRole("link", { name: "继续阅读" }).click();
    await expect(reader).toHaveURL(longPath);
    await expect(reader.locator("article")).toContainText("最后一班车");
    await reader.getByRole("link", { name: "返回小记列表" }).click();
    await reader.getByRole("link", { name: new RegExp(title) }).click();
    await expect(reader).toHaveURL(path);
    await expect(reader.locator("article")).toContainText(revision);
    await confirm(page, "撤回", "确认撤回");
    await reader.goto(longPath);
    await expect(reader.getByRole("heading", { name: "找不到这篇小记" })).toBeVisible();
    await reader.goto("/");
    await expect(reader.locator("article")).toContainText(revision);
    await page.goto(`/workspace${path}`);
    await confirm(page, "撤回", "确认撤回");
    await expect(page.getByLabel("正文", { exact: true })).toHaveValue(revision);
    await confirm(page, "删除草稿", "确认删除");
    await expect(page.getByRole("heading", { name: "我的小记" })).toBeVisible();
    await expect(page.getByRole("link", { name: /门口的梧桐树/ })).toHaveCount(0);
  } finally { await guest.close(); }
});

test("journal: protect edits across devices, navigation and session lock", async ({ page, browser }) => {
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await mobile.newPage();
  try {
    await unlockNotes(page);
    const path = await writeDraft(page, "", "一篇没有标题的小记");
    await unlockNotes(phone);
    await phone.getByRole("link", { name: /一篇没有标题的小记/ }).click();
    await expect(phone.getByLabel("正文", { exact: true })).toHaveValue("一篇没有标题的小记");
    const remove = await button(phone, "删除草稿").boundingBox();
    const navigation = await phone.getByRole("navigation").boundingBox();
    expect(remove!.y + remove!.height).toBeLessThanOrEqual(navigation!.y);
    await button(phone, "预览").click();
    await expect(phone.locator("article h1 time")).toBeVisible();
    await button(phone, "继续编辑").click();
    await phone.getByLabel("正文", { exact: true }).fill("手机上想起的一段话");
    await phone.getByRole("link", { name: "工具箱" }).click();
    await phone.getByRole("dialog").getByRole("button", { name: "继续编辑" }).click();
    await expect(phone.getByLabel("正文", { exact: true })).toHaveValue("手机上想起的一段话");
    await button(phone, "锁定工作台").click();
    await phone.getByRole("dialog").getByRole("button", { name: "继续编辑" }).click();
    await page.getByLabel("正文", { exact: true }).fill("电脑上先保存的文字");
    await button(page, "保存草稿").click();
    await expect(button(page, "保存草稿")).toBeDisabled();
    await button(phone, "保存草稿").click();
    await expect(button(phone, "另存为新草稿")).toBeVisible();
    await expect(phone.getByLabel("正文", { exact: true })).toHaveValue("手机上想起的一段话");
    await button(phone, "另存为新草稿").click();
    await expect(phone).not.toHaveURL(`/workspace${path}`);
    await expect(phone.getByLabel("正文", { exact: true })).toHaveValue("手机上想起的一段话");
    await page.reload();
    await expect(page.getByLabel("正文", { exact: true })).toHaveValue("电脑上先保存的文字");
    await button(phone, "预览").click();
    await expect(phone.locator("article")).toContainText("手机上想起的一段话");
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    const tab = await mobile.newPage();
    await tab.goto("/workspace");
    await button(tab, "锁定工作台").click();
    await expect(phone.getByLabel("站长口令")).toBeVisible();
    await expect(phone.locator("article")).toHaveCount(0);
    await phone.reload();
    await expect(phone.getByLabel("站长口令")).toBeVisible();
    await expect(phone.getByLabel("正文", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("正文", { exact: true })).toHaveValue("电脑上先保存的文字");
  } finally { await mobile.close(); }
});

test("journal: untitled notes have a date permalink and render as text; locking drops unsaved text", async ({ page }) => {
  await unlockNotes(page);
  const literal = "我在手册中看到了 <strong>这行字</strong>。";
  const path = await writeDraft(page, "", literal);
  await confirm(page, "发布", "确认发布");
  await page.getByRole("navigation").getByRole("link", { name: "小记" }).click();
  await expect(page.locator("article")).toContainText(literal);
  await expect(page.locator("article strong")).toHaveCount(0);
  await page.locator("article h1 a time").click();
  await expect(page).toHaveURL(path);
  await page.reload();
  await expect(page.locator("article")).toContainText(literal);
  await page.goto(`/workspace${path}`);
  await confirm(page, "撤回", "确认撤回");
  await page.getByLabel("正文", { exact: true }).fill("没有保存的另一段话");
  await button(page, "锁定工作台").click();
  await button(page, "放弃修改并锁定").click();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "找不到这篇小记" })).toBeVisible();
  await page.goForward();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await button(page, "解锁工作台").click();
  await expect(page.getByLabel("正文", { exact: true })).toHaveValue(literal);
  await confirm(page, "删除草稿", "确认删除");
});
