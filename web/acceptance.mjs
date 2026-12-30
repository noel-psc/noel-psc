import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { json } from "node:stream/consumers";
import { resolveLocalExecutable } from "./playwright-executable.ts";

const routes = new Set(["/", "/works", "/tools", "/guestbook", "/submit", "/workspace",
  "/tools/draw", "/tools/schedule", "/tools/gantt", "/tools/survey"]);
const roles = new Set(["main", "list", "listitem", "region", "article"]);
const timeout = 8_000;

function fields(value, allowed) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every(key => allowed.includes(key));
}

function literal(value) {
  return typeof value === "string" && value.trim() === value && /^[^\p{Cc}]{1,160}$/u.test(value);
}

function validCheck(check) {
  if (!fields(check, ["type", "route", "viewports", "scope", "expect", "capture"])) return false;
  const { type, route, viewports, scope, expect, capture } = check;
  if (type !== "browser" || !routes.has(route) || !Array.isArray(viewports)
    || !viewports.length || viewports.length > 4 || new Set(viewports).size !== viewports.length
    || !viewports.every(width => Number.isInteger(width) && width >= 320 && width <= 2560)) return false;
  if (scope !== undefined && (!fields(scope, ["role", "heading"]) || !roles.has(scope.role)
    || (scope.heading !== undefined && !literal(scope.heading)))) return false;
  if (capture !== undefined && (!fields(capture, ["screenshot"]) || capture.screenshot !== true)) return false;
  if (!fields(expect, ["visible", "absent", "links", "overflow", "public_project_links"]) || !Object.keys(expect).length) return false;
  const seen = new Set();
  for (const texts of [expect.visible, expect.absent]) {
    if (texts === undefined) continue;
    if (!Array.isArray(texts) || !texts.length || texts.length > 12) return false;
    for (const text of texts) {
      if (!literal(text) || seen.has(text)) return false;
      seen.add(text);
    }
  }
  for (const count of [expect.links, expect.public_project_links]) {
    if (count !== undefined && (!Number.isInteger(count) || count < 0 || count > 100)) return false;
  }
  return (expect.overflow === undefined || expect.overflow === false)
    && (expect.public_project_links === undefined || (route === "/works" && (!scope || scope.role === "main")));
}

async function restrictNetwork(context, target) {
  await context.routeWebSocket("**/*", socket => socket.close());
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== target.origin || url.username || url.password
      || (request.method() !== "GET" && request.method() !== "HEAD")
      || (request.isNavigationRequest() && url.href !== target.href)) return route.abort();

    // A continued request can follow redirects without another route callback.
    const headers = await request.allHeaders();
    if (headers.cookie || headers.authorization || headers["proxy-authorization"]) return route.abort();
    const response = await route.fetch({ maxRedirects: 0, timeout }).catch(() => null);
    if (!response || (response.status() >= 300 && response.status() < 400)) return route.abort();
    await route.fulfill({ response });
  });
}

async function routeReady(page, main) {
  // The server-rendered reader already has a main and h1. React removes
  // its initial data block on the first commit.
  await page.locator("#public-reading").waitFor({ state: "detached" });
  // AppShell mounts main before Suspense resolves. Workspace, guestbook and
  // Gantt can show a heading while their first read is still pending.
  await main.waitFor();
  const heading = main.getByRole("heading", { level: 1 }).first();
  await heading.waitFor();
  const loading = main.getByRole("status").filter({ hasText: /^(正在(?:加载|确认|读取)|加载中)/ });
  await loading.or(page.locator('[aria-busy="true"]')).filter({ visible: true }).first().waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.fonts.status === "loaded");
  return await heading.isVisible() && !(await main.getByRole("alert").filter({ visible: true }).count())
    && !(await main.getByRole("heading", { level: 1, name: /^(页面加载失败|页面不存在)$/ }).count());
}

async function assertions(page, main, { scope = { role: "main" }, expect }, width, errors) {
  let area = scope.role === "main" ? main : main.getByRole(scope.role);
  if (scope.heading !== undefined) {
    area = area.filter({ has: page.getByRole("heading", { name: scope.heading, exact: true }) });
  }
  area = area.filter({ visible: true });
  if (await area.count() !== 1) {
    errors.push("scope");
    return;
  }
  if (expect.visible || expect.absent) {
    const text = await area.innerText();
    expect.visible?.forEach((value, i) => { if (!text.includes(value)) errors.push(`visible[${i}]`); });
    expect.absent?.forEach((value, i) => { if (text.includes(value)) errors.push(`absent[${i}]`); });
  }
  if (expect.links !== undefined && await area.getByRole("link").filter({ visible: true }).count() !== expect.links) {
    errors.push("links");
  }
  if (expect.public_project_links !== undefined) {
    const links = main.getByRole("list").getByRole("listitem").getByRole("link").filter({ visible: true });
    const count = await links.evaluateAll(items => items.filter(link => link instanceof HTMLAnchorElement
      && link.origin === "https://github.com" && !link.username && !link.password
      && /^\/[\w-]+\/[\w.-]+\/?$/.test(link.pathname)
      && !link.closest('[inert], [aria-disabled="true"]') && getComputedStyle(link).pointerEvents !== "none"
      && link.checkVisibility({ opacityProperty: true })).length);
    if (count !== expect.public_project_links) errors.push("public_project_links");
  }
  if (expect.overflow === false && await page.evaluate(expected => innerWidth !== expected
    || [document.documentElement, document.body].some(node => node.scrollWidth > node.clientWidth), width)) {
    errors.push("overflow");
  }
}

async function runView(browser, origin, outputDir, { check, index, width }) {
  const start = performance.now();
  const target = new URL(check.route, origin);
  const errors = [];
  let context, screenshot;
  let stage = "browser";
  let moved = false;
  try {
    context = await browser.newContext({
      viewport: { width, height: 844 }, serviceWorkers: "block", acceptDownloads: false, reducedMotion: "reduce",
    });
    context.setDefaultTimeout(timeout);
    await restrictNetwork(context, target);
    const page = await context.newPage();
    page.on("framenavigated", frame => {
      if (frame === page.mainFrame() && frame.url() !== target.href) moved = true;
    });
    stage = "navigation";
    const response = await page.goto(target.href);
    if (!response?.ok() || moved || page.url() !== target.href) {
      errors.push("navigation");
    } else {
      const main = page.getByRole("main");
      if (await routeReady(page, main).catch(() => false)) {
        stage = "scope";
        await assertions(page, main, check, width, errors);
      } else {
        errors.push("ready");
      }
      if ((check.capture || errors.length) && !moved && page.url() === target.href) {
        stage = "screenshot";
        const png = await page.screenshot({ type: "png", fullPage: true, animations: "disabled" });
        if (!moved && page.url() === target.href) {
          const filename = `check-${index}-${width}.png`;
          await writeFile(path.join(outputDir, filename), png, { mode: 0o600, flag: "wx" });
          screenshot = filename;
        }
      }
    }
  } catch {
    // Playwright errors include DOM text, request URLs and local filesystem paths.
    errors.push(stage);
  } finally {
    await context?.close();
  }
  if (moved && !errors.includes("navigation")) errors.push("navigation");
  return { index, width, status: errors.length ? "failed" : "passed", duration_ms: Math.round(performance.now() - start), errors, screenshot };
}

async function run() {
  const [origin, outputDir] = process.argv.slice(2);
  if (process.argv.length !== 4 || !outputDir || (origin !== "https://noel-psc.cn"
    && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin))) throw new Error("验收参数无效");
  const base = new URL(origin);
  const checks = await json(process.stdin);
  if (!Array.isArray(checks) || checks.length > 32 || !checks.every(validCheck)) throw new Error("验收计划无效");
  if (!checks.length) return [];
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ headless: true, executablePath: resolveLocalExecutable(chromium.executablePath()) });
  try {
    const queue = checks.flatMap((check, index) => check.viewports.map(width => ({ check, index, width }))).entries();
    const results = [];
    async function worker() {
      for (const [position, view] of queue) results[position] = await runView(browser, base, outputDir, view);
    }
    await Promise.all([worker(), worker()]);
    return results;
  } finally {
    await browser.close();
  }
}

try {
  const results = await run();
  process.stdout.write(JSON.stringify(results) + "\n");
  if (results.some(result => result.status === "failed")) process.exitCode = 1;
} catch {
  process.stderr.write("浏览器验收启动失败，请检查参数、计划和浏览器环境。\n");
  process.stdout.write("[]\n");
  process.exitCode = 2;
}
