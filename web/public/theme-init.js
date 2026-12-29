(() => {
  const root = document.documentElement;
  try {
    const survey = /^\/tools\/survey\/[^/]+\/?$/i.test(location.pathname);
    const saved = localStorage.getItem(survey ? "noel_psc:survey-theme" : "noel_psc:theme");
    const theme = saved === "light" || saved === "dark"
      ? saved
      : !survey && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    root.setAttribute("data-theme", theme);
  } catch {
    root.setAttribute("data-theme", "light");
  }
  try {
    const rawPalette = localStorage.getItem("noel_psc:palette");
    if (rawPalette) {
      const p = JSON.parse(rawPalette);
      if (p && (p.id === "cobalt" || p.id === "pine" || p.id === "plum")) {
        root.setAttribute("data-palette", p.id);
      } else if (p && p.id === "custom" && typeof p.hue === "number" && Number.isFinite(p.hue)) {
        const h = ((Math.round(p.hue) % 360) + 360) % 360;
        const yellow = h >= 70 && h <= 125;
        const maxC = yellow ? 0.115 : 0.145;
        const rawC = typeof p.chroma === "number" && Number.isFinite(p.chroma) ? p.chroma : 0.12;
        const c = Math.round(Math.min(maxC, Math.max(0.04, rawC)) * 1000) / 1000;
        root.setAttribute("data-palette", "custom");
        root.style.setProperty("--custom-h", String(h));
        root.style.setProperty("--custom-c", String(c));
        root.style.setProperty("--custom-l-light", yellow ? "42%" : "45%");
      }
    }
  } catch {
    // Ignore malformed palette storage and fall back to default paper palette.
  }
})();
