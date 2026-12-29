import { expect, test, type Page } from "@playwright/test";
import { expectPageToFit } from "./layout";
import { button, saveDraft, unlock } from "./surveyFlow";

async function saveExample(page: Page, title: string) {
  await unlock(page);
  await page.goto("/tools/survey/example");
  await page.getByLabel("问卷标题", { exact: true }).fill(title);
  await saveDraft(page);
  await expect(page).toHaveURL(/\/tools\/survey\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname;
}

function catalogueRow(page: Page, path: string) {
  return page.getByRole("listitem").filter({ has: page.locator(`a[href="${path}"]`) });
}

test("catalogue actions leave the original unopened and copy only its editable survey", async ({ page }) => {
  const title = "沿河街拍工作坊第一场回访";
  const original = await saveExample(page, title);
  await button(page, "发放管理").click();
  await page.getByLabel("用途与联系方式").fill("街拍活动回访，请联系组织者。");
  await button(page, "确认发布").click();
  const link = await page.getByLabel("填写链接", { exact: true }).inputValue();

  const reads: string[] = [];
  const writes: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith("/api/v1/workspace/surveys/")) return;
    if (request.method() === "GET") reads.push(path);
    else writes.push(path);
  });
  await page.setViewportSize({ width: 320, height: 710 });
  await page.getByRole("link", { name: "全部问卷" }).click();
  const row = catalogueRow(page, original);
  const copy = row.getByRole("button", { name: `复制《${title}》` });
  const remove = row.getByRole("button", { name: `删除《${title}》` });
  await expect(row.getByRole("link")).toContainText("收集中");
  await expectPageToFit(page);
  for (const action of [copy, remove]) {
    await expect(action).toBeVisible();
    const box = (await action.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await remove.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(title);
  await expect(dialog).toContainText(/填写链接.*失效.*路径检查.*批次.*答卷.*无法撤销/);
  await button(page, "取消").click();
  await expect(remove).toBeFocused();
  expect(reads).toEqual([]);
  expect(writes).toEqual([]);

  await page.route("**/surveys/*/source", route => route.abort(), { times: 1 });
  await copy.click();
  await expect(dialog.getByRole("alert")).toContainText("读取失败");
  await button(page, "重试读取").click();
  const name = page.getByLabel("新问卷标题");
  await expect(name).toHaveValue(`${title}（副本）`);
  await name.fill("取消的副本");
  await button(page, "取消").click();
  await expect(copy).toBeFocused();
  expect(writes).toEqual([]);

  await copy.press("Enter");
  await expect(name).toHaveValue(`${title}（副本）`);
  const copiedTitle = "沿河街拍第二场";
  await name.fill(copiedTitle);
  const source = `/api/v1/workspace/surveys/${original.split("/").pop()}/source`;
  expect([...new Set(reads)]).toEqual([source]);
  await button(page, "创建副本").click();
  await expect(page.getByLabel("问卷标题", { exact: true })).toHaveValue(copiedTitle);
  const duplicate = new URL(page.url()).pathname;
  expect(duplicate).not.toBe(original);
  expect(writes).toEqual([`/api/v1/workspace/surveys/${duplicate.split("/").pop()}`]);
  await expect(page.getByLabel("第 2 题题干", { exact: true })).toHaveValue("哪一段路线最值得再走一次？");
  await button(page, "回收数据").click();
  await expect(page.getByText(/还没有发放批次/)).toBeVisible();
  await page.getByRole("link", { name: "全部问卷" }).click();
  const second = catalogueRow(page, duplicate);
  await expect(second.getByRole("link")).toContainText("未在收集");
  await expect(second.getByRole("link")).toContainText("0 份");
  await second.getByRole("button", { name: `删除《${copiedTitle}》` }).click();
  await button(page, "永久删除").click();
  await expect(second).toHaveCount(0);
  await expect(row.getByRole("link")).toContainText(title);
  await page.reload();
  await expect(row.getByRole("link")).toBeVisible();
  await expect(second).toHaveCount(0);
  await row.getByRole("link").click();
  await button(page, "发放管理").click();
  await expect(page.getByLabel("填写链接", { exact: true })).toHaveValue(link);
});

test("a stale catalogue cannot delete a revised survey or reuse its confirmation", async ({ page, context }) => {
  const original = await saveExample(page, "第一版街拍路线");
  const peer = await context.newPage();
  await peer.goto(original);
  const field = peer.getByLabel("问卷标题", { exact: true });
  await expect(field).toHaveValue("第一版街拍路线");
  await page.getByRole("link", { name: "全部问卷" }).click();
  const row = catalogueRow(page, original);
  await row.getByRole("button", { name: "删除《第一版街拍路线》" }).click();
  await expect(page.getByRole("dialog")).toContainText("第一版街拍路线");
  await field.fill("修订后的街拍路线");
  await saveDraft(peer);
  const attempts: number[] = [];
  page.on("request", request => {
    if (request.method() === "DELETE") attempts.push(request.postDataJSON().revision);
  });
  await button(page, "永久删除").click();
  await expect(page.getByRole("alert")).toContainText("重新核对");
  await expect(button(page, "永久删除")).toHaveCount(0);
  await button(page, "刷新列表").click();
  await expect(row.getByRole("link")).toContainText("修订后的街拍路线");
  expect(attempts).toHaveLength(1);
  await row.getByRole("button", { name: "删除《修订后的街拍路线》" }).click();
  await expect(page.getByRole("dialog")).toContainText("修订后的街拍路线");
  await page.keyboard.press("Escape");
  await expect(row.getByRole("link")).toBeVisible();
  expect(attempts).toHaveLength(1);
  await row.getByRole("button", { name: "复制《修订后的街拍路线》" }).click();
  await expect(page.getByLabel("新问卷标题")).toBeVisible();
  await button(peer, "锁定工作台").click();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("修订后的街拍路线")).toHaveCount(0);
});
