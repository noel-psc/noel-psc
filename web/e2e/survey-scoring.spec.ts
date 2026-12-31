import { expect, test, type Page } from "@playwright/test";
import type { SurveyDefinition, SurveyRecord } from "../src/tools/survey/api";
import { expectPageToFit } from "./layout";
import { button, consent, downloadText, saveDraft, unlock } from "./surveyFlow";

async function scoring(page: Page) {
  await button(page, "问卷操作").click();
  await button(page, "研究计分").click();
  return page.getByRole("dialog", { name: "研究计分", exact: true });
}

async function importWalk(page: Page, definition?: SurveyDefinition) {
  await unlock(page);
  await page.goto("/tools/survey");
  await button(page, "导入问卷").click();
  let text: string;
  if (definition) text = JSON.stringify(definition);
  else {
    await page.getByText("模板与格式说明").click();
    text = (await downloadText(page, "计分示例 Markdown")).text;
    expect(text).toContain("> reverse");
    expect(text).toContain("> dimension");
  }
  await page.getByLabel("文稿内容").fill(text);
  await button(page, "预览导入").click();
  const preview = page.getByRole("region", { name: "整卷预览" });
  await expect(preview).toContainText("反向计分");
  await expect(preview).toContainText("加权均分");
  await button(page, "导入为新问卷").click();
  await button(page, "编辑问卷").click();
  await expect(button(page, "发放管理")).toBeEnabled();
}

async function exportDefinition(page: Page) {
  await button(page, "问卷操作").click();
  return JSON.parse((await downloadText(page, "导出 JSON")).text) as SurveyDefinition;
}

async function reviewFits(page: Page) {
  await expectPageToFit(page);
  const clipped = await page.locator("dialog[open], .sq-score-scroll, .survey-score-review, .sq-score-item, .survey-record-pager, .survey-record-content").evaluateAll(nodes =>
    nodes.some(n => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1));
  expect(clipped).toBe(false);
}

test("scoring author repairs invalid weights, protects references and edits the translation independently", async ({ page }) => {
  await importWalk(page);
  const initial = await exportDefinition(page);
  await page.setViewportSize({ width: 320, height: 710 });
  const panel = await scoring(page);
  await button(page, "清空计分").click();
  await button(page, "确认清空").click();
  await panel.getByRole("checkbox", { name: /^反向 第 1 题 / }).check();
  await button(page, "新建维度").click();
  await panel.getByLabel("维度名称").fill("通行体验");
  await panel.getByLabel("维度标识").fill("comfort");
  await panel.getByLabel("最低有效项数").fill("2");
  for (const item of ["第 1 题", "第 2 题第 1 行", "第 2 题第 2 行"]) {
    await panel.getByRole("checkbox", { name: new RegExp(`^加入维度 ${item} `) }).check();
  }
  const weight = panel.getByRole("textbox", { name: /^权重 第 1 题 / });
  await weight.fill("101");
  await button(page, "应用").click();
  await expect(panel.getByRole("alert")).toContainText("权重");
  await expect(weight).toBeFocused();
  await weight.fill("2");
  await panel.getByRole("radio", { name: "总分" }).check();
  await expect(panel.getByText(/全部有效才出加权总分/)).toBeVisible();
  await panel.getByRole("radio", { name: "均分" }).check();
  await expect(panel.getByLabel("最低有效项数")).toHaveValue("2");
  await panel.getByRole("checkbox", { name: /^反向 第 2 题第 2 行 / }).check();
  await reviewFits(page);
  await button(page, "应用").click();
  await expect(panel).toHaveCount(0);
  await page.setViewportSize({ width: 1080, height: 780 });
  await button(page, "撤销修改").click();
  expect(await exportDefinition(page)).toEqual(initial);
  await button(page, "重做修改").click();
  const affected = page.getByRole("dialog", { name: "请先调整研究计分" });
  for (const [menu, remove] of [["第 1 题选项", "删除题目"], ["第 2 题第 1 行设置", "删除行"]]) {
    await button(page, menu).click();
    await button(page, remove).click();
    await expect(affected).toContainText("通行体验");
    await page.keyboard.press("Escape");
  }
  const columnMenu = button(page, "第 2 题第 5 列操作");
  if (await columnMenu.isVisible()) await columnMenu.click();
  await button(page, "删除第 2 题第 5 列").click();
  await expect(affected).toContainText("档数将不一致");
  await page.keyboard.press("Escape");
  await button(page, "添加列").click();
  await expect(page.getByRole("alert")).toContainText("档数将不一致");
  await expect(page.getByLabel("第 2 题第 6 列", { exact: true })).toHaveCount(0);
  await button(page, "建立英文版").click();
  await page.getByLabel("问卷标题", { exact: true }).fill("Walking on Paper Moon Island");
  await scoring(page);
  await panel.getByLabel("当前维度").selectOption("0");
  await expect(panel.getByLabel("维度名称")).toHaveValue("通行体验");
  await button(page, "删除维度").click();
  await button(page, "确认删除").click();
  await button(page, "应用").click();
  await button(page, "编辑中文版").click();
  await page.getByLabel("问卷标题", { exact: true }).fill("步道导览");
  await saveDraft(page);
  await page.reload();
  const saved = await exportDefinition(page);
  expect(saved.english!.dimensions).toBeUndefined();
  expect(saved.english!.pages[0].questions[0].reverse).toBe(true);
  expect(saved.dimensions).toEqual([{ id: "comfort", title: "通行体验", method: "mean", minimum: 2,
    items: [{ field: "effort", weight: 2 }, { field: "route.signs" }, { field: "route.turns" }] }]);
  expect(saved.pages[0].questions[1].options).toHaveLength(5);
  await button(page, "预览与试填").click();
  await page.getByRole("radio", { name: "2 分", exact: true }).check();
  await page.getByRole("group", { name: "我能看清路标上的箭头" }).getByRole("radio", { name: "5 分 完全同意" }).check();
  await page.getByRole("radio", { name: "没经过岔路口" }).check();
  await button(page, "提交试填").click();
  const review = page.getByRole("region", { name: "计分明细" });
  await expect(review).toContainText("均分 4.33");
  await expect(review).toContainText("有效 2 / 3 项");
  await expect(page.getByRole("region", { name: "作答路径" })).toContainText("原分 2，反向计分 4");
  await review.getByText("通行体验", { exact: true }).click();
  await expect(review.getByRole("table", { name: "通行体验题项" })).toContainText("特殊选项，不计分");
  await page.setViewportSize({ width: 390, height: 740 });
  await reviewFits(page);
});

const items = [{ field: "effort", weight: 2 }, { field: "route.signs" }, { field: "route.turns" }];
const walk: SurveyDefinition = {
  format: "noel-survey/3", title: "步道回访", dimensions: [
    { id: "comfort", title: "通行体验", method: "mean", minimum: 2, items },
    { id: "full", title: "完整合计", method: "sum", items },
  ], pages: [{ title: "找路", questions: [
    { id: "effort", type: "rating", title: "找路费力吗？", required: true, reverse: true },
    { id: "note", type: "short", title: "看到了什么？", required: false, when: { question: "effort", op: "lte", value: 2 } },
    { id: "route", type: "scale", title: "路标", required: false,
      options: ["low", "fair", "mid", "good", "high"].map((id, i) => ({ id, title: `${i + 1} 档` })),
      rows: [{ id: "signs", title: "箭头清楚" }, { id: "turns", title: "容易走错", reverse: true,
        special: { id: "unknown", title: "没见过，无法判断", code: 97 } }] },
    { id: "quiz", type: "single", title: "步道在哪？", required: true, correct: "east", shuffleOptions: ["east", "west"],
      options: [{ id: "east", title: "东岸" }, { id: "west", title: "西岸" }] },
  ] }], english: { title: "Wayfinding", dimensions: [
    { id: "comfort", title: "Comfort", method: "mean", items: [{ field: "effort" }, { field: "sign" }] },
  ], pages: [{ title: "Walk", questions: [
    { id: "effort", type: "rating", title: "Easy to get here", required: true },
    { id: "sign", type: "rating", title: "Unclear directions", required: true, reverse: true },
  ] }] },
};

async function release(page: Page) {
  await importWalk(page, walk);
  await button(page, "发放管理").click();
  await page.getByLabel("批次用途").selectOption("demo");
  await page.getByLabel("中文用途与联系方式").fill("步道演练，可咨询服务台。");
  await page.getByLabel("英文用途与联系方式").fill("Practice walk. Contact the park office.");
  await button(page, "确认发布").click();
  const zh = await page.getByLabel("中文填写链接", { exact: true }).inputValue();
  const en = await page.getByLabel("英文填写链接", { exact: true }).inputValue();
  await button(page, "回收数据").click();
  await expect(page.getByText("已回收 0 份", { exact: true })).toBeVisible();
  await expect(button(page, "查看答卷")).toHaveCount(0);
  return { zh, en };
}

test("scoring review isolates languages, preserves objective zero and reconciles all downloads", async ({ page, browser, context }) => {
  const links = await release(page);
  for (const language of ["zh", "en"] as const) {
    const reader = await browser.newPage({ viewport: { width: 390, height: 820 } });
    const en = language === "en";
    try {
      await reader.goto(links[language]);
      await (en ? reader.getByLabel("I have read the information above and agree to take part") : consent(reader)).check();
      const progress = reader.waitForResponse("**/progress");
      await button(reader, en ? "Start survey" : "开始填写").click();
      expect(await (await progress).text()).not.toMatch(/"(?:correct|reverse|dimensions|rawScore|itemScore|scores|score)":/);
      await reader.locator('[data-question="effort"] input[value="2"]').check();
      if (en) await reader.locator('[data-question="sign"] input[value="5"]').check();
      else {
        await reader.getByRole("textbox").fill("仅用于演练的文字");
        await reader.locator('[data-row="signs"] input[value="high"]').check();
        await reader.getByRole("radio", { name: "没见过，无法判断" }).check();
        await reader.getByRole("radio", { name: "西岸" }).check();
      }
      await button(reader, en ? "Submit survey" : "提交问卷").click();
      await expect(reader.getByRole("heading", { name: en ? "Survey submitted" : "提交成功" })).toBeVisible();
      await expect(reader.locator("nav,a")).toHaveCount(0);
    } finally { await reader.close(); }
  }
  await button(page, "刷新结果").click();
  const summary = page.getByRole("region", { name: "维度汇总" });
  await expect(summary).toContainText("均分 4.33");
  await expect(summary).toContainText("未出分 1 份");
  await expect(summary).toContainText("样本标准差 —");
  await expect(page.getByText(/反向计分，题项分均值/).first()).toContainText("4.00");
  const queries: URLSearchParams[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/analysis")) queries.push(url.searchParams);
  });
  const review = page.getByRole("dialog", { name: "查看答卷" });
  await page.setViewportSize({ width: 320, height: 708 });
  await button(page, "查看答卷").click();
  await button(page, "计分明细").click();
  await expect(review).toContainText("均分 4.33");
  await expect(review).toContainText("有效项不足，未出总分");
  await expect(review).toContainText("有效权重和 3");
  await expect(review).toContainText("加权和 13");
  await expect(review).not.toContainText("仅用于演练的文字");
  await reviewFits(page);
  await review.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(review).toHaveCount(0);
  await button(page, "导出数据").click();
  await page.getByRole("radio", { name: "统计汇总 CSV" }).check();
  const summaryText = (await downloadText(page, "下载汇总 CSV")).text;
  expect(summaryText).toMatch(/维度,.*通行体验.*4\.33/);
  expect(summaryText).not.toMatch(/Comfort|仅用于演练/);
  await button(page, "英文入口").click();
  await expect(summary).toContainText("Comfort");
  await button(page, "查看答卷").click();
  await button(page, "计分明细").click();
  await expect(review).toContainText("均分 1.50");
  await expect(review).not.toContainText("完整合计");
  expect(queries.map(query => [query.get("language"), query.get("quotes")])).toEqual([["zh", "false"], ["en", "false"]]);
  await page.keyboard.press("Escape");
  const files: string[] = [];
  for (const format of ["分析包 JSON", "答卷表 CSV"]) {
    await button(page, "导出数据").click();
    await page.getByText("其他格式", { exact: true }).click();
    await page.getByRole("radio", { name: format, exact: true }).check();
    files.push((await downloadText(page, "下载文件")).text);
  }
  expect(files.join("")).not.toContain("仅用于演练");
  const { records }: { records: SurveyRecord[] } = JSON.parse(files[0]);
  expect(records).toHaveLength(2);
  expect(records.map(record => record.language)).toEqual(["en", "zh"]);
  expect(records[1].score).toBe(0);
  expect(records[1].fields.effort).toMatchObject({ value: "2", rawScore: 2, itemScore: 4 });
  expect(records[1].dimensions).toEqual({ comfort: { valid: 2, weight: 3, weightedSum: 13, score: 13 / 3 },
    full: { valid: 2, weight: 3, weightedSum: 13 } });
  const [header, english, chinese] = files[1].trim().split("\r\n").map(line => line.split(","));
  expect(chinese[header.indexOf("dimension.comfort.score")]).toBe(String(13 / 3));
  expect(chinese[header.indexOf("dimension.full.score")]).toBe("");
  expect(chinese[header.indexOf("score.quiz")]).toBe("0");
  expect(english[header.indexOf("dimension.comfort.score")]).toBe("1.5");
  expect(english[header.indexOf("dimension.full.valid")]).toBe("");
  expect(queries.slice(2).map(query => query.has("language"))).toEqual([false, false]);
  await button(page, "查看答卷").click();
  await button(page, "计分明细").click();
  await expect(review).toContainText("Comfort");
  const peer = await context.newPage();
  await peer.goto("/tools/survey");
  await button(peer, "锁定工作台").click();
  await expect(page.getByLabel("站长口令")).toBeVisible();
  await expect(review).toHaveCount(0);
  await expect(page.getByText("Comfort", { exact: true })).toHaveCount(0);
});

test("scoring review keeps its place when the next page fails and retries against the same cursor", async ({ page, browser }) => {
  const links = await release(page);
  const reader = await browser.newPage();
  try {
    await reader.goto(links.en);
    await reader.evaluate(async () => {
      const path = `/api/v1/forms${location.pathname}/progress`;
      for (let n = 0; n < 51; n++) {
        const sessionId = crypto.randomUUID();
        for (const data of [{ action: "start", consented: true, individual: true }, { action: "submit", revision: 1, requestId: crypto.randomUUID(),
          answers: { effort: n === 0 ? "5" : "1", sign: "1" } }]) {
          const result = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, ...data }) });
          if (!result.ok) throw new Error(`Could not submit sample ${n}: ${result.status}`);
          await result.json();
        }
      }
    });
  } finally { await reader.close(); }
  await button(page, "英文入口").click();
  await expect(page.getByText("已回收 51 份", { exact: true })).toBeVisible();
  await button(page, "查看答卷").click();
  await button(page, "计分明细").click();
  const review = page.getByRole("dialog", { name: "查看答卷" });
  const record = review.getByLabel("答卷编号");
  await record.selectOption({ index: 49 });
  const last = await record.inputValue();
  await page.setViewportSize({ width: 320, height: 708 });
  await reviewFits(page);
  const readable = review.locator("code");
  await expect(readable).toBeVisible();
  expect(await readable.evaluate(el => el.scrollWidth <= el.clientWidth && el.textContent === el.parentElement!.querySelector("select")!.value)).toBe(true);
  const cursors: string[] = [];
  await page.route("**/analysis?*", async route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has("before")) cursors.push(query.toString());
    if (cursors.length === 1) await route.abort();
    else await route.continue();
  });
  await button(page, "下一份").click();
  await expect(review.getByRole("alert")).toContainText("读取答卷失败");
  expect(await record.inputValue() === last).toBe(true);
  await button(page, "重试").click();
  await expect(review).toContainText("第 2 页，本页第 1 / 1 份");
  await expect(review).toContainText("均分 5.00");
  await expect(button(page, "下一份")).toBeDisabled();
  expect(cursors.length === 2 && cursors[0] === cursors[1]).toBe(true);
  await button(page, "上一份").click();
  await expect(review).toContainText("第 1 页，本页第 50 / 50 份");
  expect(await record.inputValue() === last).toBe(true);
  expect(await readable.innerText() === last).toBe(true);
  await button(page, "下一页").click();
  await expect(review).toContainText("均分 5.00");
  await button(page, "上一页").click();
  await expect(review).toContainText("第 1 页，本页第 1 / 50 份");
});
