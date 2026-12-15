import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

function resolveLocalExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  }
  if (process.env.CI) {
    return undefined;
  }
  const cacheDir = path.join(os.homedir(), ".cache", "ms-playwright");
  if (!fs.existsSync(cacheDir)) {
    return undefined;
  }
  const entries = fs
    .readdirSync(cacheDir)
    .filter((name) => name.startsWith("chromium_headless_shell-"))
    .sort()
    .reverse();
  for (const dir of entries) {
    const candidate = path.join(
      cacheDir,
      dir,
      "chrome-headless-shell-linux64",
      "chrome-headless-shell",
    );
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const executablePath = resolveLocalExecutable();

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:18099",
    launchOptions: executablePath ? { executablePath } : {},
    trace: "retain-on-failure",
  },
  webServer: {
    command:
      "sh -c 'rm -rf /tmp/noel-psc-e2e-data && mkdir -p /tmp/noel-psc-e2e-data && LISTEN_ADDR=127.0.0.1:18099 DATA_DIR=/tmp/noel-psc-e2e-data RATE_LIMIT_RPM=0 /tmp/noel-psc-e2e'",
    url: "http://127.0.0.1:18099/healthz",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
