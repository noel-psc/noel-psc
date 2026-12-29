import { expect, test, type Page } from "@playwright/test";
import type { SurveyDefinition, SurveyImage } from "../src/tools/survey/api";
import { button, consent, downloadText, saveDraft, unlock } from "./surveyFlow";
import { expectPageToFit } from "./layout";

async function upload(page: Page, alt: string): Promise<SurveyImage> {
  const png = await button(page, "导入问卷").screenshot();
  const response = await page.request.post("/api/v1/workspace/survey-images", { data: png, headers: { "Content-Type": "image/png" } });
  expect(response.status()).toBe(201);
  return { id: (await response.json()).id, alt, caption: `${alt}示意图` };
}

async function readIntoDraft(page: Page, text: string) {
  await button(page, "导入问卷").click();
  await page.getByLabel("文稿内容").fill(text);
  await button(page, "预览导入").click();
  await expect(page.getByRole("region", { name: "整卷预览" })).toContainText("渡口路线");
  await button(page, "导入为新问卷").click();
  await button(page, "编辑问卷").click();
  await expect(button(page, "发放管理")).toBeEnabled();
}

test("authors can mark a Unicode phrase, recover from an upload failure and reuse a private illustration", async ({ page }) => {
  await unlock(page);
  await page.goto("/tools/survey");
  const png = await button(page, "导入问卷").screenshot();
  await readIntoDraft(page, ["# 渡口路线", "> survey:1", "## 行程反馈", "### [rating first required] 𠮷亭附近的指引清晰吗？"].join("\n"));
  const source = page.url();
  await page.setViewportSize({ width: 320, height: 730 });
  const settings = async () => {
    await button(page, "第 1 题选项").click();
    await button(page, "图文设置").click();
  };
  const picture = async () => {
    const picker = page.waitForEvent("filechooser");
    await button(page, "上传图片").click();
    await (await picker).setFiles({ name: "route.png", mimeType: "image/png", buffer: png });
  };
  await settings();
  const raw = page.getByLabel("原文", { exact: true });
  await raw.press("Control+End");
  await raw.press("Control+Shift+Home");
  await button(page, "斜体").click();
  await expect(page.getByRole("region", { name: "文字预览" }).locator("em")).toHaveText("𠮷亭附近的指引清晰吗？");
  await button(page, "清除样式").click();
  await raw.press("Control+Home");
  await raw.press("Shift+ArrowRight");
  await raw.press("Shift+ArrowRight");
  await button(page, "加粗").click();
  await expect(page.getByRole("region", { name: "文字预览" }).locator("strong")).toHaveText("𠮷亭");
  await page.route("**/workspace/survey-images", route => route.abort(), { times: 1 });
  await picture();
  await expect(page.getByRole("alert")).toContainText("上传失败");
  await picture();
  await expect(page.getByLabel("替代文字", { exact: true })).toBeVisible();
  await expect(button(page, "应用")).toBeDisabled();
  await page.getByLabel("替代文字", { exact: true }).fill("候船亭和路标");
  const caption = page.getByLabel("图注", { exact: true });
  await caption.fill("这幅图标明了步行至钟楼的路线。".repeat(6));
  await expect(caption).toBeInViewport({ ratio: 1 });
  await caption.fill("出发点");
  await expectPageToFit(page);
  await button(page, "应用").click();
  await button(page, "撤销修改").click();
  await button(page, "问卷操作").click();
  const original = JSON.parse((await downloadText(page, "导出 JSON")).text);
  expect(original.format).toBe("noel-survey/1");
  expect(original.pages[0].questions[0]).not.toHaveProperty("image");
  await button(page, "问卷操作").click();
  await button(page, "重做修改").click();
  await saveDraft(page);
  await page.reload();
  await settings();
  await button(page, "移除图片").click();
  await button(page, "取消").click();
  await button(page, "预览与试填").click();
  await expect(page.locator(".sq-trial strong")).toHaveText("𠮷亭");
  await expect(page.locator(".sq-trial").getByAltText("候船亭和路标")).toBeVisible();
  await button(page, "返回编辑").click();
  await page.goto("/tools/survey/new");
  await page.getByLabel("问卷标题", { exact: true }).fill("复用图文");
  await page.getByLabel("页标题", { exact: true }).fill("路线");
  await button(page, "添加第一题").click();
  await button(page, "复用题目").click();
  await page.getByLabel("来源问卷").selectOption(source.split("/").pop()!);
  await page.getByRole("dialog").getByRole("checkbox", { name: /𠮷亭/ }).check();
  await button(page, "确认插入").click();
  await saveDraft(page);
  await button(page, "问卷操作").click();
  const copy = JSON.parse((await downloadText(page, "导出 JSON")).text);
  expect(copy.format).toBe("noel-survey/3");
  expect(copy.pages[0].questions[0]).toMatchObject({ title: "𠮷亭附近的指引清晰吗？", marks: [{ start: 0, end: 2, style: "bold" }],
    image: { alt: "候船亭和路标", caption: "出发点" } });
});

test("only the assigned illustration can confirm display; loss, retry, review and resume keep answers and the selected passage", async ({ page, browser }) => {
  await unlock(page);
  await page.goto("/tools/survey");
  const first = await upload(page, "步行标识");
  const a = await upload(page, "山路");
  const b = await upload(page, "海路");
  const definition: SurveyDefinition = { format: "noel-survey/3", title: "渡口路线", pages: [
    { title: "先选择", lockAfter: true, questions: [
      { id: "way", type: "single", title: "先选𠮷站：<b>文字</b>", required: true, marks: [{ start: 2, end: 4, style: "bold" }], options: [
        { id: "walk", title: "步行", image: first, marks: [{ start: 0, end: 2, style: "underline" }] }, { id: "car", title: "乘车" },
      ] },
    ] },
    { title: "再阅读", questions: [
      { id: "map", type: "material", title: "导览牌", required: false, body: "看山路", alternative: "看海路", image: a, alternativeImage: b,
        bodyMarks: [{ start: 1, end: 3, style: "bold" }], alternativeMarks: [{ start: 1, end: 3, style: "italic" }] },
      { id: "describe", type: "short", title: "你的印象？", required: true },
    ] },
  ] };
  await readIntoDraft(page, JSON.stringify(definition));
  await button(page, "问卷操作").click();
  const md = await downloadText(page, "导出 Markdown");
  await page.getByRole("link", { name: "全部问卷" }).click();
  await readIntoDraft(page, md.text);
  await button(page, "问卷操作").click();
  expect(JSON.parse((await downloadText(page, "导出 JSON")).text)).toEqual(definition);
  await button(page, "预览与试填").click();
  await button(page, "材料 B").click();
  await page.locator(".sq-trial").getByAltText(first.alt).click();
  await button(page, "确认锁答并继续").click();
  await expect(page.locator(".respondent-material em")).toHaveText("海路");
  await expect(page.getByAltText(b.alt)).toBeVisible();
  await expect(page.getByAltText(a.alt)).toHaveCount(0);
  await button(page, "返回编辑").click();
  await button(page, "发放管理").click();
  await page.getByLabel("用途与联系方式").fill("渡口虚构演练，请联系服务台。");
  await button(page, "确认发布").click();
  const invitation = await page.getByLabel("填写链接", { exact: true }).inputValue();
  const phone = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true });
  const seen: string[] = [];
  const confirmations: number[] = [];
  phone.on("request", req => {
    if (req.url().includes("/images/")) seen.push(req.url());
    if (req.url().endsWith("/progress") && req.postDataJSON()?.action === "shown") confirmations.push(req.postDataJSON().revision);
  });
  try {
    await phone.goto(invitation);
    await consent(phone).check();
    expect(seen).toEqual([]);
    await button(phone, "开始填写").click();
    await expect(phone.locator(".respondent-question strong")).toHaveText("𠮷站");
    await expect(phone.locator(".respondent-question b")).toHaveCount(0);
    await expect(phone.locator(".respondent-choices u")).toHaveText("步行");
    await phone.getByAltText(first.alt).click();
    await expect(phone.getByRole("radio", { name: "步行", exact: true })).toBeChecked();
    await phone.route("**/forms/images/*", route => route.abort(), { times: 1 });
    await button(phone, "确认锁答并继续").click();
    const passage = phone.locator(".respondent-body > .respondent-material");
    await expect(button(phone, "重新加载图片")).toBeVisible();
    await phone.getByRole("textbox").fill("保留输入");
    await expect(button(phone, "提交问卷")).toBeDisabled();
    expect(confirmations).toEqual([]);
    const mountain = (await passage.locator("p").innerText()) === "看山路";
    const current = mountain ? a : b;
    await button(phone, "重新加载图片").click();
    await expect(passage.getByAltText(current.alt)).toBeVisible();
    await expect(passage.locator(mountain ? "strong" : "em")).toHaveText(current.alt);
    await expect(button(phone, "提交问卷")).toBeEnabled();
    expect(confirmations).toEqual([2]);
    await button(phone, "回看材料").click();
    await expect(phone.getByRole("dialog").getByAltText(current.alt)).toBeVisible();
    await button(phone, "继续作答").click();
    await phone.reload();
    await expect(phone.getByRole("textbox")).toHaveValue("保留输入");
    await expect(passage.getByAltText(current.alt)).toBeVisible();
    await expectPageToFit(phone);
    await button(phone, "提交问卷").click();
    await expect(phone.getByRole("heading", { name: "提交成功" })).toBeVisible();
    expect(confirmations).toEqual([2]);
    expect(seen.every(url => new URL(url).origin === new URL(invitation).origin && ![first, a, b].some(img => url.endsWith(img.id)))).toBe(true);
  } finally { await phone.close(); }
});

test("a returning conditional illustration must load again without blocking a change on the previous page", async ({ page }) => {
  await unlock(page);
  await page.goto("/tools/survey");
  const image = await upload(page, "步道标示");
  const definition: SurveyDefinition = { format: "noel-survey/3", title: "渡口路线", pages: [
    { title: "出发", questions: [{ id: "note", type: "short", title: "起点", required: false }] },
    { title: "到达", questions: [
      { id: "trip", type: "single", title: "怎么到达？", required: false, options: [
        { id: "walk", title: "走路" }, { id: "bike", title: "骑车" },
      ] },
      { id: "sign", type: "rating", title: "路标清楚吗？", image, required: false, when: { question: "trip", op: "eq", value: "walk" } },
    ] },
  ] };
  await readIntoDraft(page, JSON.stringify(definition));
  await button(page, "预览与试填").click();
  await button(page, "下一页").click();
  const walk = page.getByRole("radio", { name: "走路" });
  const cycle = page.getByRole("radio", { name: "骑车" });
  const submit = button(page, "提交试填");
  await walk.check();
  await expect(page.getByAltText(image.alt)).toBeVisible();
  await expect(submit).toBeEnabled();
  await cycle.check();
  await expect(page.getByAltText(image.alt)).toHaveCount(0);
  await page.route("**/workspace/survey-images/*", route => route.abort());
  await walk.check();
  await expect(button(page, "重新加载图片")).toBeVisible();
  await expect(submit).toBeDisabled();
  await cycle.check();
  await expect(submit).toBeEnabled();
  await walk.check();
  await expect(submit).toBeDisabled();
  await button(page, "上一页").click();
  await expect(page.locator(".sq-trial").getByRole("textbox")).toBeVisible();
});
