import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
export const consent = (page: Page) => page.getByLabel("我已阅读以上说明，同意参与");

export async function unlock(page: Page) {
  await page.goto("/workspace");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await button(page, "解锁工作台").click();
  await expect(button(page, "新建")).toBeVisible();
}

export async function newSurvey(page: Page) {
  await unlock(page);
  await button(page, "新建").click();
  await page.getByRole("menuitem", { name: "新建问卷" }).click();
  await expect(button(page, "添加第一题")).toBeVisible();
}

export async function saveDraft(page: Page) {
  await page.keyboard.press("Control+s");
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
}

export async function downloadText(page: Page, action: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();
  const file = await pending;
  return { name: file.suggestedFilename(), text: await readFile(await file.path(), "utf8") };
}
