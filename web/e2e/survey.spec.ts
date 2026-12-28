import { expect, test, type Page } from "@playwright/test";
import { expectPageToFit } from "./layout";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const reason = (page: Page) => page.getByRole("textbox", { name: "哪里没达到你的预期？" });
const rate = (page: Page, n: number) => page.getByRole("radio", { name: `${n} 分`, exact: true }).check();
const consent = (page: Page) => page.getByLabel("我已阅读以上说明，同意参与");

async function unlock(page: Page) {
  await page.goto("/workspace");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await button(page, "解锁工作台").click();
  await expect(button(page, "新建")).toBeVisible();
}

async function compose(page: Page) {
  await unlock(page);
  await button(page, "新建").click();
  await page.getByRole("menuitem", { name: "新建问卷" }).click();
  await page.getByLabel("问卷标题", { exact: true }).fill("工作坊反馈");
  await page.getByLabel("页标题", { exact: true }).fill("活动体验");
  await button(page, "添加评分题").click();
  await page.getByLabel("第 1 题题干").fill("你对工作坊满意吗？");
  await button(page, "添加问答题").click();
  await page.getByLabel("第 2 题题干").fill("哪里没达到你的预期？");
  await page.getByRole("combobox", { name: "显示条件" }).selectOption({ index: 1 });
  await expect(page.getByLabel("追问阈值")).toHaveValue("2");
  await page.keyboard.press("Control+s");
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/tools\/survey\/[0-9a-f-]{36}$/);
}

test("private draft, independent trial, delivery retry and final-path counts across hosts", async ({ page, browser }) => {
  const reader = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const phone = await reader.newPage();
    await phone.goto("/tools");
    await expect(phone.getByRole("link", { name: "问卷", exact: true })).toHaveCount(0);
    await compose(page);
    const privateUrl = page.url();
    await expectPageToFit(page);
    await phone.goto(privateUrl);
    await expect(phone.getByLabel("站长口令")).toBeVisible();
    await expect(phone.getByText("工作坊反馈")).toHaveCount(0);
    const submissions: string[] = [];
    page.on("request", req => { if (req.url().includes("/api/v1/forms/")) submissions.push(req.url()); });
    await button(page, "预览与试填").click();
    await expect(page.getByRole("heading", { name: "受访者预览" })).toBeVisible();
    await expect(button(page, "添加评分题")).toBeHidden();
    await rate(page, 2);
    await reason(page).fill("试填文字");
    await button(page, "电脑").click();
    await expect(reason(page)).toHaveValue("试填文字");
    await button(page, "提交问卷").click();
    await expect(page.getByRole("heading", { name: "试填完成" })).toBeVisible();
    await button(page, "返回编辑").click();
    await expect(page.getByLabel("第 2 题题干")).toBeVisible();
    expect(submissions).toEqual([]);
    await button(page, "发放管理").click();
    await page.getByLabel("用途与联系方式").fill("活动组收集工作坊反馈，请在活动群联系组织者。");
    await page.route("**/batches", async route => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    }, { times: 1 });
    await button(page, "确认发布").click();
    await button(page, "重试发布").click();
    const invitation = await page.getByLabel("填写链接", { exact: true }).inputValue();
    expect(new URL(invitation).hostname).toBe("q.localhost");
    await button(page, "查看结果").click();
    await expect(page.getByText("已回收 0 份")).toBeVisible();
    await expect(page.getByText("作答率 —（无适用答卷）")).toHaveCount(2);
    const privateRequests: string[] = [];
    phone.on("request", req => { if (req.url().includes("/workspace")) privateRequests.push(req.url()); });
    await phone.goto(invitation);
    await expect(phone.getByRole("heading", { name: "工作坊反馈" })).toBeVisible();
    await expect(phone.getByRole("navigation")).toHaveCount(0);
    await expectPageToFit(phone);
    await button(phone, "提交问卷").click();
    await expect(phone.getByText(/请先确认参与意愿/)).toBeVisible();
    await consent(phone).check();
    await rate(phone, 2);
    await reason(phone).fill("不该交回的文字");
    await phone.reload();
    await expect(reason(phone)).toHaveValue("不该交回的文字");
    await rate(phone, 5);
    await expect(reason(phone)).toHaveCount(0);
    await rate(phone, 2);
    await expect(reason(phone)).toHaveValue("");
    await rate(phone, 5);
    await button(phone, "提交问卷").click();
    await expect(phone.getByRole("heading", { name: "提交成功" })).toBeVisible();

    await phone.goto(invitation);
    await consent(phone).check();
    await rate(phone, 2);
    await button(phone, "提交问卷").click();
    await expect(phone.getByRole("heading", { name: "提交成功" })).toBeVisible();

    await phone.goto(invitation);
    await consent(phone).check();
    await rate(phone, 1);
    await reader.setOffline(true);
    await reason(phone).fill("分组讨论时间太短");
    await expect(button(phone, "提交问卷")).toBeDisabled();
    await reader.setOffline(false);
    // Drop only the acknowledgement. The compiled server must commit before retry.
    let acknowledged = "";
    await phone.route("**/responses", async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: new URL(url.pathname, privateUrl).href,
        headers: { ...route.request().headers(), host: url.host } });
      expect(response.status()).toBe(200);
      acknowledged = (await response.json()).receipt;
      await route.abort();
    }, { times: 1 });
    await button(phone, "提交问卷").click();
    await expect(button(phone, "重试提交")).toBeVisible();
    await phone.reload();
    await button(phone, "重试提交").click();
    await expect(phone.getByRole("heading", { name: "提交成功" })).toBeVisible();
    expect(acknowledged).toBeTruthy();
    await expect(phone.getByText(acknowledged)).toBeVisible();
    expect(privateRequests).toEqual([]);
    await button(page, "刷新结果").click();
    await expect(page.getByText("已回收 3 份")).toBeVisible();
    await expect(page.getByText(/作答率 1\/2/)).toBeVisible();
    await button(page, "查看文字反馈").click();
    await expect(page.getByRole("list", { name: "文字反馈" }).getByRole("listitem")).toHaveText(["分组讨论时间太短"]);
    await page.keyboard.press("Escape");
    await page.reload();
    await button(page, "发放管理").click();
    await expect(page.getByLabel("发放批次").getByRole("option")).toHaveCount(1);
    await button(page, "停止收集").click();
    await button(page, "确认停收").click();
    await expect(button(page, "停止收集")).toHaveCount(0);
    await phone.goto(invitation);
    await expect(phone.getByRole("heading", { name: "问卷已停止收集" })).toBeVisible();
    await page.goto("/workspace?tab=projects");
    await page.locator(`a[href="${new URL(privateUrl).pathname}"]`).click();
    await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue("工作坊反馈");
    await page.getByRole("link", { name: "全部问卷" }).click();
    await expect(page.locator(`a[href="${new URL(privateUrl).pathname}"]`)).toContainText("3 份");
  } finally {
    await reader.close();
  }
});

test("concurrent drafting preserves a copy, lock hides unopened and previewed surveys", async ({ page, context }) => {
  await compose(page);
  const peer = await context.newPage();
  const original = page.url();
  await peer.goto(original);
  await expect(peer.getByLabel("问卷标题", { exact: true })).toHaveValue("工作坊反馈");
  await page.getByLabel("问卷标题", { exact: true }).fill("先保存的稿件");
  await page.keyboard.press("Control+s");
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
  await peer.setViewportSize({ width: 320, height: 690 });
  await peer.getByLabel("问卷标题", { exact: true }).fill("保留我的修改");
  await peer.keyboard.press("Control+s");
  await button(peer, "另存为新问卷").click();
  await expect(peer).not.toHaveURL(original);
  await peer.reload();
  await expect(peer.getByLabel("问卷标题", { exact: true })).toHaveValue("保留我的修改");
  await button(peer, "添加题目").click();
  await button(peer, "添加评分题").click();
  await peer.getByLabel("第 3 题题干").fill("场地怎么样？");
  await peer.keyboard.press("Control+s");
  await expect(peer.getByText("已保存", { exact: true })).toBeVisible();
  await expectPageToFit(peer);
  await button(peer, "预览与试填").click();
  await expect(peer.getByRole("group", { name: "场地怎么样？" })).toBeVisible();
  await expectPageToFit(peer);
  await page.reload();
  await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue("先保存的稿件");
  await button(page, "锁定工作台").click();
  await expect(peer.getByLabel("站长口令")).toBeVisible();
  await expect(peer.getByText("场地怎么样？")).toHaveCount(0);
});
