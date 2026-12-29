import { useEffect, useLayoutEffect, useState } from "react";
import { applyPalette, DEFAULT_PALETTE, type PaletteState } from "./palette";
import {
  readStoredPalette,
  readStoredTheme,
  saveStoredPalette,
  saveStoredTheme,
  type ThemeScope,
} from "./storage";

export function useTheme(scope: ThemeScope) {
  const site = useState(() => readStoredTheme("site"));
  const survey = useState(() => readStoredTheme("survey"));
  const [theme, setTheme] = scope === "survey" ? survey : site;

  const [palette, setPalette] = useState<PaletteState>(() => {
    if (typeof document !== "undefined") {
      return readStoredPalette();
    }
    return DEFAULT_PALETTE;
  });

  useLayoutEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    saveStoredTheme(scope, theme);
  }, [scope, theme]);

  useEffect(() => {
    applyPalette(palette);
    saveStoredPalette(palette);
  }, [palette]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  };

  const resetPalette = () => {
    setPalette(DEFAULT_PALETTE);
  };

  return { theme, setTheme, toggleTheme, palette, setPalette, resetPalette };
}
