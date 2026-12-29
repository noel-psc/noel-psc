import { expect, test, type Page } from "@playwright/test";
import { button, downloadText, saveDraft, unlock } from "./surveyFlow";
import { expectPageToFit } from "./layout";
import { studyExample } from "../src/tools/survey/studyExample";

async function importSource(page: Page) {
  await unlock(page);
  await page.goto("/tools/survey");
  await button(page, "导入问卷").click();
  await page.getByLabel("文稿内容").fill(JSON.stringify(studyExample));
  await button(page, "预览导入").click();
  await button(page, "导入为新问卷").click();
  await button(page, "编辑问卷").click();
  await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue(studyExample.title);
  return page.url();
}

async function pickSource(page: Page, url: string, insertAt: string) {
  await button(page, insertAt).click();
  await button(page, "复用题目").click();
  await page.getByLabel("来源问卷").selectOption(url.split("/").pop()!);
  return page.getByRole("dialog", { name: "复用题目" });
}

test("reuse an earlier survey's follow-up as one undoable edit without capturing a coincident original question", async ({ page }) => {
  const source = await importSource(page);
  await page.goto("/tools/survey/example");
  const dialog = await pickSource(page, source, "在第 3、4 题之间插入");
  await dialog.getByRole("checkbox", { name: /你记得码头上哪条提示/ }).check();
  await expect(button(page, "确认插入")).toBeDisabled();
  await expect(dialog).toContainText("还需前置题：第 3 题");
  await button(page, "补选前置题").click();
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await button(page, "确认插入").click();
  await expect(page.getByLabel("第 4 题题干", { exact: true })).toBeFocused();
  await expect(button(page, "第 5 题显示条件")).toContainText("第 4 题选「坐过」时显示");
  await expect(button(page, "第 7 题显示条件")).toContainText("第 6 题选 1–2 分时显示");
  await button(page, "撤销修改").click();
  await expect(page.getByLabel("第 6 题题干", { exact: true })).toHaveCount(0);
  await expect(button(page, "第 5 题显示条件")).toContainText("第 4 题选 1–2 分时显示");
  await button(page, "重做修改").click();
  await page.getByRole("radio", { name: "坐过", exact: true }).check();
  const sign = page.getByRole("textbox", { name: "你记得码头上哪条提示？" });
  await sign.fill("码头标识");
  await page.getByRole("radio", { name: "没坐过", exact: true }).check();
  await expect(sign).toHaveCount(0);
  await saveDraft(page);
  await page.reload();
  await button(page, "问卷操作").click();
  const copied = JSON.parse((await downloadText(page, "导出 JSON")).text);
  expect(copied.english).toBeUndefined();
  expect(copied.pages).toHaveLength(1);
  expect(copied.pages[0].lockAfter).toBeUndefined();
  const [ferry, followup] = copied.pages[0].questions.slice(3, 5);
  expect(ferry.id).not.toBe("ferry");
  expect(followup.when.question).toBe(ferry.id);
  await page.goto(source);
  await button(page, "问卷操作").click();
  expect(JSON.parse((await downloadText(page, "导出 JSON")).text)).toEqual(studyExample);
});

test("changing source language drops selection, refuses misplaced material and conceals question details on lock", async ({ page, context }) => {
  const source = await importSource(page);
  const peer = await context.newPage();
  await peer.goto("/tools/survey");
  await page.goto("/tools/survey/new");
  await page.setViewportSize({ width: 320, height: 732 });
  await page.route("**/source", route => route.abort(), { times: 1 });
  const dialog = await pickSource(page, source, "添加第一题");
  await expect(dialog.getByRole("alert")).toContainText("读取失败");
  await button(page, "重试读取").click();
  await dialog.getByRole("checkbox", { name: /Blue Lantern ferry/ }).check();
  await expect(dialog.getByRole("alert")).toContainText("第二页");
  await expect(button(page, "确认插入")).toBeDisabled();
  await dialog.getByRole("button", { name: "英文版" }).click();
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "全选本页" }).first().click();
  await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await expectPageToFit(page);
  await button(page, "取消").click();
  await expect(button(page, "添加第一题")).toBeEnabled();
  await pickSource(page, source, "添加第一题");
  await dialog.getByRole("button", { name: "英文版" }).click();
  await dialog.getByText("核对内容", { exact: true }).first().click();
  await expect(dialog).toContainText("Asking someone");
  await button(peer, "锁定工作台").click();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Asking someone")).toHaveCount(0);
});
