import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { expectPageToFit } from "./layout";

const library = "/tools/gantt";
const title = "读书会排期";
const sample = {
  title, note: "本周的两项工作",
  tasks: [
    { id: "A", task: "拟定书单", owner: "甲", start: "2026-12-31", end: "2027-01-01", status: "done" },
    { id: "B", task: "交换读书笔记", owner: "全员", start: "2027-01-02", end: "2027-01-02", dependsOn: ["A"], milestone: true },
  ],
};

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function menu(page: Page, action: string) {
  await button(page, "更多操作").click();
  await button(page, action).click();
}

async function backToList(page: Page) {
  await page.getByRole("link", { name: "全部甘特图" }).click();
  await expect(page.getByRole("heading", { name: "项目进度" })).toBeVisible();
}

async function createEmpty(page: Page, name: string) {
  await button(page, "新建甘特图").click();
  await page.getByLabel("甘特图名称").fill(name);
  await button(page, "创建").click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText("暂无任务", { exact: true })).toBeVisible();
  return new URL(page.url()).pathname;
}

async function uploadSample(page: Page) {
  await button(page, "导入 JSON").click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "读书会.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(sample)),
  });
  await button(page, "预览导入").click();
  await expect(page.getByRole("dialog")).toContainText("共 2 项任务");
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByLabel("甘特图名称")).toHaveValue(title);
}

async function saveImport(page: Page, shared = false) {
  await button(page, "导入为新甘特图").click();
  if (shared) {
    await expect(button(page, "复制成员链接")).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(button(page, "查看 B 交换读书笔记")).toBeVisible();
  return new URL(page.url()).pathname;
}

async function unlock(page: Page) {
  await page.goto("/workspace");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await button(page, "解锁工作台").click();
  await expect(page.getByRole("tab", { name: "小记", selected: true })).toBeVisible();
  await page.getByRole("link", { name: "工具箱", exact: true }).click();
  await page.getByRole("link", { name: /项目进度/ }).click();
  await expect(page.getByRole("heading", { name: "项目进度" })).toBeVisible();
}

async function archive(page: Page) {
  await menu(page, "归档看板");
  await button(page, "确认归档看板").click();
  await expect(page.getByText("已归档", { exact: true })).toBeVisible();
  await expect(button(page, "新建任务")).toHaveCount(0);
}

test("the copied AI example imports with its dependencies and round-trips without losing fields", async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(library);
  const copy = button(page, "复制 AI 提示词");
  await expect(copy).toBeInViewport();
  await copy.click();
  await expect(copy).toContainText("已复制");
  const guide = await page.evaluate(() => navigator.clipboard.readText());
  const source = guide.slice(guide.indexOf("{"), guide.lastIndexOf("}") + 1);
  const example = JSON.parse(source);
  expect(example.tasks).toContainEqual(expect.objectContaining({ dependsOn: expect.arrayContaining([expect.any(String)]) }));
  await expectPageToFit(page);

  await button(page, "导入 JSON").click();
  const raw = page.getByLabel("排期 JSON 内容");
  const draft = JSON.stringify(sample);
  await raw.fill(draft);
  const action = page.getByRole("dialog").getByRole("button", { name: "复制 AI 提示词" });
  await action.click();
  await expect(action).toContainText("已复制");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(guide);
  await expect(raw).toHaveValue(draft);
  await raw.fill(source);
  await button(page, "预览导入").click();
  await expect(page.getByLabel("甘特图名称")).toHaveValue(example.title);
  await button(page, "导入为新甘特图").click();
  await expect(page.getByRole("heading", { name: example.title, exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await menu(page, "导出 JSON");
  expect(JSON.parse(await readFile(await (await download).path(), "utf8"))).toEqual(example);
});

test("manual AI copy follows the update mode without sharing a board or disturbing pasted JSON", async ({ page, context }) => {
  await context.grantPermissions([]);
  await page.goto(library);
  await createEmpty(page, "内部研讨会");
  await menu(page, "更新当前排期");
  const raw = page.getByLabel("排期 JSON 内容");
  const draft = JSON.stringify(sample);
  await raw.fill(draft);
  const manual = page.getByRole("textbox", { name: /手动复制/ });
  for (const mode of ["按 ID 合并", "覆盖看板"]) {
    await page.getByRole("radio", { name: mode }).check();
    await expect(manual).toHaveCount(0);
    await button(page, "复制 AI 提示词").click();
    await expect(manual).toBeFocused();
    const selected = await manual.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
    expect(selected).toContain(mode);
    expect(selected).not.toMatch(/内部研讨会|读书会排期|交换读书笔记/);
    await expect(raw).toHaveValue(draft);
  }
  await button(page, "预览导入").click();
  await expect(button(page, "确认覆盖")).toBeVisible();
  await button(page, "返回修改").click();
  await expect(raw).toHaveValue(draft);
  await expect(manual).toHaveCount(0);
});

test("legacy local draft survives same-name imports, cancel, independent archive and deletion", async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: { cookies: [], origins: [{ origin: baseURL!, localStorage: [
      { name: "noel_psc:gantt:local:v1", value: JSON.stringify({ title, note: "旧稿未上传", tasks: [] }) },
    ] }] },
  });
  const page = await context.newPage();
  try {
    await page.goto(library);
    const legacy = page.getByRole("link", { name: new RegExp(title) });
    await expect(legacy).toHaveCount(1);
    await legacy.click();
    await expect(page.getByText("旧稿未上传")).toBeVisible();
    const oldPath = new URL(page.url()).pathname;
    await backToList(page);
    await button(page, "导入 JSON").click();
    await page.getByLabel("排期 JSON 内容").fill('{"title":"未完成的录入"}');
    await button(page, "预览导入").click();
    await expect(page.getByRole("alert")).toContainText("tasks");
    await button(page, "取消").click();
    await expect(legacy).toHaveCount(1);
    await uploadSample(page);
    await page.keyboard.press("Escape");
    await expect(legacy).toHaveCount(1);
    await uploadSample(page);
    const imported = await saveImport(page);
    expect(imported).not.toBe(oldPath);
    await backToList(page);
    await expect(legacy).toHaveCount(2);
    await expect(page.locator(`a[href="${imported}"]`)).toContainText("1/2");
    await expectPageToFit(page);
    const other = await createEmpty(page, "独立空白排期");
    expect([oldPath, imported]).not.toContain(other);
    await menu(page, "重命名与备注");
    await page.getByLabel("甘特图名称").fill("独立项目已改名");
    await button(page, "保存").click();
    await expect(page.getByRole("heading", { name: "独立项目已改名" })).toBeVisible();
    await page.reload();
    await archive(page);
    await backToList(page);
    await expect(page.locator(`a[href="${other}"]`)).toContainText("独立项目已改名");
    await page.locator(`a[href="${other}"]`).click();
    await menu(page, "删除甘特图");
    await expect(page.getByRole("dialog")).toContainText("独立项目已改名");
    await button(page, "取消").click();
    await menu(page, "删除甘特图");
    await button(page, "确认删除甘特图").click();
    await expect(page.getByText("暂无已归档的甘特图")).toBeVisible();
    await button(page, "进行中").click();
    await expect(legacy).toHaveCount(2);
    await page.locator(`a[href="${oldPath}"]`).click();
    await expect(page.getByText("旧稿未上传")).toBeVisible();
    await expect(page.getByText("暂无任务", { exact: true })).toBeVisible();
    await page.goto(imported);
    await expect(page.getByText("交换读书笔记")).toBeVisible();
    await page.goto(other);
    await expect(page.getByText("找不到这份本机草稿")).toBeVisible();
  } finally { await context.close(); }
});

test("a damaged old local draft stays downloadable and never blocks other projects", async ({ browser, baseURL }) => {
  const broken = '  {"title":"旧稿的未完整数据"';
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [{ origin: baseURL!, localStorage: [
      { name: "noel_psc:gantt:local:v1", value: broken },
    ] }] },
  });
  try {
    const page = await context.newPage();
    await page.goto(library);
    const good = await createEmpty(page, "新的草稿");
    await backToList(page);
    await page.getByRole("link", { name: /损坏的本机草稿/ }).click();
    const download = page.waitForEvent("download");
    await button(page, "下载原始内容").click();
    expect(await readFile(await (await download).path(), "utf8")).toBe(broken);
    await button(page, "删除本机草稿").click();
    await button(page, "确认删除本机草稿").click();
    await expect(page).toHaveURL(library);
    await page.reload();
    await expect(page.locator(`a[href="${good}"]`)).toContainText("新的草稿");
    await expect(page.getByRole("link", { name: /损坏的本机草稿/ })).toHaveCount(0);
  } finally { await context.close(); }
});

test("independent local edits, file export and explicit updates never overwrite another board", async ({ page, context }) => {
  await page.goto(library);
  await uploadSample(page);
  const original = await saveImport(page);
  await menu(page, "复制甘特图");
  await expect(page.getByLabel("甘特图名称")).toHaveValue(`${title}（副本）`);
  await button(page, "创建副本").click();
  await expect(page.getByRole("heading", { name: `${title}（副本）` })).toBeVisible();
  const copy = new URL(page.url()).pathname;
  expect(copy).not.toBe(original);
  const downloading = page.waitForEvent("download");
  await menu(page, "导出 JSON");
  const file = await downloading;
  expect(file.suggestedFilename()).toContain(`${title}（副本）`);
  const snapshot = JSON.parse(await readFile(await file.path(), "utf8"));
  expect(Object.keys(snapshot).sort()).toEqual(["note", "tasks", "title"]);
  expect(snapshot.tasks[1]).toMatchObject({ milestone: true, dependsOn: ["A"] });
  await menu(page, "更新当前排期");
  await expect(page.getByRole("radio", { name: "按 ID 合并" })).toBeChecked();
  await page.getByLabel("排期 JSON 内容").fill(JSON.stringify({ title: "导入", tasks: [{ ...sample.tasks[0], task: "补充书目" }] }));
  await button(page, "预览导入").click();
  await button(page, "确认合并").click();
  await expect(page.getByText("补充书目")).toBeVisible();
  await expect(page.getByText("交换读书笔记")).toBeVisible();
  const second = await context.newPage();
  await second.goto(copy);
  await menu(second, "删除甘特图");
  await menu(page, "更新当前排期");
  await page.getByRole("radio", { name: "覆盖看板" }).check();
  await page.getByLabel("排期 JSON 内容").fill(JSON.stringify({ title: "改版书单", tasks: [] }));
  await button(page, "预览导入").click();
  await expect(page.getByRole("dialog")).toContainText("删除 2 项");
  await button(page, "确认覆盖").click();
  await expect(page.getByRole("heading", { name: "改版书单" })).toBeVisible();
  await button(second, "确认删除甘特图").click();
  await expect(second.getByRole("alert")).toContainText("其他标签页更新");
  await second.close();
  await page.reload();
  await expect(page.getByRole("heading", { name: "改版书单" })).toBeVisible();
  await page.goto(original);
  await expect(page.getByText("拟定书单")).toBeVisible();
  await expect(page.getByText("交换读书笔记")).toBeVisible();
});

test("workspace Gantt creation returns to its tab on cancel and closes on lock", async ({ page, context }) => {
  await page.goto("/workspace?tab=projects");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await button(page, "解锁工作台").click();
  const launch = async () => {
    await button(page, "新建").click();
    await page.getByRole("menuitem", { name: "新建甘特图" }).click();
    await expect(page.getByLabel("保存位置")).toHaveValue("online");
    await expect(page.getByLabel("访问范围")).toHaveValue("private");
  };
  await launch();
  await page.keyboard.press("Escape");
  await expect(button(page, "新建")).toBeFocused();
  await expect(page.getByRole("tab", { name: "协作项目", selected: true })).toBeVisible();
  await launch();
  await page.getByLabel("甘特图名称").fill("校刊筹备");
  const otherTab = await context.newPage();
  await otherTab.goto("/workspace");
  await button(otherTab, "锁定工作台").click();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByLabel("保存位置")).toHaveCount(0);
  await otherTab.close();
});

test("workspace lists independent permanent boards across devices; an archived copy is private and editable", async ({ page, browser }) => {
  const peer = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await peer.newPage();
  try {
    await unlock(page);
    const empty = await createEmpty(page, "空白长期项目");
    await expect(page.getByText("长期保存", { exact: true })).toBeVisible();
    await backToList(page);
    await uploadSample(page);
    await expect(page.getByLabel("访问范围")).toHaveValue("private");
    await page.getByLabel("访问范围").selectOption("link");
    const first = await saveImport(page, true);
    await backToList(page);
    await uploadSample(page);
    const other = await saveImport(page);
    expect(other).not.toBe(first);
    await page.getByLabel("修改 B 状态").selectOption("done");
    await expect(page.getByText("2/2 已完成", { exact: true })).toBeVisible();
    await backToList(page);
    await expect(page.locator(`a[href="${other}"]`)).toContainText("2/2");
    await expect(page.locator(`a[href="${first}"]`)).toContainText("1/2");
    await expect(page.locator(`a[href="${empty}"]`)).toContainText("暂无任务");
    await phone.goto(library);
    await expect(phone.getByText("暂无进行中的甘特图")).toBeVisible();
    await expect(phone.getByText(title)).toHaveCount(0);
    await phone.goto(first);
    await expect(phone.getByText("只读", { exact: true })).toBeVisible();
    await expect(button(phone, "更多操作")).toHaveCount(0);
    await page.locator(`a[href="${first}"]`).click();
    await archive(page);
    await expect(phone.getByText("已归档", { exact: true })).toBeVisible();
    await menu(page, "复制甘特图");
    await expect(page.getByLabel("访问范围")).toHaveValue("private");
    await button(page, "创建副本").click();
    await expect(page.getByRole("heading", { name: `${title}（副本）` })).toBeVisible();
    await expect(button(page, "新建任务")).toBeVisible();
    const copied = new URL(page.url()).pathname;
    expect((await peer.request.get(`/api/v1/gantt/boards/${copied.split("/").at(-1)}`)).status()).toBe(403);
    await page.goto(first);
    await menu(page, "删除甘特图");
    await button(page, "确认删除甘特图").click();
    await expect(page.getByRole("heading", { name: "项目进度" })).toBeVisible();
    await expect(phone.getByRole("heading", { name: /不存在或已过期/ })).toBeVisible();
    await unlock(phone);
    await expect(phone.locator(`a[href="${copied}"]`)).toContainText("仅自己");
    await expect(phone.locator(`a[href="${other}"]`)).toContainText("2/2");
    await expect(phone.locator(`a[href="${empty}"]`)).toBeVisible();
    await button(phone, "已归档").click();
    await expect(phone.locator(`a[href="${first}"]`)).toHaveCount(0);
    await button(phone, "进行中").click();
    await button(phone, "锁定工作台").click();
    await expect(phone.getByText("暂无进行中的甘特图")).toBeVisible();
    await expect(phone.getByText("空白长期项目")).toHaveCount(0);
    await phone.reload();
    await expect(phone.getByText("暂无进行中的甘特图")).toBeVisible();
  } finally { await peer.close(); }
});
