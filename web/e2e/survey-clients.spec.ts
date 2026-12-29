import { expect, test, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expectPageToFit } from "./layout";
import { button, consent, downloadText, unlock } from "./surveyFlow";

async function marks(row: Locator) {
  return row.getByRole("radio").evaluateAll(radios => radios.map(input => {
    const { x, y, width, height } = input.closest("label")!.getBoundingClientRect();
    return { center: Math.round(x + width / 2), y: Math.round(y), width, height };
  }));
}

test("eight judgments retain scale positions, neutral choices, missing reasons and the responding client", async ({ page, browser }) => {
  test.setTimeout(50_000);
  const source = await readFile("e2e/fixtures/night-trip.json", "utf8");
  await unlock(page);
  await page.goto("/tools/survey");
  await button(page, "导入文件").click();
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
    const special = await marks(rows.nth(2));
    expect(special).toHaveLength(6);
    expect(new Set(special.slice(0, 5).map(mark => mark.y)).size).toBe(1);
    expect(special[5].y).toBeGreaterThan(special[0].y);
    for (const mark of special) {
      expect(mark.width).toBeGreaterThanOrEqual(44);
      expect(mark.height).toBeGreaterThanOrEqual(44);
    }
    const select = (row: number, value: string) => rows.nth(row).locator(`input[value="${value}"]`).check();
    const labels = reader.locator(".scale-columns span");
    await expect(labels).toHaveText(["完全不同意", "不太同意", "一般", "比较同意", "完全同意"]);
    const columns = await labels.evaluateAll(nodes => nodes.map(node => {
      const { x, width } = node.getBoundingClientRect();
      return Math.round(x + width / 2);
    }));
    expect(columns).toEqual(special.slice(0, 5).map(mark => mark.center));
    const crowded = await labels.evaluateAll(nodes => nodes.filter(node => {
      const words = document.createRange();
      words.selectNodeContents(node);
      const twoLines = parseFloat(getComputedStyle(node).lineHeight) * 2;
      return node.scrollWidth > node.clientWidth || words.getBoundingClientRect().height > twoLines + 1;
    }).map(node => node.textContent));
    expect(crowded).toEqual([]);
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
    const last = await marks(rows.nth(7));
    expect(last.map(m => m.center)).toEqual(special.slice(0, 5).map(m => m.center));
    await button(reader, "下一页").click();
    await reader.getByRole("radio", { name: "白鹭岛" }).check();
    await button(reader, "提交问卷").click();
    await expect(reader.getByRole("heading", { name: "提交成功" })).toBeVisible();
    await expect(reader.locator("a,nav")).toHaveCount(0);
  } finally {
    await reader.close();
  }
  await button(page, "查看结果").click();
  await expect(page.getByText("已回收 1 份")).toBeVisible();
  await button(page, "导出研究数据").click();
  const { records } = JSON.parse((await downloadText(page, "下载文件")).text);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({ client: "web", language: "zh", score: 1, fields: {
    landmark: { status: "skipped", code: 98 }, clarify: { status: "skipped", code: 98 },
    "guide.match": { status: "answered", value: "unknown", code: 97 }, "guide.time": { value: "s3" },
    "guide.order": { value: "s5" }, "guide.share": { value: "s3" },
  } });
});
