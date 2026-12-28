import { expect, type Page } from "@playwright/test";

// A classic scrollbar reserves space even on a short page. Measure overflow
// against the actual content area, but still catch a widened mobile viewport.
export async function expectPageToFit(page: Page) {
  const layout = await page.evaluate(() => ({
    viewport: innerWidth,
    overflow: Math.max(0, ...[document.documentElement, document.body].map(el => el.scrollWidth - el.clientWidth)),
  }));
  expect(layout, `Horizontal layout at ${new URL(page.url()).pathname}`).toEqual({
    viewport: page.viewportSize()!.width, overflow: 0,
  });
}
