import { expect, test, type Locator, type Page } from "@playwright/test";
import { setHomeNote } from "./homeNote";
import { expectPageToFit } from "./layout";

const button = (parent: Page | Locator, name: string) => parent.getByRole("button", { name, exact: true });
const inbox = (page: Page, text: string) => page.getByRole("listitem").filter({ has: page.getByText(text, { exact: true }) });
const input = (page: Page) => page.getByRole("textbox", { name: "留言内容" });
const noteOpen = (page: Page) => page.getByRole("checkbox", { name: "允许文章留言" });

async function unlock(page: Page) {
  await page.goto("/workspace");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await button(page, "解锁工作台").click();
  await expect(page.getByRole("tab", { name: "小记", selected: true })).toBeVisible();
}

async function moderate(page: Page) {
  await page.goto("/workspace?tab=messages");
  await expect(button(page, "待审核")).toHaveAttribute("aria-pressed", "true");
}

async function agree(page: Page, action: string, accept: string) {
  await button(page, action).click();
  await button(page.getByRole("dialog"), accept).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function send(page: Page, text: string, privateOnly = false) {
  await input(page).fill(text);
  if (privateOnly) await page.getByRole("checkbox", { name: "只给 Noel 看" }).check();
  await button(page, "发送留言").click();
  await expect(page.getByText(privateOnly ? /私密留言已送达/ : /等待 Noel 审核/)).toBeVisible();
  await expect(input(page)).toHaveValue("");
}

test("guestbook: visitors can only read approved messages, not private replies or email", async ({ page, browser }) => {
  const reader = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const email = "visitor+note@example.test";
  const text = "<strong>下次还会来。</strong>";
  const privateText = "只想请教一下风扇转速。";
  try {
    const guest = await reader.newPage();
    await guest.goto("/");
    await guest.getByRole("navigation").getByRole("link", { name: "留言板" }).click();
    await expect(guest).toHaveURL(/\/guestbook$/);
    await expect(guest.getByRole("heading", { name: "留言板" })).toBeVisible();
    await guest.getByLabel(/邮箱/).fill(email);
    await input(guest).fill("切换时保留的文字");
    await guest.getByRole("button", { name: "外观", exact: true }).click();
    const nextMode = await guest.locator("html").getAttribute("data-theme") === "dark" ? "白昼" : "夜幕";
    await guest.getByRole("dialog", { name: "外观设置" }).getByRole("button", { name: nextMode, exact: true }).click();
    await guest.keyboard.press("Escape");
    await expect(input(guest)).toHaveValue("切换时保留的文字");
    await expect(guest.getByLabel(/邮箱/)).toHaveValue(email);
    await send(guest, text);
    await expect(guest.getByLabel(/邮箱/)).toHaveValue("");
    await guest.getByLabel(/昵称/).fill("南门的同学");
    await guest.getByLabel(/邮箱/).fill("only@example.test");
    await send(guest, privateText, true);
    await guest.reload();
    const beforeReview = await (await guest.request.get("/api/v1/guestbook")).json();
    expect(beforeReview.items).not.toContainEqual(expect.objectContaining({ body: text }));
    expect((await guest.request.get("/api/v1/workspace/messages?status=pending")).status()).toBe(401);
    await unlock(page);
    await page.getByRole("tab", { name: "留言" }).click();
    const personal = inbox(page, privateText);
    await expect(personal).toContainText("南门的同学");
    await expect(personal.getByRole("link")).toHaveAttribute("href", "mailto:only@example.test");
    await expect(button(personal, "公开")).toHaveCount(0);
    await expect(button(personal, "回复")).toHaveCount(0);
    await button(personal, "标为已读").click();
    await expect(personal).toHaveCount(0);
    const entry = inbox(page, text);
    await expect(entry).toContainText("匿名");
    await expect(entry.getByRole("link")).toHaveAttribute("href", "mailto:visitor%2Bnote@example.test");
    await button(entry, "回复").click();
    await page.getByLabel("作者回复").fill("下回见。");
    await button(page, "回复并公开").click();
    await expect(entry).toHaveCount(0);
    await guest.reload();
    const row = guest.getByRole("list", { name: "公开留言" }).getByRole("listitem").filter({ hasText: text });
    await expect(row).toContainText("下回见。");
    await expect(row.locator("strong")).toHaveText("Noel 回复");
    const data = await (await guest.request.get("/api/v1/guestbook")).text();
    for (const value of [email, privateText, "only@example.test", "\"email\""]) expect(data).not.toContain(value);
    await button(page, "已公开").click();
    await button(entry, "隐藏").click();
    await expect(entry).toHaveCount(0);
    await guest.reload();
    await expect(guest.getByRole("heading", { name: "留言板" })).toBeVisible();
    expect(await (await guest.request.get("/api/v1/guestbook")).text()).not.toContain("下回见。");
    await button(page, "已隐藏").click();
    await button(personal, "删除").click();
    await button(page, "取消").click();
    await expect(personal).toBeVisible();
    for (const item of [personal, entry]) {
      await button(item, "删除").click();
      await button(page, "永久删除").click();
      await expect(item).toHaveCount(0);
    }
  } finally { await reader.close(); }
});

test("article messages: per-note switch, separate thread, concurrent moderation, withdrawal and lock", async ({ page, browser, context }) => {
  const reader = await browser.newContext();
  const body = "我也在河边散过步。";
  const title = "小路上的两行脚印";
  try {
    await unlock(page);
    await button(page, "新建").click();
    await page.getByRole("menuitem", { name: "写小记" }).click();
    await page.getByLabel("标题", { exact: true }).fill(title);
    await page.getByLabel("正文", { exact: true }).fill("一行大，一行小。");
    await button(page, "保存草稿").click();
    await expect(noteOpen(page)).not.toBeChecked();
    await agree(page, "发布", "确认发布");
    const path = new URL(page.url()).pathname.replace("/workspace", "");
    const editorPath = page.url();
    const guest = await reader.newPage();
    const thread = `/api/v1${path}/comments`;
    await guest.goto(path);
    await expect(guest.getByRole("heading", { name: title })).toBeVisible();
    for (const [width, height] of [[1440, 900], [1280, 800], [768, 1024], [390, 844], [320, 640]]) {
      await guest.setViewportSize({ width, height });
      for (const theme of ["dark", "light"]) {
        if (await guest.locator("html").getAttribute("data-theme") !== theme) {
          await guest.getByRole("button", { name: "外观", exact: true }).click();
          await guest.getByRole("dialog", { name: "外观设置" })
            .getByRole("button", { name: theme === "dark" ? "夜幕" : "白昼", exact: true }).click();
          await guest.keyboard.press("Escape");
        }
        await expect(guest.locator("html")).toHaveAttribute("data-theme", theme);
        const imprint = await guest.locator("article time").boundingBox();
        const paragraph = await guest.getByText("一行大，一行小。", { exact: true }).boundingBox();
        if (width >= 1280) expect(imprint!.x + imprint!.width).toBeLessThan(paragraph!.x);
        else expect(imprint!.y + imprint!.height).toBeLessThan(paragraph!.y);
        await expect(guest.getByRole("navigation", { name: "本文目录" })).toHaveCount(0);
        await expectPageToFit(guest);
        await expect(guest.getByRole("link", { name: "工作台", exact: true })).toBeVisible();
      }
    }
    await guest.reload();
    await expect(guest.locator("html")).toHaveAttribute("data-theme", "light");
    expect(await (await guest.request.get(thread)).json()).toEqual({ enabled: false, items: [] });
    const first = button(guest, "写下第一条留言");
    await expect(button(guest, "写留言")).toHaveCount(0);
    await expect(first).toHaveCount(0);
    await noteOpen(page).check();
    await expect(noteOpen(page)).toBeChecked();
    await expect(noteOpen(page)).toBeEnabled();
    await expect(page.locator(".note-state")).toHaveText("已发布");
    await guest.reload();
    await expect(first).toBeVisible();
    await expect(guest.getByRole("heading", { name: "留言", exact: true })).toHaveCount(0);
    await expect(guest.getByText("还没有公开留言。")).toHaveCount(0);
    await first.click();
    await expect(input(guest)).toBeFocused();
    await input(guest).fill(body);
    await button(guest, "收起").click();
    await expect(input(guest)).toBeHidden();
    await first.click();
    await expect(input(guest)).toHaveValue(body);
    await send(guest, body);
    await moderate(page);
    const row = inbox(page, body);
    await expect(row).toContainText(title);
    await button(row, "公开").click();
    await expect(row).toHaveCount(0);
    await button(page, "已公开").click();
    const peer = await context.newPage();
    await moderate(peer);
    await button(peer, "已公开").click();
    await button(inbox(peer, body), "回复").click();
    await peer.getByLabel("作者回复").fill("另一个窗口的草稿");
    await button(row, "回复").click();
    await page.getByLabel("作者回复").fill("下次一起去。");
    await button(page, "保存回复").click();
    await expect(row).toContainText("下次一起去。");
    await button(peer, "保存回复").click();
    await expect(peer.getByRole("alert")).toContainText("别处修改");
    await expect(peer.getByLabel("作者回复")).toHaveValue("另一个窗口的草稿");
    await button(peer, "重新读取").click();
    await expect(peer.getByRole("dialog")).toContainText("下次一起去。");
    await expect(peer.getByLabel("作者回复")).toHaveValue("另一个窗口的草稿");
    await guest.reload();
    await expect(guest.getByText("下次一起去。")).toBeVisible();
    await expect(first).toHaveCount(0);
    await expect(guest.getByRole("heading", { name: "留言", exact: true })).toBeVisible();
    await button(guest, "写留言").click();
    await expect(input(guest)).toBeFocused();
    await expect(guest.getByText("下次一起去。")).toBeVisible();
    expect(await (await guest.request.get("/api/v1/guestbook")).text()).not.toContain(body);
    await setHomeNote(page, path, true);
    const homeRequests: string[] = [];
    guest.on("request", req => { if (req.url().endsWith("/comments")) homeRequests.push(req.url()); });
    await guest.goto("/");
    await expect(guest.locator("article")).toContainText(title);
    await expect(guest.getByText(body)).toHaveCount(0);
    expect(homeRequests).toEqual([]);
    await page.goto(editorPath);
    await noteOpen(page).uncheck();
    await expect(noteOpen(page)).not.toBeChecked();
    await expect(noteOpen(page)).toBeEnabled();
    expect(await (await guest.request.get(thread)).json()).toEqual({ enabled: false, items: [] });
    await noteOpen(page).check();
    await expect(noteOpen(page)).toBeChecked();
    await expect(noteOpen(page)).toBeEnabled();
    await guest.goto(path);
    await expect(guest.getByText(body)).toBeVisible();
    await agree(page, "撤回", "确认撤回");
    expect((await guest.request.get(thread)).status()).toBe(404);
    await button(page, "锁定工作台").click();
    await expect(peer.getByLabel("站长口令")).toBeVisible();
    await expect(peer.getByRole("dialog")).toHaveCount(0);
    await expect(peer.getByText(body)).toHaveCount(0);
  } finally { await reader.close(); }
});
