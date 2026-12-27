import type { ToolId } from "./api";
import { DEFAULT_PALETTE, parseStoredPalette, type PaletteState } from "./palette";

const THEME_KEY = "noel_psc:theme";
const PALETTE_KEY = "noel_psc:palette";
const SCHEDULE_PARTICIPANT_PREFIX = "noel_psc:schedule:participant:";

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
