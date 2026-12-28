import { Node, nodeInputRule, type Extensions } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Highlight } from "@tiptap/extension-highlight";
import { Image } from "@tiptap/extension-image";
import { BlockMath, InlineMath } from "@tiptap/extension-mathematics";
import { TableKit } from "@tiptap/extension-table";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { isNoteImage, safeNoteLink } from "./document";
import { lowlight } from "./highlight";
import { HomeBreak } from "./homeBreak";
import { NoteImageView } from "./NoteImageView";
import "katex/dist/katex.min.css";

const EditorDocument = Node.create({
  name: "doc",
  topNode: true,
  content: "block+ (homeBreak block*)?",
  renderMarkdown: (node, h) => h.renderChildren(node.content ?? [], "\n\n"),
});

const Illustration = Image.extend({
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      width: {
        default: 100,
        parseHTML: (element) => {
          const value = Number(element.getAttribute("data-width"));
          return Number.isInteger(value) && value >= 25 && value <= 100 ? value : 100;
        },
        renderHTML: ({ width }) => ({ "data-width": width }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "img[src]", getAttrs: (element) => isNoteImage(element.getAttribute("src") ?? "") ? {} : false }];
  },
  addInputRules() {
    return [nodeInputRule({
      find: /!\[([^\]]*)\]\((\/api\/v1\/note-images\/[a-z0-9]{24})\)$/,
      type: this.type,
      getAttributes: ([, alt, src]) => ({ src, alt }),
    })];
  },
  addNodeView() { return ReactNodeViewRenderer(NoteImageView); },
});

export function makeExtensions(): Extensions {
  const katexOptions = { trust: false, throwOnError: false, maxSize: 20, maxExpand: 1000 };
  return [
    StarterKit.configure({
      document: false,
      trailingNode: { notAfter: [HomeBreak.name] },
      heading: { levels: [2, 3] },
      codeBlock: false,
      link: { openOnClick: false, defaultProtocol: "https", isAllowedUri: safeNoteLink },
    }),
    EditorDocument,
    HomeBreak,
    Highlight,
    TaskList,
    TaskItem.configure({ nested: true }),
    CodeBlockLowlight.configure({ lowlight }),
    TableKit,
    Illustration,
    InlineMath.configure({ katexOptions }),
    BlockMath.configure({ katexOptions: { ...katexOptions, displayMode: true } }),
  ];
}
