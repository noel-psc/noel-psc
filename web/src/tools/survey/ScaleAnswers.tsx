import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { AnswerPath } from "./core/answers";

type Block = AnswerPath["visible"][number];
export type Level = { id: string; name: string; description: string; score: number };

export function ScaleGuide({ levels, fields, answers, english }: {
  levels: Level[]; fields: Block["fields"]; answers: AnswerPath["answers"]; english: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const key = useId();
  const total = fields.length;
  const labelled = levels.some(level => level.description);
  if (!labelled && total === 1) return null;
  const count = fields.reduce((n, { key }) => answers[key]?.length ? n + 1 : n, 0);
  const progress = english ? `Answered ${count} / ${total}` : `已答 ${count} / ${total}`;
  return <>
    <div className="scale-summary">
      {total > 1 && <span aria-hidden="true">{progress}</span>}
      {labelled && <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-controls={key}>
        {english ? expanded ? "Hide labels" : "Scale labels" : expanded ? "收起分值" : "查看分值"}
      </button>}
    </div>
    {labelled && <ol id={key} className="scale-key" hidden={!expanded}>
      {levels.map(level => <li key={level.id}>{level.name}</li>)}
    </ol>}
    {total > 1 && <div className="scale-completion" role="img" aria-label={english
      ? `Scale: ${count} of ${total} rows answered` : `量表已答 ${count} / ${total} 行`}>
      {fields.map(field => <i key={field.key} data-filled={!!answers[field.key]?.length} />)}
    </div>}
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

export function ScaleTrack({ levels, extra, radio }: {
  levels: Level[];
  extra?: { id: string; title: string };
  radio: (id: string, name: string) => ReactNode;
}) {
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState(-1);
  const tracing = preview !== -1;
  const phrases = levels.some(level => level.description.length > 5) || (extra?.title.length ?? 0) > 8;

  function cancel() {
    drag.current = null;
    setPreview(-1);
  }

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
  }, [tracing]);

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

  function choice(id: string, name: string, text: string, index: number) {
    return <label key={id} data-aim={index === preview || undefined}>
      {radio(id, name)}<span className="scale-term" data-number={levels[index]?.description === "" || undefined}>{term(text)}</span>
    </label>;
  }

  return <div className="scale-track" data-tracing={tracing || undefined}
    data-phrases={phrases || undefined} onPointerDown={begin} onPointerMove={locate} onPointerUp={locate}
    onLostPointerCapture={cancel} onPointerCancel={cancel}>
    {levels.map(({ id, name, description, score }, i) => choice(id, name, description || String(score), i))}
    {extra && choice(extra.id, extra.title, extra.title, levels.length)}
  </div>;
}
