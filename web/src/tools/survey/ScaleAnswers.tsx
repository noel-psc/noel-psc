import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { AnswerPath } from "./core/answers";
import type { SurveyImage, SurveyMark } from "./api";
import { FormattedText } from "./SurveyContent";

type Block = AnswerPath["visible"][number];
export type Level = { id: string; name: string; description: string; score?: number; marks?: SurveyMark[]; image?: SurveyImage };

// Pin the key only while its fieldset is visible and the actual scrollport
// leaves room to read and answer a row, even after zooming or resizing.
function ScaleKey({ levels, english, aim, children }: {
  levels: Level[]; english: boolean; aim: number; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const key = ref.current!;
    const question = key.parentElement!;
    let pane: HTMLElement | null = question.parentElement;
    while (pane && !/^(auto|scroll|hidden)$/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    function resize() {
      const height = key.offsetHeight;
      const available = Math.min(pane?.clientHeight ?? innerHeight, innerHeight);
      const pinned = height > 0 && height <= available * .42;
      key.toggleAttribute("data-pinned", pinned);
      question.style.setProperty("--scale-inset", `${pinned ? height : 0}px`);
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(key);
    if (pane) observer.observe(pane);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      question.style.removeProperty("--scale-inset");
    };
  }, []);
  return <div className="scale-key" ref={ref}>
    <ol aria-label={english ? "Scale definitions" : "各档含义"}>
      {levels.map((level, index) => level.description && <li key={level.id} data-aim={aim === index || undefined}>
        <span>{level.score}</span><span><FormattedText text={level.description} marks={level.marks}/></span>
      </li>)}
    </ol>
    {children}
  </div>;
}

export function ScaleProgress({ fields, answers, english, levels, aim }: {
  fields: Block["fields"]; answers: AnswerPath["answers"]; english: boolean; levels?: Level[]; aim: number;
}) {
  const total = fields.length;
  if (total === 1) return null;
  const count = fields.reduce((n, { key }) => answers[key]?.length ? n + 1 : n, 0);
  const completion = <div className="scale-completion" role="img" aria-label={english
    ? `Scale: ${count} of ${total} rows answered` : `量表已答 ${count} / ${total} 行`}>
    {fields.map(field => <i key={field.key} data-filled={!!answers[field.key]?.length} />)}
  </div>;
  return <>
    <div className="scale-summary" aria-hidden="true">{english ? "Answered" : "已答"} {count} / {total}</div>
    {levels ? <ScaleKey levels={levels} english={english} aim={aim}>{completion}</ScaleKey> : completion}
  </>;
}

// A line break is a layout opportunity, never part of the label read aloud or saved.
function term(text: string) {
  if (/^\p{Script=Han}{4,8}$/u.test(text)) {
    const chars = Array.from(text);
    const split = Math.floor(chars.length / 2);
    return <><span>{chars.slice(0, split)}</span><span>{chars.slice(split)}</span></>;
  }
  const parts = /^(.{1,4}[，、；])(.{1,5})$/u.exec(text);
  return parts ? <><span>{parts[1]}</span><span>{parts[2]}</span></> : text;
}

type Drag = { pointer: number; x: number; y: number; row: number; boxes: DOMRect[] };

export function ScaleTrack({ levels, extra, radio, onPreview }: {
  levels: Level[];
  onPreview?: (index: number) => void;
  extra?: { id: string; title: string; marks?: SurveyMark[] };
  radio: (id: string, name: string) => ReactNode;
}) {
  const drag = useRef<Drag | null>(null);
  const [preview, mark] = useState(-1);
  const tracing = preview !== -1;
  function setPreview(index: number) {
    mark(index);
    onPreview?.(index);
  }

  const cancel = useCallback(() => {
    if (!drag.current) return;
    drag.current = null;
    mark(-1);
    onPreview?.(-1);
  }, [onPreview]);

  useEffect(() => {
    if (!tracing) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") cancel(); };
    window.addEventListener("blur", cancel);
    window.addEventListener("scroll", cancel, true);
    window.addEventListener("resize", cancel);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("scroll", cancel, true);
      window.removeEventListener("resize", cancel);
      window.removeEventListener("keydown", escape);
    };
  }, [tracing, cancel]);

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const track = event.currentTarget;
    const { clientX: x, clientY: y, pointerId: pointer } = event;
    const boxes = Array.from(track.children, label => label.getBoundingClientRect());
    const index = boxes.findIndex(b => x >= b.left && x < b.right && y >= b.top && y < b.bottom);
    if (index < 0) return;
    // Keep capture until release, even after cancelling, to prevent a stray click on the start label.
    track.setPointerCapture(pointer);
    drag.current = { pointer, x, y, row: boxes[index].top, boxes };
    setPreview(index);
  }

  function locate(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    const { clientX: x, clientY: y } = event;
    const dy = Math.abs(active.y - y);
    if (dy > 8 && dy >= Math.abs(active.x - x)) return cancel();
    const index = active.boxes.findIndex(b => b.top === active.row && x >= b.left && x < b.right && y >= b.top && y < b.bottom);
    if (index < 0) return cancel();
    if (event.type === "pointermove") return setPreview(index);
    cancel();
    const label = event.currentTarget.children[index];
    const original = active.boxes[index];
    const now = label.getBoundingClientRect();
    if (now.top !== original.top || now.left !== original.left || now.width !== original.width || now.height !== original.height) return;
    const target = label.querySelector("input")!;
    target.focus({ preventScroll: true });
    target.click();
  }

  function choice(id: string, name: string, description: string, index: number, score?: number, marks?: SurveyMark[]) {
    return <label key={id} data-aim={index === preview || undefined} data-extra={score === undefined || undefined}>
      {radio(id, name)}
      {score !== undefined && <span className="scale-score">{!description && marks ? <FormattedText text={String(score)} marks={marks}/> : score}</span>}
      {description && (!onPreview || score === undefined) && <span className="scale-term">
        {marks ? <span><FormattedText text={description} marks={marks}/></span> : term(description)}
      </span>}
    </label>;
  }

  const hint = onPreview && levels[preview];
  return <>
    <div className="scale-track" data-tracing={tracing || undefined}
      onPointerDown={begin} onPointerMove={locate} onPointerUp={locate}
      onLostPointerCapture={cancel} onPointerCancel={cancel}>
      {levels.map(({ id, name, description, score, marks }, i) => choice(id, name, description, i, score, marks))}
      {extra && choice(extra.id, extra.title, extra.title, levels.length, undefined, extra.marks)}
    </div>
    {hint?.description && <div className="scale-probe" aria-hidden="true">
      <FormattedText text={hint.description} marks={hint.marks}/>
    </div>}
  </>;
}
