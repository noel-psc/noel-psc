import type { SurveyCondition, SurveyPage, SurveyQuestion } from "./api";
import { answerKey } from "./core/fields";
import { shuffleIssue } from "./shuffle";
import { blockLabel, maxPages, predicates } from "./surveyModel";

// A lock belongs to the break after the last block. Splitting a page keeps
// that boundary in place, and merging keeps the trailing page's boundary.
export function splitPage(pages: SurveyPage[], at: number, offset: number) {
  if (pages.length >= maxPages) return `每个语言版本最多 ${maxPages} 页。`;
  const page = pages[at];
  const next = pages.toSpliced(at, 1,
    { title: page.title, questions: page.questions.slice(0, offset) },
    { ...page, title: "", questions: page.questions.slice(offset) });
  return shuffleIssue(next)?.message ?? next;
}

export function mergeWithPrevious(pages: SurveyPage[], at: number) {
  const previous = pages[at - 1];
  if (previous.lockAfter) return `请先移除第 ${at} 页的锁答，再合并两页。`;
  const page = pages[at];
  return pages.toSpliced(at - 1, 2, {
    ...page, title: previous.title, questions: previous.questions.concat(page.questions),
  });
}

export interface PageTransfer { removeFrom?: number; insertInto?: number }

// Dependencies are checked on the full edition. Rebuild only the pages whose
// contents changed, including later pages where a condition was detached.
export function groupQuestions(pages: SurveyPage[], questions: SurveyQuestion[], { removeFrom, insertInto }: PageTransfer = {}) {
  if (pages.length === 1) return [{ ...pages[0], questions }];
  let start = 0;
  return pages.map((page, i) => {
    const size = page.questions.length + Number(i === insertInto) - Number(i === removeFrom);
    const end = start + size;
    const same = size === page.questions.length && page.questions.every((q, j) => q === questions[start + j]);
    const next = same ? page : { ...page, questions: questions.slice(start, end) };
    start = end;
    return next;
  });
}

// A block owns all its dotted keys. A row owns only its exact key.
function references(when: SurveyCondition | undefined, key: string, optionId?: string) {
  return when && predicates(when).some(rule => {
    if (rule.question !== key && !rule.question.startsWith(`${key}.`)) return false;
    if (!optionId) return true;
    return rule.op === "in" ? rule.value.includes(optionId) : rule.op === "eq" && rule.value === optionId;
  });
}

function dependent(question: SurveyQuestion, source: string) {
  if (references(question.when, source)) return "";
  if (question.type === "single") {
    const option = question.options!.findIndex(item => references(item.when, source));
    if (option >= 0) return `选项 ${option + 1}`;
  }
  const row = question.rows?.findIndex(item => references(item.when, source));
  if (row !== undefined && row >= 0) return `第 ${row + 1} 行`;
}

// Only the moved question changes order relative to the questions it crosses.
export function moveConflict(questions: SurveyQuestion[], from: number, to: number) {
  const current = questions[from];
  for (let i = to; i < from; i++) {
    const part = dependent(current, questions[i].id);
    if (part !== undefined) {
      const label = current.type === "material" ? "本材料" : `本题${part}`;
      return `${label}引用了${blockLabel(questions, i)}的回答，需排在它之后。请先更改显示条件。`;
    }
  }
  for (let i = from + 1; i <= to; i++) {
    const part = dependent(questions[i], current.id);
    if (part !== undefined) {
      const label = blockLabel(questions, i) + part;
      return `${label}引用了本题的回答。请先更改${label}的显示条件。`;
    }
  }
}

export function moveQuestion(questions: SurveyQuestion[], from: number, to: number) {
  const conflict = moveConflict(questions, from, to);
  if (conflict) return conflict;
  const next = questions.slice();
  next.splice(from, 1);
  next.splice(to, 0, questions[from]);
  return next;
}

// Removing a clause from a group would silently change the meaning of the rest.
function detachItems<T extends { when?: SurveyCondition }>(items: T[], key: string, optionId?: string) {
  let next: T[] | undefined;
  for (let i = 0; i < items.length; i++) {
    if (!references(items[i].when, key, optionId)) continue;
    next ??= items.slice();
    next[i] = { ...items[i] };
    delete next[i].when;
  }
  return next;
}

function detach(question: SurveyQuestion, key: string, optionId?: string) {
  const clearBlock = references(question.when, key, optionId);
  const rows = question.rows && detachItems(question.rows, key, optionId);
  const options = question.type === "single" && detachItems(question.options!, key, optionId);
  if (!clearBlock && !rows && !options) return question;
  const next = { ...question };
  if (clearBlock) delete next.when;
  if (rows) next.rows = rows;
  if (options) next.options = options;
  return next;
}

export function removeQuestion(questions: SurveyQuestion[], index: number, optionId?: string, rowId?: string) {
  const source = questions[index];
  const affected: number[] = [];
  const next = questions.slice();
  let key = source.id;
  if (rowId) {
    const rows = source.rows!;
    const at = rows.findIndex(row => row.id === rowId);
    if (at < 0 || (optionId && rows[at].special?.id !== optionId)) return { questions, affected };
    key = answerKey(source, rows[at]);
    if (optionId) {
      const row = { ...rows[at] };
      delete row.special;
      next[index] = { ...source, rows: rows.with(at, row) };
    } else {
      next[index] = { ...source, rows: rows.toSpliced(at, 1) };
    }
  } else if (optionId) {
    const at = source.options!.findIndex(option => option.id === optionId);
    if (at < 0) return { questions, affected };
    const options = source.options!.toSpliced(at, 1);
    const updated = { ...source, options };
    if (updated.correct === optionId) delete updated.correct;
    if (updated.shuffleOptions?.includes(optionId)) {
      if (updated.shuffleOptions.length === 2) delete updated.shuffleOptions;
      else updated.shuffleOptions = updated.shuffleOptions.filter(id => id !== optionId);
    }
    if (updated.maxSelections && updated.maxSelections > options.length) updated.maxSelections = options.length;
    next[index] = updated;
  }
  // Keep the original positions until the confirmation list is complete.
  for (let i = index + 1; i < questions.length; i++) {
    next[i] = detach(questions[i], key, optionId);
    if (next[i] !== questions[i]) affected.push(i + 1);
  }
  if (!rowId && !optionId) {
    next.splice(index, 1);
    if (source.shuffleGroup) {
      const remaining = next.findIndex(q => q.shuffleGroup === source.shuffleGroup);
      if (remaining >= 0 && remaining === next.findLastIndex(q => q.shuffleGroup === source.shuffleGroup)) {
        next[remaining] = { ...next[remaining] };
        delete next[remaining].shuffleGroup;
      }
    }
  }
  return { questions: next, affected };
}
