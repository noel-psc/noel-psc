import { expect, test, type Page } from "@playwright/test";
import type { SurveyDefinition, SurveyQuestion, SurveyRecord } from "../src/tools/survey/api";
import { expectPageToFit } from "./layout";
import { button, consent, downloadText, saveDraft, unlock } from "./surveyFlow";

const direction: SurveyQuestion = { id: "direction", title: "从哪个方向进站？", type: "single", required: true, options: [
  { id: "east", title: "东门" }, { id: "west", title: "西门" }, { id: "north", title: "北门" },
] };
const arrival: SurveyQuestion = { id: "access", title: "标识清楚吗？", type: "rating", required: false };
const fare: SurveyQuestion = { id: "fare", title: "携带自行车需要付费吗？", type: "single", required: true, correct: "free", options: [
  { id: "pay", title: "需要付费" }, { id: "free", title: "可以免费随船" }, { id: "unsure", title: "无法判断", code: 97 },
] };
const extra: SurveyQuestion = { id: "extra", type: "short", required: false, title: "哪里可以改进？", when: { question: "access", op: "lte", value: 2 } };
const click = (page: Page, name: string) => button(page, name).click();
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });

async function open(page: Page, definition: SurveyDefinition) {
  await unlock(page);
  await page.goto("/tools/survey");
  await click(page, "导入问卷");
  await page.getByLabel("文稿内容").fill(JSON.stringify(definition));
  await click(page, "预览导入");
  await click(page, "导入为新问卷");
  await click(page, "编辑问卷");
  await expect(button(page, "发放管理")).toBeEnabled();
}

function shown(page: Page) {
  return page.locator(".respondent-body > [data-question]").evaluateAll(nodes => {
    const ids = nodes.map(n => n.getAttribute("data-question")!);
    const options = Object.fromEntries(nodes.map(n => [n.getAttribute("data-question")!,
      Array.from(n.querySelectorAll<HTMLInputElement>(".respondent-choices input"), item => item.value)]));
    return { ids, options };
  });
}

test("author chooses movable slots, checks a different trial order and removes the setting without changing the source questions", async ({ page }) => {
  const questions = [direction, arrival, fare, extra];
  await open(page, { format: "noel-survey/3", title: "渡口体验", pages: [{ title: "行程", questions }] });
  await page.setViewportSize({ width: 320, height: 738 });
  const dialog = page.getByRole("dialog");
  const pick = (name: RegExp) => dialog.getByRole("checkbox", { name });
  await click(page, "第 1 页随机题序");
  await pick(/^第 1 题 /).check();
  await pick(/^第 4 题 /).check();
  await click(page, "应用");
  await expect(dialog.getByRole("alert")).toContainText("引用");
  await expect(pick(/^第 1 题 /)).toBeChecked();
  await pick(/^第 4 题 /).uncheck();
  await pick(/^第 3 题 /).check();
  await expectPageToFit(page);
  await click(page, "应用");
  await click(page, "在第 1、2 题之间插入");
  await click(page, "在此分页");
  await expect(dialog.getByRole("alert")).toContainText("跨页");
  await page.keyboard.press("Escape");
  await click(page, "第 3 题选项");
  await click(page, "随机选项");
  await expect(pick(/^选项 3 /)).toBeDisabled();
  await pick(/^选项 1 /).check();
  await pick(/^选项 2 /).check();
  await click(page, "应用");
  await saveDraft(page);
  await click(page, "预览与试填");
  const before = await shown(page);
  expect(before.ids).toEqual(["direction", "access", "fare"]);
  await click(page, "换序试填");
  const after = await shown(page);
  expect(after).not.toEqual(before);
  expect(after.ids[1]).toBe("access");
  expect(after.options.fare[2]).toBe("unsure");
  await radio(page, "北门").check();
  await radio(page, "可以免费随船").check();
  await click(page, "提交试填");
  await page.getByText("预演分析记录", { exact: true }).click();
  const trial = JSON.parse(await page.getByRole("region", { name: "分析字段" }).innerText());
  expect(trial.order).toEqual({ pages: [after.ids], options: { fare: after.options.fare } });
  expect(trial.scores).toEqual({ fare: 1 });
  await click(page, "保存为检查");
  await page.getByLabel("检查名称").fill("看过导览");
  await click(page, "保存检查");
  await expect(dialog).toHaveCount(0);
  await click(page, "返回编辑");
  await click(page, "第 1 页随机题序");
  await click(page, "解除分组");
  await click(page, "应用");
  await saveDraft(page);
  await click(page, "问卷操作");
  await click(page, "路径检查");
  await expect(dialog).toContainText("1 条路径需要核对");
  await page.keyboard.press("Escape");
  await click(page, "撤销修改");
  await saveDraft(page);
  await page.reload();
  await click(page, "问卷操作");
  const saved = JSON.parse((await downloadText(page, "导出 JSON")).text) as SurveyDefinition;
  const items = saved.pages[0].questions;
  expect(items[0].shuffleGroup).toBeTruthy();
  expect(items[2].shuffleGroup).toBe(items[0].shuffleGroup);
  expect(items[2].shuffleOptions).toEqual(["pay", "free"]);
  expect(items.map(q => q.id)).toEqual(questions.map(q => q.id));
  expect(items[2].options).toEqual(fare.options);
});

test("randomized study keeps a draw across reload, return, condition changes and a lock; both exports match final visible slots", async ({ page, browser }) => {
  const definition: SurveyDefinition = { format: "noel-survey/3", title: "渡口体验", pages: [
    { title: "抵达", questions: [{ id: "ride", type: "single", title: "从东侧上岸吗？", required: true,
      options: [{ id: "yes", title: "从东侧" }, { id: "no", title: "从其他方向" }] }] },
    { title: "行程", lockAfter: true, questions: [
      { id: "route", type: "material", title: "导览", body: "先到码头，再过桥。", alternative: "过桥前，先到码头。", required: false },
      { ...direction, shuffleGroup: "walk", shuffleOptions: ["west", "north", "east"],
        options: direction.options!.with(0, { ...direction.options![0], when: { question: "ride", op: "eq", value: "yes" } }) },
      arrival, { ...fare, label: "B2.", shuffleGroup: "walk", shuffleOptions: ["free", "pay"] }, extra,
    ] },
    { title: "其他", questions: [{ id: "last", type: "short", title: "最后的建议", required: false }] },
  ] };
  await open(page, definition);
  await click(page, "发放管理");
  await expect(page.locator(".survey-edition-summary")).toContainText("1 组题目随机换位。2 道题随机排列选项。");
  await page.getByLabel("批次用途").selectOption("demo");
  await page.getByLabel("用途与联系方式").fill("仅用于渡口演练，请咨询服务台。");
  await click(page, "确认发布");
  const invitation = await page.getByLabel("填写链接", { exact: true }).inputValue();
  const reader = await browser.newPage({ viewport: { width: 375, height: 814 }, hasTouch: true });
  let final;
  try {
    await reader.goto(invitation);
    await consent(reader).check();
    await click(reader, "开始填写");
    await radio(reader, "从东侧").check();
    const step = reader.waitForResponse("**/progress");
    await click(reader, "下一页");
    expect(await (await step).text()).not.toMatch(/shuffleGroup|shuffleOptions|"correct"|"code"|"alternative"|"order"/);
    await expect(button(reader, "确认锁答并继续")).toBeEnabled();
    await expect(reader.locator('[data-question="fare"]')).toContainText("B2.");
    const body = await reader.locator(".respondent-material p").innerText();
    const initial = await shown(reader);
    expect(initial.ids[0]).toBe("route");
    expect(initial.ids[2]).toBe("access");
    expect(initial.options.fare.at(-1)).toBe("unsure");
    await radio(reader, "东门").check();
    await radio(reader, "可以免费随船").check();
    await radio(reader, "2 分").check();
    await reader.getByRole("textbox").fill("撤回的建议");
    await reader.reload();
    await expect(radio(reader, "东门")).toBeChecked();
    await expect(reader.getByRole("textbox")).toHaveValue("撤回的建议");
    expect((await shown(reader)).ids).toEqual([...initial.ids, "extra"]);
    await click(reader, "上一页");
    await radio(reader, "从其他方向").check();
    await click(reader, "下一页");
    await expect(radio(reader, "可以免费随船")).toBeChecked();
    await expect(reader.locator(".respondent-material p")).toHaveText(body);
    await expect(radio(reader, "东门")).toHaveCount(0);
    await expect(radio(reader, "西门")).not.toBeChecked();
    await radio(reader, "西门").check();
    await radio(reader, "5 分").check();
    await expect(reader.getByRole("textbox")).toHaveCount(0);
    final = await shown(reader);
    expect(final.ids).toEqual(initial.ids);
    expect(final.options.direction).toEqual(initial.options.direction.filter((id: string) => id !== "east"));
    expect(final.options.fare).toEqual(initial.options.fare);
    await click(reader, "确认锁答并继续");
    await expect(button(reader, "提交问卷")).toBeVisible();
    await expect(button(reader, "上一页")).toHaveCount(0);
    await click(reader, "提交问卷");
    await expect(reader.getByRole("heading", { name: "提交成功" })).toBeVisible();
  } finally { await reader.close(); }
  await click(page, "回收数据");
  const report = async (format: string) => {
    await click(page, "导出数据");
    await page.getByText("其他格式", { exact: true }).click();
    await radio(page, format).check();
    return (await downloadText(page, "下载文件")).text;
  };
  const raw = await report("分析包 JSON");
  expect(raw).not.toContain("撤回的建议");
  const [record] = JSON.parse(raw).records as SurveyRecord[];
  expect(record.order).toEqual({ pages: [["ride"], final.ids, ["last"]], options: {
    direction: final.options.direction, fare: final.options.fare,
  } });
  expect(record.score).toBe(1);
  expect(record.fields.direction.value).toBe("west");
  expect(record.fields.extra.code).toBe(98);
  const [keys, row] = (await report("答卷表 CSV")).trim().split("\r\n").map(line => line.split(","));
  expect(row[keys.indexOf("order.page.2")]).toBe(final.ids.join("|"));
  expect(row[keys.indexOf("order.options.fare")]).toBe(final.options.fare.join("|"));
  expect(row[keys.indexOf("order.options.direction")]).toBe(final.options.direction.join("|"));
});
