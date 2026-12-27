import { describe, expect, it } from "vitest";
import {
  applyPalette,
  clampChromaForHue,
  customPaletteFromHex,
  customPaletteFromHue,
  hexToOklch,
  lightnessForHue,
  oklchToHex,
  parseStoredPalette,
} from "./palette";

describe("palette utilities", () => {
  it("round-trips sRGB hex through OKLCH with low drift", () => {
    const source = "#b4370a";
    const oklch = hexToOklch(source);
    expect(oklch).not.toBeNull();
    const roundTripped = oklchToHex(oklch!.l, oklch!.c, oklch!.h);
    const back = hexToOklch(roundTripped)!;
    expect(Math.abs(back.l - oklch!.l)).toBeLessThan(0.01);
    expect(Math.abs(back.c - oklch!.c)).toBeLessThan(0.01);
  });

  it("clamps yellow-green hue lightness and chroma for contrast safety", () => {
    expect(lightnessForHue(95)).toBe(42);
    expect(lightnessForHue(220)).toBe(45);
    expect(clampChromaForHue(95, 0.25)).toBe(0.115);
    expect(clampChromaForHue(220, 0.25)).toBe(0.145);
    // Floor prevents muddy pure grays.
    expect(clampChromaForHue(220, 0)).toBe(0.04);
  });

  it("handles invalid hex and storage payloads gracefully", () => {
    expect(customPaletteFromHex("not-a-color")).toEqual({ id: "paper" });
    expect(parseStoredPalette(null)).toEqual({ id: "paper" });
    expect(parseStoredPalette("{bad")).toEqual({ id: "paper" });
    expect(parseStoredPalette(JSON.stringify({ id: "unknown" }))).toEqual({ id: "paper" });
    expect(parseStoredPalette(JSON.stringify({ id: "cobalt" }))).toEqual({ id: "cobalt" });
    expect(parseStoredPalette(JSON.stringify({ id: "custom", hue: 210, chroma: 0.2 }))).toMatchObject({
      id: "custom",
      hue: 210,
      chroma: 0.145,
    });
  });

  it("applies preset, custom, and default attributes cleanly", () => {
    const attrs = new Map<string, string>();
    const styles = new Map<string, string>();
    const fakeRoot = {
      setAttribute: (k: string, v: string) => { attrs.set(k, v); },
      removeAttribute: (k: string) => { attrs.delete(k); },
      style: {
        setProperty: (k: string, v: string) => { styles.set(k, v); },
        removeProperty: (k: string) => { styles.delete(k); },
      },
    } as unknown as HTMLElement;

    const custom = customPaletteFromHue(95, 0.2);
    applyPalette(custom, fakeRoot);
    expect(attrs.get("data-palette")).toBe("custom");
    expect(styles.get("--custom-h")).toBe("95");
    expect(styles.get("--custom-c")).toBe("0.115");
    expect(styles.get("--custom-l-light")).toBe("42%");

    applyPalette({ id: "cobalt" }, fakeRoot);
    expect(attrs.get("data-palette")).toBe("cobalt");
    expect(styles.size).toBe(0);

    applyPalette({ id: "paper" }, fakeRoot);
    expect(attrs.has("data-palette")).toBe(false);
    expect(styles.size).toBe(0);
  });
});
