import { useEffect, useRef, useState, type PointerEvent as ReactPointer } from "react";
import type { SurveyPage, SurveyQuestion } from "./api";
import { groupQuestions, moveConflict, moveQuestion } from "./questionOrder";
import { shuffleIssue } from "./shuffle";

type Landing = { from: number; gap: number; to: number; error?: string };

function captureSwipe(button: HTMLButtonElement | null) {
  if (!button) return;
  // A fling on the handle should not swallow the user's next tap on Undo.
  function dragOnly(event: TouchEvent) {
    if (event.cancelable) event.preventDefault();
  }
  button.addEventListener("touchmove", dragOnly, { passive: false });
  return () => button.removeEventListener("touchmove", dragOnly);
}

export function useQuestionDrag(questions: SurveyQuestion[], reorder: (from: number, to: number) => void,
  pages: SurveyPage[], pageOf: (index: number) => number) {
  const [landing, setLanding] = useState<Landing>();
  const stop = useRef<() => void>(undefined);
  const floating = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => () => stop.current?.(), [questions]);

  function start(event: ReactPointer<HTMLButtonElement>, from: number) {
    if (event.button !== 0 || !event.isPrimary || stop.current) return;
    const handle = event.currentTarget;
    const scroller = handle.closest<HTMLElement>(".sq-scroll")!;
    const pointer = event.pointerId;
    const { clientX: startX, clientY: startY } = event;
    const events = new AbortController();
    const options = { signal: events.signal };
    let x = startX, y = startY, frame = 0;
    let gaps: number[];
    let bounds: DOMRect;
    let current: Landing | undefined;
    moved.current = false;
    handle.setPointerCapture(pointer);

    // Measure once. No DOM reordering while the pointer moves: crossing a gap
    // changes only the marker. Dropping on another grip takes that row's place.
    function measure() {
      bounds = scroller.getBoundingClientRect();
      const offset = scroller.scrollTop - bounds.top;
      gaps = Array.from(scroller.querySelectorAll(".sq-question"), (row, i) => {
        const boundary = i <= from ? row.getBoundingClientRect().bottom : row.querySelector("[data-grip]")!.getBoundingClientRect().top;
        return offset + boundary;
      });
    }

    const grouped = questions.some(q => q.shuffleGroup);
    function conflict(to: number) {
      if (!grouped) return moveConflict(questions, from, to);
      const next = moveQuestion(questions, from, to);
      if (typeof next === "string") return next;
      return shuffleIssue(groupQuestions(pages, next, { removeFrom: pageOf(from), insertInto: pageOf(to) }))?.message;
    }

    function locate() {
      const inside = x >= bounds.left && x < bounds.right && y >= bounds.top && y <= bounds.bottom;
      const localY = y - bounds.top + scroller.scrollTop;
      let gap = 0;
      while (gap < gaps.length && localY >= gaps[gap]) gap++;
      if (!inside) gap = -1;
      if (gap === current?.gap) return;
      const to = gap > from ? gap - 1 : gap;
      current = { from, to, gap, error: inside ? conflict(to) : "移出编辑区，松开取消" };
      setLanding(current);
    }

    function advance() {
      frame = 0;
      locate();
      const badge = floating.current;
      if (badge) {
        const left = Math.min(bounds.right - badge.offsetWidth - 8, x + 18);
        const top = y < bounds.top + badge.offsetHeight + 22 ? y + 20 : y - badge.offsetHeight - 14;
        badge.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`;
      }
      if (current?.gap === -1) return;
      const edge = 56;
      const velocity = Math.max(0, y - bounds.bottom + edge) - Math.max(0, bounds.top + edge - y);
      if (!velocity) return;
      const old = scroller.scrollTop;
      scroller.scrollTop += Math.sign(velocity) * Math.ceil(Math.abs(velocity) / 4);
      if (old !== scroller.scrollTop) frame = requestAnimationFrame(advance);
    }

    function move(e: PointerEvent) {
      if (e.pointerId !== pointer) return;
      x = e.clientX;
      y = e.clientY;
      if (!moved.current) {
        if (Math.hypot(x - startX, y - startY) < 5) return;
        moved.current = true;
        measure();
        locate();
      }
      if (!frame) frame = requestAnimationFrame(advance);
    }

    function reset() {
      events.abort();
      cancelAnimationFrame(frame);
      stop.current = undefined;
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
      setLanding(undefined);
    }

    function end(e: PointerEvent) {
      if (e.pointerId !== pointer) return;
      if (moved.current) {
        x = e.clientX;
        y = e.clientY;
        locate();
      }
      reset();
      if (current && current.gap >= 0) reorder(from, current.to);
    }

    stop.current = reset;
    handle.addEventListener("pointermove", move, options);
    handle.addEventListener("pointerup", end, options);
    handle.addEventListener("pointercancel", reset, options);
    handle.addEventListener("lostpointercapture", reset, options);
    window.addEventListener("blur", reset, options);
    window.addEventListener("resize", reset, options);
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") reset();
      if (moved.current) { e.preventDefault(); e.stopPropagation(); }
    }, { ...options, capture: true });
  }

  function grip(index: number, onPress: (anchor: HTMLElement) => void) {
    return {
      ref: captureSwipe,
      onPointerDown: (e: ReactPointer<HTMLButtonElement>) => start(e, index),
      onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
        if (!moved.current || !e.detail) onPress(e.currentTarget);
      },
      onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        reorder(index, index + (e.key === "ArrowUp" ? -1 : 1));
      },
    };
  }
  return { landing, floating, grip };
}
