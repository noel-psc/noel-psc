import type { NoteDocument, NoteMark, NoteNode } from "../lib/api";
import { safeNoteLink } from "./document";

const MAX_BLOCKQUOTE_DEPTH = 8;
const LANGUAGE_NAME = /^[a-zA-Z0-9_+#.-]{1,64}$/;
const RE_ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const RE_HORIZ_RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const RE_FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const RE_BULLET_ITEM = /^ {0,3}[-+*][ \t]+(.*)$/;
const RE_ORDERED_ITEM = /^ {0,3}(\d{1,9})[.)][ \t]+(.*)$/;
const RE_BLOCKQUOTE = /^ {0,3}> ?(.*)$/;
const RE_BLANK = /^[ \t]*$/;
const ESCAPABLE = "\\`*_{}[]()#+-.!~>";
const WORD_CHAR = /[\p{L}\p{N}]/u;

export function parseSubmissionMarkdown(input: string): NoteDocument {
  const normalized = input.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks = parseBlocks(lines, 0);
  const hasVisibleText = blocks.some(nodeHasText);
  if (blocks.length === 0 || !hasVisibleText) {
    const trimmed = normalized.trim();
    return {
      type: "doc",
      content: [trimmed ? { type: "paragraph", content: [{ type: "text", text: trimmed }] } : { type: "paragraph" }],
    };
  }
  return { type: "doc", content: blocks };
}

function nodeHasText(node: NoteNode): boolean {
  if (typeof node.text === "string" && node.text.trim() !== "") return true;
  if (!node.content?.length) return false;
  return node.content.some(nodeHasText);
}

function isBlank(line: string): boolean {
  return RE_BLANK.test(line);
}

function isFenceClose(line: string, markerChar: string, markerLen: number): boolean {
  const trimmed = line.replace(/^ +/, "");
  if (line.length - trimmed.length > 3) return false;
  let count = 0;
  while (count < trimmed.length && trimmed[count] === markerChar) count++;
  return count >= markerLen && isBlank(trimmed.slice(count));
}

function isBlockStart(line: string, depth: number): boolean {
  return (
    isBlank(line) ||
    RE_ATX_HEADING.test(line) ||
    RE_HORIZ_RULE.test(line) ||
    RE_FENCE_OPEN.test(line) ||
    (depth < MAX_BLOCKQUOTE_DEPTH && RE_BLOCKQUOTE.test(line)) ||
    RE_BULLET_ITEM.test(line) ||
    RE_ORDERED_ITEM.test(line)
  );
}

function parseBlocks(lines: string[], depth: number): NoteNode[] {
  const blocks: NoteNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }

    const fence = RE_FENCE_OPEN.exec(line);
    if (fence) {
      const marker = fence[1];
      const info = fence[2].trim();
      const markerChar = marker[0];
      const markerLen = marker.length;
      if (!(markerChar === "`" && info.includes("`"))) {
        i++;
        const codeLines: string[] = [];
        while (i < lines.length && !isFenceClose(lines[i], markerChar, markerLen)) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const node: NoteNode = { type: "codeBlock" };
        const lang = info.split(/\s+/)[0];
        if (lang && LANGUAGE_NAME.test(lang)) {
          node.attrs = { language: lang };
        }
        const code = codeLines.join("\n");
        if (code) node.content = [{ type: "text", text: code }];
        blocks.push(node);
        continue;
      }
    }

    if (RE_HORIZ_RULE.test(line)) {
      blocks.push({ type: "horizontalRule" });
      i++;
      continue;
    }

    const heading = RE_ATX_HEADING.exec(line);
    if (heading) {
      const level = heading[1].length >= 3 ? 3 : 2;
      let text = (heading[2] ?? "").replace(/[ \t]+$/, "");
      const spaceIdx = Math.max(text.lastIndexOf(" "), text.lastIndexOf("\t"));
      if (spaceIdx >= 0) {
        const tail = text.slice(spaceIdx + 1);
        if (tail.length > 0 && /^#+$/.test(tail)) {
          text = text.slice(0, spaceIdx).replace(/[ \t]+$/, "");
        }
      }
      blocks.push({ type: "heading", attrs: { level }, content: parseInline(text) });
      i++;
      continue;
    }

    if (depth < MAX_BLOCKQUOTE_DEPTH && RE_BLOCKQUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length) {
        const m = RE_BLOCKQUOTE.exec(lines[i]);
        if (!m) break;
        quoted.push(m[1]);
        i++;
      }
      const inner = parseBlocks(quoted, depth + 1);
      blocks.push({ type: "blockquote", content: inner.length > 0 ? inner : [{ type: "paragraph" }] });
      continue;
    }

    if (RE_BULLET_ITEM.test(line)) {
      const items: NoteNode[] = [];
      while (i < lines.length) {
        const m = RE_BULLET_ITEM.exec(lines[i]);
        if (!m || RE_HORIZ_RULE.test(lines[i])) break;
        const itemLines = [m[1]];
        i++;
        while (i < lines.length && !isBlank(lines[i]) && !isBlockStart(lines[i], depth)) {
          itemLines.push(lines[i].replace(/^[ \t]+/, ""));
          i++;
        }
        items.push({ type: "listItem", content: [buildParagraph(itemLines)] });
        if (i + 1 < lines.length && isBlank(lines[i]) && RE_BULLET_ITEM.test(lines[i + 1]) && !RE_HORIZ_RULE.test(lines[i + 1])) {
          i++;
        }
      }
      blocks.push({ type: "bulletList", content: items });
      continue;
    }

    const orderedFirst = RE_ORDERED_ITEM.exec(line);
    if (orderedFirst) {
      let start = Number.parseInt(orderedFirst[1], 10);
      if (!Number.isFinite(start) || start < 0 || start > 999999999) start = 1;
      const items: NoteNode[] = [];
      while (i < lines.length) {
        const m = RE_ORDERED_ITEM.exec(lines[i]);
        if (!m) break;
        const itemLines = [m[2]];
        i++;
        while (i < lines.length && !isBlank(lines[i]) && !isBlockStart(lines[i], depth)) {
          itemLines.push(lines[i].replace(/^[ \t]+/, ""));
          i++;
        }
        items.push({ type: "listItem", content: [buildParagraph(itemLines)] });
        if (i + 1 < lines.length && isBlank(lines[i]) && RE_ORDERED_ITEM.test(lines[i + 1])) {
          i++;
        }
      }
      const listNode: NoteNode = { type: "orderedList", content: items };
      if (start !== 1) listNode.attrs = { start };
      blocks.push(listNode);
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length && !isBlank(lines[i])) {
      if (paraLines.length > 0 && isBlockStart(lines[i], depth)) break;
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(buildParagraph(paraLines));
  }
  return blocks;
}

function buildParagraph(lines: string[]): NoteNode {
  const content: NoteNode[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    if (idx > 0) content.push({ type: "hardBreak" });
    content.push(...parseInline(lines[idx]));
  }
  return { type: "paragraph", content };
}

function sameMarks(a: NoteMark[] | undefined, b: NoteMark[]): boolean {
  const lenA = a?.length ?? 0;
  if (lenA !== b.length) return false;
  for (let i = 0; i < b.length; i++) {
    if (a![i].type !== b[i].type) return false;
    if (a![i].attrs?.href !== b[i].attrs?.href) return false;
  }
  return true;
}

function appendText(out: NoteNode[], text: string, marks: NoteMark[]) {
  if (!text) return;
  const last = out.at(-1);
  if (last?.type === "text" && sameMarks(last.marks, marks)) {
    last.text = (last.text ?? "") + text;
    return;
  }
  const node: NoteNode = { type: "text", text };
  if (marks.length > 0) node.marks = marks.map((m) => (m.attrs ? { type: m.type, attrs: { ...m.attrs } } : { type: m.type }));
  out.push(node);
}

function addMark(marks: NoteMark[], mark: NoteMark): NoteMark[] {
  if (marks.some((m) => m.type === mark.type || m.type === "code")) return marks;
  return [...marks, mark];
}

function parseInline(source: string, marks: NoteMark[] = [], depth = 0): NoteNode[] {
  if (depth > 12 || !source) {
    const out: NoteNode[] = [];
    appendText(out, source, marks);
    return out;
  }
  const out: NoteNode[] = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      appendText(out, buf, marks);
      buf = "";
    }
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\" && i + 1 < source.length && ESCAPABLE.includes(source[i + 1])) {
      buf += source[i + 1];
      i += 2;
      continue;
    }

    if (ch === "`") {
      let ticks = 0;
      while (i + ticks < source.length && source[i + ticks] === "`") ticks++;
      const end = findCodeSpanEnd(source, i + ticks, ticks);
      if (end >= 0) {
        let code = source.slice(i + ticks, end);
        if (code.length >= 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim() !== "") {
          code = code.slice(1, -1);
        }
        if (code) {
          flush();
          appendText(out, code, [{ type: "code" }]);
          i = end + ticks;
          continue;
        }
      }
      buf += source.slice(i, i + ticks);
      i += ticks;
      continue;
    }

    if (ch === "!" && source[i + 1] === "[") {
      const link = parseLink(source, i + 1);
      if (link) {
        buf += source.slice(i, link.end);
        i = link.end;
        continue;
      }
    }

    if (ch === "[" && !marks.some((m) => m.type === "link")) {
      const link = parseLink(source, i);
      if (link) {
        if (safeNoteLink(link.href)) {
          flush();
          const nextMarks = addMark(marks, { type: "link", attrs: { href: link.href } });
          if (link.label) out.push(...parseInline(link.label, nextMarks, depth + 1));
          else appendText(out, link.href, nextMarks);
        } else {
          buf += source.slice(i, link.end);
        }
        i = link.end;
        continue;
      }
    }

    if (ch === "~" && source[i + 1] === "~") {
      const end = findClosingDelim(source, i + 2, "~~", false);
      if (end > i + 2) {
        flush();
        out.push(...parseInline(source.slice(i + 2, end), addMark(marks, { type: "strike" }), depth + 1));
        i = end + 2;
        continue;
      }
    }

    if ((ch === "*" || ch === "_") && source[i + 1] === ch && source[i + 2] === ch) {
      const delim = source.slice(i, i + 3);
      const wordGuarded = ch === "_";
      if (!wordGuarded || !prevIsWord(source, i)) {
        const end = findClosingDelim(source, i + 3, delim, wordGuarded);
        if (end > i + 3) {
          flush();
          const next = addMark(addMark(marks, { type: "bold" }), { type: "italic" });
          out.push(...parseInline(source.slice(i + 3, end), next, depth + 1));
          i = end + 3;
          continue;
        }
      }
    }

    if ((ch === "*" || ch === "_") && source[i + 1] === ch) {
      const delim = source.slice(i, i + 2);
      const wordGuarded = ch === "_";
      if (!wordGuarded || !prevIsWord(source, i)) {
        const end = findClosingDelim(source, i + 2, delim, wordGuarded);
        if (end > i + 2) {
          flush();
          out.push(...parseInline(source.slice(i + 2, end), addMark(marks, { type: "bold" }), depth + 1));
          i = end + 2;
          continue;
        }
      }
    }

    if (ch === "*" || ch === "_") {
      const wordGuarded = ch === "_";
      if (!wordGuarded || !prevIsWord(source, i)) {
        const end = findClosingDelim(source, i + 1, ch, wordGuarded);
        if (end > i + 1) {
          flush();
          out.push(...parseInline(source.slice(i + 1, end), addMark(marks, { type: "italic" }), depth + 1));
          i = end + 1;
          continue;
        }
      }
    }

    buf += ch;
    i++;
  }
  flush();
  return out;
}

function prevIsWord(s: string, idx: number): boolean {
  if (idx <= 0) return false;
  return WORD_CHAR.test(s[idx - 1]);
}

function nextIsWord(s: string, idx: number): boolean {
  if (idx >= s.length) return false;
  return WORD_CHAR.test(s[idx]);
}

function findCodeSpanEnd(s: string, start: number, ticks: number): number {
  let i = start;
  while (i < s.length) {
    if (s[i] === "`") {
      let count = 0;
      while (i + count < s.length && s[i + count] === "`") count++;
      if (count === ticks) return i;
      i += count;
      continue;
    }
    i++;
  }
  return -1;
}

function findClosingDelim(s: string, start: number, delim: string, wordGuarded: boolean): number {
  if (start >= s.length || /\s/.test(s[start])) return -1;
  if (delim.length === 1 && s[start] === delim) return -1;
  let i = start;
  while (i <= s.length - delim.length) {
    if (s[i] === "\\" && i + 1 < s.length) {
      i += 2;
      continue;
    }
    if (s[i] === "`") {
      let ticks = 0;
      while (i + ticks < s.length && s[i + ticks] === "`") ticks++;
      const end = findCodeSpanEnd(s, i + ticks, ticks);
      i = end >= 0 ? end + ticks : i + ticks;
      continue;
    }
    if (s.startsWith(delim, i)) {
      if (i === start) {
        i += delim.length;
        continue;
      }
      if (/\s/.test(s[i - 1])) {
        i++;
        continue;
      }
      const after = i + delim.length;
      if (delim.length === 1 && s[after] === delim) {
        i += 2;
        continue;
      }
      if (wordGuarded && nextIsWord(s, after)) {
        i++;
        continue;
      }
      return i;
    }
    i++;
  }
  return -1;
}

function parseLink(s: string, start: number): { label: string; href: string; end: number } | null {
  if (s[start] !== "[") return null;
  let depth = 0;
  let closeBracket = -1;
  for (let i = start; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) {
      i++;
      continue;
    }
    if (s[i] === "[") depth++;
    else if (s[i] === "]") {
      depth--;
      if (depth === 0) {
        closeBracket = i;
        break;
      }
    }
  }
  if (closeBracket < 0 || s[closeBracket + 1] !== "(") return null;
  const label = s.slice(start + 1, closeBracket);
  let pDepth = 0;
  const urlStart = closeBracket + 2;
  let closeParen = -1;
  for (let i = urlStart; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) {
      i++;
      continue;
    }
    if (s[i] === "(") pDepth++;
    else if (s[i] === ")") {
      if (pDepth === 0) {
        closeParen = i;
        break;
      }
      pDepth--;
    }
  }
  if (closeParen < 0) return null;
  let href = s.slice(urlStart, closeParen).trim();
  if (href.length >= 2 && href.startsWith("<") && href.endsWith(">")) {
    href = href.slice(1, -1);
  }
  return href ? { label, href, end: closeParen + 1 } : null;
}
