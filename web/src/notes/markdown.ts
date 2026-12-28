import { Node, type Editor, type JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { isNoteImage, safeNoteLink } from "./document";
import { noteContent } from "./homeBreak";

// Plain clipboard text should keep the editor's normal paste behavior. In
// particular, HTML examples and bare URLs aren't a request to parse Markdown.
const blockSyntax = /^ {0,3}(?:#{1,6}[ \t]+|(?:[-+*>]|\d{1,9}[.)])[ \t]+|`{3,}|~{3,}|(?:-{3,}|\*{3,}|_{3,})[ \t]*$|\$\$)/m;
const tableSeparator = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*\|[: |\t-]*$/m;
const inlineSyntax = /`[^`\r\n]+`|\[[^[\]\r\n]*\]\([^\r\n)]+\)|<u>[^<\r\n]+<\/u>|\$[^$\s][^$\r\n]*(?<!\s)\$(?!\d)/i;
const pairedMarks = /(?<!\\)(\*\*|__|~~|==)(?=\S)[^\r\n]+?(?<!\s)\1/;
const emphasis = /(?:^|[^\w\\])([*_])(?=\S)[^*_\r\n]+?(?<!\s)\1(?!\w)/;

export function looksLikeMarkdown(source: string): boolean {
  return blockSyntax.test(source) || tableSeparator.test(source) || inlineSyntax.test(source)
    || pairedMarks.test(source) || emphasis.test(source);
}

// Import before the heading extension can demote unsupported levels to prose.
const heading = Node.create({
  name: "heading",
  parseMarkdown(token, h) {
    return h.createNode("heading", { level: (token.depth ?? 1) <= 2 ? 2 : 3 }, h.parseInline(token.tokens ?? []));
  },
  renderMarkdown(node, h) {
    return `${"#".repeat(node.attrs!.level)} ${h.renderChildren(node.content ?? [])}`;
  },
});

const codeBlock = Node.create({
  name: "codeBlock",
  code: true,
  markdownTokenName: "code",
  parseMarkdown(token, h) {
    // Marked already recognizes indented fences. Only the first word in
    // the info string can be a language identifier in a note.
    const language = token.lang?.match(/^[\w+#.-]{1,64}(?=\s|$)/)?.[0] ?? null;
    return h.createNode("codeBlock", { language }, token.text ? [h.createTextNode(token.text)] : []);
  },
  renderMarkdown(node, h) {
    const code = h.renderChildren(node.content ?? []);
    let ticks = 3;
    for (const match of code.matchAll(/^ {0,3}(`{3,})/gm)) ticks = Math.max(ticks, match[1].length + 1);
    const fence = "`".repeat(ticks);
    return `${fence}${node.attrs?.language ?? ""}\n${code}\n${fence}`;
  },
});

const image = Node.create({
  name: "image",
  parseMarkdown(token, h) {
    return h.createNode("image", { src: token.href, alt: token.text, title: token.title, width: 100 });
  },
  renderMarkdown(node) {
    const { src, alt, title, width } = node.attrs!;
    const label = String(alt ?? "").replace(/[\\[\]]/g, "\\$&");
    const caption = title ? ` "${title.replace(/[\\"]/g, "\\$&")}"` : "";
    const size = width && width !== 100 ? `{width=${width}%}` : "";
    return `![${label}](${src}${caption})${size}`;
  },
});

const overrides = new Map([heading, codeBlock, image].map((node) => [node.name, node]));
const managers = new WeakMap<Editor, MarkdownManager>();

function managerFor(editor: Editor): MarkdownManager {
  const cached = managers.get(editor);
  if (cached) return cached;
  const manager = new NoteMarkdown({
    // Use the editor's resolved nodes and marks, without registering their
    // containing kits twice or modifying the live editor's extensions.
    extensions: editor.extensionManager.extensions
      .filter((extension) => extension.type !== "extension")
      .map((extension) => overrides.get(extension.name) ?? extension),
    markedOptions: { gfm: true, breaks: true },
  });

  // Stop HTML before Tiptap can pass it to DOMParser. Keep whole tags as text
  // so URLs in attributes aren't autolinked. Tiptap's exact <u>...</u> syntax
  // is handled by its own inline tokenizer, without touching the DOM.
  class NoteTokenizer extends manager.instance.Tokenizer {
    override html() { return undefined; }
    override tag() { return undefined; }

    override inlineText(source: string) {
      const tag = this.rules.inline.tag.exec(source)?.[0];
      return tag ? { type: "text" as const, raw: tag, text: tag } : super.inlineText(source);
    }
  }
  manager.instance.setOptions({ tokenizer: new NoteTokenizer() });
  managers.set(editor, manager);
  return manager;
}

class NoteMarkdown extends MarkdownManager {
  override renderNodeToMarkdown(node: JSONContent, parent?: JSONContent, index?: number, level?: number) {
    const text = super.renderNodeToMarkdown(node, parent, index, level);
    if (node.type !== "paragraph") return text;
    // A literal first line must never be mistaken for the file's title.
    const escaped = text
      .replace(/^( {0,3})([#+-])(?=[ \t#-]|$)/gm, "$1\\$2")
      .replace(/^( {0,3}\d{1,9})([.)])(?=[ \t]|$)/gm, "$1\\$2");
    if (node.content?.some((child) => child.type === "inlineMath" || child.marks?.length)) return escaped;
    return escaped.replace(/\$|==/g, "\\$&");
  }
}

function imageDescription({ src, alt, title }: NonNullable<JSONContent["attrs"]>): JSONContent {
  if (!safeNoteLink(src)) return { type: "text", text: alt || title || "图片" };
  return { type: "text", text: alt || title || src, marks: [{ type: "link", attrs: { href: src, title } }] };
}

function normalizeMarks(node: JSONContent) {
  const marks = node.marks;
  if (!marks) return;
  // Inline code excludes other marks in the editor schema.
  const code = marks.find((mark) => mark.type === "code");
  node.marks = code ? [code] : marks.filter((mark, index) =>
    (mark.type !== "link" || safeNoteLink(mark.attrs?.href)) && marks.findIndex((m) => m.type === mark.type) === index,
  );
}

// Markdown images can occur anywhere inside a line. The note schema stores
// illustrations as blocks, so lift them out without dropping adjacent text.
function normalizeTextBlock(node: JSONContent, inline: JSONContent[]): JSONContent | JSONContent[] {
  const blocks: JSONContent[] = [];
  let start = 0;
  for (let i = 0; i < inline.length; i++) {
    const child = inline[i];
    if (child.type !== "image") {
      normalizeMarks(child);
      continue;
    }
    if (!isNoteImage(child.attrs!.src)) {
      inline[i] = imageDescription(child.attrs!);
      continue;
    }
    const end = inline[i - 1]?.type === "hardBreak" ? i - 1 : i;
    if (end > start) blocks.push({ ...node, content: inline.slice(start, end) });
    const next = inline[i + 1];
    const size = next?.text?.match(/^\{width=(\d{1,3})%\}/);
    const width = Number(size?.[1]);
    if (size && width >= 25 && width <= 100) {
      child.attrs!.width = width;
      next.text = next.text!.slice(size[0].length);
      if (!next.text) i++;
    }
    blocks.push(child);
    if (inline[i + 1]?.type === "hardBreak") i++;
    start = i + 1;
  }
  if (!blocks.length) return node;
  if (start < inline.length) blocks.push({ ...node, content: inline.slice(start) });
  return blocks;
}

function normalizeBlock(node: JSONContent): JSONContent | JSONContent[] {
  if (node.type === "image" && !isNoteImage(node.attrs!.src)) {
    return { type: "paragraph", content: [imageDescription(node.attrs!)] };
  }
  if (!node.content || node.type === "codeBlock") return node;
  if (node.type === "paragraph" || node.type === "heading") return normalizeTextBlock(node, node.content);
  node.content = node.content.flatMap(normalizeBlock);
  if ((node.type === "listItem" || node.type === "taskItem") && node.content[0]?.type !== "paragraph") {
    node.content.unshift({ type: "paragraph" });
  }
  if (node.type === "orderedList" && node.attrs?.type) delete node.attrs.type;
  return node;
}

export function parseMarkdown(editor: Editor, source: string): JSONContent {
  const doc = managerFor(editor).parse(source.replace(/^\uFEFF/, ""));
  normalizeBlock(doc);
  if (!doc.content?.length) doc.content = [{ type: "paragraph" }];
  return doc;
}

export function toMarkdown(editor: Editor): string {
  return managerFor(editor).serialize(noteContent(editor.state.doc).document);
}
