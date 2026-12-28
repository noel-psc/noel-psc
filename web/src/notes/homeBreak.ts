import { Node, type Command, type JSONContent } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as EditorNode } from "@tiptap/pm/model";
import type { NoteDocument, NoteDraft } from "../lib/api";
import { literalDocument } from "./document";

// Outside the block group so only the document can contain the marker.
export const HomeBreak = Node.create({
  name: "homeBreak",
  atom: true,
  renderHTML() {
    return ["div", { class: "note-home-break", role: "separator", "aria-label": "首页分界" }];
  },
});

export function editorDocument(draft: NoteDraft | null): JSONContent {
  if (!draft?.document) return literalDocument(draft?.body ?? "");
  if (!draft.excerptAfter) return draft.document;
  const content: JSONContent[] = draft.document.content.slice();
  content.splice(draft.excerptAfter, 0, { type: HomeBreak.name });
  return { type: "doc", content };
}

export function noteContent(doc: EditorNode) {
  const document: JSONContent = doc.toJSON();
  const index = document.content!.findIndex(node => node.type === HomeBreak.name);
  if (index !== -1) document.content!.splice(index, 1);
  return { document: document as NoteDocument, excerptAfter: Math.max(index, 0) };
}

export function homeBreakPosition(doc: EditorNode) {
  let position = 0;
  for (const node of doc.children) {
    if (node.type.name === HomeBreak.name) return position;
    position += node.nodeSize;
  }
  return null;
}

export function changeHomeBreak(remove: boolean): Command {
  return ({ tr, editor }) => {
    const previous = homeBreakPosition(tr.doc);
    const { $to } = tr.selection;
    // An empty line, including a just-consumed slash command, is ready for the next paragraph.
    const emptyLine = $to.depth === 1 && $to.index(0) > 0 && $to.parent.type.name === "paragraph" && !$to.parent.content.size;
    const target = emptyLine ? $to.before(1) : $to.after(1) || tr.doc.child(0).nodeSize;
    if (!remove && previous !== null && (target === previous || target === previous + 1)) return true;

    closeHistory(tr);
    if (previous !== null) tr.delete(previous, previous + 1);
    if (!remove) {
      const position = previous !== null && previous < target ? target - 1 : target;
      tr.insert(position, editor.schema.nodes[HomeBreak.name].create());
    }
    return true;
  };
}
