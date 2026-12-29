import { expect, test, type Page } from "@playwright/test";
import { expectPageToFit } from "./layout";
import { button, consent, downloadText, newSurvey, saveDraft, unlock } from "./surveyFlow";

const reason = (page: Page) => page.getByRole("textbox", { name: "哪里没达到你的预期？" });
const rate = (page: Page, n: number) => page.getByRole("radio", { name: `${n} 分`, exact: true }).check();

async function expectRespondentOnly(page: Page, invitation: string, actions: string[] = []) {
  await expect(page).toHaveURL(invitation);
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await expect(page.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^切换到(白昼|夜幕)$/ })).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(actions.length + 1);
  for (const action of actions) await expect(button(page, action)).toBeVisible();
}

async function appendQuestion(page: Page, index: number, kind: string, title: string) {
  await button(page, index === 1 ? "添加第一题" : "添加题目").click();
  await button(page, `添加${kind}题`).click();
  const field = page.getByLabel(`第 ${index} 题题干`, { exact: true });
  await expect(field).toBeFocused();
  await field.fill(title);
}

async function compose(page: Page) {
  await newSurvey(page);
  await page.getByLabel("问卷标题", { exact: true }).fill("工作坊反馈");
  await page.getByLabel("页标题", { exact: true }).fill("活动体验");
  await appendQuestion(page, 1, "评分", "你对工作坊满意吗？");
  await appendQuestion(page, 2, "长答", "哪里没达到你的预期？");
  await button(page, "第 2 题选项").click();
  await button(page, "显示条件").click();
  await expect(page.getByRole("radio", { name: "不超过 2 分" })).toBeChecked();
  await button(page, "应用").click();
  await expect(button(page, "第 2 题显示条件")).toContainText("第 1 题选 1–2 分时显示");
  await saveDraft(page);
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
    await button(page, "提交试填").click();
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
    await button(page, "填写二维码").click();
    await expect(page.getByRole("dialog", { name: "填写二维码" })).toContainText("工作坊反馈");
    await page.keyboard.press("Escape");
    await button(page, "回收数据").click();
    await expect(page.getByText("已回收 0 份")).toBeVisible();
    await expect(page.getByText("作答率 —（无适用答卷）")).toHaveCount(2);
    const privateRequests: string[] = [];
    const respondentOrigin = new URL(invitation).origin;
    phone.on("request", req => {
      const url = new URL(req.url());
      if (url.origin !== respondentOrigin || url.pathname.includes("/workspace")) privateRequests.push(req.url());
    });
    await phone.goto(invitation);
    await expect(phone.getByRole("heading", { name: "工作坊反馈" })).toBeVisible();
    await expectRespondentOnly(phone, invitation, ["提交问卷"]);
    const remember = phone.getByLabel("在本机暂存答案", { exact: true });
    await expect(remember).toBeChecked();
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
    await remember.uncheck();
    await consent(phone).check();
    await rate(phone, 2);
    await reason(phone).fill("共用设备不应记住这次输入");
    await phone.reload();
    await expect(remember).not.toBeChecked();
    await expect(consent(phone)).not.toBeChecked();
    await expect(reason(phone)).toHaveCount(0);
    await remember.check();
    await consent(phone).check();
    await rate(phone, 2);
    await expect(reason(phone)).toHaveValue("");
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
    await expectRespondentOnly(phone, invitation, ["重试提交", "清除本机暂存"]);
    await phone.reload();
    await button(phone, "重试提交").click();
    await expect(phone.getByRole("heading", { name: "提交成功" })).toBeVisible();
    expect(acknowledged).toBeTruthy();
    await expect(phone.getByText(acknowledged)).toBeVisible();
    await expectRespondentOnly(phone, invitation);
    expect(await phone.evaluate(() => localStorage.getItem(`noel_psc:survey:${location.pathname.slice(1)}`))).toBeNull();
    await button(page, "刷新结果").click();
    await expect(page.getByText("已回收 3 份")).toBeVisible();
    await expect(page.getByText(/作答率 1\/2/)).toBeVisible();
    await expect(page.getByText("均分 2.67", { exact: true })).toBeVisible();
    await expect(page.getByText("中位数 2.00", { exact: true })).toBeVisible();
    await expect(page.getByText("样本标准差 2.08", { exact: true })).toBeVisible();
    const asOf = await page.locator(".survey-batches time").getAttribute("datetime");
    await button(page, "导出汇总").click();
    const summary = await downloadText(page, "下载汇总 CSV");
    expect(summary.text).toContain(asOf!);
    expect(summary.text).toContain(",3,3,3,0,0,100%,3,2.67,2.00,2.08,");
    expect(summary.text).toContain(",3,2,1,1,1,50%,");
    expect(summary.text).not.toMatch(/分组讨论时间太短|不该交回的文字|试填文字|提交凭证/);
    expect(summary.text.includes(new URL(invitation).pathname.slice(1))).toBe(false);
    await button(page, "查看文字反馈").click();
    await expect(page.getByRole("list", { name: "文字反馈" }).getByRole("listitem")).toHaveText(["分组讨论时间太短"]);
    await page.keyboard.press("Escape");
    await page.reload();
    await button(page, "发放管理").click();
    await expect(page.getByLabel("发放批次").getByRole("option")).toHaveCount(1);
    await button(page, "停止收集").click();
    await button(page, "确认停收").click();
    await expect(button(page, "停止收集")).toHaveCount(0);
    await expect(button(page, "填写二维码")).toHaveCount(0);
    await phone.goto(invitation);
    await expect(phone.getByRole("heading", { name: "问卷已停止收集" })).toBeVisible();
    await expectRespondentOnly(phone, invitation);
    await page.goto("/workspace?tab=projects");
    await page.locator(`a[href="${new URL(privateUrl).pathname}"]`).click();
    await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue("工作坊反馈");
    await page.getByRole("link", { name: "全部问卷" }).click();
    await expect(page.locator(`a[href="${new URL(privateUrl).pathname}"]`)).toContainText("3 份");
    await page.goto(privateUrl);
    await button(page, "问卷操作").click();
    await button(page, "删除问卷").click();
    await button(page, "永久删除").click();
    await expect(page).toHaveURL(/\/tools\/survey$/);
    await phone.goto(invitation);
    await expect(phone.getByRole("heading", { name: "问卷链接已失效" })).toBeVisible();
    await expectRespondentOnly(phone, invitation);
    expect(privateRequests).toEqual([]);
    await page.goto(privateUrl);
    await expect(page.getByRole("alert")).toContainText("问卷不存在或已被删除");
    await page.getByRole("link", { name: "返回全部问卷" }).click();
    await expect(page.getByRole("link", { name: "空白创建" })).toBeVisible();
  } finally {
    await reader.close();
  }
});

test("a reused feedback form keeps its rules but starts without the original trial, history or collections", async ({ page, browser }) => {
  await compose(page);
  const original = page.url();
  await rate(page, 1);
  await reason(page).fill("原卷试填");
  await button(page, "发放管理").click();
  await page.getByLabel("用途与联系方式").fill("活动后联系组织者。");
  await button(page, "确认发布").click();
  const link = await page.getByLabel("填写链接", { exact: true }).inputValue();
  const phone = await browser.newPage();
  await phone.goto(link);
  await consent(phone).check();
  await rate(phone, 1);
  await reason(phone).fill("原场次反馈");
  await button(phone, "提交问卷").click();
  await expect(phone.getByRole("heading", { name: "提交成功" })).toBeVisible();
  await phone.close();

  await page.setViewportSize({ width: 320, height: 690 });
  const copy = async () => {
    await button(page, "问卷操作").click();
    await button(page, "复制问卷").click();
  };
  await copy();
  await button(page, "取消").click();
  await expect(page).toHaveURL(original);
  await copy();
  await expectPageToFit(page);
  const title = page.getByLabel("新问卷标题");
  await title.fill(" ");
  await expect(button(page, "创建副本")).toBeDisabled();
  await title.fill("下期工作坊反馈");
  await page.route("**/workspace/surveys/*", async route => {
    expect((await route.fetch()).status()).toBe(200);
    await route.abort();
  }, { times: 1 });
  await button(page, "创建副本").click();
  await expect(title).toHaveValue("下期工作坊反馈");
  await button(page, "重试复制").click();
  const editorTitle = page.getByLabel("问卷标题", { exact: true });
  await expect(editorTitle).toHaveValue("下期工作坊反馈");
  await expect(page).not.toHaveURL(original);
  await expect(button(page, "撤销修改")).toBeDisabled();
  await button(page, "预览与试填").click();
  await expect(reason(page)).toHaveCount(0);
  await rate(page, 2);
  await expect(reason(page)).toHaveValue("");
  await button(page, "返回编辑").click();
  await button(page, "回收数据").click();
  await expect(page.getByText(/还没有发放批次/)).toBeVisible();
  await button(page, "设计问卷").click();
  await page.getByLabel("第 2 题题干").fill("下一期你想体验什么？");
  await saveDraft(page);
  await page.getByRole("link", { name: "全部问卷" }).click();
  await expect(page.getByRole("link", { name: /下期工作坊反馈/ })).toHaveCount(1);
  await page.goto(original);
  await expect(editorTitle).toHaveValue("工作坊反馈");
  await expect(page.getByLabel("第 2 题题干")).toHaveValue("哪里没达到你的预期？");
  await button(page, "发放管理").click();
  await expect(page.getByLabel("填写链接", { exact: true })).toHaveValue(link);
  await button(page, "回收数据").click();
  await expect(page.getByText("已回收 1 份")).toBeVisible();
  await button(page, "查看文字反馈").click();
  await expect(page.getByRole("list", { name: "文字反馈" })).toContainText("原场次反馈");
});
test("the private workshop example can be tried without writes and saved as independent drafts", async ({ page }) => {
  await page.goto("/tools/survey/example");
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await expect(page.getByText("周末街拍工作坊")).toHaveCount(0);
  await unlock(page);
  await page.goto("/tools/survey");
  const example = page.getByRole("link", { name: "示例问卷" });
  const title = page.getByLabel("问卷标题", { exact: true });
  const writes: string[] = [];
  page.on("request", req => { if (req.method() !== "GET") writes.push(req.url()); });
  await example.click();
  await expect(title).toHaveValue("周末街拍工作坊");
  await expect(button(page, "发放管理")).toBeDisabled();
  await button(page, "预览与试填").click();
  const route = page.getByRole("textbox", { name: "哪一段路线最值得再走一次？" });
  const suggestion = page.getByRole("textbox", { name: "哪些地方还可以改进？" });
  await expect(route).toHaveCount(0);
  await page.getByRole("radio", { name: "沿河街拍" }).check();
  await route.fill("乍浦路桥");
  await page.getByRole("radio", { name: "线上讲评" }).check();
  await expect(route).toHaveCount(0);
  await page.getByRole("checkbox", { name: "建筑和街道" }).check();
  await rate(page, 2);
  await suggestion.fill("再多讲几张照片");
  await rate(page, 3);
  await expect(suggestion).toHaveCount(0);
  await button(page, "提交试填").click();
  await expect(page.getByRole("heading", { name: "试填完成" })).toBeVisible();
  const review = page.getByRole("region", { name: "作答路径" });
  const skipped = review.getByRole("listitem").filter({ hasText: "哪些地方还可以改进" });
  await expect(skipped).toContainText("未触发");
  await expect(skipped).toContainText("第 4 题选 1–2 分时显示");
  await expect(skipped).toContainText("本次：3 分");
  await expect(review).toContainText("本次：线上讲评");
  await expect(review).not.toContainText(/乍浦路桥|再多讲几张照片/);
  await expect(page.getByText("预演分析记录")).toHaveCount(0);
  await button(page, "返回编辑").click();
  await page.getByRole("link", { name: "全部问卷" }).click();
  await example.click();
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  expect(writes).toEqual([]);
  await button(page, "保存草稿").click();
  await expect(page).toHaveURL(/\/tools\/survey\/[0-9a-f-]{36}$/);
  const original = page.url();
  await button(page, "回收数据").click();
  await expect(page.getByText(/还没有发放批次/)).toBeVisible();
  await page.getByRole("link", { name: "全部问卷" }).click();
  await example.click();
  await title.fill("下一期工作坊");
  await expect(page).toHaveURL(/\/tools\/survey\/[0-9a-f-]{36}$/);
  expect(page.url()).not.toBe(original);
  await page.reload();
  await expect(title).toHaveValue("下一期工作坊");
  await page.goto(original);
  await expect(title).toHaveValue("周末街拍工作坊");
});

test("file review is private, shows conditional questions and creates one draft after a lost acknowledgement", async ({ page }) => {
  await unlock(page);
  await page.goto("/tools/survey");
  const writes: string[] = [];
  const external: string[] = [];
  page.on("request", req => {
    if (req.method() === "PUT") writes.push(req.url());
    if (new URL(req.url()).host === "example.invalid") external.push(req.url());
  });
  await button(page, "导入问卷").click();
  const source = page.getByLabel("文稿内容");
  const text = ["# 读书会", "> survey:1", "", "## 活动回访", "", "### [single title required] 参加方式？",
    "- onsite: 到场", "- remote: 线上", "", "### [short page] 最想去哪个场地？", "> when title = onsite",
    "", "### [long notes] 插图 ![封面](https://example.invalid/cover.jpg)"].join("\n");
  const choose = async () => {
    const chooser = page.waitForEvent("filechooser");
    await button(page, "选择文件").click();
    await (await chooser).setFiles({ name: "读书会.md", mimeType: "text/markdown", buffer: Buffer.from(text) });
    await expect(source).toHaveValue(text);
  };
  await choose();
  await button(page, "预览导入").click();
  const review = page.getByRole("region", { name: "整卷预览" });
  await expect(review).toContainText("最想去哪个场地？");
  await expect(review).toContainText("第 1 题选「到场」时显示");
  await expect(review).toContainText("![封面](https://example.invalid/cover.jpg)");
  await expect(review.locator("a, img")).toHaveCount(0);
  await button(page, "返回修改").click();
  await expect(source).toHaveValue(text);
  await source.fill(text.replace("title = onsite", "title = missing") + "\n".repeat(50));
  await button(page, "预览导入").click();
  await button(page, "第 11 行").click();
  expect(await source.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe("> when title = missing");
  const located = await source.evaluate((el: HTMLTextAreaElement) => {
    const style = getComputedStyle(el);
    // The first eleven lines of this desktop sample fit without wrapping.
    const height = parseFloat(style.lineHeight);
    const top = parseFloat(style.paddingTop) + 10 * height - el.scrollTop;
    return top >= 0 && top + height <= el.clientHeight;
  });
  expect(located).toBe(true);
  await expect(button(page, "导入为新问卷")).toHaveCount(0);
  await choose();
  await button(page, "预览导入").click();
  expect(writes).toEqual([]);
  await page.route("**/workspace/surveys/*", async route => {
    expect((await route.fetch()).status()).toBe(200);
    await route.abort();
  }, { times: 1 });
  await button(page, "导入为新问卷").click();
  await expect(review).toContainText("读书会");
  await button(page, "重试导入").click();
  await button(page, "编辑问卷").click();
  await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue("读书会");
  expect(writes).toHaveLength(2);
  expect(writes[1]).toBe(writes[0]);
  expect(external).toEqual([]);
  await page.getByRole("button", { name: /^大纲/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /最想去哪个场地/ }).click();
  await expect(page.getByLabel("第 2 题题干", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: /^大纲/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /参加方式/ }).click();
  await expect(page.getByLabel("第 1 题题干", { exact: true })).toBeFocused();
  await page.getByRole("radio", { name: "到场" }).check();
  await expect(page.getByRole("textbox", { name: "最想去哪个场地？" })).toBeVisible();
});

test("mobile JSON and Markdown downloads round trip the edited definition without a response or publication", async ({ page }) => {
  await unlock(page);
  await page.goto("/tools/survey/example");
  await page.getByRole("radio", { name: "沿河街拍" }).check();
  await page.getByRole("textbox", { name: "哪一段路线最值得再走一次？" }).fill("仅属于试填的回答");
  await page.setViewportSize({ width: 320, height: 720 });
  const title = page.getByLabel("问卷标题", { exact: true });
  await title.fill("街拍/试稿");
  await button(page, "问卷操作").click();
  const json = await downloadText(page, "导出 JSON");
  expect(json.name).toBe("街拍_试稿.json");
  expect(Object.keys(JSON.parse(json.text)).sort()).toEqual(["format", "pages", "title"]);
  expect(json.text).not.toContain("仅属于试填的回答");
  await saveDraft(page);
  const original = page.url();
  await button(page, "问卷操作").click();
  const md = await downloadText(page, "导出 Markdown");
  expect(md.name).toBe("街拍_试稿.md");
  expect(md.text).toContain("> when session = walk");
  expect(md.text).not.toContain("仅属于试填的回答");
  const copies = new Set([original]);
  for (const data of [json, md]) {
    await page.getByRole("link", { name: "全部问卷" }).click();
    await button(page, "导入问卷").click();
    await page.getByLabel("文稿内容").fill(data.text);
    await button(page, "预览导入").click();
    await expect(page.getByRole("region", { name: "整卷预览" })).toContainText("第 4 题选 1–2 分时显示");
    await expectPageToFit(page);
    await button(page, "导入为新问卷").click();
    await button(page, "编辑问卷").click();
    await expect(title).toHaveValue("街拍/试稿");
    expect(copies.has(page.url())).toBe(false);
    copies.add(page.url());
    await button(page, "问卷操作").click();
    const roundTrip = await downloadText(page, "导出 JSON");
    expect(JSON.parse(roundTrip.text)).toEqual(JSON.parse(json.text));
    await button(page, "回收数据").click();
    await expect(page.getByText(/还没有发放批次/)).toBeVisible();
  }
  await button(page, "设计问卷").click();
  await title.fill("只改副本");
  await saveDraft(page);
  await page.goto(original);
  await expect(title).toHaveValue("街拍/试稿");
});

test("an invalid import, cancel or workspace lock cannot expose the source or create a draft", async ({ page, context }) => {
  await unlock(page);
  const peer = await context.newPage();
  await peer.goto("/tools/survey");
  await page.goto("/tools/survey");
  const writes: string[] = [];
  page.on("request", r => { if (r.method() === "PUT") writes.push(r.url()); });
  await button(page, "导入问卷").click();
  await page.getByText("模板与格式说明").click();
  const template = await downloadText(page, "JSON 模板");
  const source = page.getByLabel("文稿内容");
  await source.fill(template.text.replace('"required": true', '"required": true, "required": false'));
  await button(page, "预览导入").click();
  await expect(page.getByRole("alert")).toContainText("pages[0].questions[0].required");
  await button(page, "取消").click();
  await button(page, "导入问卷").click();
  await expect(source).toHaveValue("");
  await source.fill(template.text);
  await button(page, "预览导入").click();
  await expect(page.getByRole("dialog")).toContainText("城市观察体验回访");
  await button(peer, "锁定工作台").click();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("城市观察体验回访")).toHaveCount(0);
  expect(writes).toEqual([]);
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
  await appendQuestion(peer, 3, "评分", "场地怎么样？");
  await peer.keyboard.press("Control+s");
  await expect(peer.getByText("已保存", { exact: true })).toBeVisible();
  await expectPageToFit(peer);
  await button(peer, "预览与试填").click();
  await expect(peer.getByRole("group", { name: "场地怎么样？" })).toBeVisible();
  await expectPageToFit(peer);
  await page.reload();
  await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue("先保存的稿件");
  const menu = await context.newPage();
  await menu.goto(original);
  await menu.getByRole("button", { name: /^大纲/ }).click();
  await expect(menu.getByRole("dialog")).toContainText("哪里没达到你的预期？");
  await button(page, "锁定工作台").click();
  await expect(menu.getByLabel("站长口令")).toBeVisible();
  await expect(menu.getByRole("dialog")).toHaveCount(0);
  await expect(peer.getByLabel("站长口令")).toBeVisible();
  await expect(peer.getByText("场地怎么样？")).toHaveCount(0);
});

test("single-choice follow-ups keep their option identity through editing, filling and frozen results", async ({ page, browser }) => {
  await newSurvey(page);
  await page.getByLabel("问卷标题", { exact: true }).fill("活动报名反馈");
  await appendQuestion(page, 1, "单选", "你怎么参加？");
  const first = page.getByLabel("第 1 题选项 1", { exact: true });
  await first.fill("线下");
  await first.press("Enter");
  const second = page.getByLabel("第 1 题选项 2", { exact: true });
  await expect(second).toBeFocused();
  await second.fill("线上");
  await page.getByLabel("第 1 题选项 3", { exact:true }).fill("另约时间");
  await appendQuestion(page, 2, "短答", "在哪个校区？");
  await button(page, "第 2 题选项").click();
  await button(page, "显示条件").click();
  await page.getByLabel("触发选项").selectOption({ label: "线下" });
  await button(page, "应用").click();
  await first.fill("到场");
  await button(page, "下移第 1 题选项 1").click();
  await expect(second).toHaveValue("到场");
  const rule = button(page, "第 2 题显示条件");
  await expect(rule).toContainText("到场");
  await page.setViewportSize({ width: 390, height: 844 });
  // In one column the rule is beside the insertion point, not below the question.
  await expect(page.locator(".sq-app")).toHaveAttribute("data-split", "false");
  await page.getByLabel("第 1 题选项 3", { exact: true }).focus();
  await expect(rule).toBeVisible();
  const rulePosition = await rule.boundingBox();
  await rule.click();
  await expect(page.getByRole("dialog", { name: "第 2 题的显示条件" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect((await rule.boundingBox())?.y).toBe(rulePosition?.y);
  await button(page, "第 1 题选项 2操作").click();
  await button(page, "删除第 1 题选项 2").click();
  await expect(page.getByRole("dialog")).toContainText("第 2 题引用了它");
  await button(page, "删除并解除条件").click();
  await expect(button(page, "第 2 题显示条件")).toHaveCount(0);
  await button(page, "撤销修改").click();
  await expect(rule).toContainText("到场");
  await page.setViewportSize({ width: 1280, height: 820 });
  await appendQuestion(page, 3, "多选", "期待哪些环节？");
  await page.getByLabel("第 3 题选项 1", { exact: true }).fill("讨论");
  const b = page.getByLabel("第 3 题选项 2", { exact: true });
  await b.fill("讨论");
  await saveDraft(page);
  await button(page, "发放管理").click();
  await expect(page.getByRole("alert")).toContainText(/第 3 题.*选项.*重复/);
  await expect(button(page, "确认发布")).toHaveCount(0);
  await button(page,"设计问卷").click();
  await b.fill("讲评");
  await saveDraft(page);
  const trial = page.getByRole("complementary", { name: "实时试填区" });
  const campus = trial.getByRole("textbox", { name: "在哪个校区？" });
  await trial.getByRole("radio", { name: "到场" }).check();
  await campus.fill("北校区");
  await trial.getByRole("radio", { name: "线上" }).check();
  await expect(campus).toHaveCount(0);
  await trial.getByRole("radio", { name: "到场" }).check();
  await expect(campus).toHaveValue("");
  await button(page, "发放管理").click();
  await page.getByLabel("用途与联系方式").fill("活动组会据此调整安排，可在活动群联系组织者。");
  await button(page, "确认发布").click();
  const url = await page.getByLabel("填写链接", { exact:true }).inputValue();
  const visitor = await browser.newPage({ viewport:{ width:320,height:700 }, hasTouch:true });
  try {
    await visitor.goto(url);
    await consent(visitor).check();
    await visitor.getByRole("radio", { name:"到场" }).check();
    const location = visitor.getByRole("textbox", { name: "在哪个校区？" });
    await location.fill("南校区");
    await visitor.getByRole("checkbox", { name:"讲评" }).check();
    await visitor.getByRole("checkbox", { name:"讨论" }).check();
    await visitor.reload();
    await expect(location).toHaveValue("南校区");
    await expect(visitor.getByRole("checkbox",{name:"讨论"})).toBeChecked();
    await expect(visitor.getByRole("checkbox",{name:"讲评"})).toBeChecked();
    await expectPageToFit(visitor);
    await button(visitor,"提交问卷").click();
    await expect(visitor.getByRole("heading",{name:"提交成功"})).toBeVisible();
  } finally { await visitor.close(); }
  await button(page, "设计问卷").click();
  await second.fill("新版名称");
  await saveDraft(page);
  await button(page, "回收数据").click();
  await expect(page.getByText("已回收 1 份")).toBeVisible();
  await expect(page.getByText(/第 1 题选「到场」时显示/)).toBeVisible();
  const choices = page.getByRole("figure").filter({ hasText: "多选比例之和" });
  await expect(choices.getByRole("listitem")).toHaveCount(2);
  await expect(choices.getByText("1 / 1", { exact: true })).toHaveCount(2);
  await expect(page.getByText(/多选比例之和可能超过/)).toBeVisible();
  await button(page, "查看文字反馈").click();
  await expect(page.getByRole("dialog")).toContainText("南校区");
});

test("live preview follows effective answers without replacing fields across breakpoints", async ({ page }) => {
  await compose(page);
  const trial = page.getByRole("complementary", { name: "实时试填区" });
  await rate(page,2);
  await reason(page).fill("分组不清楚");
  await button(page,"在第 1、2 题之间插入").click();
  await button(page,"添加短答题").click();
  const inserted = page.getByLabel("第 2 题题干",{exact:true});
  await expect(inserted).toBeFocused();
  await inserted.fill("活动地点？");
  for (const width of [1080,1079,390,320,1280]) {
    await page.setViewportSize({width,height:760});
    await expect(trial).toHaveCount(width>=1080 ? 1 : 0);
    await expect(inserted).toBeFocused();
    await expect(inserted).toHaveValue("活动地点？");
    await expectPageToFit(page);
  }
  await expect(reason(page)).toHaveValue("分组不清楚");
  await button(page,"移动第 3 题").dragTo(button(page, "移动第 1 题"));
  await expect(page.getByRole("alert")).toContainText("本题引用了第 1 题");
  await expect(inserted).toHaveValue("活动地点？");
  await button(page,"移动第 2 题").dragTo(button(page, "移动第 1 题"));
  await expect(page.getByLabel("第 1 题题干",{exact:true})).toHaveValue("活动地点？");
  await expect(button(page,"第 3 题显示条件")).toContainText("第 2 题");
  await expect(reason(page)).toHaveValue("分组不清楚");
  await button(page,"撤销修改").click();
  await expect(inserted).toHaveValue("活动地点？");
  await button(page,"重做修改").click();
  await button(page,"移动第 1 题").press("ArrowDown");
  await expect(inserted).toHaveValue("活动地点？");
  await button(page,"实时试填").click();
  await expect(trial).toHaveCount(0);
  await button(page,"预览与试填").click();
  await expect(reason(page)).toHaveValue("分组不清楚");
  await button(page,"返回编辑").click();
  await expect(trial).toHaveCount(0);
  await saveDraft(page);
  await page.reload();
  await expect(inserted).toHaveValue("活动地点？");
  await expect(button(page,"第 3 题显示条件")).toContainText("第 1 题");
});

test("night focus follows the field and question number without repainting the rest of the question", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await compose(page);
  await button(page, "切换到夜幕").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const first = page.getByLabel("第 1 题题干", { exact: true });
  const second = page.getByLabel("第 2 题题干", { exact: true });
  const weight = (n: number) => button(page, `移动第 ${n} 题`).locator("span")
    .evaluate(el => Number(getComputedStyle(el).fontWeight));
  await page.getByLabel("问卷标题", { exact: true }).focus();
  const normal = await weight(1);
  await expect.poll(() => weight(2)).toBe(normal);
  // Sample the blank half of the type row so text antialiasing cannot mask a backdrop change.
  const { x, y, width, height } = (await page.getByText("评分题", { exact: true }).boundingBox())!;
  const backdrop = () => page.screenshot({ clip: { x: x + width / 2, y, width: width / 2, height } });
  const idle = await backdrop();
  const position = await second.boundingBox();
  await first.focus();
  await expect.poll(() => weight(1)).toBeGreaterThan(normal);
  expect(await weight(2)).toBe(normal);
  expect(await backdrop()).toEqual(idle);
  await second.focus();
  await expect.poll(() => weight(2)).toBeGreaterThan(normal);
  await expect.poll(() => weight(1)).toBe(normal);
  await expect(first).toHaveCSS("outline-style", "none");
  await expect(second).toHaveCSS("outline-style", "solid");
  expect(await second.boundingBox()).toEqual(position);
  const surround = await page.locator(".sq-preview").evaluate(el => getComputedStyle(el).backgroundColor);
  await expect(page.locator(".sq-reader")).not.toHaveCSS("background-color", surround);
  await expect(page.locator(".survey-host")).not.toHaveCSS("background-color", surround);
  await rate(page, 2);
  await expect(reason(page)).toBeVisible();
  await expect.poll(() => weight(2)).toBe(normal);

  const checkReadability = async () => {
    await reason(page).focus();
    await expect(reason(page)).toHaveCSS("outline-style", "solid");
    await expect(page.getByRole("radio", { name: "2 分", exact: true })).toBeChecked();
    const contrast = await reason(page).evaluate(field => {
      function luminance(rgb: string) {
        const [r, g, b] = rgb.match(/[\d.]+/g)!.map(value => Number(value) / 255)
          .map(s => s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4);
        return .2126 * r + .7152 * g + .0722 * b;
      }
      function ratio(a: string, b: string) {
        const l = luminance(a), r = luminance(b);
        return (Math.max(l, r) + .05) / (Math.min(l, r) + .05);
      }
      const input = getComputedStyle(field);
      const paper = getComputedStyle(field.closest(".sq-reader, .respondent-page")!).backgroundColor;
      const submit = getComputedStyle(field.closest("form")!.querySelector("[type=submit]")!);
      const selected = getComputedStyle(field.closest("form")!.querySelector("input:checked + span")!);
      return {
        text: ratio(input.color, input.backgroundColor),
        edge: Math.min(ratio(input.borderTopColor, paper), ratio(input.borderTopColor, input.backgroundColor)),
        focus: input.outlineStyle === "none" ? 0 : ratio(input.outlineColor, paper),
        inset: luminance(input.backgroundColor) < luminance(paper),
        action: ratio(submit.color, submit.backgroundColor),
        answer: ratio(selected.color, selected.backgroundColor),
      };
    });
    expect(contrast.inset).toBe(true);
    expect(Math.min(contrast.edge, contrast.focus)).toBeGreaterThanOrEqual(3);
    expect(Math.min(contrast.text, contrast.action, contrast.answer)).toBeGreaterThanOrEqual(4.5);
  };
  await checkReadability();
  await button(page, "发放管理").click();
  await page.getByLabel("用途与联系方式").fill("只用于工作坊复盘，活动群联系组织者。");
  await button(page, "确认发布").click();
  const url = await page.getByLabel("填写链接", { exact: true }).inputValue();
  const editor = page.url();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const paper = page.locator(".respondent-page");
  await expect(paper).toHaveCSS("color-scheme", "dark");
  await rate(page, 2);
  await checkReadability();
  await expectPageToFit(page);
  await reason(page).fill("只切换阅读颜色");
  const daylight = button(page, "切换到白昼");
  const night = button(page, "切换到夜幕");
  await daylight.click();
  await expect(paper).toHaveCSS("color-scheme", "light");
  await expect(reason(page)).toBeFocused();
  await expect(reason(page)).toHaveValue("只切换阅读颜色");
  await page.reload();
  await expect(paper).toHaveCSS("color-scheme", "light");
  await expect(reason(page)).toHaveValue("只切换阅读颜色");
  await night.press("Enter");
  await expect(daylight).toBeFocused();
  await expect(paper).toHaveCSS("color-scheme", "dark");
  await daylight.press("Space");
  await expect(paper).toHaveCSS("color-scheme", "light");
  await page.goto(editor);
  await expect(page.locator(".survey-host")).toHaveCSS("color-scheme", "dark");
});

test("a dark-system author can keep daylight across editing, trial and reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await compose(page);
  const daylight = button(page, "切换到白昼");
  const night = button(page, "切换到夜幕");
  const canvas = page.locator(".survey-host");
  await expect(night).toBeVisible();
  await expect(canvas).toHaveCSS("color-scheme", "light");
  await page.keyboard.press("Control+k");
  const commands = page.getByRole("dialog", { name: "快捷命令" });
  await expect(commands.getByRole("option", { name: /切换为夜幕/ })).toBeVisible();
  await expect(commands.getByRole("option", { name: /配色：|恢复默认配色/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await button(page, "预览与试填").click();
  await expect(page.locator(".sq-trial .sq-reader")).toHaveCSS("color-scheme", "light");
  await button(page, "返回编辑").click();
  await night.click();
  await expect(canvas).toHaveCSS("color-scheme", "dark");
  await page.reload();
  await expect(daylight).toBeVisible();
  const dark = await canvas.evaluate(el => getComputedStyle(el).backgroundColor);
  await rate(page, 2);
  await reason(page).fill("保留这条试填回答");
  const title = page.getByLabel("问卷标题", { exact: true });
  await title.fill("工作坊回访");
  await daylight.click();
  await expect(canvas).not.toHaveCSS("background-color", dark);
  await expect(title).toHaveValue("工作坊回访");
  await expect(reason(page)).toHaveValue("保留这条试填回答");
  await saveDraft(page);
  await page.setViewportSize({ width: 320, height: 750 });
  await night.click();
  await expect(canvas).toHaveCSS("background-color", dark);
  await button(page, "预览与试填").click();
  await daylight.click();
  await expect(reason(page)).toHaveValue("保留这条试填回答");
  await expectPageToFit(page);
  await button(page, "返回编辑").click();
  await expect(night).toBeVisible();
  await page.reload();
  await expect(night).toBeVisible();
  await expect(canvas).not.toHaveCSS("background-color", dark);
  await expect(title).toHaveValue("工作坊回访");
  await page.getByRole("link", { name: "全部问卷" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.goBack();
  await expect(night).toBeVisible();
  await expect(canvas).toHaveCSS("color-scheme", "light");
});

test("survey actions stay put while switching tasks, and the save state fits on a phone", async ({ page }) => {
  await compose(page);
  const position = () => button(page, "发放管理").evaluate(el => el.getBoundingClientRect().x);
  for (const width of [1280, 1080, 1079, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(button(page, "实时试填")).toHaveCount(width >= 1080 ? 1 : 0);
    const state = page.getByText("已保存", { exact: true });
    expect(await state.evaluate(el => el.getClientRects().length)).toBe(1);
    const left = await position();
    await button(page, "发放管理").click();
    await expect(page.getByLabel("用途与联系方式")).toBeVisible();
    expect(Math.abs((await position()) - left)).toBeLessThan(1);
    await button(page, "回收数据").click();
    await expect(page.getByText(/还没有发放批次/)).toBeVisible();
    expect(Math.abs((await position()) - left)).toBeLessThan(1);
    await button(page, "设计问卷").click();
  }
});
