import { expect, test } from "@playwright/test";
import { expectPageToFit } from "./layout";

test("night: a selection, an input edge and focus stay legible through every palette", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tools/schedule");
  const title = page.getByLabel(/活动标题/);
  await title.fill("暗房开放日");
  const weekly = page.getByRole("button", { name: "周常星期" });
  await weekly.click();
  for (const palette of ["纸墨砖橙", "清泉钴蓝", "松烟苔绿", "砚池暮紫", 95, 265]) {
    await page.getByRole("button", { name: "外观", exact: true }).click();
    if (typeof palette === "number") await page.getByLabel("主色色相").fill(String(palette));
    else await page.getByRole("button", { name: palette }).click();
    await page.keyboard.press("Escape");
    await expect(weekly).toHaveAttribute("aria-pressed", "true");
    await expect(title).toHaveValue("暗房开放日");
    await title.focus();
    await expect(title).toBeFocused();
    const contrast = await title.evaluate(field => {
      // Use the browser's sRGB conversion for OKLCH and color-mix() as well as rgb().
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      function luminance(color: string) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
        if (alpha !== 255) throw new Error(`Expected an opaque control color, got ${color}`);
        const [x, y, z] = [r, g, b].map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
        return .2126 * x + .7152 * y + .0722 * z;
      }
      function ratio(a: string, b: string) {
        const x = luminance(a), y = luminance(b);
        return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
      }
      const input = getComputedStyle(field);
      const panel = getComputedStyle(field.closest(".schedule-panel")!).backgroundColor;
      const choice = document.querySelector('[aria-label="日期模式"] [aria-pressed="true"]')!;
      const current = getComputedStyle(choice);
      const track = getComputedStyle(choice.parentElement!).backgroundColor;
      const mark = current.borderTopStyle !== "none" ? ratio(current.borderTopColor, track) : 0;
      return {
        text: Math.min(ratio(input.color, input.backgroundColor), ratio(current.color, current.backgroundColor)),
        selected: Math.max(mark, ratio(current.backgroundColor, track)),
        edge: Math.min(ratio(input.borderTopColor, panel), ratio(input.borderTopColor, input.backgroundColor)),
        focus: parseFloat(input.outlineWidth) >= 2 ? ratio(input.outlineColor, panel) : 0,
      };
    });
    expect(contrast.text, `${palette} text`).toBeGreaterThanOrEqual(4.5);
    expect(Math.min(contrast.edge, contrast.selected, contrast.focus), `${palette}: ${JSON.stringify(contrast)}`).toBeGreaterThanOrEqual(3);
  }
  await expectPageToFit(page);
});

test("night: no JavaScript and blocked preference storage both respect a dark OS", async ({ browser }) => {
  for (const javaScriptEnabled of [false, true]) {
    const context = await browser.newContext({ javaScriptEnabled, colorScheme: "dark" });
    try {
      if (javaScriptEnabled) await context.addInitScript(() => {
        Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
      });
      const page = await context.newPage();
      await page.goto("/");
      await expect(page.getByRole("navigation", { name: "主导航" })).toBeVisible();
      if (javaScriptEnabled) await expect(page.getByRole("button", { name: "外观", exact: true })).toBeVisible();
      const colors = await page.locator("body").evaluate(el => {
        const s = getComputedStyle(el);
        return [s.color, s.backgroundColor].map(color => color.match(/\d+/g)!.slice(0, 3).reduce((a, b) => a + Number(b), 0));
      });
      expect(colors[0]).toBeGreaterThan(colors[1]);
      if (javaScriptEnabled) {
        await page.getByRole("button", { name: "外观", exact: true }).click();
        await page.getByRole("button", { name: "白昼", exact: true }).click();
        await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
      }
    } finally { await context.close(); }
  }
});

test("night: scroll without painting, then draw and switch to the heat map in one tap", async ({ browser }) => {
  const context = await browser.newContext({
    colorScheme: "dark", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  try {
    const start = await context.request.post("/api/v1/schedule/polls", { data: {
      title: "放映时间", dateMode: "weekdays", dates: ["mon", "tue", "wed", "thu", "fri"],
      startMinute: 780, endMinute: 1200, slotMinutes: 15, timezone: "Asia/Shanghai",
    } });
    expect(start.status()).toBe(201);
    const { poll } = await start.json();
    const page = await context.newPage();
    await page.goto(`/tools/schedule/${poll.code}`);
    const first = page.locator("button[data-slot]").first();
    const brush = page.getByRole("button", { name: "滑动涂抹" });
    await expect(brush).toHaveAttribute("aria-pressed", "false");
    // Keep all events in one browser input session: a mouse drag does not exercise fling suppression.
    const touch = await context.newCDPSession(page);
    for (const paint of [false, true]) {
      if (paint) await brush.tap();
      await first.evaluate(el => el.scrollIntoView({ block: "center" }));
      const box = (await first.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const end = (await page.locator('button[data-slot^="mon|"]').nth(3).boundingBox())!;
      const move = (end.y + end.height / 2 - y) / 7;
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 7; i++) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + move * i }] });
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      if (!paint) {
        await expect(first).toHaveAttribute("aria-pressed", "false");
        await expect(page.getByRole("button", { name: /取消锁定此时段/ })).toHaveCount(0);
      }
    }
    await page.getByRole("button", { name: "汇总", exact: true }).tap();
    await expect(page.getByRole("button", { name: "汇总", pressed: true })).toBeVisible();
    await page.emulateMedia({ forcedColors: "active" });
    await expect(page.getByLabel("图例").getByText(/数字为可参与人数/)).toBeVisible();
    await page.getByRole("button", { name: "填写", exact: true }).tap();
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("已标 4 格")).toBeVisible();
    await expectPageToFit(page);
  } finally { await context.close(); }
});

test("night: blocked and overdue work keeps its warning in the timeline and phone agenda", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/tools/gantt");
  await page.getByRole("button", { name: "导入 JSON" }).click();
  await page.getByLabel("排期 JSON 内容").fill(JSON.stringify({ title: "夜场试放", tasks: [
    { id: "A", task: "校色", owner: "甲", start: "2025-04-10", end: "2025-04-12", status: "blocked" },
    { id: "B", task: "布展", owner: "乙", start: "2025-04-13", end: "2025-04-14", status: "pending", dependsOn: ["A"] },
  ] }));
  await page.getByRole("button", { name: "预览导入" }).click();
  await page.getByRole("button", { name: "导入为新甘特图" }).click();
  const blocked = page.getByLabel("修改 A 状态");
  await expect(blocked).toHaveValue("blocked");
  const warning = await blocked.evaluate(e => getComputedStyle(e).color);
  await expect(page.getByLabel("修改 B 状态")).not.toHaveCSS("color", warning);
  await expect(page.getByRole("button", { name: /排期 A 校色/ })).toHaveAccessibleName(/阻塞/);
  await expect(page.locator('.gtl-row[data-status="blocked"] .gtl-duration')).toHaveCSS("color", warning);
  await page.getByRole("button", { name: "查看 B 布展" }).focus();
  const relation = page.getByText("前置", { exact: true });
  await expect(relation).toBeVisible();
  const label = await relation.boundingBox();
  const picker = await blocked.boundingBox();
  expect(label!.x >= picker!.x + picker!.width || picker!.x >= label!.x + label!.width ||
    label!.y >= picker!.y + picker!.height || picker!.y >= label!.y + label!.height).toBe(true);
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(page.getByRole("heading", { name: /逾期/ }).first()).toHaveCSS("color", warning);
  await expect(page.getByRole("heading", { name: "夜场试放" })).not.toHaveCSS("color", warning);
  await expectPageToFit(page);
});
