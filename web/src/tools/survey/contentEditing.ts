import type { SurveyImage, SurveyMark, SurveyQuestion } from "./api";

interface Titled {
  title: string;
  marks?: SurveyMark[];
  image?: SurveyImage;
}

// Textarea positions are UTF-16 offsets. Stored positions count Unicode code points.
function points(text: string, until = text.length) {
  let count = 0;
  for (let i = 0; i < until; count++) i += text.codePointAt(i)! > 0xffff ? 2 : 1;
  return count;
}

export function styleSelection(text: string, marks: SurveyMark[] | undefined, from: number, to: number, style?: SurveyMark["style"]) {
  const start = points(text, from);
  const end = points(text, to);
  if (start >= end) return marks;
  const result: SurveyMark[] = [];
  function append(mark: SurveyMark) {
    const last = result.at(-1);
    if (last && last.end === mark.start && last.style === mark.style) result[result.length - 1] = { ...last, end: mark.end };
    else result.push(mark);
  }
  for (const mark of marks ?? []) {
    if (mark.end <= start) append(mark);
    else if (mark.start < start) append({ ...mark, end: start });
  }
  if (style) append({ start, end, style });
  for (const mark of marks ?? []) {
    if (mark.start >= end) append(mark);
    else if (mark.end > end) append({ ...mark, start: end });
  }
  if (result.length > 48) return "每段原文最多设置 48 处样式。请先清除部分样式。";
  return result.length ? result : undefined;
}

// Keep whole marked phrases before and after the changed span. The caret tells
// consecutive identical phrases apart when one is inserted or deleted.
function shiftedMarks(before: string, text: string, caret: number, marks: SurveyMark[]) {
  if (before === text) return marks;
  let right = before.length;
  let tail = text.length;
  while (tail > caret && right && before[right - 1] === text[tail - 1]) { right--; tail--; }
  let left = 0;
  let start = 0;
  while (left < right && left < tail && before.codePointAt(left) === text.codePointAt(left)) {
    left += before.codePointAt(left)! > 0xffff ? 2 : 1;
    start++;
  }
  while (right > left && tail > left && before[right - 1] === text[tail - 1]) { right--; tail--; }
  const end = points(before, right);
  const delta = points(text, tail) - end;
  const kept: SurveyMark[] = [];
  for (const mark of marks) {
    if (mark.end <= start) kept.push(mark);
    else if (mark.start >= end) kept.push(delta ? { ...mark, start: mark.start + delta, end: mark.end + delta } : mark);
  }
  return kept.length ? kept : undefined;
}

export function retitle<T extends Titled>(item: T, title: string, caret: number): T {
  const next = { ...item, title };
  if (item.marks) {
    const marks = shiftedMarks(item.title, title, caret, item.marks);
    if (marks) next.marks = marks;
    else delete next.marks;
  }
  return next;
}

export function editBody(q: SurveyQuestion, field: "body" | "alternative", text: string, caret: number) {
  const next = { ...q, [field]: text };
  const key = field === "body" ? "bodyMarks" : "alternativeMarks";
  if (q[key]) {
    const marks = shiftedMarks(q[field]!, text, caret, q[key]);
    if (marks) next[key] = marks;
    else delete next[key];
  }
  return next;
}

export function removeAlternative(q: SurveyQuestion) {
  const next = { ...q };
  delete next.alternative;
  delete next.alternativeMarks;
  delete next.alternativeImage;
  return next;
}

// A multi-line paste splits the old title across the first and last line.
// Images and settings stay with their slots. Only intact phrases move.
export function pastedTitles<T extends Titled>(items: T[], index: number, lines: string[], reuse: number,
  start: number, end: number, create: (title: string) => T) {
  const source = items[index];
  const inserted = lines.map((title, i) => {
    if (i >= reuse) return create(title);
    const next = { ...items[index + i], title };
    delete next.marks;
    return next;
  });
  if (source.marks) {
    const left = points(source.title, start);
    const right = points(source.title, end);
    const last = inserted[inserted.length - 1];
    const delta = points(last.title) - points(source.title);
    for (const mark of source.marks) {
      if (mark.end <= left) (inserted[0].marks ??= []).push(mark);
      else if (mark.start >= right) (last.marks ??= []).push({ ...mark, start: mark.start + delta, end: mark.end + delta });
    }
  }
  return inserted;
}

export type ContentKind = "title" | "body" | "alternative" | "option" | "row" | "special";
export interface ContentField {
  kind: ContentKind;
  at: number;
  label: string;
  text: string;
  marks?: SurveyMark[];
  image?: SurveyImage;
}

export function contentFields(q: SurveyQuestion) {
  const material = q.type === "material";
  const fields: ContentField[] = [{ kind: "title", at: 0, label: material ? "标题" : "题干", text: q.title,
    marks: q.marks, image: material ? undefined : q.image }];
  if (material) {
    fields.push({ kind: "body", at: 0, label: q.alternative === undefined ? "正文" : "正文 A",
      text: q.body!, marks: q.bodyMarks, image: q.image });
    if (q.alternative !== undefined) fields.push({ kind: "alternative", at: 0, label: "正文 B",
      text: q.alternative, marks: q.alternativeMarks, image: q.alternativeImage });
  }
  q.options?.forEach(({ title, marks, image }, at) => fields.push({ kind: "option", at,
    label: q.rows ? `第 ${at + 1} 列` : `选项 ${at + 1}`, text: title, marks, image }));
  q.rows?.forEach(({ title, marks, image, special }, at) => {
    fields.push({ kind: "row", at, label: `第 ${at + 1} 行`, text: title, marks, image });
    if (special) fields.push({ kind: "special", at, label: `第 ${at + 1} 行特殊选项`, text: special.title,
      marks: special.marks, image: special.image });
  });
  return fields;
}

export function imageIssue(image: SurveyImage) {
  const alt = image.alt.trim();
  const caption = image.caption?.trim();
  const lineBreak = /[\r\n\u0085\u2028\u2029]/;
  if (!alt) return "请填写替代文字。";
  if (lineBreak.test(image.alt) || points(alt) > 160) return "替代文字限一行，最多 160 字。";
  if (image.caption && (lineBreak.test(image.caption) || (caption && points(caption) > 240))) return "图注限一行，最多 240 字。";
}

export function applyContent(question: SurveyQuestion, changes: ContentField[]) {
  const q = { ...question };
  for (const { kind, at, marks, image } of changes) {
    const caption = image?.caption?.trim();
    const picture = image && { id: image.id, alt: image.alt.trim(), ...(caption && { caption }) };
    function title<T extends Titled>(item: T) {
      const next = { ...item };
      if (marks) next.marks = marks;
      else delete next.marks;
      if (picture) next.image = picture;
      else delete next.image;
      return next;
    }
    if (kind === "title") {
      if (marks) q.marks = marks;
      else delete q.marks;
      if (q.type === "material") continue;
    } else if (kind === "body") {
      if (marks) q.bodyMarks = marks;
      else delete q.bodyMarks;
    } else if (kind === "alternative") {
      if (marks) q.alternativeMarks = marks;
      else delete q.alternativeMarks;
      if (picture) q.alternativeImage = picture;
      else delete q.alternativeImage;
      continue;
    } else if (kind === "option") {
      q.options = q.options!.with(at, title(q.options![at]));
      continue;
    } else {
      const row = q.rows![at];
      q.rows = q.rows!.with(at, kind === "row" ? title(row) : { ...row, special: title(row.special!) });
      continue;
    }
    if (picture) q.image = picture;
    else delete q.image;
  }
  return q;
}
