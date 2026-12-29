/// <reference lib="es2024.promise" />
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { setHomeNote } from "./homeNote";
import { expectPageToFit } from "./layout";

async function unlockNotes(page: Page) {
  await page.goto("/workspace");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await page.getByRole("button", { name: "解锁工作台" }).click();
  await expect(page.getByRole("tab", { name: "小记", selected: true })).toBeVisible();
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function beginNote(page: Page) {
  await button(page, "新建").click();
  await page.getByRole("menuitem", { name: "写小记" }).click();
  await expect(page.getByRole("textbox", { name: "正文", exact: true })).toBeVisible();
}

async function writeDraft(page: Page, title: string, body: string) {
  await beginNote(page);
  await page.getByLabel("标题", { exact: true }).fill(title);
  await page.getByLabel("正文", { exact: true }).fill(body);
  await button(page, "保存草稿").click();
  await expect(page).toHaveURL(/\/workspace\/notes\/[a-z0-9]{12}$/);
  await expect(page.getByLabel("正文", { exact: true })).toHaveText(body, { useInnerText: true });
  return new URL(page.url()).pathname.replace("/workspace", "");
}

async function confirm(page: Page, action: string, confirmation: string) {
  await button(page, action).click();
  const modal = page.getByRole("dialog");
  await modal.getByRole("button", { name: confirmation, exact: true }).click();
  await expect(modal).toHaveCount(0);
}

test("journal: chapter links show only the current subsections and survive a shared fragment", async ({ page }) => {
  await unlockNotes(page);
  const paragraphs = Array.from({ length: 6 }, () => ({
    type: "paragraph", content: [{ type: "text", text: "沿着堤岸走下去。".repeat(14) }],
  }));
  const sections = ["北岸", "栈桥", "南岸", "栈桥", "归途"];
  const saved = await page.request.post("/api/v1/workspace/notes", { data: {
    title: "一条河的两边",
    document: { type: "doc", content: sections.flatMap((text, index) => [
      { type: "heading", attrs: { level: index % 2 === 0 ? 2 : 3 }, content: [{ type: "text", text }] },
      ...paragraphs,
    ]) },
  } });
  expect(saved.status()).toBe(201);
  const { code, revision } = await saved.json();
  const resource = `/api/v1/workspace/notes/${code}`;
  const published = await page.request.post(`${resource}/publish`, { data: { revision } });
  expect(published.ok()).toBe(true);
  try {
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto(`/notes/${code}`);
    const toc = page.getByRole("navigation", { name: "本文目录" });
    const current = toc.locator('[aria-current="location"]');
    await expect(toc.getByRole("link")).toHaveText(["北岸", "南岸", "归途"]);
    await page.getByRole("heading", { name: "栈桥" }).first().evaluate((heading) => heading.scrollIntoView());
    await expect(current).toHaveText("栈桥");
    await expect(toc.getByRole("link")).toHaveText(["北岸", "栈桥", "南岸", "归途"]);
    await toc.getByText("南岸").click();
    await expect(current).toHaveText("南岸");
    await expect(toc.getByRole("link")).toHaveText(["北岸", "南岸", "栈桥", "归途"]);
    await toc.getByText("栈桥").click();
    await expect(page.getByRole("heading", { name: "栈桥" }).nth(1)).toBeInViewport();
    await expect(current).toHaveText("栈桥");
    await page.reload();
    await expect(current).toHaveText("栈桥");
    await expect(page.getByRole("heading", { name: "栈桥" }).nth(1)).toBeInViewport();
    await page.setViewportSize({ width: 390, height: 844 });
    const toggle = button(page, "本文目录");
    await toggle.click();
    await toc.getByText("北岸").click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("heading", { name: "北岸" })).toBeInViewport();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await toc.getByText("归途").click();
    await expect(current).toHaveText("归途");
    await expect(toc.getByRole("link", { name: "栈桥" })).toHaveCount(0);
  } finally {
    const currentDraft = await published.json();
    const withdrawn = await page.request.post(`${resource}/withdraw`, { data: { revision: currentDraft.revision } });
    expect(withdrawn.ok()).toBe(true);
  }
});

test("journal: only confirmed text reaches the feed, permalink and archive", async ({ page, browser }) => {
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const reader = await guest.newPage();
  const title = "门口的梧桐树 " + "AutumnInTheNeighbourhood".repeat(4);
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
    const archive = reader.locator(".note-archive");
    const firstLink = archive.getByRole("link", { name: title });
    await expect(firstLink).toHaveAttribute("href", path);
    await expect(reader.getByText("一辆自行车经过。")).toHaveCount(0);
    await setHomeNote(page, path, true);
    await reader.reload();
    await expect(reader.locator("article")).toContainText("一辆自行车经过。");
    await expect(firstLink).toHaveCount(0);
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

    await page.getByRole("link", { name: "返回小记", exact: true }).click();
    const longText = "我从北门沿着河岸慢慢往回走。\n\n".repeat(28) + "在桥的另一头等到了最后一班车。";
    const longPath = await writeDraft(page, "一段回程", longText);
    await confirm(page, "发布", "确认发布");
    await reader.goto("/");
    await expect(reader.locator("article")).toContainText(revision);
    await expect(archive.getByRole("link", { name: /一段回程/ })).toHaveAttribute("href", longPath);
    await setHomeNote(page, longPath, true);
    await reader.reload();
    await expect(reader.getByRole("heading", { name: "其他小记", exact: true })).toBeVisible();
    await expect(firstLink).toHaveAttribute("href", path);
    await expectPageToFit(reader);
    await expect(reader.getByRole("link", { name: "向小记投稿" })).toHaveAttribute("href", "/submit");
    await expect(reader.locator("article")).not.toContainText("最后一班车");
    await reader.getByRole("link", { name: "继续阅读" }).click();
    await expect(reader).toHaveURL(longPath);
    await expect(reader.locator("article")).toContainText("最后一班车");
    const neighbours = reader.getByRole("navigation", { name: "相邻小记" });
    await expect(reader.getByRole("link", { name: "向小记投稿" })).toHaveCount(0);
    await expect(button(reader, "复制链接")).toBeVisible();
    await neighbours.getByRole("link", { name: new RegExp(`上一篇.*${title}`) }).click();
    await expect(reader).toHaveURL(path);
    await neighbours.getByRole("link", { name: /下一篇.*一段回程/ }).click();
    await expect(reader).toHaveURL(longPath);
    await reader.getByRole("link", { name: "返回小记", exact: true }).click();
    await reader.getByRole("link", { name: new RegExp(title) }).click();
    await expect(reader).toHaveURL(path);
    await expect(reader.locator("article")).toContainText(revision);
    await confirm(page, "撤回", "确认撤回");
    await reader.goto(longPath);
    await expect(reader.getByRole("heading", { name: "找不到这篇小记" })).toBeVisible();
    await reader.goto("/");
    await expect(reader.getByRole("heading", { name: "小记", exact: true, level: 1 })).toBeVisible();
    await expect(reader.locator("article")).toHaveCount(0);
    await expect(reader.getByRole("link", { name: /一段回程/ })).toHaveCount(0);
    await firstLink.click();
    await expect(reader).toHaveURL(path);
    await expect(reader.locator("article")).toContainText(revision);
    await page.goto(`/workspace${path}`);
    await confirm(page, "撤回", "确认撤回");
    await expect(page.getByLabel("正文", { exact: true })).toHaveText(revision);
    await confirm(page, "删除草稿", "确认删除");
    await expect(page.getByRole("tab", { name: "小记", selected: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /门口的梧桐树/ })).toHaveCount(0);
  } finally { await guest.close(); }
});

function fontOption(page: Page, name: string) {
  return page.getByRole("radio", { name, exact: true });
}

async function expectNoteFont(field: Locator, family: string) {
  await expect(field).toBeVisible();
  await expect(field).toHaveCSS("font-family", new RegExp(`^["']?${family}["']?(,|$)`));
  await expect.poll(() => field.evaluate(async (el, family) => {
    const text = el instanceof HTMLInputElement ? el.value : el.textContent!;
    const font = `${getComputedStyle(el).fontWeight} 16px "${family}"`;
    // check() alone also succeeds when no face matches. Only query already loaded glyphs.
    if (!text || !document.fonts.check(font, text)) return false;
    for (const glyph of text) {
      if (!(await document.fonts.load(font, glyph)).length) return false;
    }
    return true;
  }, family)).toBe(true);
}

test("journal: a font-only preview edit survives reopening and reaches readers only on confirmation", async ({ page, browser }) => {
  await unlockNotes(page);
  const title = "春日来信";
  const body = "山下的桃花开了";
  const path = await writeDraft(page, title, body);
  const guest = await browser.newContext();
  try {
    await expect(fontOption(page, "默认")).toBeChecked();
    await confirm(page, "发布", "确认发布");
    const reader = await guest.newPage();
    const requests: string[] = [];
    reader.on("request", request => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/fonts/")) requests.push(pathname);
    });
    const published = reader.locator("article");
    async function expectOriginal() {
      await reader.goto(path);
      await expect(published).toHaveAttribute("data-font", "default");
      await expect(published.locator("h1")).toHaveText(title);
      await expect(published.locator(".note-text p")).toHaveText(body);
      await reader.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(requests).toEqual([]);
    }
    await expectOriginal();

    const heading = page.getByLabel("标题", { exact: true });
    const paragraph = page.getByLabel("正文", { exact: true }).locator("p");
    await fontOption(page, "文楷").click();
    await expectNoteFont(heading, "LXGW WenKai Screen");
    await expectNoteFont(paragraph, "LXGW WenKai Screen");
    await button(page, "预览").click();
    const preview = page.locator("article");
    await expect(preview).toHaveAttribute("data-font", "wenkai");
    await page.setViewportSize({ width: 390, height: 844 });
    await fontOption(page, "汇文明朝").click();
    await expect(preview.locator("h1")).toHaveText(title);
    await expect(preview.locator(".note-text p")).toHaveText(body);
    await expectNoteFont(preview.locator("h1"), "Huiwen-mincho");
    await expectNoteFont(preview.locator(".note-text p"), "Huiwen-mincho");
    await expectPageToFit(page);
    await expect(button(page, "更新公开稿")).toBeEnabled();
    await page.reload();
    await expect(fontOption(page, "汇文明朝")).toBeChecked();
    await expect(heading).toHaveValue(title);
    await expect(paragraph).toHaveText(body);
    await expectNoteFont(paragraph, "Huiwen-mincho");
    await expectOriginal();
    await confirm(page, "更新公开稿", "确认更新");
    await reader.reload();
    await expect(published).toHaveAttribute("data-font", "huiwen");
    await expectNoteFont(published.locator("h1"), "Huiwen-mincho");
    await expectNoteFont(published.locator(".note-text p"), "Huiwen-mincho");
    expect(requests).toContain("/fonts/huiwen.css");
  } finally {
    await guest.close();
    const resource = `/api/v1/workspace${path}`;
    let current = await (await page.request.get(resource)).json();
    if (current.state !== "draft") {
      const withdrawn = await page.request.post(`${resource}/withdraw`, { data: { revision: current.revision } });
      expect(withdrawn.ok()).toBe(true);
      current = await withdrawn.json();
    }
    const removed = await page.request.delete(resource, { data: { revision: current.revision } });
    expect(removed.status()).toBe(204);
  }
});

test("journal: protect edits across devices, navigation and session lock", async ({ page, browser }) => {
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await mobile.newPage();
  try {
    await unlockNotes(page);
    const path = await writeDraft(page, "", "一篇没有标题的小记");
    await unlockNotes(phone);
    await phone.getByRole("link", { name: /一篇没有标题的小记/ }).click();
    await expect(phone.getByLabel("正文", { exact: true })).toHaveText("一篇没有标题的小记");
    const remove = await button(phone, "删除草稿").boundingBox();
    const navigation = await phone.getByRole("navigation").boundingBox();
    expect(remove!.y).toBeGreaterThanOrEqual(navigation!.y + navigation!.height);
    expect(remove!.y + remove!.height).toBeLessThanOrEqual(phone.viewportSize()!.height);
    await button(phone, "预览").click();
    await expect(phone.locator("article h1 time")).toBeVisible();
    await button(phone, "继续编辑").click();
    await page.getByLabel("正文", { exact: true }).fill("电脑上先保存的文字");
    await button(page, "保存草稿").click();
    await expect(page.getByText("已保存", { exact: false })).toBeVisible();
    await phone.getByLabel("正文", { exact: true }).fill("手机上想起的一段话");
    await phone.getByRole("link", { name: "工具箱" }).click();
    await phone.getByRole("dialog").getByRole("button", { name: "继续编辑" }).click();
    await expect(phone.getByLabel("正文", { exact: true })).toHaveText("手机上想起的一段话");
    await button(phone, "锁定工作台").click();
    await phone.getByRole("dialog").getByRole("button", { name: "继续编辑" }).click();
    await button(phone, "保存草稿").click();
    await expect(button(phone, "另存为新草稿")).toBeVisible();
    await expect(phone.getByLabel("正文", { exact: true })).toHaveText("手机上想起的一段话");
    await button(phone, "另存为新草稿").click();
    await expect(phone).not.toHaveURL(`/workspace${path}`);
    await expect(phone.getByLabel("正文", { exact: true })).toHaveText("手机上想起的一段话");
    await page.reload();
    await expect(page.getByLabel("正文", { exact: true })).toHaveText("电脑上先保存的文字");
    await button(phone, "预览").click();
    await expect(phone.locator("article")).toContainText("手机上想起的一段话");
    await expectPageToFit(phone);
    const tab = await mobile.newPage();
    await tab.goto("/workspace");
    await button(tab, "锁定工作台").click();
    await expect(phone.getByLabel("站长口令")).toBeVisible();
    await expect(phone.locator("article")).toHaveCount(0);
    await phone.reload();
    await expect(phone.getByLabel("站长口令")).toBeVisible();
    await expect(phone.getByLabel("正文", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("正文", { exact: true })).toHaveText("电脑上先保存的文字");
  } finally { await mobile.close(); }
});

test("journal: untitled notes have a date permalink and render as text; locking drops unsaved text", async ({ page }) => {
  await unlockNotes(page);
  const literal = "我在手册中看到了 <strong>这行字</strong>。";
  const path = await writeDraft(page, "", literal);
  await confirm(page, "发布", "确认发布");
  await setHomeNote(page, path, true);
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
  await expect(page.getByLabel("正文", { exact: true })).toHaveText(literal);
  await confirm(page, "删除草稿", "确认删除");
});

async function tool(page: Page, category: string, option: string) {
  await button(page, category).click();
  await page.getByRole("menuitem", { name: option, exact: true }).click();
}

test("journal: typing during the first autosave survives the new permalink and the next save", async ({ page }) => {
  await unlockNotes(page);
  await beginNote(page);
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  let creates = 0;
  await page.route("**/api/v1/workspace/notes", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    creates++;
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  const body = page.getByRole("textbox", { name: "正文", exact: true });
  try {
    await body.fill("翻过一页");
    await expect(page.getByText(/保存中…/)).toBeVisible();
    await page.keyboard.press("End");
    await page.keyboard.insertText("，灯还亮着。");
  } finally { release(); }
  await expect(page).toHaveURL(/\/workspace\/notes\/[a-z0-9]{12}$/);
  await expect(body).toBeFocused();
  await expect(page.locator(".note-state")).toContainText("已保存");
  expect(creates).toBe(1);
  await page.reload();
  await expect(body).toHaveText("翻过一页，灯还亮着。");
  await expect(button(page, "发布")).toBeEnabled();
});

test("journal: a phone font change during the first save survives the new permalink", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await unlockNotes(page);
  await beginNote(page);
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/api/v1/workspace/notes", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  const body = page.getByRole("textbox", { name: "正文", exact: true });
  try {
    // 〇 lives in a small subset that must still be available under font-src 'self'.
    await body.fill("二〇二六年，夜色正好");
    await button(page, "保存草稿").click();
    await expect(page.locator(".note-state")).toContainText("保存中…");
    await fontOption(page, "漫黑").click();
    await expect(fontOption(page, "漫黑")).toBeChecked();
  } finally { release(); }
  await expect(page).toHaveURL(/\/workspace\/notes\/[a-z0-9]{12}$/);
  await expect(page.locator(".note-state")).toContainText("已保存");
  await page.reload();
  await expect(fontOption(page, "漫黑")).toBeChecked();
  await expect(body).toHaveText("二〇二六年，夜色正好");
  await expectNoteFont(body.locator("p"), "LXGW Marker Gothic");
  await expectPageToFit(page);
  await fontOption(page, "漫黑").press("ArrowRight");
  await expect(fontOption(page, "默认")).toBeChecked();
  await button(page, "保存草稿").click();
  await expect(page.locator(".note-state")).toContainText("已保存");
  await page.reload();
  await expect(fontOption(page, "默认")).toBeChecked();
  await expect(body.locator("p")).not.toHaveCSS("font-family", /LXGW Marker Gothic/);
  await confirm(page, "删除草稿", "确认删除");
});

test("journal: selection tools, keyboard commands, Markdown paste and revision history", async ({ page, context }) => {
  await page.clock.install();
  await unlockNotes(page);
  await beginNote(page);
  const body = page.getByRole("textbox", { name: "正文", exact: true });
  await body.click();
  await page.keyboard.type("/h2");
  await expect(page.getByRole("menuitem", { name: "二级标题" })).toBeVisible();
  await page.clock.fastForward(3000);
  await expect(page.locator(".note-state")).toContainText("未保存");
  await expect(page).toHaveURL(/\/workspace\/notes\/new$/);
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("沿河");
  await expect(body.locator("h2")).toHaveText("沿河");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("晚风");
  await page.keyboard.press("Shift+Home");
  const bubble = page.getByRole("group", { name: "文字格式" });
  await bubble.getByRole("button", { name: "粗体" }).click();
  await expect(body.locator("strong")).toHaveText("晚风");
  await button(page, "撤销").click();
  await expect(body.locator("strong")).toHaveCount(0);
  await button(page, "重做").click();
  await expect(body.locator("strong")).toHaveText("晚风");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("### 桥头\n\n> 海棠花开\n\n- [x] 买书\n- [ ] 还书"));
  await page.keyboard.press("Control+v");
  await expect(body.locator("blockquote")).toHaveText("海棠花开");
  await expect(body.getByRole("checkbox").last()).not.toBeChecked();
  await body.getByRole("checkbox").last().check();
  await page.keyboard.press("Control+s");
  await expect(page.locator(".note-state")).toContainText("已保存");
  await page.reload();
  await expect(body.locator("h3")).toHaveText("桥头");
  await expect(body.getByRole("checkbox").last()).toBeChecked();
});

test("journal: editing legacy prose keeps Markdown and HTML examples literal", async ({ page }) => {
  await unlockNotes(page);
  const path = "/api/v1/workspace/notes";
  const body = "# 字面标题\n**普通星号**\n\n<strong>原样</strong>";
  const response = await page.request.post(path, { data: { title: "旧记录", body } });
  expect(response.status()).toBe(201);
  const original = await response.json();
  await page.goto(`/workspace/notes/${original.code}`);
  const field = page.getByRole("textbox", { name: "正文", exact: true });
  await expect(field.locator("p")).toHaveCount(2);
  await expect(field.locator("p").first()).toHaveText("# 字面标题\n**普通星号**", { useInnerText: true });
  await expect(field.locator("h2,strong")).toHaveCount(0);
  await page.getByLabel("标题", { exact: true }).fill("旧记录补遗");
  await button(page, "保存草稿").click();
  await expect(page.locator(".note-state")).toContainText("已保存");
  const saved = await (await page.request.get(`${path}/${original.code}`)).json();
  expect(saved.body).toBe(body);
  expect(saved.revision).toBe(original.revision + 1);
  await page.reload();
  await expect(field).toContainText("<strong>原样</strong>");
});

test("journal: import, export and publish formatted text without executing pasted HTML", async ({ page, browser }) => {
  await unlockNotes(page);
  await beginNote(page);
  const text = ["# 纸上的星空", "## 观测记录", "**北斗** *行星* <u>小行星</u> ~~雨~~ ==晴== `alt` [星图](https://example.test)",
    "---", "1. 找到北方\n2. 记下坐标", "- 相机\n- 三脚架", "| 日期 | 天气 |\n|---|---|\n| 周五 | 晴 |",
    "```js\nconst sky = 'clear'\n```", "行内 $x^2$", "$$\ny=x^2\n$$", "<script>禁止执行</script>"].join("\n\n");
  const file = { name: "星空.md", mimeType: "text/markdown", buffer: Buffer.from(text) };
  const selectFile = page.waitForEvent("filechooser");
  await tool(page, "Markdown", "导入 Markdown");
  await (await selectFile).setFiles(file);
  await button(page, "确认导入").click();
  await expect(page.getByLabel("标题", { exact: true })).toHaveValue("纸上的星空");
  await expect(page.locator(".note-state")).toContainText("已保存");
  const path = new URL(page.url()).pathname.replace("/workspace", "");
  const download = page.waitForEvent("download");
  await tool(page, "Markdown", "导出 Markdown");
  const md = await readFile(await (await download).path(), "utf8");
  expect(md).toContain("# 纸上的星空");
  expect(md).toContain("**北斗**");
  expect(md).toContain("https://example.test");
  await button(page, "预览").click();
  await expect(page.locator("article table")).toContainText("周五");
  await expect(page.locator("article .katex")).toHaveCount(2);
  await confirm(page, "发布", "确认发布");
  const visitor = await browser.newContext({ viewport: { width: 320, height: 640 } });
  try {
    const reading = await visitor.newPage();
    await reading.goto(path);
    const article = reading.locator("article");
    await expect(article.locator("strong")).toHaveText("北斗");
    await expect(article.locator("em")).toHaveText("行星");
    await expect(article.locator("u")).toHaveText("小行星");
    await expect(article.locator("s")).toHaveText("雨");
    await expect(article.locator("mark")).toHaveText("晴");
    await expect(article.getByRole("link", { name: "星图" })).toHaveAttribute("href", "https://example.test");
    await expect(article.locator("hr")).toHaveCount(1);
    await expect(article.locator("ol li")).toHaveCount(2);
    await expect(article.locator("ul li")).toHaveCount(2);
    await expect(article.locator("table")).toContainText("周五");
    await expect(article.locator("pre code .hljs-keyword")).toHaveText("const");
    await expect(article.locator(".katex")).toHaveCount(2);
    await expect(article).toContainText("<script>禁止执行</script>");
    await expect(article.locator("script")).toHaveCount(0);
    await expectPageToFit(reading);
  } finally { await visitor.close(); }
  await confirm(page, "撤回", "确认撤回");
});

test("journal: inline images, captions and widths follow the published snapshot", async ({ page, browser }) => {
  await unlockNotes(page);
  await beginNote(page);
  const reader = await browser.newContext();
  try {
    const png = await page.getByRole("link", { name: "Noel" }).screenshot();
    const pick = page.waitForEvent("filechooser");
    await tool(page, "插入", "图片");
    await (await pick).setFiles({ name: "sample.png", mimeType: "image/png", buffer: png });
    const image = page.locator("figure img");
    await expect(image).toBeVisible();
    const src = (await image.getAttribute("src"))!;
    expect((await reader.request.get(src)).status()).toBe(404);
    await button(page, "图片设置").click();
    await page.getByLabel("图注", { exact: true }).fill("河边的路牌");
    await page.getByLabel("替代文字").fill("蓝底白字的路牌");
    await page.getByRole("slider").press("Home");
    await button(page, "完成").click();
    await expect(page.locator("figcaption")).toHaveText("河边的路牌");
    await expect(page.locator(".note-state")).toContainText("已保存");
    const path = new URL(page.url()).pathname.replace("/workspace", "");
    await confirm(page, "发布", "确认发布");
    await setHomeNote(page, path, true);
    const guest = await reader.newPage();
    for (const url of [path, "/"]) {
      await guest.goto(url);
      await expect(guest.getByAltText("蓝底白字的路牌")).toBeVisible();
      await expect(guest.locator("figcaption")).toHaveText("河边的路牌");
      expect(await guest.locator("figure").evaluate(el => el.style.width)).toBe("25%");
    }
    expect((await reader.request.get(src)).status()).toBe(200);
    await button(page, "图片设置").click();
    await button(page, "移除图片").click();
    await expect(image).toHaveCount(0);
    await page.getByLabel("正文", { exact: true }).fill("下一稿不含插图。");
    await expect(button(page, "更新公开稿")).toBeEnabled();
    await guest.reload();
    await expect(guest.getByAltText("蓝底白字的路牌")).toBeVisible();
    expect((await reader.request.get(src)).status()).toBe(200);
    await confirm(page, "更新公开稿", "确认更新");
    await guest.reload();
    await expect(guest.locator("article")).toContainText("下一稿不含插图。");
    await expect(guest.locator("figure")).toHaveCount(0);
    expect((await reader.request.get(src)).status()).toBe(404);
    await confirm(page, "撤回", "确认撤回");
  } finally { await reader.close(); }
});

test("journal: pasted and dropped files stay at the insertion point while typing", async ({ page, context }) => {
  await unlockNotes(page);
  await beginNote(page);
  const body = page.getByRole("textbox", { name: "正文", exact: true });
  const png = [...await button(page, "预览").screenshot()];
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await body.click();
  await page.evaluate(async bytes => {
    const image = new Blob([new Uint8Array(bytes)], { type: "image/png" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
  }, png);
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/api/v1/workspace/note-images", async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await page.keyboard.press("Control+v");
    await expect(page.locator(".note-state")).toContainText("正在上传图片");
    await page.keyboard.insertText("图片后的这行字要保留。");
  } finally { release(); }
  await expect(body.locator("figure")).toHaveCount(1);
  await expect(body.locator("p").last()).toHaveText("图片后的这行字要保留。");
  const dataTransfer = await page.evaluateHandle(bytes => {
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array(bytes)], "sample.png", { type: "image/png" }));
    return files;
  }, png);
  const rect = await body.boundingBox();
  await body.dispatchEvent("drop", { dataTransfer, clientX: rect!.x + 8, clientY: rect!.y + 8 });
  await dataTransfer.dispose();
  await expect(body.locator("figure")).toHaveCount(2);
  await expect(page.locator(".note-state")).toContainText("已保存");
  await page.reload();
  await expect(body.locator("figure img")).toHaveCount(2);
  await expect(body).toContainText("图片后的这行字要保留。");
});

test("journal: phone edits a formula and adds a table column without moving the page sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await unlockNotes(page);
  await beginNote(page);
  const body = page.getByRole("textbox", { name: "正文", exact: true });
  await button(page, "插入").click();
  const menu = page.getByRole("menu", { name: "插入", exact: true });
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate(element => {
    const panel = element.parentElement!.getBoundingClientRect();
    return panel.top >= 0 && panel.bottom <= innerHeight;
  })).toBe(true);
  await button(page, "插入").press("ArrowUp");
  await expect(menu.getByRole("menuitem").last()).toBeInViewport();
  await page.keyboard.press("Escape");
  await body.click();
  await tool(page, "插入", "行内公式");
  await page.getByLabel("LaTeX 公式").fill("x^2");
  await button(page, "确定").click();
  await body.locator("[data-type=inline-math]").click();
  await button(page, "编辑行内公式").click();
  await page.getByLabel("LaTeX 公式").fill("x^3");
  await button(page, "确定").click();
  await expect(body.locator("[data-type=inline-math]")).toHaveAttribute("data-latex", "x^3");
  await body.press("End");
  await page.keyboard.press("Enter");
  await tool(page, "插入", "表格");
  await body.locator("td").first().click();
  await page.keyboard.insertText("阴天");
  const row = body.locator("tr").first();
  const before = await row.locator("th,td").count();
  await tool(page, "表格操作", "在右侧插入列");
  await expect(row.locator("th,td")).toHaveCount(before + 1);
  await expect(page.locator(".note-state")).toContainText("已保存");
  await page.reload();
  await expect(body.locator("td").first()).toHaveText("阴天");
  await expect(row.locator("th,td")).toHaveCount(before + 1);
  await expectPageToFit(page);
  await body.locator("td").first().click();
  await page.keyboard.press("Control+End");
  await page.mouse.wheel(0, 2000);
  const remove = button(page, "删除草稿");
  const tools = page.getByRole("group", { name: "写作工具" });
  await expect.poll(async () => {
    const [buttonBox, toolBox] = await Promise.all([remove.boundingBox(), tools.boundingBox()]);
    return buttonBox!.y + buttonBox!.height <= toolBox!.y;
  }).toBe(true);
});
