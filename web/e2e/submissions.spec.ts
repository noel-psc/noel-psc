import { expect, test, type Locator, type Page } from "@playwright/test";
import { setHomeNote } from "./homeNote";

const button = (parent: Page | Locator, name: string) => parent.getByRole("button", { name, exact: true });
const submissionItem = (page: Page, text: string) =>
  page.getByRole("list").getByRole("listitem").filter({ hasText: text });

async function unlock(page: Page) {
  await page.goto("/workspace");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await button(page, "解锁工作台").click();
  await expect(page.getByRole("tab", { name: "小记", selected: true })).toBeVisible();
}

test("submissions: anonymous quote one-click publish and titled Markdown article edited in draft", async ({ page, browser }) => {
  const readerCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const reader = await readerCtx.newPage();
  const quoteEmail = "quote-reader@example.test";
  const quoteBody = "慢慢来，比较快。\n别停下就好。";
  const articleEmail = "article-writer@example.test";
  const articleTitle = "夜行散记";
  const articleBody = "这是一段 **加粗** 的话。\n\n> 一句引用\n\n- 第一点\n- 第二点\n\n<script>window.__xss=1</script> [bad](javascript:alert(1)) [例站](https://example.com)";
  const spamBody = "无意义的广告投放内容";

  try {
    // 1. Visitor submits an untitled anonymous quote with email, verifying theme switch & preview preserve input.
    await reader.goto("/");
    await reader.getByRole("link", { name: "向小记投稿" }).first().click();
    await expect(reader).toHaveURL(/\/submit$/);
    await expect(reader.getByRole("heading", { name: "向小记投稿" })).toBeVisible();

    await reader.getByLabel("正文").fill(quoteBody);
    await reader.getByLabel(/回信邮箱/).fill(quoteEmail);
    await reader.getByRole("button", { name: "外观", exact: true }).click();
    const modeLabel = await reader.locator("html").getAttribute("data-theme") === "dark" ? "白昼" : "夜幕";
    await reader.getByRole("dialog", { name: "外观设置" }).getByRole("button", { name: modeLabel, exact: true }).click();
    await reader.keyboard.press("Escape");
    await expect(reader.getByLabel("正文")).toHaveValue(quoteBody);
    await expect(reader.getByLabel(/回信邮箱/)).toHaveValue(quoteEmail);

    await button(reader, "预览").click();
    await expect(reader.locator("article")).toContainText("慢慢来，比较快。");
    await expect(reader.locator("article")).toContainText("投稿 · 匿名");
    await button(reader, "继续修改").click();

    await button(reader, "提交投稿").click();
    await expect(reader.getByText("已收到，审核通过后会出现在小记中。")).toBeVisible();
    await expect(reader.getByLabel("正文")).toHaveValue("");

    // Pending submission must not appear publicly, and workspace endpoint requires auth.
    await reader.goto("/");
    await expect(reader.getByRole("main")).not.toContainText("慢慢来，比较快。");
    expect((await reader.request.get("/api/v1/workspace/submissions?status=pending")).status()).toBe(401);

    // 2. Owner reviews and one-click publishes the anonymous quote.
    await unlock(page);
    await page.getByRole("tab", { name: "投稿" }).click();
    const quoteCard = submissionItem(page, "慢慢来，比较快。");
    await expect(quoteCard).toContainText("投稿 · 匿名");
    await expect(quoteCard.getByRole("link")).toHaveAttribute("href", `mailto:${quoteEmail}`);
    await button(quoteCard, "一键发布").click();
    await button(page.getByRole("dialog"), "确认发布").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("投稿已发布为小记。")).toBeVisible();

    const quotePermalink = await page.getByRole("link", { name: "查看公开稿" }).getAttribute("href");
    expect(quotePermalink).toMatch(/^\/notes\/[a-z0-9]{12}$/);

    // Acceptance adds an archive entry. Only the owner's selection expands the quote.
    await reader.goto("/");
    const archive = reader.locator(".note-archive");
    const quoteLink = archive.getByRole("link", { name: /慢慢来，比较快。/ });
    await expect(quoteLink).toHaveAttribute("href", quotePermalink!);
    await expect(quoteLink).toContainText("投稿 · 匿名");
    await setHomeNote(page, quotePermalink!, true);
    await reader.reload();
    await expect(reader.locator("article")).toContainText("慢慢来，比较快。");
    await expect(reader.locator("article")).toContainText("投稿 · 匿名");
    const feedText = await (await reader.request.get("/api/v1/notes")).text();
    const quoteText = await (await reader.request.get(quotePermalink!)).text();
    for (const payload of [feedText, quoteText]) {
      expect(payload).not.toContain(quoteEmail);
      expect(payload).not.toContain("\"email\"");
    }

    // 3. Visitor submits a titled Markdown article with unsafe HTML/link and a pen name.
    await reader.goto("/submit");
    await reader.getByLabel(/标题/).fill(articleTitle);
    await reader.getByLabel("正文").fill(articleBody);
    await reader.getByLabel(/署名/).fill("青岚");
    await reader.getByLabel(/回信邮箱/).fill(articleEmail);
    await button(reader, "提交投稿").click();
    await expect(reader.getByText("已收到，审核通过后会出现在小记中。")).toBeVisible();

    // 4. Owner imports the article to draft, edits attribution/title, then publishes.
    await page.goto("/workspace?tab=submissions");
    const articleCard = submissionItem(page, articleTitle);
    await expect(articleCard).toContainText("投稿 · 青岚");
    await button(articleCard, "转入草稿").click();
    await expect(page).toHaveURL(/\/workspace\/notes\/[a-z0-9]{12}$/);
    const articlePath = new URL(page.url()).pathname.replace("/workspace", "");

    // Still private before publishing.
    await reader.goto(articlePath);
    await expect(reader.getByRole("heading", { name: "找不到这篇小记" })).toBeVisible();

    await page.getByLabel("投稿署名").fill("青岚子");
    await page.getByLabel("标题", { exact: true }).fill("夜行散记（修订）");
    await button(page, "保存草稿").click();
    await expect(page.getByText("已保存")).toBeVisible();
    await button(page, "发布").click();
    await button(page.getByRole("dialog"), "确认发布").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await reader.goto("/");
    await expect(reader.locator("article")).toContainText("慢慢来，比较快。");
    const articleLink = archive.getByRole("link", { name: /夜行散记（修订）/ });
    await expect(articleLink).toHaveAttribute("href", articlePath);
    await expect(articleLink).toContainText("投稿 · 青岚子");

    // The selected article keeps its formatting and attribution without exposing the author's email.
    await setHomeNote(page, articlePath, true);
    await reader.reload();
    await expect(reader.locator("article h1")).toHaveText("夜行散记（修订）");
    await expect(reader.locator("article")).toContainText("投稿 · 青岚子");
    await expect(reader.locator("article strong")).toHaveText("加粗");
    await expect(reader.locator("article blockquote")).toContainText("一句引用");
    await expect(reader.locator("article li")).toHaveCount(2);
    await expect(reader.locator("article a", { hasText: "例站" })).toHaveAttribute("href", "https://example.com");
    await expect(reader.locator("article a", { hasText: "bad" })).toHaveCount(0);
    expect(await reader.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();

    await expect(quoteLink).toContainText("投稿 · 匿名");
    const articleFeed = await (await reader.request.get("/api/v1/notes")).text();
    expect(articleFeed).not.toContain(articleEmail);
    expect(articleFeed).not.toContain(quoteEmail);
    await setHomeNote(page, articlePath, false);

    // 5. Spam submission: archive and permanently delete.
    await reader.goto("/submit");
    await reader.getByLabel("正文").fill(spamBody);
    await button(reader, "提交投稿").click();
    await expect(reader.getByText("已收到，审核通过后会出现在小记中。")).toBeVisible();

    await page.goto("/workspace?tab=submissions");
    const spamCard = submissionItem(page, spamBody);
    await button(spamCard, "归档").click();
    await expect(spamCard).toHaveCount(0);
    await button(page, "已归档").click();
    const archivedSpam = submissionItem(page, spamBody);
    await button(archivedSpam, "删除").click();
    await button(page.getByRole("dialog"), "确认删除").click();
    await expect(archivedSpam).toHaveCount(0);

    // 6. Delete an accepted submission record without deleting its published note.
    await button(page, "已采纳").click();
    const acceptedQuote = submissionItem(page, "慢慢来，比较快。");
    await expect(acceptedQuote).toContainText("已发布");
    await button(acceptedQuote, "删除记录").click();
    await expect(page.getByRole("dialog")).toContainText("不会删除已经生成的小记");
    await button(page.getByRole("dialog"), "确认删除").click();
    await expect(acceptedQuote).toHaveCount(0);

    await reader.goto(quotePermalink!);
    await expect(reader.locator("article")).toContainText("慢慢来，比较快。");
    await expect(reader.locator("article")).toContainText("投稿 · 匿名");

    // 7. Locking workspace hides submission moderation.
    await button(page, "锁定工作台").click();
    await expect(page.getByLabel("站长口令")).toBeVisible();
    await expect(page.getByRole("tab", { name: "投稿" })).toHaveCount(0);
    expect((await page.request.get("/api/v1/workspace/submissions?status=pending")).status()).toBe(401);
  } finally {
    await readerCtx.close();
  }
});
