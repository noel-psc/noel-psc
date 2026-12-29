import { useId, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { AnswerPath } from "./core/answers";

type Block = AnswerPath["visible"][number];
export type Level = { id: string; name: string; description: string; score: number };

// Compact labels share the same columns as the marks. Keep longer wording
// intact in a single expandable key, rather than breaking words into slivers.
export function inlineLabels(levels: Level[]) {
  return levels.every(({ description }) => description.length <= 5);
}

export function ScaleGuide({ levels, inline, labelled, fields, answers, english }: {
  levels: Level[]; inline: boolean; labelled: boolean; fields: Block["fields"];
  answers: AnswerPath["answers"]; english: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const keyId = useId();
  const total = fields.length;
  if (!labelled && total === 1) return null;
  const count = fields.reduce((n, { key }) => n + Number(!!answers[key]), 0);
  return <div className="respondent-scale-guide">
    {total > 1 && <div className="scale-completion" role="img" aria-label={english
      ? `${count} of ${total} rows answered` : `量表已答 ${count} / ${total} 行`}>
      {fields.map(({ key }) => <i key={key} data-filled={!!answers[key]} />)}
    </div>}
    {labelled && inline ? <div className="scale-columns" aria-hidden="true">
      {levels.map(({ id, description, score }) => <span key={id}><bdi>{/^\p{Script=Han}{4,5}$/u.test(description)
        ? <>{description.slice(0, 2)}<wbr />{description.slice(2)}</> : description || score}</bdi></span>)}
    </div> : labelled && <>
      <div className="respondent-ends">
        <span>{levels[0].description || 1}</span>
        {levels.length > 2 && <button type="button" aria-expanded={expanded} aria-controls={keyId}
          onClick={() => setExpanded(!expanded)}>{expanded ? english ? "Hide labels" : "收起说明" : english ? "Scale labels" : "各档含义"}</button>}
        <span>{levels[levels.length - 1].description || levels.length}</span>
      </div>
      {levels.length > 2 && <ol id={keyId} hidden={!expanded}>
        {expanded && levels.map(level => <li key={level.id}>{level.name}</li>)}
      </ol>}
    </>}
  </div>;
}

type Drag = { id: number; x: number; y: number; horizontal: boolean; rect: DOMRect };

export function ScaleTrack({ levels, value, renderChoice }: {
  levels: Level[]; value: string | string[];
  renderChoice: (level: Level) => ReactNode;
}) {
  const drag = useRef<Drag | undefined>(undefined);
  const [preview, setPreview] = useState<number>();
  const selected = levels.findIndex(level => level.id === value);
  const position = preview ?? selected;

  function cancel() {
    drag.current = undefined;
    setPreview(undefined);
  }

  function locate(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || event.pointerId !== active.id) return;
    const { clientX: x, clientY: y } = event;
    const { rect } = active;
    const dx = Math.abs(active.x - x);
    const dy = Math.abs(active.y - y);
    if (!active.horizontal && dy > 7 && dy > dx) {
      cancel();
      return;
    }
    if (dx > 7 && dx > dy) active.horizontal = true;
    if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return;
    return Math.floor((x - rect.left) * levels.length / rect.width);
  }

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const track = event.currentTarget;
    if (getComputedStyle(track).gridAutoFlow !== "column") return;
    // Capture on the track so a release outside the selected cell cannot
    // also click the radio where the pointer started. Vertical pan stays native.
    track.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
      horizontal: false, rect: track.getBoundingClientRect() };
    setPreview(locate(event));
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    const index = locate(event);
    const rect = drag.current?.rect;
    cancel();
    if (index === undefined || !rect) return;
    const current = event.currentTarget.getBoundingClientRect();
    if (current.top !== rect.top || current.left !== rect.left || current.width !== rect.width) return;
    const target = event.currentTarget.children[index].querySelector("input")!;
    target.focus({ preventScroll: true });
    target.click();
  }

  return <div className="respondent-levels" data-tracing={preview !== undefined || undefined}
    style={{ "--step": position } as CSSProperties} onPointerDown={begin}
    onPointerMove={event => { if (drag.current?.id === event.pointerId) setPreview(locate(event)); }}
    onPointerUp={end} onLostPointerCapture={cancel} onPointerCancel={cancel}>
    {levels.map(renderChoice)}
    <span className="scale-ring" aria-hidden="true" data-visible={position >= 0} />
  </div>;
}
