import type { SurveyDimension, SurveyDimensionItem, SurveyEdition, SurveyQuestion, SurveyRow } from "./api";
import { answerKey } from "./core/fields";

interface Member {
  selected: boolean;
  weight: string;
  original?: SurveyDimensionItem;
}

// Keep unfinished numbers, a mean's threshold and deselected weights while the
// author switches dimensions, changes method or reconsiders a selection.
export interface DimensionDraft {
  original?: SurveyDimension;
  id: string;
  title: string;
  method: SurveyDimension["method"];
  minimum: string;
  members: Map<string, Member>;
}

export function dimensionDraft(original?: SurveyDimension): DimensionDraft {
  const members = new Map<string, Member>();
  if (original) for (const item of original.items) {
    members.set(item.field, { selected: true, weight: String(item.weight ?? 1), original: item });
  }
  return {
    original, members, id: original?.id ?? `d_${crypto.randomUUID().replaceAll("-", "")}`,
    title: original?.title ?? "", method: original?.method ?? "mean", minimum: String(original?.minimum ?? ""),
  };
}

// Invalid text must reach scoringIssue as an invalid number, never as a default.
function integer(text: string) {
  return /^\d+$/.test(text) ? Number(text) : NaN;
}

export function dimensionRule(draft: DimensionDraft, before?: SurveyDimension): SurveyDimension {
  const { id, title, method } = draft;
  // Deleting and recreating a rule under the same ID can also be a no-op.
  const original = draft.original ?? (before?.id === id ? before : undefined);
  const minimum = method === "mean" && draft.minimum !== "" ? integer(draft.minimum) : undefined;
  const items: SurveyDimensionItem[] = [];
  for (const [field, member] of draft.members) {
    if (!member.selected) continue;
    const weight = integer(member.weight);
    const previous = member.original ?? original?.items[items.length];
    if (previous?.field === field && (previous.weight ?? 1) === weight) items.push(previous);
    else items.push(weight === 1 ? { field } : { field, weight });
  }
  const unchanged = original && original.items.length === items.length && items.every((item, i) => item === original.items[i]);
  if (unchanged && original.id === id && original.title === title && original.method === method && original.minimum === minimum) return original;
  return { id, title, method, ...(minimum !== undefined && { minimum }), items: unchanged ? original.items : items };
}

function changed<T>(items: T[], update: (item: T) => T) {
  let next: T[] | undefined;
  for (const [i, item] of items.entries()) {
    const replacement = update(item);
    if (replacement !== item) (next ??= items.slice())[i] = replacement;
  }
  return next ?? items;
}

export function scoringPages({ pages }: SurveyEdition, reversed: Set<string>) {
  function direct<T extends SurveyQuestion | SurveyRow>(item: T, field: string) {
    const reverse = reversed.has(field);
    if (!!item.reverse === reverse) return item;
    const next = { ...item };
    if (reverse) next.reverse = true;
    else delete next.reverse;
    return next;
  }
  return changed(pages, page => {
    const questions = changed(page.questions, q => {
      if (q.type === "rating") return direct(q, q.id);
      if (q.type !== "scale") return q;
      const rows = changed(q.rows!, row => direct(row, answerKey(q, row)));
      return rows === q.rows ? q : { ...q, rows };
    });
    return questions === page.questions ? page : { ...page, questions };
  });
}
