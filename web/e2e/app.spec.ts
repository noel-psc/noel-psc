import { expect, test } from "@playwright/test";
import { expectPageToFit } from "./layout";

test.describe("noel-psc end-to-end", () => {
  test("journal and works have separate routes with verified projects and a persistent theme", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "主导航" });
    await expect(nav.getByRole("link")).toHaveText(["小记", "作品", "工具箱", "留言板"]);
    await expect(page.getByRole("link", { name: "工作台", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "小记" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeAttached();
    await expect(page.getByRole("main").getByRole("heading", { name: "程园小二" })).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("link", { name: "团队抽签" })).toHaveCount(0);
    await nav.getByRole("link", { name: "作品" }).click();
    await expect(page).toHaveURL(/\/works$/);
    await expect(page.getByRole("heading", { name: "作品", exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "作品" })).toHaveAttribute("aria-current", "page");

    const projects = page.getByRole("main").getByRole("listitem");
    const lyra = projects.filter({ has: page.getByRole("heading", { name: "程园小二", exact: true }) });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(lyra.getByText("私有仓库")).toBeVisible();
      await expect(lyra.getByRole("link").or(lyra.getByRole("button"))).toHaveCount(0);
      await expect(lyra).not.toContainText("React");
      for (const tag of ["Go", "Svelte 5", "TypeScript", "SQLite"]) {
        await expect(lyra.getByText(tag, { exact: true })).toBeVisible();
      }
      for (const [name, repo] of [
        ["aliyun-cert-renewer", "aliyun-cert-renewer"],
        ["msi-ec & msi-fan", "msi-ec"],
        ["诺诺", "nuonuo"],
      ]) {
        const link = projects.getByRole("link", { name });
        await expect(link).toHaveAttribute("href", `https://github.com/noel-psc/${repo}`);
        await link.click({ trial: true });
      }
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
    const appearanceBtn = page.getByRole("button", { name: "外观", exact: true });
    await appearanceBtn.click();
    const targetMode = initialTheme === "dark" ? "白昼" : "夜幕";
    await page.getByRole("dialog", { name: "外观设置" }).getByRole("button", { name: targetMode, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(appearanceBtn).toBeFocused();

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

  for (const width of [1440, 1024]) {
    test(`desktop header stays put through route changes and session checks at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 768 });
      await page.goto("/");
      const header = page.getByRole("banner");
      const nav = header.getByRole("navigation", { name: "主导航" });
      const link = (name: string) => header.getByRole("link", { name, exact: true });
      await expect(nav).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      // Record the first misplaced frame, including a lazy route's loading state.
      const stop = await header.evaluateHandle((banner) => {
        const controls = [...banner.querySelectorAll("a, button")];
        const baseline = controls.map(el => el.getBoundingClientRect());
        let movement: string | null = null;
        let frame: number;
        function measure() {
          for (const [index, el] of controls.entries()) {
            const a = baseline[index];
            const b = el.getBoundingClientRect();
            if (Math.abs(b.x - a.x) > 0.5 || Math.abs(b.y - a.y) > 0.5) {
              movement = `${location.pathname} ${el.getAttribute("aria-label") ?? el.textContent}: (${a.x},${a.y}) → (${b.x},${b.y})`;
              return;
            }
          }
          frame = requestAnimationFrame(measure);
        }
        measure();
        return () => { cancelAnimationFrame(frame); return movement; };
      });

      await link("作品").click();
      await expect(link("作品")).toHaveAttribute("aria-current", "page");
      await link("工具箱").click();
      await page.getByRole("link", { name: "项目进度", exact: true }).click();
      await expect(page.getByRole("button", { name: "新建甘特图", exact: true })).toBeVisible();
      await expect(link("工具箱")).toHaveAttribute("aria-current", "page");
      await link("留言板").click();
      await expect(page.getByRole("textbox", { name: "留言内容" })).toBeVisible();
      await link("工作台").click();
      await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
      await page.getByRole("button", { name: "解锁工作台" }).click();
      const lock = header.getByRole("button", { name: "锁定工作台", exact: true });
      await expect(lock).toBeVisible();
      await link("工具箱").press("Enter");
      await expect(page.getByRole("main")).toBeFocused();
      await expect(page.getByRole("heading", { name: "工具箱", exact: true })).toBeVisible();
      await lock.click();
      await expect(lock).toHaveCount(0);
      await link("小记").click();
      await expect(link("小记")).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
      expect(await stop.evaluate(end => end())).toBeNull();
      await stop.dispose();
    });
  }

  test("navigation remains reachable when a compact header gains its lock button", async ({ page }) => {
    await page.goto("/workspace");
    await page.getByLabel("站长口令").fill(process.env.NOEL_E2E_OWNER!);
    await page.getByRole("button", { name: "解锁工作台" }).click();
    const header = page.getByRole("banner");
    await expect(header.getByRole("button", { name: "锁定工作台" })).toBeVisible();
    for (const width of [1280, 961, 960, 651, 561, 560, 390, 320]) {
      await page.setViewportSize({ width, height: 780 });
      const obstructed = await header.evaluate((banner) => {
        const controls = [...banner.querySelectorAll("a, button")];
        return controls.filter((el, i) => {
          const box = el.getBoundingClientRect();
          if (box.width < 44 || box.height < 44 || box.left < 0 || box.right > document.documentElement.clientWidth) return true;
          return controls.slice(0, i).some(other => {
            const rect = other.getBoundingClientRect();
            return box.left < rect.right && box.right > rect.left && box.top < rect.bottom && box.bottom > rect.top;
          });
        }).map(el => el.getAttribute("aria-label") ?? el.textContent);
      });
      expect(obstructed, `overlapping or undersized header controls at ${width}px`).toEqual([]);
    }
  });

  test("visitor appearance popover supports presets, custom OKLCH accent, persistence, reset, and inclusive modes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const appearanceBtn = page.getByRole("button", { name: "外观", exact: true });
    await appearanceBtn.click();
    const dialog = page.getByRole("dialog", { name: "外观设置" });
    await expect(dialog).toBeVisible();

    // The open popover follows the trigger and stays inside the usable area on resize.
    for (const [width, height] of [[390, 844], [320, 640], [1280, 390], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => dialog.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.left >= 0 && box.right <= document.body.clientWidth && box.top >= 0 && box.bottom <= innerHeight;
      })).toBe(true);
      await expectPageToFit(page);
    }

    // Switch light/dark mode to dark and verify preset cobalt persists across routes.
    await dialog.getByRole("button", { name: "夜幕", exact: true }).click();
    await dialog.getByRole("button", { name: "清泉钴蓝" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-palette", "cobalt");
    const cobaltBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(appearanceBtn).toBeFocused();

    await page.goto("/tools");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(cobaltBg);
    await page.goto("/workspace");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(cobaltBg);

    // Switch to custom hue via slider and verify persistence across full reload.
    await appearanceBtn.click();
    await dialog.getByLabel("主色色相").fill("210");
    await expect(page.locator("html")).toHaveAttribute("data-palette", "custom");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-palette", "custom");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const customHue = await page.evaluate(() => document.documentElement.style.getPropertyValue("--custom-h"));
    expect(customHue).toBe("210");

    // Reset restores default paper palette while keeping current dark mode.
    await appearanceBtn.click();
    await dialog.getByRole("button", { name: "恢复默认" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-palette");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.keyboard.press("Escape");

    // Emulate prefers-contrast: more and prefers-reduced-motion: reduce.
    await page.emulateMedia({ contrast: "more", reducedMotion: "reduce" });
    await page.goto("/");
    await expectPageToFit(page);
    await expect(page.getByRole("navigation", { name: "主导航" })).toBeVisible();
  });

  test("command palette navigates, switches palette with toast feedback, and respects layout bounds", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    // The server-rendered reader can finish loading before the interactive header mounts.
    const commands = page.getByRole("button", { name: "快捷命令", exact: true });
    await expect(commands).toBeVisible();
    await page.keyboard.press("Control+k");
    const cmdDialog = page.getByRole("dialog", { name: "快捷命令" });
    await expect(cmdDialog).toBeVisible();
    const input = cmdDialog.getByRole("combobox");
    await input.fill("清泉钴蓝");
    await input.press("Enter");
    await expect(cmdDialog).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-palette", "cobalt");
    await expect(page.getByRole("status").filter({ hasText: "清泉钴蓝" })).toBeVisible();

    // Jump to the tool directory, then choose a tool without leaving the keyboard.
    await commands.click();
    await expect(cmdDialog).toBeVisible();
    await input.fill("工具箱");
    await input.press("Enter");
    await expect(page).toHaveURL(/\/tools$/);
    const links = page.getByRole("main").getByRole("link");
    await expect(links).toHaveCount(3);
    await expectPageToFit(page);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "团队抽签", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "约时间", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/tools\/schedule$/);
    await expect(page.getByLabel("活动标题")).toBeVisible();

    // Check Works editorial catalogue.
    await page.goto("/works");
    await expect(page.locator(".works-list .work-row")).toHaveCount(4);
    await expectPageToFit(page);
  });

  test("tool descriptions open each tool on the first tap, including after back navigation", async ({ browser }) => {
    const phone = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
    try {
      const page = await phone.newPage();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/tools");
      for (const [name, path] of [["团队抽签", "draw"], ["约时间", "schedule"], ["项目进度", "gantt"]]) {
        const entry = page.getByRole("link", { name, exact: true });
        await expect(entry).toBeVisible();
        await expectPageToFit(page);
        await entry.locator("p").tap();
        await expect(page).toHaveURL(`/tools/${path}`);
        await expect(page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "工具箱" })).toHaveAttribute("aria-current", "page");
        await page.goBack();
        await expect(page).toHaveURL("/tools");
      }
    } finally { await phone.close(); }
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
    await expect(page.getByRole("button", { name: "复制管理链接" })).toBeVisible();
    await page.keyboard.press("Escape");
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
    await page.getByRole("button", { name: "15 分钟" }).click();
    await expect(page.getByRole("button", { name: "15 分钟", pressed: true })).toBeVisible();
    await page.getByRole("button", { name: "创建", exact: true }).click();

    await page.waitForURL(/\/tools\/schedule\/[a-z0-9]{10}$/);
    expect(page.url()).not.toContain("#manage=");
    await expect(page.getByRole("button", { name: "复制管理链接" })).toBeVisible();
    await page.keyboard.press("Escape");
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
      await page.getByRole("button", { name: /^敲定 .+\d:\d\d/ }).first().click();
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

  test("local gantt imports JSON, includes team tasks, and persists edits", async ({
    page,
  }) => {
    await page.goto("/tools/gantt");
    await expect(page.getByRole("heading", { name: "项目进度" })).toBeVisible();

    const imported = JSON.stringify({
      title: "端到端验收排期",
      note: "脱敏测试数据",
      tasks: [
        {
          id: "T1",
          task: "方案对齐",
          owner: "测试甲",
          start: "2026-12-26",
          end: "2026-12-27",
          status: "in_progress",
          milestone: false,
          dependsOn: [],
          deliverable: "确认纪要",
        },
        {
          id: "T2",
          task: "原型评审",
          owner: "测试乙、测试丙",
          start: "2026-12-28",
          end: "2026-12-29",
          status: "pending",
          milestone: true,
          dependsOn: ["T1"],
          deliverable: "评审记录",
        },
        {
          id: "T3",
          task: "全员彩排",
          owner: "全员",
          start: "2026-12-30",
          end: "2026-12-30",
          status: "pending",
          milestone: false,
          dependsOn: ["T2"],
          deliverable: "演练版材料",
        },
      ],
    });

    await page.getByRole("button", { name: "导入 JSON" }).click();
    await page.getByLabel("排期 JSON 内容").fill(imported);
    await page.getByRole("button", { name: "预览导入" }).click();
    await expect(page.getByLabel("保存位置")).toHaveValue("local");
    await page.getByRole("button", { name: "导入为新甘特图" }).click();
    await expect(page).toHaveURL(/\/tools\/gantt\/local\/.+$/);

    await expect(page.getByRole("heading", { name: "端到端验收排期" })).toBeVisible();
    await expect(page.getByText("方案对齐")).toBeVisible();

    await page.getByLabel("按负责人筛选").selectOption({ label: "测试乙" });
    await expect(page.getByText("原型评审")).toBeVisible();
    await expect(page.getByText("方案对齐")).toHaveCount(0);
    await expect(page.getByText("全员彩排")).toBeVisible();
    await page.getByRole("button", { name: "查看 T2 原型评审" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/方案对齐/)).toBeVisible();
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await page.getByLabel("修改 T2 状态").selectOption("in_progress");
    await expect(page.getByRole("status").filter({ hasText: "已将 T2 设为「进行中」" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "端到端验收排期" })).toBeVisible();
    await expect(page.getByLabel("修改 T2 状态")).toHaveValue("in_progress");
  });

  test("gantt shared link stays private, syncs read-only and locks again on rotation", async ({ page, browser }) => {
    const peer = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const member = await peer.newPage();
    const passphrase = "共享排期仅限小组查看";
    const replacement = "本周排期已重新分享";
    try {
      await page.goto("/tools/gantt");
      const title = "排练计划";
      await page.getByRole("button", { name: "新建甘特图" }).click();
      await page.getByLabel("甘特图名称").fill(title);
      await page.getByRole("button", { name: "创建", exact: true }).click();
      await expect(page).toHaveURL(/\/tools\/gantt\/local\/.+$/);
      const localPath = new URL(page.url()).pathname;
      await page.getByRole("button", { name: "创建线上看板" }).click();
      await page.getByLabel("项目口令", { exact: true }).fill(passphrase);
      await page.getByRole("dialog").getByRole("button", { name: "创建线上看板" }).click();
      await page.waitForURL(/\/tools\/gantt\/[a-z0-9]{10}$/);
      await expect(page.getByRole("button", { name: "复制管理链接" })).toBeVisible();
      await page.keyboard.press("Escape");
      const shareUrl = page.url();
      await page.reload();
      await expect(page.getByRole("button", { name: "分享与管理" })).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await member.goto(shareUrl);
      await expect(member.getByRole("heading", { name: "输入项目口令" })).toBeVisible();
      await expect(member.getByText(title)).toHaveCount(0);
      const enter = async (value: string) => {
        await member.getByLabel("项目口令", { exact: true }).fill(value);
        await member.getByRole("button", { name: "进入项目" }).click();
      };
      await enter("不是正确的查看口令");
      await expect(member.getByRole("alert")).toBeVisible();
      await enter(passphrase);
      await expect(member.getByRole("heading", { name: title })).toBeVisible();
      await expect(member.getByRole("button", { name: "新建任务" })).toHaveCount(0);
      await member.reload();
      await expect(member.getByRole("heading", { name: title })).toBeVisible();
      await page.getByRole("button", { name: "新建任务" }).click();
      await page.getByLabel("任务标题").fill("校对日程表");
      await page.getByRole("button", { name: "保存", exact: true }).click();
      await expect(member.getByText("校对日程表")).toBeVisible();
      await member.getByText("校对日程表").click();
      await expect(member.getByRole("dialog")).toBeVisible();
      await expect(member.getByRole("button", { name: "编辑任务" })).toHaveCount(0);
      await page.getByRole("button", { name: "分享与管理" }).click();
      await page.getByRole("button", { name: "更改范围或口令" }).click();
      await page.getByLabel("项目口令", { exact: true }).fill(replacement);
      await page.getByRole("button", { name: "确认更换" }).click();
      await expect(page.getByRole("dialog", { name: "分享与管理" })).toBeVisible();
      await expect(page.getByRole("button", { name: "复制成员链接" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(member.getByRole("heading", { name: "输入项目口令" })).toBeVisible();
      await expect(member.getByText("校对日程表")).toHaveCount(0);
      await enter(passphrase);
      await expect(member.getByRole("alert")).toBeVisible();
      await enter(replacement);
      await expect(member.getByText("校对日程表")).toBeVisible();
      await member.getByRole("button", { name: "退出项目" }).click();
      await expect(member.getByRole("heading", { name: "输入项目口令" })).toBeVisible();
      await member.reload();
      await expect(member.getByRole("heading", { name: "输入项目口令" })).toBeVisible();
      await page.getByRole("button", { name: "更多操作" }).click();
      await page.getByRole("button", { name: "归档看板" }).click();
      await page.getByRole("button", { name: "确认归档看板" }).click();
      await expect(page.getByText("已归档", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "新建任务" })).toHaveCount(0);
      await enter(replacement);
      await expect(member.getByText("已归档", { exact: true })).toBeVisible();
      await page.getByRole("link", { name: "全部甘特图" }).click();
      await expect(page.locator(`a[href="${new URL(shareUrl).pathname}"]`)).toContainText(title);
      await page.getByRole("button", { name: "进行中", exact: true }).click();
      await page.locator(`a[href="${localPath}"]`).click();
      await expect(page.getByText("暂无任务", { exact: true })).toBeVisible();
    } finally {
      await peer.close();
    }
  });

  test("mobile viewport has no horizontal overflow and unified theme across all routes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let expectedBg = "";
    for (const path of ["/", "/submit", "/works", "/guestbook", "/tools", "/workspace", "/tools/draw", "/tools/schedule", "/tools/gantt"]) {
      await page.goto(path);
      await expect(page.getByRole("navigation", { name: "主导航" }).getByRole("link"))
        .toHaveText(["小记", "作品", "工具箱", "留言板"]);
      await expect(page.getByRole("link", { name: "工作台", exact: true })).toBeVisible();
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      if (!expectedBg) expectedBg = bg;
      else expect(bg, `background color mismatch on ${path}`).toBe(expectedBg);
      if (path === "/workspace") await expect(page.getByLabel("站长口令")).toBeVisible();
      if (path === "/tools/draw" || path === "/tools/schedule") await expect(page.getByLabel("访问范围")).toBeVisible();
      await expectPageToFit(page);
    }
  });

  test("mobile schedule scrolls the matrix without moving the share dialog offscreen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tools/schedule");
    await page.getByLabel(/活动标题/).fill("小组周会");
    await page.getByRole("button", { name: "创建", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(page.locator("table")).toBeVisible();
    await expectPageToFit(page);
    expect(await dialog.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= document.documentElement.clientWidth;
    })).toBe(true);
    await dialog.getByRole("button", { name: "关闭" }).click();
    await expect(page.getByRole("heading", { name: "小组周会" })).toBeInViewport();
    expect(await page.locator("table").evaluate((table) => {
      const scroller = table.parentElement!;
      return scroller.scrollWidth > scroller.clientWidth && getComputedStyle(scroller).overflowX === "auto";
    })).toBe(true);
  });

  test("editorial feeds, 1024px header clearance, and submit draft persistence", async ({ page, request }) => {
    const rss = await request.get("/rss.xml");
    expect(rss.status()).toBe(200);
    expect(rss.headers()["content-type"]).toContain("application/rss+xml");
    expect(await rss.text()).toContain("<rss version=\"2.0\">");

    const robots = await request.get("/robots.txt");
    expect(robots.status()).toBe(200);
    expect(await robots.text()).toContain("Disallow: /workspace");

    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    expect(await sitemap.text()).toContain("<urlset");

    // Verify nav links and utility controls never overlap at 1024px.
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto("/");
    const overlap = await page.evaluate(() => {
      const nav = document.querySelector("header nav")!.getBoundingClientRect();
      const utils = document.querySelector(".journal-utils")!.getBoundingClientRect();
      return nav.right > utils.left + 1;
    });
    expect(overlap).toBe(false);

    // Verify /submit persists draft across reload and clears cleanly.
    await page.goto("/submit");
    await page.getByLabel("正文").fill("这是一段等待自动暂存的投稿草稿。");
    await page.waitForTimeout(600);
    await page.reload();
    await expect(page.getByLabel("正文")).toHaveValue("这是一段等待自动暂存的投稿草稿。");
    await expect(page.getByText("已恢复本地暂存的草稿")).toBeVisible();
    await page.getByRole("button", { name: "清空" }).click();
    await expect(page.getByLabel("正文")).toHaveValue("");
  });
});
