import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Editor, Range } from "@tiptap/core";
import type { LucideIcon } from "lucide-react";

const narrow = "(max-width: 47.999rem)";

// The keyboard can resize or pan the visual viewport without moving fixed elements.
export function useMobileBar(editor: Editor, bar: RefObject<HTMLDivElement | null>, focused: boolean) {
  useLayoutEffect(() => {
    if (!focused) return;
    const element = bar.current!;
    const fields = element.closest<HTMLElement>(".note-writing");
    const screen = window.matchMedia(narrow);
    const viewport = window.visualViewport;
    let frame = 0;
    function reveal() {
      if (!screen.matches || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!editor.isFocused || editor.isDestroyed || !element.getClientRects().length) return;
        const caret = editor.view.coordsAtPos(editor.state.selection.head);
        const bottom = element.getBoundingClientRect().top - 8;
        const top = Math.max(viewport?.offsetTop ?? 0, document.querySelector(".site-bar")?.getBoundingClientRect().bottom ?? 0) + 8;
        if (caret.bottom > bottom) window.scrollBy(0, caret.bottom - bottom);
        else if (caret.top < top) window.scrollBy(0, caret.top - top);
      });
    }
    function place() {
      const keyboard = screen.matches && viewport && window.innerHeight - viewport.height > 100;
      element.toggleAttribute("data-keyboard", !!keyboard);
      element.style.bottom = keyboard ? `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px` : "";
    }
    function resize() {
      place();
      if (element.hasAttribute("data-keyboard") && viewport) {
        fields?.style.setProperty("--note-keyboard", `${window.innerHeight - viewport.height}px`);
      } else fields?.style.removeProperty("--note-keyboard");
      reveal();
    }
    resize();
    window.addEventListener("resize", resize);
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", place);
    editor.on("selectionUpdate", reveal);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", place);
      editor.off("selectionUpdate", reveal);
      element.removeAttribute("data-keyboard");
      element.style.bottom = "";
      fields?.style.removeProperty("--note-keyboard");
    };
  }, [editor, bar, focused]);
}

interface Anchor {
  editor: Editor;
  bar: RefObject<HTMLDivElement | null>;
  trigger?: HTMLElement;
}

// Keep both kinds of popover inside the private page, including when the workspace is concealed.
export function ToolPopover({ editor, bar, trigger, children, selection }: Anchor & {
  children: ReactNode;
  selection?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panel.current!;
    const viewport = window.visualViewport;
    function position() {
      if (editor.isDestroyed || !element.getClientRects().length) return;
      const mobile = window.matchMedia(narrow).matches;
      const offset = viewport?.offsetTop ?? 0;
      const edge = (viewport?.offsetLeft ?? 0) + 8;
      const rail = bar.current!.getBoundingClientRect();
      const docked = mobile && bar.current!.hasAttribute("data-focused");
      const header = mobile || trigger ? document.querySelector(".site-bar")?.getBoundingClientRect().bottom : rail.bottom;
      const nav = mobile && !docked ? document.querySelector(".site-nav")?.getBoundingClientRect().top : undefined;
      const top = Math.max(offset, header ?? 0) + 8;
      const bottom = (docked ? rail.top : nav || offset + (viewport?.height ?? window.innerHeight)) - 8;
      const { from, to } = editor.state.selection;
      const anchor = trigger?.getBoundingClientRect() ?? editor.view.coordsAtPos(from);
      const end = selection ? editor.view.coordsAtPos(to, -1) : anchor;
      const sameLine = end.top < anchor.bottom;
      const center = (anchor.left + (sameLine ? end.right : anchor.right)) / 2;
      const left = selection ? center - element.offsetWidth / 2 : anchor.left;
      const right = edge + (viewport?.width ?? window.innerWidth) - element.offsetWidth - 16;
      const above = anchor.top - top - 6;
      const below = bottom - end.bottom - 6;
      const up = selection ? above >= element.offsetHeight : below < Math.min(element.scrollHeight, 260) && above > below;
      const room = up ? above : below;
      element.style.maxHeight = `${Math.max(48, Math.min(360, room))}px`;
      element.style.left = `${Math.max(edge, Math.min(right, left))}px`;
      const y = up ? anchor.top - element.offsetHeight - 6 : end.bottom + 6;
      element.style.top = `${Math.max(top, Math.min(y, bottom - element.offsetHeight))}px`;
      element.style.visibility = !trigger && (end.bottom < top || anchor.top > bottom) ? "hidden" : "";
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    viewport?.addEventListener("resize", position);
    viewport?.addEventListener("scroll", position);
    editor.on("selectionUpdate", position);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      viewport?.removeEventListener("resize", position);
      viewport?.removeEventListener("scroll", position);
      editor.off("selectionUpdate", position);
    };
  });
  return <div className={`note-tool-popover${selection ? " note-selection" : ""}`} ref={panel}>{children}</div>;
}

export interface Action {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  keywords?: string;
  run: (slash?: Range) => void;
}

export function ToolMenu({ editor, bar, trigger, slash, label, actions, close, id }: Anchor & {
  slash?: Range;
  label: string;
  actions: Action[];
  close: () => void;
  id: string;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);

  useLayoutEffect(() => {
    const list = menu.current!;
    const current = list.children[index] as HTMLElement;
    const panel = list.parentElement!;
    if (current.offsetTop < panel.scrollTop) panel.scrollTop = current.offsetTop;
    else if (current.offsetTop + current.offsetHeight > panel.scrollTop + panel.clientHeight) {
      panel.scrollTop = current.offsetTop + current.offsetHeight - panel.clientHeight;
    }
  }, [index]);

  useLayoutEffect(() => {
    const dom = editor.view.dom;
    function outside(event: Event) {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger?.contains(target)) close();
    }
    function visible() {
      const panel = menu.current?.parentElement;
      return panel && panel.style.visibility !== "hidden" && panel.getClientRects().length;
    }
    function keydown(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229 || editor.view.composing) return;
      if (!visible()) { close(); return; }
      if (event.key === "Tab") { close(); return; }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      switch (event.key) {
        case "Escape": close(); break;
        case "ArrowDown": setIndex((index + 1) % actions.length); break;
        case "ArrowUp": setIndex((index + actions.length - 1) % actions.length); break;
        case "Enter": actions[index].run(slash); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    }
    function beforeInput(event: InputEvent) {
      if (event.inputType !== "insertParagraph" || event.isComposing || editor.view.composing || !visible()) return;
      event.preventDefault();
      event.stopPropagation();
      actions[index].run(slash);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    dom.addEventListener("keydown", keydown, true);
    trigger?.addEventListener("keydown", keydown, true);
    dom.addEventListener("beforeinput", beforeInput, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      dom.removeEventListener("keydown", keydown, true);
      trigger?.removeEventListener("keydown", keydown, true);
      dom.removeEventListener("beforeinput", beforeInput, true);
    };
  }, [editor, trigger, slash, close, index, actions]);

  return <ToolPopover editor={editor} bar={bar} trigger={trigger}>
    <div id={id} ref={menu} role="menu" aria-label={label} className="note-tool-menu">
      {actions.map(({ label, icon: Icon, run, active }, i) => (
        <button key={label} type="button" tabIndex={-1} role="menuitem" aria-current={active}
          data-selected={i === index || undefined} onMouseMove={() => setIndex(i)} onClick={() => run(slash)}>
          <Icon size={17} aria-hidden />{label}
        </button>
      ))}
    </div>
    <span className="sr-only" role="status">{actions[index].label}</span>
  </ToolPopover>;
}
