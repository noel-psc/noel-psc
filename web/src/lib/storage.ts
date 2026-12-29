import type { ToolId } from "./api";
import { DEFAULT_PALETTE, parseStoredPalette, type PaletteState } from "./palette";

const THEME_KEYS = { site: "noel_psc:theme", survey: "noel_psc:survey-theme" };
const PALETTE_KEY = "noel_psc:palette";
const SUBMIT_DRAFT_KEY = "noel_psc:submit_draft";
const SCHEDULE_PARTICIPANT_PREFIX = "noel_psc:schedule:participant:";

export interface SubmitDraft {
  title: string;
  body: string;
  author: string;
  email: string;
}

export function readSubmitDraft(): SubmitDraft | null {
  try {
    const raw = localStorage.getItem(SUBMIT_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SubmitDraft>;
    if (typeof parsed !== "object" || !parsed) return null;
    return {
      title: typeof parsed.title === "string" ? parsed.title : "",
      body: typeof parsed.body === "string" ? parsed.body : "",
      author: typeof parsed.author === "string" ? parsed.author : "",
      email: typeof parsed.email === "string" ? parsed.email : "",
    };
  } catch {
    return null;
  }
}

export function saveSubmitDraft(draft: SubmitDraft | null): void {
  try {
    if (!draft || (!draft.title && !draft.body && !draft.author && !draft.email)) {
      localStorage.removeItem(SUBMIT_DRAFT_KEY);
      return;
    }
    localStorage.setItem(SUBMIT_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota failures.
  }
}

export type ThemeMode = "light" | "dark";
export type ThemeScope = keyof typeof THEME_KEYS;

export function readStoredTheme(scope: ThemeScope): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEYS[scope]);
    if (saved === "light" || saved === "dark") {
      return saved;
    }
  } catch {
    // A blocked preference store should not force a light page in a dark room.
  }
  return scope === "site" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function saveStoredTheme(scope: ThemeScope, mode: ThemeMode): void {
  safeSet(THEME_KEYS[scope], mode);
}

export function readStoredPalette(): PaletteState {
  try {
    return parseStoredPalette(localStorage.getItem(PALETTE_KEY));
  } catch {
    return DEFAULT_PALETTE;
  }
}

export function saveStoredPalette(palette: PaletteState): void {
  try {
    if (palette.id === "paper") {
      localStorage.removeItem(PALETTE_KEY);
      return;
    }
    localStorage.setItem(
      PALETTE_KEY,
      JSON.stringify(
        palette.id === "custom"
          ? { id: "custom", hue: palette.hue, chroma: palette.chroma }
          : { id: palette.id },
      ),
    );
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
