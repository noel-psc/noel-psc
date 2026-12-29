import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Moon, Palette, RotateCcw, Sun } from "lucide-react";
import {
  customPaletteFromHex,
  customPaletteFromHue,
  oklchToHex,
  PALETTE_PRESETS,
  type PaletteState,
} from "../lib/palette";
import type { ThemeMode } from "../lib/storage";
import { useToast } from "./ToastContext";
import "./ThemePopover.css";

interface ThemePopoverProps {
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  palette: PaletteState;
  setPalette: (palette: PaletteState) => void;
  resetPalette: () => void;
}

export function ThemePopover({
  theme,
  setTheme,
  palette,
  setPalette,
  resetPalette,
}: ThemePopoverProps) {
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const firstButtonRef = useRef<HTMLButtonElement>(null);
  const dialogId = useId();
  const modeHeadingId = useId();
  const presetHeadingId = useId();
  const customHeadingId = useId();

  const currentPreset = PALETTE_PRESETS.find((item) => item.id === palette.id);
  const activeHue = palette.id === "custom" ? palette.hue : (currentPreset?.hue ?? 38);
  const activeHex = palette.id === "custom"
    ? theme === "dark" ? oklchToHex(0.79, Math.min(palette.chroma, 0.125), palette.hue) : palette.hex
    : (currentPreset?.swatches[theme][1] ?? PALETTE_PRESETS[0].swatches[theme][1]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !panelRef.current) return;
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const width = document.body.clientWidth;
      const top = Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - panel.offsetHeight - 12));
      const right = Math.max(12, Math.min(width - rect.right, width - panel.offsetWidth - 12));
      panel.style.top = `${top}px`;
      panel.style.right = `${right}px`;
    };
    place();
    firstButtonRef.current?.focus();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
    function onFocusOut(event: FocusEvent) {
      const next = event.relatedTarget as Node | null;
      if (!next) return;
      if (panelRef.current?.contains(next) || triggerRef.current?.contains(next)) return;
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, [open]);

  const isDefault = palette.id === "paper";

  return (
    <div className="theme-control">
      <button
        ref={triggerRef}
        type="button"
        className="site-control theme-trigger"
        aria-label="外观"
        title="外观"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Palette size={19} aria-hidden />
        <span className="theme-trigger-dot" aria-hidden />
      </button>

      {open && (
        <div
          ref={panelRef}
          id={dialogId}
          role="dialog"
          aria-label="外观设置"
          className="theme-popover"
        >
          <section className="theme-section" aria-labelledby={modeHeadingId}>
            <h2 id={modeHeadingId} className="theme-section-title">明暗</h2>
            <div className="site-segmented theme-modes" role="group" aria-label="明暗模式">
              <button
                ref={firstButtonRef}
                type="button"
                aria-pressed={theme === "light"}
                onClick={() => setTheme("light")}
              >
                <Sun size={16} aria-hidden />白昼
              </button>
              <button
                type="button"
                aria-pressed={theme === "dark"}
                onClick={() => setTheme("dark")}
              >
                <Moon size={16} aria-hidden />夜幕
              </button>
            </div>
          </section>

          <section className="theme-section" aria-labelledby={presetHeadingId}>
            <h2 id={presetHeadingId} className="theme-section-title">配色预设</h2>
            <div className="theme-presets" role="group" aria-label="配色预设">
              {PALETTE_PRESETS.map((preset) => {
                const [bg, accent] = preset.swatches[theme];
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className="theme-preset"
                    aria-pressed={palette.id === preset.id}
                    onClick={() => setPalette({ id: preset.id })}
                  >
                    <span className="theme-swatch" aria-hidden>
                      <span style={{ backgroundColor: bg }} />
                      <span style={{ backgroundColor: accent }} />
                    </span>
                    <span>{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="theme-section" aria-labelledby={customHeadingId}>
            <h2 id={customHeadingId} className="theme-section-title">自定义主色</h2>
            <div className="theme-custom-row">
              <input
                type="range"
                min={0}
                max={359}
                step={1}
                aria-label="主色色相"
                className="theme-hue-slider"
                value={activeHue}
                onChange={(event) => {
                  const nextHue = Number(event.target.value);
                  const chroma = palette.id === "custom" ? palette.chroma : 0.125;
                  setPalette(customPaletteFromHue(nextHue, chroma));
                }}
              />
              <input
                type="color"
                aria-label="自定义主色"
                className="theme-color-input"
                value={activeHex}
                onChange={(event) => setPalette(customPaletteFromHex(event.target.value))}
              />
            </div>
            <p className="theme-hint">主色会随白昼、夜幕调整明暗。</p>
          </section>

          <div className="theme-footer">
            <button
              type="button"
              className="theme-reset"
              disabled={isDefault}
              onClick={() => {
                resetPalette();
                notify("已恢复默认配色");
              }}
            >
              <RotateCcw size={15} aria-hidden />恢复默认
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
