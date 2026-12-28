import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import type { Editor, JSONContent } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { Modal } from "../components/Modal";
import { ApiError, notesApi } from "../lib/api";
import { homeBreakPosition } from "./homeBreak";
import { looksLikeMarkdown, parseMarkdown, toMarkdown } from "./markdown";

const formats = ["image/png", "image/jpeg", "image/gif", "image/webp"];

interface Import {
  name: string;
  title?: string;
  document: JSONContent;
}

export function useNoteFiles(editor: Editor, title: string, setTitle: (text: string) => void, checkAccess: (cause: unknown) => boolean) {
  const images = useRef<HTMLInputElement>(null);
  const markdown = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Import | null>(null);
  const [progress, setProgress] = useState("");
  const [issue, setIssue] = useState("");

  // Keep the insertion point attached to the same text while the author keeps writing.
  async function upload(files: FileList, position: number) {
    const list = Array.from(files);
    if (!list.length || progress) return;
    if (list.some((file) => !formats.includes(file.type) || file.size > 8 * 1024 * 1024)) {
      setIssue("请选择 PNG、JPEG、GIF 或 WebP 图片，每张不超过 8 MiB。");
      return;
    }
    function mapPosition({ transaction }: { transaction: Transaction }) {
      position = transaction.mapping.map(position, -1);
    }
    setIssue("");
    editor.on("transaction", mapPosition);
    try {
      const blocks: JSONContent[] = [];
      for (const file of list) {
        setProgress(list.length > 1 ? `正在上传图片 ${blocks.length + 1}/${list.length}…` : "正在上传图片…");
        const { src } = await notesApi.uploadImage(file);
        if (editor.isDestroyed) return;
        blocks.push({ type: "image", attrs: { src } });
      }
      const atCursor = editor.state.selection.empty && editor.state.selection.from === position;
      if (!editor.commands.insertContentAt(position, blocks, { updateSelection: atCursor })) {
        setIssue("此处无法插入图片，请在正文空行重试。");
      }
    } catch (cause) {
      if (!editor.isDestroyed && !checkAccess(cause)) {
        setIssue(cause instanceof ApiError ? cause.message : "图片上传失败，请检查网络后重新选择。");
      }
    } finally {
      editor.off("transaction", mapPosition);
      setProgress("");
    }
  }

  function paste(event: ClipboardEvent) {
    if (!(event.target instanceof Element) || !event.target.closest(".ProseMirror") || event.target.closest("dialog")) return;
    const data = event.clipboardData;
    if (data.files.length) {
      event.preventDefault();
      void upload(data.files, editor.state.selection.from);
      return;
    }
    if (editor.isActive("codeBlock") || data.getData("text/html").includes("data-pm-slice")) return;
    const md = data.getData("text/markdown");
    const source = md || data.getData("text/plain");
    if (!md && !looksLikeMarkdown(source)) return;
    event.preventDefault();
    try {
      const parsed = parseMarkdown(editor, source);
      if (!parsed.content?.length) throw new Error("empty");
      const first = parsed.content[0];
      // A single inline paste should not break the paragraph at the cursor.
      const nodes = parsed.content.length === 1 && first.type === "paragraph" ? first.content : parsed.content;
      if (!nodes?.length || !editor.commands.insertContent(nodes)) throw new Error("paste");
      setIssue("");
    } catch {
      editor.view.dispatch(editor.state.tr.insertText(source));
      setIssue("无法识别 Markdown，已按原文粘贴。");
    }
  }

  function drop(event: DragEvent) {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    const location = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
    void upload(event.dataTransfer.files, location?.pos ?? editor.state.selection.from);
  }

  async function readFile(file: File) {
    if (file.size > 1024 * 1024) {
      setIssue("Markdown 文件不能超过 1 MiB。");
      return;
    }
    setIssue("");
    setProgress("正在读取 Markdown…");
    try {
      const source = (await file.text()).replace(/\r\n?/g, "\n");
      if (editor.isDestroyed) return;
      const heading = /^# [ \t]*(.+?)[ \t]*(?:\n+|$)/.exec(source);
      const body = source.slice(heading?.[0].length ?? 0);
      if (!source.trim()) {
        setIssue("Markdown 文件为空。");
        return;
      }
      const doc = body.trim() ? parseMarkdown(editor, body) : { type: "doc", content: [{ type: "paragraph" }] };
      editor.schema.nodeFromJSON(doc).check();
      setPending({ name: file.name, title: heading?.[1], document: doc });
    } catch {
      setIssue("无法读取 Markdown，请检查文件内容后重试。");
    } finally {
      setProgress("");
    }
  }

  function exportFile() {
    const heading = title.trim();
    const content = (heading ? `# ${heading}\n\n` : "") + toMarkdown(editor);
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
    anchor.download = `${(heading || "小记").replace(/[\\/:*?"<>|]/g, "-")}.md`;
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  }

  return {
    progress, pending: !!pending,
    tools: {
      onImage: () => { if (!progress) images.current?.click(); },
      onImport: () => { if (!progress) markdown.current?.click(); },
      onExport: exportFile,
    },
    events: { onPasteCapture: paste, onDropCapture: drop },
    controls: <>
      <input ref={images} type="file" hidden multiple accept={formats.join(",")} aria-label="选择图片" onChange={(e) => {
        const el = e.currentTarget;
        if (el.files) void upload(el.files, editor.state.selection.from);
        el.value = "";
      }} />
      <input ref={markdown} type="file" hidden accept=".md,.markdown,text/markdown" aria-label="选择 Markdown 文件" onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (file) void readFile(file);
      }} />
      {issue && <div className="workspace-error" role="alert">{issue}
        <button className="site-control px-3" onClick={() => setIssue("")}>关闭</button>
      </div>}
      {pending && <Modal title="导入 Markdown？" onClose={() => setPending(null)}>
        <p>用「{pending.name}」替换当前{pending.title ? "标题和" : ""}正文{homeBreakPosition(editor.state.doc) !== null && "，并移除首页分界"}。导入后会自动保存为私人草稿，公开稿不变。</p>
        <div className="flex justify-end gap-3 mt-5">
          <button type="button" className="site-control px-4" onClick={() => setPending(null)}>取消</button>
          <button type="button" className="workspace-primary" onClick={() => {
            if (editor.commands.setContent(pending.document, { errorOnInvalidContent: true }) && pending.title) setTitle(pending.title);
            setPending(null);
          }}>确认导入</button>
        </div>
      </Modal>}
    </>,
  };
}
