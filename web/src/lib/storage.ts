const THEME_KEY = "noel_psc:theme";
const DRAW_MANAGE_PREFIX = "noel_psc:draw:manage:";
const SCHEDULE_MANAGE_PREFIX = "noel_psc:schedule:manage:";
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

export function readDrawManageToken(code: string): string {
  return safeGet(DRAW_MANAGE_PREFIX + code);
}

export function saveDrawManageToken(code: string, token: string): void {
  safeSet(DRAW_MANAGE_PREFIX + code, token);
}

export function readScheduleManageToken(code: string): string {
  return safeGet(SCHEDULE_MANAGE_PREFIX + code);
}

export function saveScheduleManageToken(code: string, token: string): void {
  safeSet(SCHEDULE_MANAGE_PREFIX + code, token);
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

const ganttManageKey = (code: string) => `noel_psc:gantt:manage:${code}`;

export function readGanttManageToken(code: string): string {
  return safeGet(ganttManageKey(code));
}

export function saveGanttManageToken(code: string, token: string): void {
  if (token) localStorage.setItem(ganttManageKey(code), token);
  else localStorage.removeItem(ganttManageKey(code));
}

/**
 * Extracts `#manage=<token>` from the current URL fragment, persists it via saveFn,
 * and removes the secret fragment from the browser address bar immediately.
 */
export function extractAndStripManageFragment(saveFn: (token: string) => void): string {
  const hash = window.location.hash;
  if (!hash || !hash.includes("manage=")) {
    return "";
  }
  const params = new URLSearchParams(hash.slice(1));
  const token = (params.get("manage") ?? "").trim();
  if (!token) {
    return "";
  }
  saveFn(token);
  params.delete("manage");
  const nextHash = params.toString();
  const cleanUrl =
    window.location.pathname +
    window.location.search +
    (nextHash ? `#${nextHash}` : "");
  window.history.replaceState(null, "", cleanUrl);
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
