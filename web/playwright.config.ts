import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { chromium, defineConfig } from "@playwright/test";
import { resolveLocalExecutable } from "./playwright-executable.ts";

const executablePath = resolveLocalExecutable(chromium.executablePath());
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
