import { expect, test } from "@playwright/test";

test.describe("noel-psc end-to-end", () => {
  test("homepage renders verified projects only and persists theme toggle", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Noel", exact: true })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "工具" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "项目" })).toBeVisible();

    for (const name of [
      "程园小二",
      "aliyun-cert-renewer",
      "msi-ec & msi-fan",
      "诺诺",
    ]) {
      await expect(page.getByText(name, { exact: false }).first()).toBeVisible();
    }

    await expect(page.getByText("上海工程技术大学")).toHaveCount(0);
    await expect(page.getByText("Vibe Coding")).toHaveCount(0);
    await expect(page.getByText("camp-gallery")).toHaveCount(0);
    await expect(page.getByText("创想空间")).toHaveCount(0);
    await expect(page.getByText("MySUES")).toHaveCount(0);
    await expect(page.getByText("zhenxun_bot")).toHaveCount(0);

    const initialTheme = await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    const toggleBtn = page.getByRole("button", { name: /切换为/ });
    await toggleBtn.click();

    const toggledTheme = await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    expect(toggledTheme).not.toBe(initialTheme);

    await page.reload();
    const persistedTheme = await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    expect(persistedTheme).toBe(toggledTheme);
  });

  test("team draw live multiplayer sync between creator and teammate without refresh", async ({
    page,
    browser,
  }) => {
    await page.goto("/tools/draw");
    await page.getByRole("button", { name: "抽签", exact: true }).click();
    await expect(page.getByText(/4 人 · /).first()).toBeVisible();

    await page.getByRole("button", { name: "创建联机房间" }).click();
    await page.waitForURL(/\/tools\/draw\/[a-z0-9]{10}$/);
    expect(page.url()).not.toContain("#manage=");
    await expect(page.getByText("在线 1 人")).toBeVisible();

    const shareUrl = page.url();
    const teammateContext = await browser.newContext();
    const teammatePage = await teammateContext.newPage();
    try {
      await teammatePage.goto(shareUrl);
      await expect(teammatePage.getByText("在线 2 人")).toBeVisible();
      await expect(page.getByText("在线 2 人")).toBeVisible();

      await teammatePage.getByLabel("自助报名姓名").fill("Zoe");
      await teammatePage.getByRole("button", { name: "加入" }).click();
      await expect(teammatePage.getByText("Zoe", { exact: true })).toBeVisible();

      // Creator receives Zoe automatically via SSE without clicking refresh
      await expect(page.getByText("Zoe", { exact: true })).toBeVisible();

      // Creator draws; teammate receives round & SHA-256 digest automatically via SSE
      await page.getByRole("button", { name: "抽签", exact: true }).click();
      await expect(page.getByText(/SHA-256: [a-f0-9]{64}/).first()).toBeVisible();
      await expect(teammatePage.getByText(/SHA-256: [a-f0-9]{64}/).first()).toBeVisible();
    } finally {
      await teammateContext.close();
    }
  });

  test("schedule poll 15-min live multiplayer sync, top3, finalize, and .ics export", async ({
    page,
    browser,
    request,
  }) => {
    await page.goto("/tools/schedule");
    await page.getByLabel(/活动标题/).fill("15分钟评审会");
    await page.getByRole("tab", { name: "15 分钟" }).click();
    await page.getByRole("button", { name: "创建", exact: true }).click();

    await page.waitForURL(/\/tools\/schedule\/[a-z0-9]{10}$/);
    expect(page.url()).not.toContain("#manage=");
    await expect(page.getByText("在线 1 人")).toBeVisible();
    const pollUrl = page.url();
    const code = pollUrl.split("/").pop()!;

    // Alice paints first slot and saves
    await page.getByLabel("参与者昵称").fill("Alice");
    const firstSlot = page.locator("button[data-slot]").first();
    await firstSlot.click();
    await expect(page.getByText("已标 1 格")).toBeVisible();
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("已填（1）")).toBeVisible();

    // Bob joins in a second browser context; Alice sees updates live without refreshing
    const bobContext = await browser.newContext();
    const bobPage = await bobContext.newPage();
    try {
      await bobPage.goto(pollUrl);
      await expect(bobPage.getByText("在线 2 人")).toBeVisible();
      await expect(page.getByText("在线 2 人")).toBeVisible();

      await bobPage.getByLabel("参与者昵称").fill("alice");
      await bobPage.locator("button[data-slot]").first().click();
      await bobPage.getByRole("button", { name: "保存", exact: true }).click();
      await expect(bobPage.getByRole("alert")).toContainText("已被占用");

      await bobPage.getByLabel("参与者昵称").fill("Bob");
      await bobPage.getByRole("button", { name: "保存", exact: true }).click();
      await expect(bobPage.getByText("已填（2）")).toBeVisible();

      // Alice sees Bob & Top 3 recommendation automatically via SSE without clicking refresh
      await expect(page.getByText("已填（2）")).toBeVisible();
      await expect(page.getByText("最佳时段")).toBeVisible();

      // Alice finalizes Top 1 slot; Bob sees finalized banner automatically via SSE
      await page.getByRole("button", { name: "敲定", exact: true }).first().click();
      await expect(page.getByText("已敲定", { exact: true })).toBeVisible();
      await expect(bobPage.getByText("已敲定", { exact: true })).toBeVisible();
    } finally {
      await bobContext.close();
    }

    // Verify .ics download endpoint
    const icsResp = await request.get(`/api/v1/schedule/polls/${code}/calendar.ics`);
    expect(icsResp.status()).toBe(200);
    expect(icsResp.headers()["content-type"]).toContain("text/calendar");
    const icsText = await icsResp.text();
    expect(icsText).toContain("BEGIN:VCALENDAR");
    expect(icsText).toContain("BEGIN:VEVENT");
    expect(icsText).toContain("SUMMARY:15分钟评审会");
  });

  test("mobile viewport has no horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/", "/tools/draw", "/tools/schedule"]) {
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
    }
  });
});
