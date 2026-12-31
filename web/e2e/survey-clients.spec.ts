import { expect, test, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expectPageToFit } from "./layout";
import { button, consent, downloadText, unlock } from "./surveyFlow";

async function marks(row: Locator) {
  return row.getByRole("radio").evaluateAll(radios => radios.map(input => {
    const { x, y, width, height } = input.closest("label")!.getBoundingClientRect();
    return { x, y, width, height, center: x + width / 2 };
  }));
}

test("a long shared scale stays readable across six rows and records only a released score", async ({ page, browser }) => {
  const meanings = ["没去过", "跟着别人走过但还记不住路", "知道大致方向", "能独自找到入口", "能向没去过的人清楚说明路线"];
  const names = ["码头", "水塔", "观景台", "驳岸", "老桥", "南站换乘通道和附近的两个出口"];
  const scale = { type: "scale", id: "route", title: "你对沿途这些地方有多熟悉？", label: "Q3.", required: true,
    options: meanings.map((title, i) => ({ id: `l${i + 1}`, title, ...(i === 4 && { marks: [{ start: 0, end: 2, style: "bold" }] }) })),
    rows: names.map((title, i) => ({ id: `r${i}`, title, ...(i === 5 && { required: false }) })) };
  const visits = ["从没去过", "1 次", "2–3 次", "4–5 次", "6 次以上", "记不清去过几次"];
  const draft = { format: "noel-survey/3", title: "步行导览", pages: [{ title: "沿河寻路", questions: [scale,
    { type: "matrix", id: "visits", title: "去过几次？", required: true,
      options: visits.map((title, i) => ({ title, id: `v${i}` })), rows: [{ id: "gate", title: "北门" }] },
    { type: "short", id: "memo", required: false, title: "最难找的是哪里？" },
  ] }] };
  await unlock(page);
  await page.goto("/tools/survey");
  await button(page, "导入问卷").click();
  await page.getByLabel("文稿内容").fill(JSON.stringify(draft));
  await button(page, "预览导入").click();
  await button(page, "导入为新问卷").click();
  await button(page, "发放管理").click();
  await page.getByLabel("批次用途").selectOption("demo");
  await page.getByLabel("用途与联系方式").fill("步行导览试填，联系领队。");
  await button(page, "确认发布").click();
  const link = await page.getByLabel("填写链接", { exact: true }).inputValue();
  const reader = await browser.newPage({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true });
  try {
    await reader.goto(link);
    await consent(reader).check();
    await button(reader, "开始填写").click();
    const key = reader.getByRole("list", { name: "各档含义" });
    const rows = reader.locator('[data-question="route"] [data-row]');
    await expect(rows).toHaveCount(names.length);
    await expect(rows.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(key.getByRole("listitem")).toHaveCount(5);
    for (const term of meanings) await expect(reader.getByText(term, { exact: true })).toHaveCount(1);
    await expect(key.locator("strong")).toHaveText("能向");
    for (const row of await rows.all()) {
      const targets = await marks(row);
      expect(targets).toHaveLength(5);
      for (const [i, target] of targets.entries()) {
        expect(Math.min(target.height, target.width)).toBeGreaterThanOrEqual(44);
        expect(Math.abs(target.y - targets[0].y)).toBeLessThan(1);
        expect(Math.abs(target.width - targets[0].width)).toBeLessThan(1);
        if (i) expect(target.x).toBeGreaterThan(targets[i - 1].center);
      }
    }
    const first = rows.first();
    const second = first.getByRole("radio", { name: `2 分 ${meanings[1]}` });
    await second.tap();
    await expect(first).toContainText(meanings[1]);
    await first.evaluate(n => n.scrollIntoView({ block: "center" }));
    const positions = await marks(first);
    const y = positions[1].y + positions[1].height / 2;
    await reader.mouse.move(positions[1].center, y);
    await reader.mouse.down();
    await reader.mouse.move(positions[4].center, y);
    await expect(second).toBeChecked();
    await reader.keyboard.press("Escape");
    await reader.mouse.up();
    await expect(second).toBeChecked();
    await expect(first).toContainText(meanings[1]);
    await reader.mouse.move(positions[1].center, y);
    await reader.mouse.down();
    await reader.mouse.move(positions[4].center, y);
    await reader.mouse.up();
    await expect(first).toContainText(meanings[4]);
    for (const i of [1, 3, 4, 5]) await rows.nth(i).getByRole("radio").nth(i % 5).check();
    await expect(key).toBeInViewport({ ratio: .99 });
    await expect(rows.last()).toContainText(meanings[0]);
    await rows.last().getByRole("button", { name: /清除/ }).click();
    await expect(rows.last()).not.toContainText(meanings[0]);
    await reader.reload();
    await expect(first.getByRole("radio").last()).toBeChecked();
    await expect(first).toContainText(meanings[4]);
    const gate = reader.getByRole("group", { name: "北门", exact: true });
    const choices = await marks(gate);
    expect(choices).toHaveLength(6);
    expect(new Set(choices.map(c => c.y)).size).toBe(2);
    for (const c of choices) expect(Math.min(c.width, c.height)).toBeGreaterThanOrEqual(44);
    await gate.getByRole("radio", { name: visits[5] }).tap();
    const guide = (await key.boundingBox())!;
    expect(guide.y + guide.height).toBeLessThanOrEqual((await gate.boundingBox())!.y);
    await button(reader, "提交问卷").click();
    const missing = rows.nth(2).getByRole("radio").first();
    await expect(missing).toBeFocused();
    await expect(rows.nth(2).getByRole("alert")).toBeInViewport();
    await expect(missing).toBeInViewport({ ratio: .99 });
    await missing.press("ArrowRight");
    await expect(rows.nth(2)).toContainText(meanings[1]);
    await expectPageToFit(reader);
    const done = reader.waitForRequest(r => r.url().endsWith("/progress") && r.postDataJSON().action === "submit");
    await button(reader, "提交问卷").click();
    expect((await done).postDataJSON().answers).toEqual({ "route.r0": "l5", "route.r1": "l2", "route.r2": "l2",
      "route.r3": "l4", "route.r4": "l5", "visits.gate": "v5" });
    await expect(reader.getByRole("heading", { name: "提交成功" })).toBeVisible();
  } finally { await reader.close(); }
});

test("eight judgments expose their own choices and retain missing reasons and the responding client", async ({ page, browser }) => {
  test.setTimeout(50_000);
  const source = await readFile("e2e/fixtures/night-trip.json", "utf8");
  await unlock(page);
  await page.goto("/tools/survey");
  await button(page, "导入问卷").click();
  await page.getByLabel("文稿内容").fill(source);
  await button(page, "预览导入").click();
  await button(page, "导入为新问卷").click();
  await button(page, "发放管理").click();
  await page.getByLabel("批次用途").selectOption("demo");
  await page.getByLabel("用途与联系方式").fill("渡口夜航体验。请联系服务台，仅供虚构演示。");
  await button(page, "确认发布").click();
  const invitation = await page.getByLabel("填写链接", { exact: true }).inputValue();
  await button(page, "心纹小程序").click();
  await expect(page.getByLabel("小程序路径", { exact: true })).toHaveValue(`pages/survey/index?batch=${new URL(invitation).pathname.slice(1)}`);
  const reader = await browser.newPage({ viewport: { width: 320, height: 745 }, hasTouch: true, isMobile: true });
  try {
    await reader.goto(invitation);
    await consent(reader).check();
    await button(reader, "开始填写").click();
    await reader.getByRole("radio", { name: "走过", exact: true }).check();
    await reader.getByRole("textbox").fill("不保留的地标");
    await reader.getByRole("radio", { name: "没走过" }).check();
    await button(reader, "确认锁答并继续").click();
    await expect(button(reader, "上一页")).toHaveCount(0);
    const rows = reader.locator('[data-question="guide"] [data-row]');
    await expect(rows).toHaveCount(8);
    await expect(rows.getByRole("radio", { checked: true })).toHaveCount(0);
    const select = (row: number, value: string) => rows.nth(row).locator(`input[value="${value}"]`).check();
    const terms = ["完全不同意", "不太同意", "一般", "比较同意", "完全同意"];
    await expect(rows.first().locator(".scale-term")).toHaveText(terms);
    const third = rows.nth(2);
    await expect(third.locator(".scale-term")).toHaveText([...terms, "没见过，无法判断"]);
    await expect(third.locator(".scale-score")).toHaveText(["1", "2", "3", "4", "5"]);
    await expect(third.locator("label").last()).toHaveText("没见过，无法判断");
    const initial = await third.locator("label").evaluateAll(labels => labels.map(label => {
      const frame = getComputedStyle(label, "::before");
      return [frame.borderStyle, frame.borderColor, frame.backgroundColor];
    }));
    expect(initial[0][0]).toBe("solid");
    for (const face of initial) expect(face).toEqual(initial[0]);
    const special = await marks(third);
    for (const [i, mark] of special.entries()) {
      expect(mark.width).toBeGreaterThanOrEqual(44);
      expect(mark.height).toBeGreaterThanOrEqual(44);
      for (const other of special.slice(i + 1)) {
        expect(mark.x + mark.width <= other.x || other.x + other.width <= mark.x ||
          mark.y + mark.height <= other.y || other.y + other.height <= mark.y).toBe(true);
      }
    }
    const completion = reader.getByRole("img", { name: /量表已答/ });
    await expect(completion).toHaveAccessibleName("量表已答 0 / 8 行");
    await select(0, "s1");
    await rows.first().getByRole("radio").first().press("ArrowRight");
    await expect(rows.first().getByRole("radio", { name: "2 分 不太同意" })).toBeChecked();
    await reader.getByRole("textbox").fill("临时追问");
    const first = rows.first();
    await first.evaluate(node => node.scrollIntoView({ block: "center" }));
    const ticks = await marks(first);
    const y = ticks[0].y + ticks[0].height / 2;
    const drag = async () => {
      await reader.mouse.move(ticks[1].center, y);
      await reader.mouse.down();
      await reader.mouse.move(ticks[3].center, y, { steps: 4 });
      await expect(first.getByRole("radio", { name: "2 分 不太同意" })).toBeChecked();
      await expect(reader.getByRole("textbox")).toHaveValue("临时追问");
    };
    await drag();
    await reader.mouse.move(3, y);
    await reader.mouse.up();
    await expect(reader.getByRole("textbox")).toHaveValue("临时追问");
    await drag();
    await reader.mouse.up();
    await expect(first.getByRole("radio", { name: "4 分 比较同意" })).toBeChecked();
    await expect(reader.getByRole("textbox")).toHaveCount(0);
    await select(1, "s1");
    // A tap near the start of a longer answer must not select the neighbouring score.
    const unknown = third.getByRole("radio", { name: "没见过，无法判断" });
    await unknown.tap({ position: { x: 5, y: 18 } });
    await expect(unknown).toBeChecked();
    const unknownFrame = third.locator("label").last();
    expect(await unknownFrame.evaluate(label => getComputedStyle(label, "::before").borderColor)).not.toBe(initial[0][1]);
    await unknown.press("ArrowLeft");
    expect(await unknownFrame.evaluate(label => getComputedStyle(label, "::before").borderColor)).toBe(initial[0][1]);
    await expect(third.getByRole("radio", { name: "5 分 完全同意" })).toBeChecked();
    await select(2, "unknown");
    await select(1, "s3");
    await select(3, "s5");
    await select(4, "s2");
    await select(6, "s5");
    await select(7, "s3");
    await expect(completion).toHaveAccessibleName("量表已答 7 / 8 行");
    await expect(completion).toBeInViewport();
    await expect(completion.locator("[data-filled=false]")).toHaveCount(1);
    await expect(completion.locator("i").nth(5)).toHaveAttribute("data-filled", "false");
    await expect(rows.last().getByRole("radio", { checked: true })).toBeInViewport();
    await expectPageToFit(reader);
    await reader.reload();
    await expect(rows.getByRole("radio", { checked: true })).toHaveCount(7);
    await expect(rows.nth(2).getByRole("radio", { name: "没见过，无法判断" })).toBeChecked();
    await expect(rows.nth(1).getByRole("radio", { name: "3 分 一般" })).toBeChecked();
    await button(reader, "下一页").click();
    await expect(rows.nth(5).getByRole("radio").first()).toBeFocused();
    await select(5, "s5");
    await expect(completion).toHaveAccessibleName("量表已答 8 / 8 行");
    await expect(rows.last().locator(".scale-term")).toHaveText(terms);
    await button(reader, "下一页").click();
    await reader.getByRole("radio", { name: "白鹭岛" }).check();
    await button(reader, "提交问卷").click();
    await expect(reader.getByRole("heading", { name: "提交成功" })).toBeVisible();
    await expect(reader.locator("a,nav")).toHaveCount(0);
  } finally {
    await reader.close();
  }
  await button(page, "回收数据").click();
  await expect(page.getByText("已回收 1 份")).toBeVisible();
  await button(page, "导出数据").click();
  await page.getByText("其他格式", { exact: true }).click();
  await page.getByRole("radio", { name: "分析包 JSON", exact: true }).check();
  const { records } = JSON.parse((await downloadText(page, "下载文件")).text);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({ client: "web", language: "zh", score: 1, fields: {
    landmark: { status: "skipped", code: 98 }, clarify: { status: "skipped", code: 98 },
    "guide.match": { status: "answered", value: "unknown", code: 97 }, "guide.time": { value: "s3" },
    "guide.order": { value: "s5" }, "guide.share": { value: "s3" },
  } });
});
