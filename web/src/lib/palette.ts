export type PresetId = "paper" | "cobalt" | "pine" | "plum";

export type PaletteState =
  | { id: PresetId }
  | { id: "custom"; hue: number; chroma: number; hex: string };

export interface PalettePreset {
  id: PresetId;
  label: string;
  hue: number;
  chroma: number;
  swatches: {
    light: [string, string];
    dark: [string, string];
  };
}

export const DEFAULT_PALETTE: PaletteState = { id: "paper" };

export const PALETTE_PRESETS: readonly PalettePreset[] = [
  {
    id: "paper",
    label: "纸墨砖橙",
    hue: 38,
    chroma: 0.145,
    swatches: {
      light: ["#ecebe6", "#b4370a"],
      dark: ["#212120", "#ff824f"],
    },
  },
  {
    id: "cobalt",
    label: "清泉钴蓝",
    hue: 262,
    chroma: 0.115,
    swatches: {
      light: ["#f4f7fc", "#2f4c8f"],
      dark: ["#0d0e12", "#b7c6ee"],
    },
  },
  {
    id: "pine",
    label: "松烟苔绿",
    hue: 156,
    chroma: 0.095,
    swatches: {
      light: ["#edf2ed", "#246649"],
      dark: ["#181e1a", "#7fd1a7"],
    },
  },
  {
    id: "plum",
    label: "砚池暮紫",
    hue: 300,
    chroma: 0.105,
    swatches: {
      light: ["#f2eef6", "#6b3d8f"],
      dark: ["#1d1924", "#c9aef0"],
    },
  },
] as const;

const HEX_PATTERN = /^#[0-9a-f]{6}$/i;

export function normalizeHue(hue: number): number {
  if (!Number.isFinite(hue)) return 38;
  const wrapped = ((Math.round(hue) % 360) + 360) % 360;
  return wrapped;
}

export function isYellowGreenHue(hue: number): boolean {
  const h = normalizeHue(hue);
  return h >= 70 && h <= 125;
}

export function lightnessForHue(hue: number): number {
  return isYellowGreenHue(hue) ? 42 : 45;
}

export function clampChromaForHue(hue: number, chroma: number): number {
  const maxChroma = isYellowGreenHue(hue) ? 0.115 : 0.145;
  const safe = Number.isFinite(chroma) ? chroma : 0.12;
  return Math.round(Math.min(maxChroma, Math.max(0.04, safe)) * 1000) / 1000;
}

function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(channel: number): number {
  const clamped = Math.min(1, Math.max(0, channel));
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

export function hexToOklch(hex: string): { l: number; c: number; h: number } | null {
  const trimmed = hex.trim();
  if (!HEX_PATTERN.test(trimmed)) return null;
  const r = srgbToLinear(Number.parseInt(trimmed.slice(1, 3), 16) / 255);
  const g = srgbToLinear(Number.parseInt(trimmed.slice(3, 5), 16) / 255);
  const b = srgbToLinear(Number.parseInt(trimmed.slice(5, 7), 16) / 255);

  const lComp = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const mComp = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const sComp = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const lCube = Math.cbrt(lComp);
  const mCube = Math.cbrt(mComp);
  const sCube = Math.cbrt(sComp);

  const L = 0.2104542553 * lCube + 0.793617785 * mCube - 0.0040720468 * sCube;
  const a = 1.9779984951 * lCube - 2.428592205 * mCube + 0.4505937099 * sCube;
  const bAxis = 0.0259040371 * lCube + 0.7827717662 * mCube - 0.808675766 * sCube;

  const c = Math.hypot(a, bAxis);
  const rawHue = (Math.atan2(bAxis, a) * 180) / Math.PI;
  const h = Number.isFinite(rawHue) ? (rawHue + 360) % 360 : 0;
  return { l: L, c, h };
}

export function oklchToHex(l: number, c: number, h: number): string {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);

  const lCube = l + 0.3963377774 * a + 0.2158037573 * b;
  const mCube = l - 0.1055613458 * a - 0.0638541728 * b;
  const sCube = l - 0.0894841775 * a - 1.291485548 * b;

  const lComp = lCube * lCube * lCube;
  const mComp = mCube * mCube * mCube;
  const sComp = sCube * sCube * sCube;

  const r = linearToSrgb(+4.0767416621 * lComp - 3.3077115913 * mComp + 0.2309699292 * sComp);
  const g = linearToSrgb(-1.2684380046 * lComp + 2.6097574011 * mComp - 0.3413193965 * sComp);
  const bl = linearToSrgb(-0.0041960863 * lComp - 0.7034186147 * mComp + 1.707614701 * sComp);

  const byte = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(bl)}`;
}

export function customPaletteFromHex(hex: string): PaletteState {
  const parsed = hexToOklch(hex);
  if (!parsed) return DEFAULT_PALETTE;
  const hue = normalizeHue(parsed.h);
  const chroma = clampChromaForHue(hue, parsed.c);
  const light = lightnessForHue(hue) / 100;
  return {
    id: "custom",
    hue,
    chroma,
    hex: oklchToHex(light, chroma, hue),
  };
}

export function customPaletteFromHue(hue: number, chroma = 0.125): PaletteState {
  const h = normalizeHue(hue);
  const c = clampChromaForHue(h, chroma);
  const l = lightnessForHue(h) / 100;
  return {
    id: "custom",
    hue: h,
    chroma: c,
    hex: oklchToHex(l, c, h),
  };
}

export function isPresetId(value: unknown): value is PresetId {
  return value === "paper" || value === "cobalt" || value === "pine" || value === "plum";
}

export function parseStoredPalette(raw: string | null): PaletteState {
  if (!raw) return DEFAULT_PALETTE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_PALETTE;
    const record = parsed as Record<string, unknown>;
    if (isPresetId(record.id)) return { id: record.id };
    if (record.id === "custom" && typeof record.hue === "number" && Number.isFinite(record.hue)) {
      const chroma = typeof record.chroma === "number" ? record.chroma : 0.125;
      return customPaletteFromHue(record.hue, chroma);
    }
    return DEFAULT_PALETTE;
  } catch {
    return DEFAULT_PALETTE;
  }
}

export function applyPalette(palette: PaletteState, root: HTMLElement = document.documentElement): void {
  if (palette.id === "paper") {
    root.removeAttribute("data-palette");
    root.style.removeProperty("--custom-h");
    root.style.removeProperty("--custom-c");
    root.style.removeProperty("--custom-l-light");
    return;
  }
  if (palette.id === "custom") {
    const hue = normalizeHue(palette.hue);
    const chroma = clampChromaForHue(hue, palette.chroma);
    root.setAttribute("data-palette", "custom");
    root.style.setProperty("--custom-h", String(hue));
    root.style.setProperty("--custom-c", String(chroma));
    root.style.setProperty("--custom-l-light", `${lightnessForHue(hue)}%`);
    return;
  }
  root.setAttribute("data-palette", palette.id);
  root.style.removeProperty("--custom-h");
  root.style.removeProperty("--custom-c");
  root.style.removeProperty("--custom-l-light");
}
