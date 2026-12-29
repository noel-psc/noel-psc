import { expect, test, type Page } from "@playwright/test";
import type { SurveyDefinition, SurveyImage } from "../src/tools/survey/api";
import { button, consent, downloadText, saveDraft, unlock } from "./surveyFlow";
import { expectPageToFit } from "./layout";

const click = (page: Page, name: string) => button(page, name).click();
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const appearance = (page: Page) => page.getByRole("dialog", { name: "填写外观" });
const choose = (page: Page, name: string) => appearance(page).getByRole("radio", { name, exact: true }).check();
async function configure(page: Page) {
  await click(page, "问卷操作");
  await click(page, "填写外观");
  await expect(appearance(page)).toBeVisible();
}
async function exportDraft(page: Page) {
  await click(page, "问卷操作");
  return JSON.parse((await downloadText(page, "导出 JSON")).text) as SurveyDefinition;
}

const simple: SurveyDefinition = { format: "noel-survey/3", title: "沿河走一走", pages: [
  { title: "桥下", questions: [
    { id: "mood", type: "rating", title: "你觉得这段路好走吗？", required: true },
    { id: "reason", type: "short", title: "哪里需要改善？", required: false, when: { question: "mood", op: "lte", value: 2 } },
  ] },
], english: { title: "A riverside walk", pages: [
  { title: "A bridge", questions: [{ id: "mood", type: "rating", title: "Was this path easy to walk?", required: true }] },
] } };

test("a mobile author previews the actual draft, cancels without saving and applies one undoable appearance", async ({ page }) => {
  await unlock(page);
  await page.goto("/tools/survey/example");
  const png = await button(page, "预览与试填").screenshot();
  await page.setViewportSize({ width: 320, height: 750 });
  await configure(page);
  await choose(page, "信笺");
  await click(page, "题页");
  await expect(appearance(page).locator('.respondent[data-paper="letter"]')).toContainText("哪一场");
  await expectPageToFit(page);
  await click(page, "取消");
  await expect(button(page, "撤销修改")).toBeDisabled();
  await configure(page);
  await choose(page, "蓝晒");
  await choose(page, "宋体");
  await choose(page, "进度线");
  await page.route("**/workspace/survey-images", route => route.abort(), { times: 1 });
  const open = page.waitForEvent("filechooser");
  await click(page, "上传封面");
  await (await open).setFiles({ name: "walk.png", mimeType: "image/png", buffer: png });
  await click(page, "重试上传");
  await expect(field(page, "替代文字")).toBeVisible();
  await expect(button(page, "应用")).toBeDisabled();
  await field(page, "替代文字").fill("桥上路人和单车");
  await field(page, "图注").fill("沿河漫步");
  await click(page, "卷首");
  await expect(appearance(page).getByAltText("桥上路人和单车")).toBeVisible();
  await expect(appearance(page).locator(".survey-masthead")).toContainText("周末街拍工作坊");
  await click(page, "题页");
  await expect(appearance(page).locator('.respondent[data-paper="cyanotype"][data-heading="serif"]')).toBeVisible();
  await appearance(page).getByRole("radio", { name: "2 分" }).check();
  await expect(appearance(page).locator(".respondent-meter")).toHaveAttribute("max", "4");
  await expectPageToFit(page);
  await click(page, "应用");
  await click(page, "撤销修改");
  expect(await exportDraft(page)).not.toHaveProperty("appearance");
  await click(page, "问卷操作");
  await click(page, "重做修改");
  await saveDraft(page);
  await page.reload();
  const draft = await exportDraft(page);
  expect(draft).toMatchObject({ format: "noel-survey/3", appearance: { palette: "cyanotype", font: "serif", progress: "bar",
    cover: { alt: "桥上路人和单车", caption: "沿河漫步" } } });
  await click(page, "预览与试填");
  await expect(page.locator(".sq-trial .respondent-meter")).toHaveAttribute("value", "0");
  await page.getByRole("radio", { name: "沿河街拍", exact: true }).check();
  await expect(page.locator(".sq-trial .respondent-meter")).toHaveAttribute("max", "4");
  await click(page, "返回编辑");
  await configure(page);
  await click(page, "移除封面");
  await click(page, "应用");
  const edited = await exportDraft(page);
  expect(edited.appearance).toEqual({ palette: "cyanotype", font: "serif", progress: "bar" });
  await configure(page);
  await click(page, "恢复默认");
  await click(page, "应用");
  expect(await exportDraft(page)).not.toHaveProperty("appearance");
});

test("a paper design can be fine-tuned without losing picture selections or making preview edits permanent", async ({ page }) => {
  await unlock(page);
  await page.goto("/tools/survey");
  const png = await button(page, "导入问卷").screenshot();
  const uploaded = await page.request.post("/api/v1/workspace/survey-images", { data: png, headers: { "Content-Type": "image/png" } });
  const { id } = await uploaded.json();
  const draft: SurveyDefinition = { format: "noel-survey/3", title: "选一张照片", pages: [{ title: "城市", questions: [
    { type: "single", id: "subject", title: "哪张适合做封面？", required: true, options: [
      { id: "bridge", title: "桥", image: { id, alt: "桥上行人" } },
      { id: "river", title: "河", image: { id, alt: "河边漫步" } },
    ] },
    { type: "long", id: "why", title: "为什么选这张桥景？", required: false, when: { question: "subject", op: "eq", value: "bridge" } },
  ] }] };
  await click(page, "导入问卷");
  await field(page, "文稿内容").fill(JSON.stringify(draft));
  await click(page, "预览导入");
  await click(page, "导入为新问卷");
  await click(page, "编辑问卷");
  await page.setViewportSize({ width: 320, height: 730 });
  await configure(page);
  await click(page, "选片");
  await choose(page, "信笺");
  await choose(page, "宋体");
  await click(page, "题页");
  const active = appearance(page);
  const shot = active.getByAltText("桥上行人");
  await shot.click();
  await expect(active.getByRole("radio", { name: "桥", exact: true })).toBeChecked();
  await active.getByRole("textbox").fill("逆光下的行人");
  await click(page, "设置");
  await click(page, "回信");
  await click(page, "题页");
  await expect(active.getByRole("textbox")).toHaveValue("逆光下的行人");
  await expectPageToFit(page);
  await click(page, "取消");
  expect(await exportDraft(page)).toEqual(draft);
  await configure(page);
  await click(page, "选片");
  await choose(page, "信笺");
  await choose(page, "宋体");
  await choose(page, "数字");
  await click(page, "应用");
  await saveDraft(page);
  await page.reload();
  expect(await exportDraft(page)).toEqual({ ...draft, appearance: { design: "album", palette: "letter", font: "serif" } });
  await click(page, "预览与试填");
  const trial = page.locator(".sq-trial");
  await expect(trial.getByRole("radio", { name: "桥", exact: true })).not.toBeChecked();
  await trial.getByAltText("河边漫步").click();
  await expect(trial.getByRole("radio", { name: "河", exact: true })).toBeChecked();
  await expect(trial.getByRole("textbox")).toHaveCount(0);
  await expectPageToFit(page);
});

test("bilingual covers are invitation-only; a changed draft cannot alter the published paper or a resumed response", async ({ page, browser }) => {
  await unlock(page);
  await page.goto("/tools/survey");
  const upload = async (name: string, alt: string): Promise<SurveyImage> => {
    const png = await button(page, name).screenshot();
    const response = await page.request.post("/api/v1/workspace/survey-images", { data: png, headers: { "Content-Type": "image/png" } });
    expect(response.status()).toBe(201);
    return { id: (await response.json()).id, alt };
  };
  const cover = await upload("导入问卷", "苏州河上的桥");
  const englishCover = await upload("导入问卷", "The east bank");
  const definition = { ...simple, appearance: { design: "letter", palette: "letter", progress: "hidden", font: "serif", cover, englishCover } };
  await click(page, "导入问卷");
  await field(page, "文稿内容").fill(JSON.stringify(definition));
  await click(page, "预览导入");
  const review = page.getByRole("region", { name: "整卷预览" });
  for (const image of [cover, englishCover]) await expect(review.getByAltText(image.alt)).toBeVisible();
  await click(page, "导入为新问卷");
  await click(page, "发放管理");
  await expect(page.locator(".survey-release")).toContainText("同意参与前");
  await field(page, "中文用途与联系方式").fill("沿河演练，请咨询服务台。");
  await field(page, "英文用途与联系方式").fill("Practice walk. Ask the help desk.");
  await field(page, "批次用途").selectOption("demo");
  await click(page, "确认发布");
  const zh = await field(page, "中文填写链接").inputValue();
  const en = await field(page, "英文填写链接").inputValue();
  await click(page, "设计问卷");
  await configure(page);
  await click(page, "漫步");
  await expect(appearance(page).getByRole("radio", { name: "逐题" })).toBeChecked();
  await choose(page, "蓝晒");
  await choose(page, "宋体");
  await choose(page, "连续");
  await choose(page, "进度线");
  await click(page, "应用");
  await saveDraft(page);
  await click(page, "问卷操作");
  await click(page, "复制问卷");
  await field(page, "新问卷标题").fill("第二次沿河漫步");
  await click(page, "创建副本");
  await expect(field(page, "问卷标题")).toHaveValue("第二次沿河漫步");
  expect((await exportDraft(page)).appearance).toEqual({ ...definition.appearance, design: "walk", palette: "cyanotype", progress: "bar" });
  for (const english of [false, true]) {
    const reader = await browser.newPage({ viewport: { width: english ? 320 : 1280, height: 816 } });
    const image = english ? englishCover : cover;
    const foreign = english ? cover : englishCover;
    try {
      const requests: string[] = [];
      reader.on("request", req => requests.push(req.url()));
      if (english) await reader.route("**/forms/covers/*", route => route.abort(), { times: 1 });
      const link = english ? en : zh;
      await reader.goto(link);
      const frame = reader.locator('.respondent-page[data-design="letter"][data-paper="letter"][data-heading="serif"]');
      await expect(frame).toBeVisible();
      if (english) {
        await expect(frame).toContainText(image.alt);
        await expect(button(reader, "Start survey")).toBeEnabled();
        await click(reader, "Retry image");
      }
      const pic = frame.getByAltText(image.alt);
      await expect(pic).toBeVisible();
      await expect(frame).not.toContainText(foreign.alt);
      await expect(frame.getByAltText(foreign.alt)).toHaveCount(0);
      await expect(pic).toHaveAttribute("src", /^\/api\/v1\/forms\/covers\/[a-z2-9]{24}$/);
      expect(requests.every(url => new URL(url).origin === new URL(link).origin && !url.includes("progress") && !url.includes("/images/") &&
        !url.includes(cover.id) && !url.includes(englishCover.id))).toBe(true);
      const ticket = (await pic.getAttribute("src"))!.split("/").pop()!;
      await expectPageToFit(reader);
      if (english) await field(reader, "I have read the information above and agree to take part").check();
      else await consent(reader).check();
      await click(reader, english ? "Start survey" : "开始填写");
      const rating = reader.locator('.respondent-rating input[value="2"]');
      await rating.check();
      await expect(frame.locator(".respondent-progress p")).toHaveCount(0);
      await expect(frame.locator(".respondent-page-heading")).toContainText(english ? "Page 1" : "第 1");
      expect(await reader.evaluate(([id, alt]) => Object.values(localStorage).some(raw => raw.includes(id) || raw.includes(alt)), [ticket, image.alt])).toBe(false);
      await reader.reload();
      await expect(rating).toBeChecked();
      await expect(frame.locator("form")).toHaveAttribute("data-design", "letter");
      await expect(frame.getByRole("img")).toHaveCount(0);
      await expect(frame.locator(".respondent-page-heading")).toBeVisible();
      await expect(frame.locator(".respondent-progress p")).toHaveCount(0);
      await click(reader, english ? "Submit survey" : "提交问卷");
      await expect(frame.getByRole("heading", { name: english ? "Survey submitted" : "提交成功" })).toBeVisible();
      await expect(reader.locator("nav,a")).toHaveCount(0);
    } finally { await reader.close(); }
  }
});
