import type { AnswerPath } from "./answers";

type Destination = { position: string; label: string };
export interface FocusFrame { index: number; previous?: Destination; next?: Destination }

// Only an ID on the current effective path is a valid local bookmark. Never
// jump past a passage whose display is still outstanding after a reload.
export function focusPosition({ visible }: AnswerPath, bookmark?: string, fromEnd = false, displayAt?: string) {
  if (!visible.length) return;
  let index = fromEnd ? visible.length - 1 : bookmark ? visible.findIndex(b => b.question.id === bookmark) : 0;
  if (index < 0) index = 0;
  if (displayAt && index > 0) {
    const target = visible.findIndex(b => b.question.id === displayAt);
    if (target >= 0 && index > target) index = target;
  }
  return visible[index].question.id;
}

export function focusFrame({ visible }: AnswerPath, position: string | undefined, english: boolean): FocusFrame | undefined {
  if (!position || !visible.length) return;
  const index = Math.max(0, visible.findIndex(b => b.question.id === position));
  function neighbor(offset: -1 | 1): Destination | undefined {
    const q = visible[index + offset]?.question;
    if (!q) return;
    const label = q.type === "material"
      ? offset === 1 ? english ? "Read passage" : "阅读材料" : english ? "Previous passage" : "上一份材料"
      : offset === 1 ? english ? "Next question" : "下一题" : english ? "Previous question" : "上一题";
    return { position: q.id, label };
  }
  return { index, previous: neighbor(-1), next: neighbor(1) };
}

type Navigation =
  | { kind: "turn"; position: string }
  | { kind: "invalid"; position: string; field: string }
  | { kind: "page" };

// A local turn validates just the item being left. On an actual page move,
// check the whole path, including answers restored from an interrupted edit.
export function navigation({ visible }: AnswerPath, frame: FocusFrame | undefined, back: boolean): Navigation {
  const target = back ? frame?.previous : frame?.next;
  const first = target ? frame!.index : 0;
  const end = target ? first + 1 : visible.length;
  for (let i = first; i < end; i++) {
    const block = visible[i];
    if (!block.error) continue;
    const invalid = block.fields.find(f => f.error && (!back || f.tooLong));
    if (invalid) return { kind: "invalid", position: block.question.id, field: invalid.key };
  }
  return target ? { kind: "turn", position: target.position } : { kind: "page" };
}
