import { expect, test, type Page } from "@playwright/test";
import type { SurveyDefinition, SurveyRecord } from "../src/tools/survey/api";
import { expectPageToFit } from "./layout";
import { button, consent, downloadText, saveDraft, unlock } from "./surveyFlow";

const click = (page: Page, name: string) => button(page, name).click();
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const current = (page: Page) => page.locator('.respondent[data-layout="focus"] .respondent-body > [data-question]');
async function at(page: Page, id: string) {
  await expect(current(page)).toHaveCount(1);
  await expect(current(page)).toHaveAttribute("data-question", id);
}

async function publish(page: Page, definition: SurveyDefinition) {
  await click(page, "导入问卷");
  await page.getByLabel("文稿内容").fill(JSON.stringify(definition));
  await click(page, "预览导入");
  await expect(page.getByRole("region", { name: "整卷预览" })).toContainText("逐题填写");
  await click(page, "导入为新问卷");
  await click(page, "发放管理");
  await expect(page.locator(".survey-release")).toContainText("换题不锁答");
  await page.getByLabel("批次用途").selectOption("demo");
  await page.getByLabel("用途与联系方式").fill("仅供演练。可联系服务台。");
  await click(page, "确认发布");
  return page.getByLabel("填写链接", { exact: true }).inputValue();
}

test("focus trial is an independent layout setting and follows changed answers after returning to the editor", async ({ page }) => {
  await unlock(page);
  await page.setViewportSize({ width: 320, height: 728 });
  await page.goto("/tools/survey/example");
  await click(page, "问卷操作");
  await click(page, "填写外观");
  await radio(page, "逐题").check();
  await click(page, "题页");
  await at(page, "session");
  await click(page, "应用");
  await saveDraft(page);
  await page.reload();
  await click(page, "预览与试填");
  await at(page, "session");
  await click(page, "下一题");
  await expect(current(page).getByRole("alert")).toContainText("请回答");
  await radio(page, "沿河街拍").check();
  await at(page, "session");
  await click(page, "下一题");
  await at(page, "route");
  const input = current(page).getByRole("textbox");
  await input.fill("木桥");
  await click(page, "上一题");
  await radio(page, "线上讲评").check();
  await click(page, "下一题");
  await at(page, "topics");
  await current(page).getByRole("checkbox", { name: "夜间慢门" }).check();
  await click(page, "下一题");
  await at(page, "rating");
  await radio(page, "2 分").check();
  await expect(button(page, "提交试填")).toHaveCount(0);
  await click(page, "下一题");
  await at(page, "suggestion");
  await input.fill("不应进入分析");
  await click(page, "返回编辑");
  await click(page, "预览与试填");
  await expect(input).toHaveValue("不应进入分析");
  await click(page, "上一题");
  await radio(page, "5 分").check();
  await expect(button(page, "下一题")).toHaveCount(0);
  await expectPageToFit(page);
  await click(page, "提交试填");
  await expect(page.getByRole("status").filter({ hasText: "试填完成" })).toContainText("未触发 2 项");
  await page.getByText("预演分析记录", { exact: true }).click();
  const record = JSON.parse(await page.getByRole("region", { name: "分析字段" }).innerText());
  expect(record.fields.route.code).toBe(98);
  expect(record.fields.suggestion.code).toBe(98);
  expect(record.fields.rating.value).toBe("5");
  await click(page, "返回编辑");
  await click(page, "问卷操作");
  const saved = JSON.parse((await downloadText(page, "导出 JSON")).text);
  expect(saved.appearance).toEqual({ layout: "focus" });
});

test("focus reader confirms just the assigned screen, persists its local position and locks only at the real page boundary", async ({ page, browser }) => {
  await unlock(page);
  await page.goto("/tools/survey");
  const png = await button(page, "导入问卷").screenshot();
  const image = await page.request.post("/api/v1/workspace/survey-images", { headers: { "Content-Type": "image/png" }, data: png });
  const picture = { id: (await image.json()).id, alt: "渡口指引" };
  const draft: SurveyDefinition = { format: "noel-survey/3", title: "沿岸体验", appearance: { design: "walk", layout: "focus", palette: "cyanotype", progress: "bar" }, pages: [
    { title: "出发", questions: [
      { id: "way", type: "rating", title: "路线清楚吗？", required: true },
      { id: "detail", type: "short", title: "哪个路口？", required: false, when: { question: "way", op: "lte", value: 2 } },
    ] },
    { title: "经过", lockAfter: true, questions: [
      { id: "fixed", type: "material", title: "说明", body: "按当时感受作答。", required: false },
      { id: "before", type: "short", title: "上船前的印象", required: false },
      { id: "reading", type: "material", title: "船票", body: "请在北岸登船。", alternative: "登船地点在北岸。", required: false,
        image: picture, alternativeImage: picture },
      { id: "quiz", type: "single", title: "从哪登船？", required: true, correct: "north", shuffleOptions: ["north", "south"],
        options: [{ id: "north", title: "北岸" }, { id: "south", title: "南岸" }] },
      { id: "scale", type: "scale", title: "沿途体验", required: true, options: [{ id: "low", title: "差" }, { id: "high", title: "好" }],
        rows: [{ id: "sign", title: "指示牌", special: { id: "na", title: "没见过，无法判断", code: 97 } }, { id: "cost", title: "票价" }] },
    ] },
    { title: "抵达", questions: [
      { id: "end", type: "short", title: "目的地", required: false },
      { id: "word", type: "short", title: "印象", required: false, quote: true },
    ] },
  ] };
  const link = await publish(page, draft);
  const reader = await browser.newPage({ viewport: { width: 320, height: 732 }, hasTouch: true });
  const actions: string[] = [];
  let images = 0;
  reader.on("request", req => {
    if (req.url().endsWith("/progress")) actions.push(req.postDataJSON().action);
    if (req.url().includes("/forms/images/")) images++;
  });
  try {
    const next = () => click(reader, "下一题");
    await reader.goto(link);
    await consent(reader).check();
    await click(reader, "开始填写");
    await radio(reader, "2 分").check();
    await expect(reader.getByText("本页第 1 / 2 步")).toBeVisible();
    await reader.context().setOffline(true);
    await expect(reader.getByRole("alert")).toContainText("网络");
    await next();
    await at(reader, "detail");
    await reader.getByRole("textbox").fill("旧路口");
    expect(actions).toEqual(["start"]);
    await expect(button(reader, "下一页")).toBeDisabled();
    await reader.context().setOffline(false);
    await click(reader, "下一页");
    await at(reader, "fixed");
    await expect(button(reader, "确认锁答并继续")).toHaveCount(0);
    await next();
    await at(reader, "before");
    await click(reader, "回看材料");
    await expect(reader.getByRole("dialog")).toContainText("按当时感受");
    await click(reader, "继续作答");
    await click(reader, "上一份材料");
    await click(reader, "上一页");
    await at(reader, "detail");
    await expect(reader.getByRole("textbox")).toHaveValue("旧路口");
    await click(reader, "上一题");
    await radio(reader, "5 分").check();
    await expect(reader.getByText(/本页第 .* 步/)).toHaveCount(0);
    await click(reader, "下一页");
    await next();
    await reader.getByRole("textbox").fill("傍晚");
    await reader.reload();
    await at(reader, "before");
    await expect(reader.getByText("本页第 2 / 5 步")).toBeVisible();
    await expect(reader.getByRole("textbox")).toHaveValue("傍晚");
    expect(actions).toEqual(["start", "next", "back", "next", "resume"]);
    expect(images).toBe(0);
    await reader.route("**/forms/images/*", route => route.abort(), { times: 1 });
    await click(reader, "阅读材料");
    await at(reader, "reading");
    await expect(button(reader, "重新加载图片")).toBeVisible();
    expect(actions).not.toContain("shown");
    await expect(button(reader, "下一题")).toBeDisabled();
    const passage = await current(reader).locator("p").innerText();
    await click(reader, "重新加载图片");
    await next();
    await at(reader, "quiz");
    await click(reader, "回看材料");
    await expect(reader.getByRole("dialog")).toContainText(passage);
    await expect(reader.getByRole("dialog").getByAltText(picture.alt)).toBeVisible();
    await click(reader, "继续作答");
    const order = await current(reader).getByRole("radio").evaluateAll(elements => elements.map(e => (e as HTMLInputElement).value));
    await radio(reader, "北岸").check();
    await reader.reload();
    await at(reader, "quiz");
    await expect(radio(reader, "北岸")).toBeChecked();
    await next();
    await at(reader, "scale");
    await expect(current(reader).locator("[data-row]")).toHaveCount(2);
    await radio(reader, "没见过，无法判断").check();
    await click(reader, "确认锁答并继续");
    await expect(current(reader).locator('[data-row="cost"] [role="alert"]')).toBeVisible();
    await current(reader).locator('[data-row="cost"] input[value="high"]').check();
    await expectPageToFit(reader);
    await reader.route("**/progress", async route => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    }, { times: 1 });
    await click(reader, "确认锁答并继续");
    await click(reader, "重试确认");
    await at(reader, "end");
    await expect(button(reader, "上一页")).toHaveCount(0);
    await expect(radio(reader, "允许匿名摘引")).toHaveCount(0);
    await next();
    await at(reader, "word");
    await radio(reader, "不允许匿名摘引").check();
    await click(reader, "提交问卷");
    await expect(reader.getByRole("heading", { name: "提交成功" })).toBeVisible();
    expect(actions.filter(action => action === "shown")).toEqual(["shown"]);
    await click(page, "回收数据");
    await click(page, "导出数据");
    await page.getByText("其他格式", { exact: true }).click();
    await page.getByRole("radio", { name: "分析包 JSON", exact: true }).check();
    const out = JSON.parse((await downloadText(page, "下载文件")).text) as { records: SurveyRecord[] };
    expect(out.records).toHaveLength(1);
    const [record] = out.records;
    expect(record.order?.pages).toEqual([["way"], ["fixed", "before", "reading", "quiz", "scale"], ["end", "word"]]);
    expect(record.order?.options.quiz).toEqual(order);
    expect(record).toMatchObject({ score: 1, quote: "deny", fields: { detail: { code: 98 }, "scale.sign": { code: 97 }, "scale.cost": { value: "high" } } });
  } finally { await reader.close(); }
});
