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
  await button(page, "导出答卷").click();
  await page.getByRole("radio", { name: "分析包 JSON", exact: true }).check();
  const { records } = JSON.parse((await downloadText(page, "下载文件")).text);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({ client: "web", language: "zh", score: 1, fields: {
    landmark: { status: "skipped", code: 98 }, clarify: { status: "skipped", code: 98 },
    "guide.match": { status: "answered", value: "unknown", code: 97 }, "guide.time": { value: "s3" },
    "guide.order": { value: "s5" }, "guide.share": { value: "s3" },
  } });
});
