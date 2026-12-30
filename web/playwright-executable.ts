import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

export function resolveLocalExecutable(chromiumPath: string): string | undefined {
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  if (process.platform !== "linux") return undefined;

  // Playwright installs Chromium and its headless shell in sibling revision directories.
  const chromiumDir = path.dirname(path.dirname(chromiumPath));
  const cache = path.dirname(chromiumDir);
  const revision = path.basename(chromiumDir).split("-").at(-1);
  const shell = path.join("chrome-headless-shell-linux64", "chrome-headless-shell");
  if (existsSync(path.join(cache, `chromium_headless_shell-${revision}`, shell)) || !existsSync(cache)) return undefined;

  const cached = readdirSync(cache).filter((name) => /^chromium_headless_shell-\d+$/.test(name));
  cached.sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  for (const dir of cached) {
    const candidate = path.join(cache, dir, shell);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}
