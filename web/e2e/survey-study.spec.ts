import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import jsQR from "jsqr";
import type { SurveyDefinition, SurveyLanguage, SurveyRecord } from "../src/tools/survey/api";
import { expectPageToFit } from "./layout";
import { button, downloadText, newSurvey, saveDraft, unlock } from "./surveyFlow";

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const action = (page: Page, name: string) => button(page, name).click();
const sampleTitle = "渡口导览阅读研究";

async function importStudy(page: Page) {
  await unlock(page);
  await page.goto("/tools/survey");
  await action(page, "导入问卷");
  await page.getByText("模板与格式说明").click();
  const markdown = await downloadText(page, "研究卷 Markdown");
  const json = await downloadText(page, "研究卷 JSON");
  await field(page, "文稿内容").fill(markdown.text);
  await action(page, "预览导入");
  const review = page.getByRole("region", { name: "整卷预览" });
  await expect(review).toContainText("Reading a ferry guide");
  await expect(review).toContainText("你平时更常乘坐哪种交通工具？");
  await action(page, "导入为新问卷");
  await action(page, "编辑问卷");
  await expect(field(page, "问卷标题")).toHaveValue(sampleTitle);
  await action(page, "问卷操作");
  const saved = JSON.parse((await downloadText(page, "导出 JSON")).text) as SurveyDefinition;
  expect(saved).toEqual(JSON.parse(json.text));
  return saved;
}

async function release(page: Page) {
  await action(page, "发放管理");
  await field(page, "批次用途").selectOption("pilot");
  await field(page, "中文用途与联系方式").fill("用虚构场景了解导览可读性，可联系渡口服务台。");
  await field(page, "英文用途与联系方式").fill("This is a guide readability study. Contact the ferry office with any questions.");
  await action(page, "确认发布");
  const zh = await field(page, "中文填写链接").inputValue();
  const en = await field(page, "英文填写链接").inputValue();
  expect(zh).not.toBe(en);
  expect(new URL(en).hostname).toBe("q.localhost");
  return { zh, en };
}

async function start(reader: Page, link: string, en: boolean) {
  const initial = reader.waitForResponse(r => r.request().method() === "GET" && r.url().includes("/api/v1/forms/"));
  await reader.goto(link);
  const invitation = await (await initial).json();
  expect(invitation.language).toBe(en ? "en" : "zh");
  expect(invitation.pageCount).toBe(4);
  expect(Object.keys(invitation).sort()).toEqual(["expiresAt", "individual", "language", "notice", "pageCount", "title"]);
  expect(invitation.individual).toBe(true);
  await expect(reader.locator(".respondent-notice")).toContainText(en ? "export each response" : "逐份查看和导出");
  expect(`${invitation.title} ${invitation.notice}`).not.toContain("clock tower");
  const remember = field(reader, en ? "Save answers on this device" : "在本机暂存答案");
  await expect(remember).toBeChecked();
  await field(reader, en ? "I have read the information above and agree to take part" : "我已阅读以上说明，同意参与").check();
  await action(reader, en ? "Start survey" : "开始填写");
  await radio(reader, en ? "Using a map" : "公交车").check();
  await expect(remember).toHaveCount(0);
  await expect(button(reader, en ? "Clear saved answers" : "清除本机暂存")).toHaveCount(0);
  await expect(reader.locator("html")).toHaveAttribute("lang", en ? /^en/ : /^zh/);
  await expect(reader.locator("nav,a")).toHaveCount(0);
  await expect(reader.getByText("Blue Lantern ferry", { exact: true })).toHaveCount(0);
}

async function researchPath(browser: Browser, link: string, lang: SurveyLanguage, index: number, definition: SurveyDefinition) {
  const en = lang === "en";
  const yes = index === 0;
  const reader = await browser.newPage({ viewport: { width: yes ? 320 : 1160, height: 825 }, hasTouch: yes, isMobile: yes });
  const material = definition.pages[2].questions[0];
  const next = en ? "Next page" : "下一页";
  const back = en ? "Previous page" : "上一页";
  const lock = en ? "Lock answers and continue" : "确认锁答并继续";
  const early = `early-${lang}-${index}`;
  const later = `later-${lang}-${index}`;
  const external: string[] = [];
  reader.on("request", request => {
    const url = new URL(request.url());
    if (url.origin !== new URL(link).origin || url.pathname.includes("workspace") || url.search) external.push(url.pathname);
  });
  try {
    await start(reader, link, en);
    await reader.getByRole("textbox").fill(early);
    const locked = reader.waitForResponse("**/progress");
    await action(reader, lock);
    const second = await (await locked).json();
    expect(second.canBack).toBe(false);
    expect(JSON.stringify(second)).not.toMatch(/Blue Lantern|clock tower|alternative|correct|early-|variant/);
    await expect(button(reader, back)).toHaveCount(0);
    await radio(reader, yes ? (en ? "Yes" : "坐过") : (en ? "I cannot remember" : "记不清")).check();
    if (yes) await reader.getByRole("textbox").fill(`classify-only-${lang}`);
    await expectPageToFit(reader);
    const allocated = reader.waitForResponse("**/progress");
    await action(reader, next);
    const content = await (await allocated).json();
    const body: string = content.page.questions[0].body;
    expect([material.body, material.alternative]).toContain(body);
    expect(JSON.stringify(content)).not.toMatch(/"(alternative|variant|correct|score|code|quote|english)":|early-|classify-only/);
    const reading = reader.locator('[data-question="passage"] p');
    await expect(reading).toHaveText(body);
    await expect(reader.locator("body")).not.toContainText(en ? "How would you improve" : "你会怎样修改");
    if (yes) {
      await expect(button(reader, next)).toBeEnabled();
      await reader.reload();
      await expect(reading).toHaveText(body);
      const clear = button(reader, en ? "Clear saved answers" : "清除本机暂存");
      await expect(clear).toBeVisible();
      await action(reader, back);
      await expect(reader.getByRole("textbox")).toHaveValue(`classify-only-${lang}`);
      await expect(clear).toHaveCount(0);
      await expect(field(reader, en ? "Save answers on this device" : "在本机暂存答案")).toHaveCount(0);
      await action(reader, next);
      await expect(reading).toHaveText(body);
      await expect(clear).toHaveCount(0);
    }
    await radio(reader, yes ? (en ? "Pine Island" : "松岛") : (en ? "East pier" : "东码头")).check();
    await radio(reader, en ? "It is free" : "免费").check();
    await radio(reader, yes ? (en ? "Inside the clock tower" : "钟楼里") : (en ? "Not sure" : "不确定")).last().check();
    if (en) {
      const comparison = reader.getByRole("group", { name: "This matches the signs I have seen at ferry terminals", exact: true });
      await expect(comparison.locator(".scale-score")).toHaveText(["1", "2", "3", "4", "5"]);
      const key = reader.getByRole("list", { name: "Scale definitions" });
      await expect(key.getByRole("listitem")).toHaveText([
        "1Strongly disagree", "2Disagree", "3Neutral", "4Agree", "5Strongly agree",
      ]);
      await expect(comparison.locator(".scale-term")).toHaveText(["I have not seen one and cannot judge"]);
      await expect(comparison.getByRole("radio", { name: "1 point Strongly disagree" })).toBeVisible();
      await expectPageToFit(reader);
    }
    const special = radio(reader, en ? "I have not seen one and cannot judge" : "没见过，无法判断");
    await special.check();
    await button(reader, en ? "Review passage" : "回看材料").last().click();
    await expect(reader.getByRole("dialog")).toContainText(body);
    await action(reader, en ? "Continue answering" : "继续作答");
    await expect(special).toBeChecked();
    await action(reader, next);
    await expect(reader.locator('[data-question="compare"]')).toHaveCount(yes ? 1 : 0);
    await reader.getByRole("textbox").fill(later);
    const allow = radio(reader, en ? "Allow anonymous quotes" : "允许匿名摘引");
    const deny = radio(reader, en ? "Do not allow anonymous quotes" : "不允许匿名摘引");
    await expect(allow).not.toBeChecked();
    await expect(deny).not.toBeChecked();
    if (yes) await allow.check();
    else if (en) await deny.check();
    await expectPageToFit(reader);
    const receipt = reader.waitForResponse("**/progress");
    await action(reader, en ? "Submit survey" : "提交问卷");
    await expect(reader.getByRole("heading", { name: en ? "Survey submitted" : "提交成功" })).toBeVisible();
    expect(Object.keys(await (await receipt).json()).sort()).toEqual(["receipt", "submittedAt"]);
    await expect(reader.locator("nav,a")).toHaveCount(0);
    expect(reader.url()).toBe(link);
    expect(external).toEqual([]);
    return body === material.body ? "A" : "B";
  } finally {
    await reader.close();
  }
}

async function report(page: Page, format: string) {
  await action(page, "导出数据");
  await page.getByText("其他格式", { exact: true }).click();
  await radio(page, format).check();
  return (await downloadText(page, "下载文件")).text;
}

// Decode the actual pixels of both the mobile display and the downloaded file.
async function scan(page: Page, png: Buffer, expected: string) {
  const pixels = await page.evaluate(async bytes => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]), { resizeWidth: 176, resizeHeight: 176 });
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    image.close();
    return Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data);
  }, Array.from(png));
  expect(jsQR(new Uint8ClampedArray(pixels), 176, 176)?.data === expected, "QR must contain only the selected filling link").toBe(true);
}

test("web QR images follow the chosen language and batch, never a mini-program path or a closed invitation", async ({ page }) => {
  await importStudy(page);
  const links = await release(page);
  await page.setViewportSize({ width: 320, height: 710 });
  const requests: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.protocol !== "blob:" && url.origin !== new URL(page.url()).origin) requests.push(url.hostname);
  });
  async function checkCode(language: string, url: string) {
    const label = `${language}填写二维码`;
    await action(page, label);
    const dialog = page.getByRole("dialog", { name: label });
    await expect(dialog).toContainText("其他设备扫码无法打开");
    const image = dialog.getByRole("img", { name: label });
    await expect(image).toBeInViewport({ ratio: 1 });
    await expectPageToFit(page);
    await scan(page, await image.screenshot(), url);
    const pending = page.waitForEvent("download");
    await action(page, "下载 PNG");
    const file = await pending;
    expect(file.suggestedFilename().startsWith(label) && file.suggestedFilename().endsWith(".png")).toBe(true);
    await scan(page, await readFile(await file.path()), url);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
  await checkCode("中文", links.zh);
  await checkCode("英文", links.en);
  const english = page.getByRole("group", { name: "英文填写载体" });
  await english.getByRole("button", { name: "心纹小程序" }).click();
  await expect(button(page, "英文填写二维码")).toHaveCount(0);
  await expect(button(page, "中文填写二维码")).toBeVisible();
  await action(page, "再发一批");
  await field(page, "批次用途").selectOption("demo");
  await action(page, "确认发布");
  await expect(field(page, "中文填写链接")).not.toHaveValue(links.zh);
  await checkCode("中文", await field(page, "中文填写链接").inputValue());
  await action(page, "停止收集");
  await action(page, "确认停收");
  await expect(page.getByRole("button", { name: /填写二维码/ })).toHaveCount(0);
  await field(page, "发放批次").selectOption(new URL(links.zh).pathname.slice(1));
  await checkCode("英文", links.en);
  expect(requests).toEqual([]);
});

test("four bilingual routes deliver one passage and export the frozen keys, scores, permissions and missing reasons", async ({ page, browser }) => {
  test.setTimeout(130_000);
  const definition = await importStudy(page);
  const links = await release(page);
  const english = page.getByRole("group", { name: "英文填写载体" });
  await english.getByRole("button", { name: "心纹小程序" }).click();
  await expect(field(page, "英文小程序路径")).toHaveValue(`pages/survey/index?batch=${new URL(links.en).pathname.slice(1)}`);
  await expect(field(page, "中文填写链接")).toHaveValue(links.zh);
  await english.getByRole("button", { name: "网页" }).click();
  await expect(field(page, "英文填写链接")).toHaveValue(links.en);
  await action(page, "回收数据");
  await expect(page.getByText("已回收 0 份")).toBeVisible();
  const variants = new Map<string, string>();
  for (const lang of ["en", "zh"] as const) {
    for (const index of [0, 1]) {
      const variant = await researchPath(browser, links[lang], lang, index, definition);
      variants.set(`${lang}-${index}`, variant);
    }
    expect(variants.get(`${lang}-0`)).not.toBe(variants.get(`${lang}-1`));
  }
  await action(page, "刷新结果");
  const summary = page.getByRole("region", { name: "回收情况" });
  await expect(summary).toContainText("开始 2 份");
  await expect(summary).toContainText("已交回：网页 2 份，微信小程序 0 份");
  await expect(summary).toContainText("2.00");
  await expect(summary).toContainText("允许 1 份，拒绝 0 份，未选 1 份");
  for (const v of ["A", "B"]) {
    const row = summary.getByRole("row").filter({ has: page.getByRole("rowheader", { name: v }) });
    await expect(row.getByRole("cell")).toHaveText(["1", "1", "1"]);
  }
  await expect(page.getByText(/正确选项「免费」/)).toContainText("答对 2 份");
  await action(page, "英文入口");
  await expect(summary).toContainText("允许 1 份，拒绝 1 份，未选 0 份");
  await expect(page.getByText("How do you usually find a new place?", { exact: true })).toBeVisible();
  const restricted = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: /Which sign/ }) });
  await restricted.getByRole("button", { name: "查看文字反馈" }).click();
  await expect(page.getByRole("dialog")).toContainText("仅供分析，不可摘引");
  await expect(page.getByRole("dialog")).toContainText("classify-only-en");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 320, height: 748 });
  await expectPageToFit(page);
  const clipped = await field(page, "发放批次").evaluate((select: HTMLSelectElement) => {
    const style = getComputedStyle(select);
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const text = context.measureText(select.selectedOptions[0].text).width;
    return text + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 18 > select.clientWidth;
  });
  expect(clipped).toBe(false);
  await action(page, "导出数据");
  await page.getByRole("radio", { name: "统计汇总 CSV" }).check();
  await expect(page.getByRole("dialog", { name: "导出数据" })).toContainText("英文入口");
  const aggregate = await downloadText(page, "下载汇总 CSV");
  expect(aggregate.text).toContain(",map_use,");
  expect(aggregate.text).not.toMatch(/,travel,|Bicycles travel free|early-|later-|classify-only|正确选项/);
  expect(aggregate.name).toMatch(/^英文汇总-.*\.csv$/);
  const raw = await report(page, "分析包 JSON");
  expect(raw).not.toMatch(/early-|later-|classify-only|sessionId|requestId|receipt|submissionHash/);
  const analysis = JSON.parse(raw) as { records: SurveyRecord[]; definition: SurveyDefinition };
  expect(analysis.definition).toEqual(definition);
  expect(analysis.records).toHaveLength(4);
  for (const record of analysis.records) {
    const index = record.quote === "allow" ? 0 : 1;
    expect(record.variant).toBe(variants.get(`${record.language}-${index}`));
    expect(record.client).toBe("web");
    expect(record.score).toBe(index === 0 ? 3 : 1);
    expect(record.scores.stop).toBe(index === 0 ? 1 : 0);
    expect(record.fields["clarity.familiar"]).toEqual({ value: "unknown", status: "answered", code: 97 });
    expect(record.fields["clarity.weather"]).toEqual({ status: "blank", code: 99 });
    if (index) {
      expect(record.fields.ferry.code).toBe(96);
      expect(record.fields.sign).toEqual({ status: "skipped", code: 98 });
      expect(record.fields.compare.code).toBe(98);
    }
  }
  const quotes = await report(page, "获准摘引 JSON");
  expect(JSON.parse(quotes).quotes.map(({ text }: { text: string }) => text).sort()).toEqual(["early-en-0", "early-zh-0", "later-en-0", "later-zh-0"]);
  const csv = await report(page, "答卷表 CSV");
  expect(csv.trim().split("\r\n")).toHaveLength(5);
  expect(csv).toContain("score.stop");
  expect(csv).not.toMatch(/early-|later-|classify-only/);
  await action(page, "发放管理");
  await action(page, "再发一批");
  await field(page, "批次用途").selectOption("demo");
  await action(page, "确认发布");
  await expect(field(page, "中文填写链接")).not.toHaveValue(links.zh);
  await action(page, "回收数据");
  await expect(summary).toContainText("开始 0 份");
  await expect(page.getByText("已回收 0 份")).toBeVisible();
  await field(page, "发放批次").selectOption(new URL(links.zh).pathname.slice(1));
  await expect(page.getByText("已回收 2 份")).toBeVisible();
});

test("preview selects an English passage and a real study retries a committed final step after closure", async ({ page, browser }) => {
  test.setTimeout(75_000);
  const sample = await importStudy(page);
  const requests: string[] = [];
  page.on("request", req => { if (req.url().includes("/api/v1/forms/")) requests.push(req.url()); });
  await action(page, "预览与试填");
  await action(page, "English");
  await action(page, "材料 B");
  await radio(page, "Using a map").check();
  await action(page, "Lock answers and continue");
  await expect(button(page, "Previous page")).toHaveCount(0);
  await radio(page, "No").check();
  await action(page, "Next page");
  await expect(page.locator('[data-question="passage"] p')).toHaveText(sample.english!.pages[2].questions[0].alternative!);
  await radio(page, "Pine Island").check();
  await radio(page, "There is a fee").check();
  await radio(page, "Inside the clock tower").check();
  await page.locator('[data-row="familiar"] input[value="unknown"]').check();
  await action(page, "Next page");
  await page.setViewportSize({ width: 320, height: 660 });
  await page.getByRole("textbox").fill("Only in this trial");
  await radio(page, "Allow anonymous quotes").check();
  await action(page, "Finish preview");
  await expect(page.getByRole("heading", { name: "试填核对" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Preview complete" })).toBeInViewport({ ratio: 1 });
  await expectPageToFit(page);
  const path = page.getByRole("region", { name: "作答路径" });
  await expect(path).toContainText("本页之后锁答");
  await expect(path).toContainText("已显示材料 B");
  await expect(path).toContainText("I have not seen one and cannot judge（不计分）");
  await expect(path).toContainText("第 3 题选「Yes」时显示");
  await expect(page.getByText("客观题 2 / 3 分")).toBeVisible();
  await page.getByText("预演分析记录", { exact: true }).click();
  const projection = page.getByRole("region", { name: "分析字段" });
  const simulated = JSON.parse(await projection.innerText());
  expect(simulated).toMatchObject({ language: "en", variant: "B", quote: "allow", score: 2,
    fields: { compare: { status: "skipped", code: 98 }, "clarity.familiar": { status: "answered", code: 97 }, suggestion: { status: "answered" } } });
  await expect(projection).not.toContainText("Only in this trial");
  await expectPageToFit(page);
  await path.getByText("After reading", { exact: true }).scrollIntoViewIfNeeded();
  await action(page, "重新试填");
  await expect(page.getByRole("heading", { name: "Reading a ferry guide" })).toBeInViewport({ ratio: 1 });
  await expect(radio(page, "Using a map")).not.toBeChecked();
  await action(page, "返回编辑");
  await page.setViewportSize({ width: 1280, height: 820 });
  expect(requests).toEqual([]);
  const { zh } = await release(page);
  const reader = await browser.newPage({ viewport: { width: 390, height: 840 } });
  try {
    await start(reader, zh, false);
    await action(reader, "确认锁答并继续");
    await radio(reader, "没坐过").check();
    const loseAck = async () => {
      let confirmed: { receipt?: string; page?: { questions: { body: string }[] } } | undefined;
      await reader.route("**/progress", async route => {
        const url = new URL(route.request().url());
        const response = await route.fetch({ url: new URL(url.pathname, page.url()).href, headers: { ...route.request().headers(), host: url.host } });
        expect(response.status()).toBe(200);
        confirmed = await response.json();
        await route.abort();
      }, { times: 1 });
      return () => confirmed!;
    };
    const allocated = await loseAck();
    await action(reader, "下一页");
    await action(reader, "重试确认");
    await expect(reader.locator('[data-question="passage"] p')).toHaveText(allocated().page!.questions[0].body);
    await radio(reader, "松岛").check();
    await radio(reader, "免费").check();
    await radio(reader, "钟楼里").check();
    await action(reader, "下一页");
    await reader.getByRole("textbox").fill("保留到确认提交");
    await reader.context().setOffline(true);
    await expect(button(reader, "提交问卷")).toBeDisabled();
    await reader.context().setOffline(false);
    const received = await loseAck();
    await action(reader, "提交问卷");
    await expect(button(reader, "重试提交")).toBeVisible();
    await action(page, "停止收集");
    await action(page, "确认停收");
    await expect(field(page, "中文填写链接")).toHaveCount(0);
    await reader.reload();
    await action(reader, "重试提交");
    await expect(reader.getByText(received().receipt!, { exact: true })).toBeVisible();
    await expect(reader.locator("a,nav")).toHaveCount(0);
    await action(page, "回收数据");
    await expect(page.getByText("已回收 1 份")).toBeVisible();
    await expect(page.getByRole("region", { name: "回收情况" })).toContainText("开始 1 份");
  } finally {
    await reader.close();
  }
});

test("printed labels persist and unavailable single options clear only their own follow-up", async ({ page, browser }) => {
  test.setTimeout(65_000);
  const detail = "From the station, walk along the river to the pedestrian bridge and then continue to the courtyard behind the library, where the evening show takes place.";
  const prompt = "Choose the venue you want to discuss. " + "Both visits can take place on the same day. ".repeat(7).trim();
  const notice = "This is a fictional event survey. " + "Please contact the event team for the privacy policy. ".repeat(18).trim();
  const guide = ["# 晚间展览", "> survey:3", "## 回想参观经历",
    "### [multiple seen] 去过哪些地点？", "- hall: 展厅", "- court: 院子", "- none exclusive: 都没去过",
    `### [single venue required] ${prompt}`, "- hall: 主展厅", `- court: ${detail}`, "  > when seen in court",
    "### [long story] 记得的展品", "> label P2(b).", "> when venue = hall",
    "### [single next] 还会再去吗？", "> label P3.", "- yes: 会", "- no: 不会"].join("\n");
  await unlock(page);
  await page.goto("/tools/survey");
  await action(page, "导入问卷");
  await field(page, "文稿内容").fill(guide);
  await action(page, "预览导入");
  const sheet = page.getByRole("region", { name: "整卷预览" });
  await expect(sheet).toContainText("P2(b).");
  await expect(sheet).toContainText(detail);
  await action(page, "导入为新问卷");
  await action(page, "编辑问卷");
  await action(page, "第 2 题选项");
  await field(page, "原卷题号").fill("P2(a).");
  await page.keyboard.press("Escape");
  await action(page, "P2(a).选项 1操作");
  await action(page, "显示条件");
  await page.getByRole("dialog").getByRole("checkbox", { name: "展厅", exact: true }).check();
  await action(page, "应用");
  await expect(button(page, "P2(a).选项 1显示条件")).toContainText("展厅");
  await saveDraft(page);
  await page.reload();
  await action(page, "问卷操作");
  const saved = await downloadText(page, "导出 Markdown");
  expect(saved.text).toContain("> label P2(a).");
  expect(saved.text).toMatch(/- hall: 主展厅\n  > when seen in hall/);
  await action(page, "预览与试填");
  await expect(radio(page, "主展厅")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "展厅", exact: true }).check();
  await expect(radio(page, "主展厅")).not.toBeChecked();
  await expect(radio(page, detail)).toHaveCount(0);
  await radio(page, "主展厅").check();
  await page.getByRole("checkbox", { name: "都没去过", exact: true }).check();
  await action(page, "提交试填");
  const trialPath = page.getByRole("region", { name: "作答路径" });
  await expect(trialPath).toContainText("P2(a).");
  await expect(trialPath).toContainText("没有可选项");
  await expect(trialPath).toContainText("选项「主展厅」未显示");
  await expect(trialPath).toContainText("本次：都没去过");
  await action(page, "返回编辑");
  await action(page, "发放管理");
  await field(page, "用途与联系方式").fill(notice);
  await action(page, "确认发布");
  const invitation = await field(page, "填写链接").inputValue();
  const mobile = await browser.newPage({ viewport: { width: 320, height: 748 }, isMobile: true, hasTouch: true });
  try {
    await mobile.goto(invitation);
    await expect(mobile.getByText(notice, { exact: true })).toBeVisible();
    await field(mobile, "我已阅读以上说明，同意参与").check();
    await action(mobile, "开始填写");
    const venue = mobile.locator('[data-question="venue"]');
    const story = mobile.getByRole("textbox", { name: "记得的展品" });
    const hall = mobile.getByRole("checkbox", { name: "展厅", exact: true });
    const court = mobile.getByRole("checkbox", { name: "院子", exact: true });
    await expect(venue).toHaveCount(0);
    await expect(mobile.getByText("P3.", { exact: true })).toBeVisible();
    await hall.check();
    await expect(venue).toContainText("P2(a).");
    await expect(venue).toContainText(prompt);
    await radio(mobile, "主展厅").check();
    await story.fill("夜场节目单");
    await court.check();
    await expect(story).toHaveValue("夜场节目单");
    await expect(radio(mobile, detail)).toBeVisible();
    await expectPageToFit(mobile);
    await hall.uncheck();
    await expect(story).toHaveCount(0);
    await expect(radio(mobile, detail)).not.toBeChecked();
    await mobile.reload();
    await hall.check();
    await radio(mobile, "主展厅").check();
    await expect(story).toHaveValue("");
    await mobile.getByRole("checkbox", { name: "都没去过", exact: true }).check();
    await expect(venue).toHaveCount(0);
    await action(mobile, "提交问卷");
    await expect(mobile.getByRole("heading", { name: "提交成功" })).toBeVisible();
    await action(page, "回收数据");
    const item = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: /P2\(a\)/ }) });
    await expect(item).toContainText("未触发 1 份");
    await expect(button(page, "查看文字反馈")).toHaveCount(0);
  } finally {
    await mobile.close();
  }
});

test("a second tab cannot overwrite progress and a shared device can forget the response", async ({ page, browser }) => {
  test.setTimeout(55_000);
  await importStudy(page);
  const { en } = await release(page);
  const reader = await browser.newContext({ viewport: { width: 390, height: 812 }, colorScheme: "dark" });
  try {
    const initial = await reader.newPage();
    await start(initial, en, true);
    await initial.getByRole("textbox").fill("Ticket price");
    const second = await reader.newPage();
    await second.goto(en);
    await expect(second.getByRole("textbox")).toHaveValue("Ticket price");
    await expect(button(second, "Clear saved answers")).toBeVisible();
    await action(second, "Switch to light mode");
    await expect(second.locator(".respondent-page")).toHaveCSS("color-scheme", "light");
    await expect(initial.getByRole("textbox")).toHaveValue("Ticket price");
    await action(second, "Lock answers and continue");
    await expect(initial.getByRole("heading", { name: "Saved progress changed" })).toBeVisible();
    await expect(initial.getByRole("textbox")).toHaveCount(0);
    // The storage event also fires for a pending move, before the server confirms it.
    await expect(radio(second, "I cannot remember")).toBeVisible();
    await expect(button(second, "Clear saved answers")).toHaveCount(0);
    await radio(second, "I cannot remember").check();
    await initial.reload();
    await expect(button(initial, "Switch to dark mode")).toBeVisible();
    await expect(radio(initial, "I cannot remember")).toBeChecked();
    await expect(button(initial, "Previous page")).toHaveCount(0);
    await expect(field(initial, "Save answers on this device")).toHaveCount(0);
    await expect(radio(second, "I cannot remember")).toBeChecked();
    await action(initial, "Clear saved answers");
    await expect(button(initial, "Clear saved answers")).toHaveCount(0);
    await expect(radio(initial, "I cannot remember")).toBeChecked();
    await expect(button(initial, "Previous page")).toHaveCount(0);
    await expect(second.getByRole("heading", { name: "Saved progress changed" })).toBeVisible();
    await radio(initial, "Yes").check();
    await initial.getByRole("textbox").fill("Keep this answer in memory only");
    expect(await initial.evaluate(() => localStorage.getItem(`noel_psc:survey:${location.pathname.slice(1)}`))).toBe("off");
    await initial.reload();
    await expect(button(initial, "Start survey")).toBeVisible();
    await expect(field(initial, "Save answers on this device")).not.toBeChecked();
    await expect(initial.getByText("Ticket price")).toHaveCount(0);
    await expect(initial.locator("nav,a")).toHaveCount(0);
    await action(page, "回收数据");
    await action(page, "英文入口");
    const progress = page.getByRole("region", { name: "回收情况" });
    await expect(progress).toContainText("开始 1 份，未交回 1 份");
    await expect(progress.getByRole("cell")).toHaveText(["0", "0", "0", "0", "0", "0"]);
  } finally {
    await reader.close();
  }
});

test("a restored question drops its clear action on turning and keeps edits if device storage fails", async ({ page, browser }) => {
  await importStudy(page);
  await field(page, "问卷标题").fill("渡口导览阅读研究与访客体验调查 SurveyForVisitorsToTheFerryTerminal");
  await action(page, "问卷操作");
  await action(page, "填写外观");
  await radio(page, "逐题").check();
  await action(page, "应用");
  await saveDraft(page);
  const { zh } = await release(page);
  const reader = await browser.newPage({ viewport: { width: 320, height: 724 }, colorScheme: "dark", hasTouch: true });
  const actions: string[] = [];
  reader.on("request", request => {
    if (request.url().endsWith("/progress")) actions.push(request.postDataJSON().action);
  });
  try {
    await reader.goto(zh);
    await expect(field(reader, "在本机暂存答案")).toBeChecked();
    const light = button(reader, "切换到白昼");
    const target = (await light.boundingBox())!;
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
    await expectPageToFit(reader);
    await field(reader, "我已阅读以上说明，同意参与").check();
    await action(reader, "开始填写");
    await radio(reader, "公交车").check();
    await action(reader, "下一题");
    const answer = reader.getByRole("textbox");
    await answer.fill("首班船时间");
    await reader.reload();
    await expect(answer).toHaveValue("首班船时间");
    const clear = button(reader, "清除本机暂存");
    await expect(clear).toBeVisible();
    await action(reader, "上一题");
    await expect(radio(reader, "公交车")).toBeChecked();
    await expect(clear).toHaveCount(0);
    await action(reader, "下一题");
    await expect(answer).toHaveValue("首班船时间");
    await expect(clear).toHaveCount(0);
    await expect(field(reader, "在本机暂存答案")).toHaveCount(0);
    await reader.evaluate(() => {
      Storage.prototype.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); };
    });
    await answer.fill("最后一班船");
    await expect(reader.getByRole("alert")).toContainText("无法更新本机暂存");
    await light.tap();
    await expect(reader.locator(".respondent-page")).toHaveCSS("color-scheme", "light");
    await expect(answer).toHaveValue("最后一班船");
    await expect(button(reader, "确认锁答并继续")).toBeEnabled();
    expect(actions).toEqual(["start", "resume"]);
    await reader.reload();
    await expect(button(reader, "开始填写")).toBeVisible();
    await expect(light).toBeVisible();
  } finally { await reader.close(); }
});

test("a continuous draft upgrades in place and keeps page locks, language-specific edits and the private key", async ({ page }) => {
  test.setTimeout(55_000);
  await newSurvey(page);
  await field(page, "问卷标题").fill("候船说明");
  await action(page, "添加第一题");
  await action(page, "添加短答题");
  await field(page, "第 1 题题干").fill("你知道哪里能买票吗？");
  await action(page, "第 1 题选项");
  await field(page, "列入摘引范围").check();
  await page.keyboard.press("Escape");
  await action(page, "添加题目");
  await action(page, "添加阅读材料");
  await field(page, "材料 1标题").fill("买票提示");
  await field(page, "材料 1正文").fill("候船室门口可以购票。周末营业。");
  await action(page, "材料 1设置");
  await action(page, "添加第二份正文");
  await field(page, "材料 1 第二份正文").fill("周末营业。候船室门口可以购票。");
  await action(page, "添加题目");
  await action(page, "添加单选题");
  await field(page, "第 2 题题干").fill("哪里可以买票？");
  await field(page, "第 2 题选项 1").fill("候船室门口");
  await field(page, "第 2 题选项 2").fill("记不清");
  await action(page, "第 2 题选项 2操作");
  await field(page, "分析码").selectOption("96");
  await page.keyboard.press("Escape");
  await action(page, "第 2 题选项");
  await field(page, "正确选项").selectOption({ label: "候船室门口" });
  await page.keyboard.press("Escape");
  await action(page, "在材料 1前插入");
  await action(page, "在此分页");
  await field(page, "第 2 页标题").fill("读一读");
  await action(page, "第 2 页与上页合并");
  await action(page, "合并两页");
  await expect(field(page, "第 2 页标题")).toHaveCount(0);
  await action(page, "撤销修改");
  await expect(field(page, "第 2 页标题")).toHaveValue("读一读");
  await field(page, "第 1 页翻页后锁答").check();
  await action(page, "建立英文版");
  await field(page, "问卷标题").fill("Ticket office");
  await field(page, "第 1 题题干").fill("Where would you buy a ticket?");
  await action(page, "编辑中文版");
  await expect(field(page, "第 1 题题干")).toHaveValue("你知道哪里能买票吗？");
  await saveDraft(page);
  await page.reload();
  await expect(field(page, "第 1 页翻页后锁答")).toBeChecked();
  await page.setViewportSize({ width: 320, height: 730 });
  await expectPageToFit(page);
  await action(page, "问卷操作");
  const saved = JSON.parse((await downloadText(page, "导出 JSON")).text) as SurveyDefinition;
  const [, scored] = saved.pages[1].questions;
  expect(saved.english!.title).toBe("Ticket office");
  expect(saved.pages[0].questions[0].quote).toBe(true);
  expect(saved.pages[1].questions[0].alternative).toBe("周末营业。候船室门口可以购票。");
  expect(scored.correct).toBe(scored.options![0].id);
  expect(scored.options![1].code).toBe(96);
});
