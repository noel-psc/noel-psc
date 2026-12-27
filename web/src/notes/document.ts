import type { NoteDocument, NoteNode } from "../lib/api";

export function isNoteImage(src: string): boolean {
  return /^\/api\/v1\/note-images\/[a-z0-9]{24}$/.test(src);
}

export function safeNoteLink(href: string): boolean {
  if (!/^(?:https?:\/\/|mailto:.)/i.test(href) || /[\p{Cc}\s\\]/u.test(href)) return false;
  return URL.canParse(href);
}

// A legacy draft is literal prose, including Markdown punctuation and HTML examples.
// Two line breaks separate paragraphs; a single one stays inside the paragraph.
export function literalDocument(body: string): NoteDocument {
  const content: NoteNode[] = body.replace(/\r\n?/g, "\n").split("\n\n").map((paragraph) => {
    const inline: NoteNode[] = [];
    for (const [index, text] of paragraph.split("\n").entries()) {
      if (index) inline.push({ type: "hardBreak" });
      if (text) inline.push({ type: "text", text });
    }
    return inline.length ? { type: "paragraph", content: inline } : { type: "paragraph" };
  });
  return { type: "doc", content };
}
