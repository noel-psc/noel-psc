import { expect, test, type Browser, type Page } from "@playwright/test";
import type { components } from "../src/lib/api-schema";
import { setHomeNote } from "./homeNote";

type NoteInput = components["schemas"]["CreateNoteRequest"];

async function openJournal(page: Page, browser: Browser, options?: { javaScriptEnabled: boolean }) {
  const session = await page.request.post("/api/v1/workspace/session", {
    data: { passphrase: process.env.NOEL_E2E_OWNER! },
  });
  expect(session.ok()).toBe(true);
  const guest = await browser.newContext(options);
  const cleanup: Array<() => Promise<void>> = [];

  async function draft(data: NoteInput) {
    const created = await page.request.post("/api/v1/workspace/notes", { data });
    expect(created.status()).toBe(201);
    let current: components["schemas"]["NoteDraft"] = await created.json();
    const path = `/notes/${current.code}`;
    const resource = `/api/v1/workspace${path}`;
    async function change(action: "publish" | "withdraw" | NoteInput) {
      const { revision } = current;
      const result = typeof action === "string"
        ? await page.request.post(`${resource}/${action}`, { data: { revision } })
        : await page.request.put(resource, { data: { ...action, revision } });
      expect(result.ok()).toBe(true);
      current = await result.json();
      return current;
    }
    cleanup.push(async () => {
      if (current.state !== "draft") await change("withdraw");
      const removed = await page.request.delete(resource, { data: { revision: current.revision } });
      expect(removed.status()).toBe(204);
    });
    return { path, publish: () => change("publish"), withdraw: () => change("withdraw"), save: (input: NoteInput) => change(input) };
  }

  async function close() {
    await guest.close();
    for (const remove of cleanup) await remove();
  }
  return { reader: await guest.newPage(), draft, close };
}

test("reading: without JavaScript, the feed and permalinks show only published prose and formatted sections", async ({ page, browser }) => {
  const { reader, draft, close } = await openJournal(page, browser, { javaScriptEnabled: false });
  try {
    const literal = "纸签上写着 <strong>南窗</strong> & **北窗**。";
    const older = await draft({ title: "两扇窗", body: literal });
    const missing = await reader.goto(older.path);
    expect(missing?.status()).toBe(404);
    expect(await missing!.text()).not.toContain("纸签上写着");
    await older.publish();

    const latest = await draft({
      title: "潮汐笔记", author: "石屿",
      document: { type: "doc", content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "满潮" }] },
        { type: "paragraph", content: [
          { type: "text", text: "礁石没入水下。", marks: [{ type: "bold" }] },
          { type: "text", text: "潮位表", marks: [{ type: "link", attrs: { href: "https://example.test/tide" } }] },
        ] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "退潮" }] },
        { type: "codeBlock", content: [{ type: "text", text: "0 < depth && depth < 2" }] },
        { type: "blockMath", attrs: { latex: "h = 2 - t" } },
      ] },
    });
    const { publishedAt } = await latest.publish();
    const date = new Date(publishedAt!).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "long" });
    await latest.save({ title: "私下校对稿", body: "未核实的潮位数据" });
    await setHomeNote(page, latest.path, true);
    const article = reader.getByRole("article");
    for (const url of ["/", `${latest.path}#sec-2`]) {
      const response = await reader.goto(url);
      expect(response?.status()).toBe(200);
      expect(await response!.text()).not.toMatch(/私下校对稿|未核实的潮位数据/);
      await expect(article.getByRole("heading", { level: 1, name: "潮汐笔记" })).toBeVisible();
      await expect(article.getByText(/投稿\s*·\s*石屿/)).toBeVisible();
      await expect(article.locator("time")).toHaveText(date);
      await expect(article.locator("strong")).toHaveText("礁石没入水下。");
      await expect(article.getByRole("link", { name: "潮位表" })).toHaveAttribute("href", "https://example.test/tide");
      await expect(article.locator("pre code")).toHaveText("0 < depth && depth < 2");
      await expect(article.getByText(/h = 2 - t/)).toBeVisible();
      if (url === "/") {
        await expect(article.getByRole("link", { name: "潮汐笔记" })).toHaveAttribute("href", latest.path);
        await expect(reader.getByRole("link", { name: /两扇窗/ })).toHaveAttribute("href", older.path);
      }
    }
    await expect(article.locator(":target")).toHaveText("退潮");
    const contents = article.getByRole("navigation", { name: "本文目录" });
    await contents.getByText("本文目录").click();
    await contents.getByRole("link", { name: "满潮" }).click();
    await expect(article.locator(":target")).toHaveText("满潮");
    const pager = reader.getByRole("navigation", { name: "相邻小记" });
    await pager.getByRole("link", { name: /上一篇.*两扇窗/ }).click();
    await expect(reader).toHaveURL(older.path);
    await expect(article.getByText(literal, { exact: true })).toBeVisible();
    await expect(pager.getByRole("link", { name: /下一篇.*潮汐笔记/ })).toHaveAttribute("href", latest.path);
    await latest.withdraw();
    const withdrawn = await reader.goto(latest.path);
    expect(withdrawn?.status()).toBe(404);
    expect(await withdrawn!.text()).not.toMatch(/礁石没入水下|未核实的潮位数据/);
    const home = await reader.goto("/");
    expect(home?.status()).toBe(200);
    expect(await home!.text()).not.toMatch(/纸签上写着|潮汐笔记|私下校对稿|未核实的潮位数据/);
    await expect(reader.getByRole("heading", { level: 1, name: "小记", exact: true })).toBeVisible();
    await expect(article).toHaveCount(0);
    await reader.getByRole("link", { name: /两扇窗/ }).click();
    await expect(reader).toHaveURL(older.path);
    await expect(article.getByText(literal, { exact: true })).toBeVisible();
  } finally { await close(); }
});

test("reading: direct visits reuse the page and adjacent links fetch only the selected note", async ({ page, browser }) => {
  const { reader, draft, close } = await openJournal(page, browser);
  try {
    const older = await draft({ title: "灯塔来信", body: "海风吹过邮筒。" });
    await older.publish();
    const body = "标签 </script><b>海图</b> 只是原文。" + "潮水退去。".repeat(115) + "远处的海鸥。";
    const latest = await draft({ title: "灯塔回信", body });
    await latest.publish();
    await setHomeNote(page, latest.path, true);
    const requests: string[] = [];
    reader.on("request", request => {
      const { pathname } = new URL(request.url());
      if (request.method() === "GET" && /^\/api\/v1\/notes(?:\/[^/]+)?$/.test(pathname)) requests.push(pathname);
    });

    const home = await reader.goto("/");
    expect(await home!.text()).not.toMatch(/远处的海鸥。|<\/script><b>海图<\/b>/);
    await expect(reader.getByRole("button", { name: "快捷命令" })).toBeVisible();
    await expect(reader.getByRole("link", { name: "继续阅读" })).toHaveAttribute("href", latest.path);
    await expect(reader.locator("article")).not.toContainText("远处的海鸥。");
    const response = await reader.goto(latest.path);
    const html = await response!.text();
    expect(html).toContain("远处的海鸥。</p>");
    expect(html).not.toContain("</script><b>海图</b>");
    const copy = reader.getByRole("button", { name: "复制链接" });
    await expect(copy).toBeVisible();
    await expect(reader.getByText(body, { exact: true })).toBeVisible();
    expect(requests).toEqual([]);

    const pager = reader.getByRole("navigation", { name: "相邻小记" });
    await pager.getByRole("link", { name: /上一篇.*灯塔来信/ }).click();
    await expect(reader).toHaveTitle("灯塔来信 · Noel");
    await expect(reader.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://noel-psc.cn${older.path}`);
    await expect(reader.locator('meta[property="og:title"]')).toHaveAttribute("content", "灯塔来信");
    await expect(reader.getByText("海风吹过邮筒。")).toBeVisible();
    expect(requests).toEqual([`/api/v1${older.path}`]);
    await pager.getByRole("link", { name: /下一篇.*灯塔回信/ }).click();
    await expect(reader).toHaveTitle("灯塔回信 · Noel");
    await expect(reader.getByText(body, { exact: true })).toBeVisible();
    expect(requests).toEqual([`/api/v1${older.path}`, `/api/v1${latest.path}`]);

    await reader.goBack();
    await expect(reader).toHaveURL(older.path);
    await expect(reader).toHaveTitle("灯塔来信 · Noel");
    requests.length = 0;
    await reader.reload();
    await expect(copy).toBeVisible();
    await expect(reader.getByText("海风吹过邮筒。")).toBeVisible();
    expect(requests).toEqual([]);
    await reader.getByRole("link", { name: "工具箱", exact: true }).click();
    await expect(reader).toHaveTitle("工具箱 · Noel");
    await expect(reader.locator('link[rel="canonical"], meta[property^="og:"]')).toHaveCount(0);
    await older.withdraw();
    await reader.goBack();
    await expect(reader.getByRole("heading", { name: "找不到这篇小记" })).toBeVisible();
    await expect(reader.locator("title")).toHaveCount(1);
    await expect(reader.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await expect(reader.getByText("海风吹过邮筒。")).toHaveCount(0);
  } finally { await close(); }
});

for (const width of [1440, 390]) {
  test(`reading: the first paragraph stays in place while scripts load at ${width}px`, async ({ page, browser }) => {
    const { reader, draft, close } = await openJournal(page, browser);
    const { promise, resolve } = Promise.withResolvers<void>();
    try {
      const note = await draft({ title: "河岸笔记", document: { type: "doc", content: [
        { type: "paragraph", content: [{ type: "text", text: "沿岸有两座桥。" }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "石桥" }] },
        { type: "paragraph", content: [{ type: "text", text: "河水安静地流过桥洞。".repeat(30) }] },
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "木桥" }] },
      ] } });
      await note.publish();
      await reader.setViewportSize({ width, height: 800 });
      await reader.route("**/assets/*.js", async route => { await promise; await route.continue(); });
      await reader.goto(note.path, { waitUntil: "commit" });
      const paragraph = reader.getByText("沿岸有两座桥。", { exact: true });
      await expect(paragraph).toBeVisible();
      await reader.evaluate(() => document.fonts.ready.then(() => undefined));
      const before = await paragraph.boundingBox();
      const nav = reader.getByRole("navigation", { name: "主导航" });
      const header = await nav.boundingBox();
      resolve();
      await expect(reader.getByRole("button", { name: "复制链接" })).toBeVisible();
      await expect(paragraph).toBeVisible();
      expect(await paragraph.boundingBox()).toEqual(before);
      expect(await nav.boundingBox()).toEqual(header);
    } finally {
      resolve();
      await close();
    }
  });
}

test("reading: reopening quick commands finds a republished older note by its new title", async ({ page, browser }) => {
  const { reader, draft, close } = await openJournal(page, browser);
  try {
    const older = await draft({ title: "桥边清晨", body: "晨雾刚散。" });
    await older.publish();
    const latest = await draft({ title: "渡口", body: "小船靠岸了。" });
    await latest.publish();
    await setHomeNote(page, latest.path, true);
    await reader.goto("/");
    const open = reader.getByRole("button", { name: "快捷命令" });
    const dialog = reader.getByRole("dialog", { name: "快捷命令" });
    const original = dialog.getByRole("option", { name: /桥边清晨/ });
    await open.click();
    await expect(original).toBeVisible();
    await reader.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await older.save({ title: "桥边黄昏", body: "灯火映在河面。" });
    await older.publish();
    await open.click();
    await dialog.getByRole("combobox").fill("桥边");
    const renamed = dialog.getByRole("option", { name: /桥边黄昏/ });
    await expect(renamed).toBeVisible();
    await expect(original).toHaveCount(0);
    await renamed.click();
    await expect(reader).toHaveURL(older.path);
    await expect(reader.getByRole("heading", { name: "桥边黄昏" })).toBeVisible();
    await expect(reader.getByText("灯火映在河面。")).toBeVisible();
    await reader.goto("/");
    await expect(reader.getByRole("article").getByRole("link", { name: "渡口" })).toHaveAttribute("href", latest.path);
  } finally { await close(); }
});

test("reading: quick commands search the full archive by title and author after a withdrawn selection is republished", async ({ page, browser }) => {
  const { reader, draft, close } = await openJournal(page, browser);
  try {
    const oldest = await draft({ title: "浅滩拾贝", author: "白鹭", body: "在沙里找到一片贝壳。" });
    await oldest.publish();
    for (let index = 1; index <= 16; index++) {
      const entry = await draft({ title: `海边日记 ${index}`, body: "等潮水退去。" });
      await entry.publish();
    }
    const selected = await draft({ title: "出海", body: "清晨从码头出发。" });
    await selected.publish();
    await setHomeNote(page, selected.path, true);
    await reader.goto("/");
    await expect(reader.getByRole("article")).toContainText("清晨从码头出发。");
    await selected.withdraw();
    await selected.publish();
    await reader.reload();
    await expect(reader.getByRole("heading", { name: "小记", exact: true, level: 1 })).toBeVisible();
    await expect(reader.getByRole("article")).toHaveCount(0);
    await expect(reader.getByRole("link", { name: /出海/ })).toHaveAttribute("href", selected.path);

    await reader.getByRole("button", { name: "快捷命令" }).click();
    const dialog = reader.getByRole("dialog", { name: "快捷命令" });
    const query = dialog.getByRole("combobox");
    const result = dialog.getByRole("option", { name: /浅滩拾贝/ });
    await query.fill("拾贝");
    await expect(result).toBeVisible();
    await query.fill("白鹭");
    await expect(result).toBeVisible();
    await result.click();
    await expect(reader).toHaveURL(oldest.path);
    await expect(reader.getByRole("article")).toContainText("在沙里找到一片贝壳。");
  } finally { await close(); }
});
