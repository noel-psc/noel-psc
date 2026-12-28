/// <reference lib="es2024.promise" />
import { expect, test, type Page } from "@playwright/test";
import type { CreateNoteRequest, NoteDraft } from "../src/lib/api";
import { expectPageToFit } from "./layout";
import { setHomeNote } from "./homeNote";

const resource = "/api/v1/workspace/notes";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function journal(page: Page) {
  const unlock = await page.request.post("/api/v1/workspace/session", { data: { passphrase: process.env.NOEL_E2E_OWNER! } });
  expect(unlock.ok()).toBe(true);
  const initial = (await (await page.request.get("/api/v1/notes")).json()).featured?.code;
  const paths: string[] = [];
  async function add(data: CreateNoteRequest, publish = true) {
    const result = await page.request.post(resource, { data });
    expect(result.status()).toBe(201);
    const { code, revision }: NoteDraft = await result.json();
    const path = `/notes/${code}`;
    paths.push(path);
    if (publish) {
      const published = await page.request.post(`${resource}/${code}/publish`, { data: { revision } });
      expect(published.ok()).toBe(true);
    }
    return path;
  }
  async function clean() {
    for (const path of paths) {
      const url = `/api/v1/workspace${path}`;
      let draft: NoteDraft = await (await page.request.get(url)).json();
      if (draft.state !== "draft") {
        draft = await (await page.request.post(`${url}/withdraw`, { data: { revision: draft.revision } })).json();
      }
      expect((await page.request.delete(url, { data: { revision: draft.revision } })).status()).toBe(204);
    }
    if (initial) await setHomeNote(page, `/notes/${initial}`, true);
  }
  if (initial) await setHomeNote(page, `/notes/${initial}`, false);
  return { add, clean };
}

test("home: replacing a selected publication respects a stale tab, filters and cancellation", async ({ page, context, browser }) => {
  const { add, clean } = await journal(page);
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const first = await add({ title: "日照西窗", body: "桌上剩了一盏灯。" });
    const other = await add({ title: "石阶上的青苔", body: "昨天刚下过雨。" });
    await add({ title: "不参加选文", body: "想再写一段。" }, false);
    const reader = await guest.newPage();
    await reader.goto("/");
    await expect(reader.getByRole("link", { name: /日照西窗/ })).toHaveAttribute("href", first);
    await expect(reader.getByRole("article")).toHaveCount(0);
    const stale = await context.newPage();
    await stale.setViewportSize({ width: 320, height: 740 });
    const row = (p: Page, text: string) => p.getByRole("listitem").filter({ hasText: text });
    await stale.goto("/workspace");
    await row(stale, "石阶上的青苔").getByRole("button", { name: "设为首页文章" }).click();
    await expect(stale.getByRole("dialog")).toBeVisible();
    await page.goto("/workspace");
    await expect(row(page, "不参加选文").getByRole("link")).toBeVisible();
    await expect(row(page, "不参加选文").getByRole("button")).toHaveCount(0);
    await row(page, "日照西窗").getByRole("button").press("Enter");
    await button(page, "确认设置").click();
    await expect(row(page, "日照西窗").getByRole("button", { name: "取消首页展示" })).toBeVisible();
    await button(stale, "确认设置").click();
    await button(stale, "重新读取").click();
    await expect(row(stale, "日照西窗").getByRole("button", { name: "取消首页展示" })).toBeVisible();
    await expectPageToFit(stale);
    await reader.reload();
    await expect(reader.getByRole("article")).toContainText("桌上剩了一盏灯。");
    await expect(reader.locator(".note-archive")).not.toContainText("日照西窗");
    await stale.getByRole("searchbox", { name: "搜索小记" }).fill("青苔");
    await row(stale, "石阶上的青苔").getByRole("button").click();
    await expect(stale.getByRole("dialog")).toContainText("日照西窗");
    await button(stale, "确认设置").click();
    await button(stale, "取消首页展示").click();
    await stale.keyboard.press("Escape");
    await reader.reload();
    await expect(reader.getByRole("article").getByRole("link", { name: "石阶上的青苔" })).toHaveAttribute("href", other);
    await button(stale, "取消首页展示").click();
    await button(stale, "确认取消").click();
    await expect(button(stale, "设为首页文章")).toBeVisible();
    await reader.reload();
    await expect(reader.getByRole("article")).toHaveCount(0);
    await expect(reader.getByRole("link", { name: /石阶上的青苔/ })).toHaveAttribute("href", other);
    await expectPageToFit(reader);
  } finally { await guest.close(); await clean(); }
});

test("home: leaving a pending home preview never replaces the next draft preview", async ({ page }) => {
  const { add, clean } = await journal(page);
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  try {
    const path = await add({ title: "窗台", document: { type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "天色渐暗。" }] },
      { type: "paragraph", content: [{ type: "text", text: "雨落了下来。" }] },
    ] }, excerptAfter: 1 }, false);
    await page.goto(`/workspace${path}`);
    await page.route("**/api/v1/workspace/notes/preview", async route => {
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    }, { times: 1 });
    await button(page, "预览").click();
    await button(page, "首页").click();
    await expect(page.getByText("正在生成首页预览…")).toBeVisible();
    await button(page, "继续编辑").click();
    await page.getByLabel("标题", { exact: true }).fill("窗台上的花");
    await button(page, "预览").click();
    const finished = page.waitForResponse("**/api/v1/workspace/notes/preview");
    release();
    await finished;
    await expect(page.locator(".note-state")).toContainText("已保存");
    await expect(page.getByRole("article").getByRole("heading")).toHaveText("窗台上的花");
    await expect(page.getByRole("article")).toContainText("雨落了下来。");
    await expect(button(page, "全文")).toHaveAttribute("aria-pressed", "true");
  } finally { release(); await clean(); }
});

test("home: a movable break survives saving, previews rich blocks, and stays out of the article", async ({ page, browser }) => {
  const { add, clean } = await journal(page);
  const guest = await browser.newContext({ javaScriptEnabled: false });
  try {
    const path = await add({ title: "晚班渡船", document: { type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "雨停了", marks: [{ type: "bold" }] }] },
      { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "还有一班船。" }] }] },
      { type: "paragraph", content: [{ type: "text", text: "码头的钟响了。" }] },
    ] } });
    await setHomeNote(page, path, true);
    await page.goto(`/workspace${path}`);
    const body = page.getByRole("textbox", { name: "正文", exact: true });
    const cut = page.getByRole("separator", { name: "首页分界" });
    async function insert(name: string) {
      await button(page, "插入").click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    }
    await body.getByText("雨停了").click();
    await insert("首页分界");
    await expect(cut).toBeVisible();
    await button(page, "撤销").click();
    await expect(cut).toHaveCount(0);
    await button(page, "重做").click();
    await expect(cut).toBeVisible();
    await body.getByText("还有一班船。").click();
    await insert("首页分界");
    await expect(cut).toHaveCount(1);
    await button(page, "预览").click();
    const preview = page.getByRole("article");
    await expect(preview).toContainText("码头的钟响了。");
    await page.route("**/api/v1/workspace/notes/preview", route => route.abort(), { times: 1 });
    await button(page, "首页").click();
    await button(page, "重试").click();
    await expect(preview.locator("strong")).toHaveText("雨停了");
    await expect(preview.locator("blockquote")).toHaveText("还有一班船。");
    await expect(preview).not.toContainText("码头的钟响了。");
    await button(page, "继续阅读").click();
    await expect(preview).toContainText("码头的钟响了。");
    await expect(button(page, "更新公开稿")).toBeEnabled();
    const reader = await guest.newPage();
    await reader.goto("/");
    await expect(reader.getByRole("article")).toContainText("码头的钟响了。");
    await page.reload();
    await expect(cut).toBeVisible();
    await button(page, "更新公开稿").click();
    await button(page, "确认更新").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const home = await reader.reload();
    expect(await home!.text()).not.toContain("码头的钟响了。");
    await expect(reader.locator("article strong")).toHaveText("雨停了");
    await expect(reader.locator("article blockquote")).toHaveText("还有一班船。");
    await reader.getByRole("link", { name: "继续阅读" }).click();
    await expect(reader).toHaveURL(path);
    await expect(reader.getByRole("article")).toContainText("码头的钟响了。");
    await expect(reader.getByRole("article")).not.toContainText("首页分界");
    await page.setViewportSize({ width: 390, height: 844 });
    await body.getByText("雨停了").click();
    await insert("移除首页分界");
    await expect(cut).toHaveCount(0);
    await button(page, "预览").click();
    await button(page, "首页").click();
    await expect(preview).toContainText("码头的钟响了。");
    await expect(button(page, "继续阅读")).toHaveCount(0);
    await expectPageToFit(page);
    await expect(button(page, "更新公开稿")).toBeEnabled();
  } finally { await guest.close(); await clean(); }
});
