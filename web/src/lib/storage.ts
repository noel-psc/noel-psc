import type { ToolId } from "./api";

const THEME_KEY = "noel_psc:theme";
const SCHEDULE_PARTICIPANT_PREFIX = "noel_psc:schedule:participant:";
const GANTT_LOCAL_KEY = "noel_psc:gantt:local:v1";

export type ThemeMode = "light" | "dark";

export function readStoredTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") {
      return saved;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function saveStoredTheme(mode: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    // Ignore storage quota / private-browsing failures.
  }
}

export function managerKey(tool: ToolId, code: string) {
  return `noel_psc:${tool}:manage:${code}`;
}

export function readManageToken(tool: ToolId, code: string): string {
  return safeGet(managerKey(tool, code));
}

export function saveManageToken(tool: ToolId, code: string, token: string): void {
  const key = managerKey(tool, code);
  if (token) localStorage.setItem(key, token);
  else localStorage.removeItem(key);
}

export function readScheduleParticipantToken(code: string): string {
  return safeGet(SCHEDULE_PARTICIPANT_PREFIX + code);
}

export function saveScheduleParticipantToken(code: string, token: string): void {
  safeSet(SCHEDULE_PARTICIPANT_PREFIX + code, token);
}

export function clearScheduleParticipantToken(code: string): void {
  try {
    localStorage.removeItem(SCHEDULE_PARTICIPANT_PREFIX + code);
  } catch {
    // Ignore storage failures.
  }
}

export function readLocalGanttJson(): string | null {
  return localStorage.getItem(GANTT_LOCAL_KEY);
}

export function saveLocalGanttJson(raw: string | null): void {
  if (raw === null) localStorage.removeItem(GANTT_LOCAL_KEY);
  else localStorage.setItem(GANTT_LOCAL_KEY, raw);
}

// Strip capabilities before any network operation, but only persist a verified one.
export function extractAndStripManageFragment(): string {
  const hash = window.location.hash;
  if (!hash || !hash.includes("manage=")) {
    return "";
  }
  const params = new URLSearchParams(hash.slice(1));
  const token = (params.get("manage") ?? "").trim();
  params.delete("manage");
  const nextHash = params.toString();
  const cleanUrl =
    window.location.pathname +
    window.location.search +
    (nextHash ? `#${nextHash}` : "");
  window.history.replaceState(window.history.state, "", cleanUrl);
  return token;
}

function safeGet(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function safeSet(key: string, value: string): void {
  if (!value) return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors.
  }
}
