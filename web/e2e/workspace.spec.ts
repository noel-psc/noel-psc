import { expect, test, type Page } from "@playwright/test";

async function openWorkspace(page: Page) {
  await page.goto("/workspace");
  await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
  await page.getByRole("button", { name: "解锁工作台" }).click();
  await expect(page.getByRole("tab", { name: "小记", selected: true })).toBeVisible();
}

const mainHeading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const projects = (page: Page) => page.getByRole("tab", { name: "协作项目" });

test("rapidly reversing a workspace tab switch keeps the last keyboard selection", async ({ page }) => {
  await openWorkspace(page);
  const notes = page.getByRole("tab", { name: "小记" });
  await notes.focus();
  // Deliver both keys before the browser can paint the intermediate tab.
  await page.evaluate(() => {
    for (const key of ["ArrowRight", "ArrowLeft"]) {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
  });
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(notes).toBeFocused();
  await expect(notes).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "小记" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("tabpanel", { name: "协作项目" })).toBeVisible();
});

test("workspace shortcuts, keyboard navigation and history retain the active project filter", async ({ page }) => {
  await openWorkspace(page);
  await expect(page.getByRole("group", { name: "项目筛选" })).toHaveCount(0);
  const create = page.getByRole("button", { name: "新建", exact: true });
  const choices = page.getByRole("menuitem");
  await create.press("Enter");
  await expect(choices).toHaveText(["写小记", "新建问卷", "新建甘特图", "发起抽签", "发起约时间"]);
  await expect(choices.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(choices.last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(create).toBeFocused();
  await create.click();
  await mainHeading(page, "工作台").click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(create).toBeFocused();
  // Switching a local tab from a direct visit must not run full-page navigation effects.
  await page.setViewportSize({ width: 1280, height: 350 });
  const notes = page.getByRole("tab", { name: "小记" });
  await notes.focus();
  const offset = await page.evaluate(() => {
    window.scrollTo(0, 40);
    return window.scrollY;
  });
  expect(offset).toBeGreaterThan(0);
  await page.keyboard.press("ArrowRight");
  await expect(projects(page)).toBeFocused();
  await expect(page).toHaveURL(/\/workspace\?tab=projects$/);
  expect(await page.evaluate(() => window.scrollY)).toBe(offset);
  await page.keyboard.press("ArrowLeft");
  await expect(notes).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "小记" })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(offset);
  await page.keyboard.press("ArrowRight");
  await expect(projects(page)).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });
  const archived = page.getByRole("button", { name: "已归档" });
  await archived.click();
  await expect(archived).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(archived).toHaveAttribute("aria-pressed", "true");
  await create.click();
  await page.getByRole("menuitem", { name: "发起约时间" }).click();
  await expect(page.getByLabel("活动标题")).toBeVisible();
  await expect(page.getByLabel("访问范围")).toHaveValue("private");
  await page.goBack();
  await expect(projects(page)).toHaveAttribute("aria-selected", "true");
  await expect(archived).toHaveAttribute("aria-pressed", "true");
  await page.goto("/workspace/notes");
  await expect(page).toHaveURL(/\/workspace$/);
  await expect(page.getByRole("tab", { name: "小记", selected: true })).toBeVisible();
});

test("workspace on a second device manages a private draw, locking one browser removes its other tabs", async ({ page, context, browser }) => {
  const second = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await second.newPage();
  const title = "社团春季展讲解顺序";
  try {
    await page.goto("/");
    await page.getByRole("link", { name: "工具箱", exact: true }).click();
    await expect(page.getByRole("heading", { name: "工具箱", level: 1 })).toBeVisible();
    await page.getByRole("link", { name: /团队抽签/ }).click();
    await expect(page.getByRole("link", { name: "工具箱" })).toHaveAttribute("aria-current", "page");
    await openWorkspace(page);
    await page.getByRole("button", { name: "新建", exact: true }).click();
    await page.getByRole("menuitem", { name: "发起抽签" }).click();
    await expect(page.getByLabel("访问范围")).toHaveValue("private");
    await page.getByLabel("抽签房间标题").fill(title);
    await page.getByLabel("候选名单").fill("星云组\n星河组");
    await page.getByRole("button", { name: "创建联机房间" }).click();
    await expect(mainHeading(page, title)).toBeVisible();
    const url = page.url();
    await expect(page.getByRole("button", { name: "分享与管理" })).toHaveCount(0);
    await phone.goto(url);
    await expect(phone.getByText("仅工作台所有者可访问")).toBeVisible();
    await expect(phone.getByText(title)).toHaveCount(0);
    await openWorkspace(phone);
    await projects(phone).click();
    await phone.getByRole("button", { name: "我的创建" }).click();
    await phone.getByRole("link", { name: new RegExp(title) }).click();
    await phone.getByRole("button", { name: "抽签", exact: true }).click();
    await expect(page.getByText(/SHA-256: [a-f0-9]{64}/).first()).toBeVisible();
    const otherTab = await context.newPage();
    await otherTab.goto("/workspace?tab=projects");
    await expect(otherTab.getByText(title)).toBeVisible();
    await otherTab.getByRole("button", { name: "锁定工作台" }).click();
    await expect(otherTab.getByLabel("站长口令")).toBeVisible();
    await expect(page.getByText("仅工作台所有者可访问")).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("仅工作台所有者可访问")).toBeVisible();
    await expect(mainHeading(phone, title)).toBeVisible();
    await expect(phone.getByRole("button", { name: "抽签", exact: true })).toBeEnabled();
    await otherTab.close();
  } finally { await second.close(); }
});

test("existing manager explicitly claims a guest poll, stale links lose authority and the owner can withdraw access", async ({ page, request, browser }) => {
  const title = "读书会分享时段";
  const result = await request.post("/api/v1/schedule/polls", { data: {
    title, dateMode: "weekdays", dates: ["mon"], startMinute: 600, endMinute: 660,
    slotMinutes: 30, timezone: "Asia/Shanghai",
  } });
  expect(result.status()).toBe(201);
  const { poll, manageToken } = await result.json();
  const url = `/tools/schedule/${poll.code}`;
  const managerUrl = `${url}#manage=${manageToken}`;
  await openWorkspace(page);
  await projects(page).click();
  await expect(page.getByRole("button", { name: "最近使用" })).toBeVisible();
  await expect(page.getByText("正在加载项目…")).toHaveCount(0);
  await expect(page.getByText(title)).toHaveCount(0);
  await page.goto(managerUrl);
  await expect(page.getByRole("button", { name: "分享与管理" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  await page.goto(`${url}#manage=unverified`);
  await expect(page.getByText("管理链接无效或已撤销")).toBeVisible();
  await page.getByRole("button", { name: "忽略此管理链接" }).click();
  await page.getByRole("button", { name: "分享与管理" }).click();
  await page.getByRole("button", { name: "收纳到工作台" }).click();
  await page.getByRole("button", { name: "确认收纳" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "工作台", exact: true }).click();
  await projects(page).click();
  await expect(page.getByText(title)).toBeVisible();
  await page.getByRole("button", { name: "我的创建" }).click();
  await expect(page.getByText(title)).toHaveCount(0);
  await page.getByRole("button", { name: "最近使用" }).click();
  await page.getByText(title).click();
  const peer = await browser.newContext();
  try {
    const member = await peer.newPage();
    await member.goto(managerUrl);
    await expect(member.getByText("管理链接无效或已撤销")).toBeVisible();
    await member.getByRole("button", { name: "忽略此管理链接" }).click();
    await expect(mainHeading(member, title)).toBeVisible();
    await expect(page.getByText("在线 2 人")).toBeVisible();
    await page.getByRole("button", { name: "分享与管理" }).click();
    await page.getByRole("button", { name: "更改范围" }).click();
    await page.getByLabel("访问范围").selectOption("password");
    await page.getByLabel("项目口令").fill("虚构的读书会入场口令");
    await page.getByRole("button", { name: "保存访问设置" }).click();
    await expect(page.getByRole("dialog", { name: "分享与管理" })).toBeVisible();
    await expect(page.getByRole("button", { name: "复制成员链接" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(member.getByLabel("项目口令")).toBeVisible();
    await expect(member.getByText(title)).toHaveCount(0);
    await member.getByLabel("项目口令").fill("虚构的读书会入场口令");
    await member.getByRole("button", { name: "进入项目" }).click();
    await member.getByLabel("参与者昵称").fill("示例同学");
    await member.locator("button[data-slot]").first().click();
    await member.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("已填（1）")).toBeVisible();
    await page.getByRole("button", { name: /^敲定 .+\d:\d\d/ }).first().click();
    await expect(member.getByText("已敲定", { exact: true })).toBeVisible();
    const calendar = `/api/v1/schedule/polls/${poll.code}/calendar.ics`;
    expect((await request.get(calendar)).status()).toBe(401);
    expect((await member.request.get(calendar)).status()).toBe(200);
    await page.getByRole("button", { name: "分享与管理" }).click();
    await page.getByRole("button", { name: "更改范围或口令" }).click();
    await page.getByLabel("访问范围").selectOption("private");
    await page.getByRole("button", { name: "保存访问设置" }).click();
    await expect(member.getByText("仅工作台所有者可访问")).toBeVisible();
    await expect(member.getByText(title)).toHaveCount(0);
    expect((await member.request.get(calendar)).status()).toBe(403);
  } finally { await peer.close(); }
});

test("owner can edit and archive a board without a local management token, and withdraw delegated editing", async ({ page, browser }) => {
  await openWorkspace(page);
  await page.getByRole("button", { name: "新建", exact: true }).click();
  await page.getByRole("menuitem", { name: "新建甘特图" }).click();
  const title = "仅工作台的校园讲座排期";
  await page.getByLabel("甘特图名称").fill(title);
  await expect(page.getByLabel("访问范围")).toHaveValue("private");
  await page.getByLabel("访问范围").selectOption("link");
  await page.getByRole("button", { name: "创建", exact: true }).click();
  await page.getByRole("button", { name: "生成管理链接" }).click();
  await page.getByRole("button", { name: "确认生成" }).click();
  await expect(page.getByRole("button", { name: "复制管理链接" })).toBeVisible();
  const peer = await browser.newContext();
  try {
    const member = await peer.newPage();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.bringToFront();
    await page.getByRole("button", { name: "复制管理链接" }).click();
    await expect(page.getByRole("button", { name: "已复制管理链接" })).toBeVisible();
    const delegated = await page.evaluate(() => navigator.clipboard.readText());
    await member.goto(delegated);
    await expect(member.getByRole("button", { name: "新建任务" })).toBeVisible();
    await expect(member.getByRole("button", { name: "锁定工作台" })).toHaveCount(0);
    await member.getByRole("button", { name: "更多操作" }).click();
    await expect(member.getByRole("button", { name: "归档看板" })).toBeVisible();
    await expect(member.getByRole("button", { name: "删除甘特图" })).toHaveCount(0);
    await member.keyboard.press("Escape");
    await page.getByRole("button", { name: "撤销管理链接" }).click();
    await page.getByRole("button", { name: "确认撤销" }).click();
    await expect(member.getByText("管理链接无效或已撤销")).toBeVisible();
    await expect(page.getByRole("button", { name: "生成管理链接" })).toBeVisible();
    await expect(page.getByRole("button", { name: "复制管理链接" })).toHaveCount(0);
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await page.getByRole("button", { name: "新建任务" }).click();
    await page.getByLabel("任务标题").fill("复核演讲材料");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("复核演讲材料")).toBeVisible();
    await page.getByRole("button", { name: "更多操作" }).click();
    await page.getByRole("button", { name: "归档看板" }).click();
    await page.getByRole("button", { name: "确认归档看板" }).click();
    await expect(page.getByText("已归档", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "工作台", exact: true }).click();
    await projects(page).click();
    await page.getByRole("button", { name: "已归档" }).click();
    await expect(page.getByText(title)).toBeVisible();
  } finally { await peer.close(); }
});
