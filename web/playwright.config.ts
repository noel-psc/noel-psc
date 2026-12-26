import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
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
const binary = path.resolve(import.meta.dirname, "../bin/noel-psc");
const testPassphrase = process.env.NOEL_E2E_OWNER ??= randomUUID();
const verifier = execFileSync(binary, ["hash-workspace-passphrase"], { input: testPassphrase, encoding: "utf8" }).trim();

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
    command: "../bin/noel-psc",
    env: {
      LISTEN_ADDR: "127.0.0.1:18099",
      DATA_DIR: ":memory:",
      RATE_LIMIT_RPM: "0",
      WORKSPACE_PASSPHRASE_HASH: verifier,
    },
    url: "http://127.0.0.1:18099/healthz",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
