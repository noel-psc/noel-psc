import { useEffect, useState } from "react";
import { applyPalette, DEFAULT_PALETTE, type PaletteState } from "./palette";
import {
  readStoredPalette,
  readStoredTheme,
  saveStoredPalette,
  saveStoredTheme,
  type ThemeMode,
} from "./storage";

export function useTheme() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof document !== "undefined") {
      const attr = document.documentElement.getAttribute("data-theme");
      if (attr === "light" || attr === "dark") {
        return attr;
      }
    }
    return readStoredTheme();
  });

  const [palette, setPalette] = useState<PaletteState>(() => {
    if (typeof document !== "undefined") {
      return readStoredPalette();
    }
    return DEFAULT_PALETTE;
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    saveStoredTheme(theme);
  }, [theme]);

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
