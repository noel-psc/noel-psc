import { useCallback, useState, type KeyboardEvent } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router";
import { Modal } from "../components/Modal";
import { useToast } from "../components/ToastContext";
import { notesApi, type NoteDocument, type NoteDraft, type NoteFont } from "../lib/api";
import { NoteArticle, NoteFontStyle } from "./NoteArticle";
import { NoteData, NOTE_STATES } from "./NoteData";
import { EditorTools } from "./EditorTools";
import { CommentSwitch } from "../messages/CommentSwitch";
import { literalDocument } from "./document";
import { makeExtensions } from "./extensions";
import { useNoteDraft, type Confirmation } from "./useNoteDraft";
import { useNoteFiles } from "./useNoteFiles";
import "./editor.css";

const CONFIRMATIONS = {
  publish: { title: "发布小记？", action: "确认发布", detail: "发布后，任何人都可以在首页和小记链接中阅读正文、查看插图。" },
  update: { title: "更新公开稿？", action: "确认更新", detail: "当前草稿将替换公开稿，任何人都可以阅读。原链接和发布日期不变。" },
  withdraw: { title: "撤回小记？", action: "确认撤回", detail: "小记将从首页移除，原链接也将无法访问。草稿会保留。" },
  remove: { title: "删除草稿？", action: "确认删除", detail: "这篇小记、未保存的修改及该文的留言和回复都会永久删除，无法恢复。" },
  reload: { title: "重新读取？", action: "确认重新读取", detail: "将用最近保存的草稿替换当前内容，未保存的修改会丢失。" },
} satisfies Record<Confirmation, { title: string; action: string; detail: string }>;

const FONTS = [
  ["default", "默认", "站点默认排版"],
  ["wenkai", "文楷", "霞鹜文楷屏幕阅读版"],
  ["huiwen", "汇文明朝", "汇文明朝体"],
  ["marker", "漫黑", "霞鹜漫黑"],
] as const satisfies readonly [NoteFont, string, string][];

interface EditorProps {
  initial: NoteDraft | null;
  checkAccess: (cause: unknown) => boolean;
}

function Editor({ initial, checkAccess }: EditorProps) {
  const { notify } = useToast();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [author, setAuthor] = useState(initial?.author ?? "");
  const [font, setFont] = useState<NoteFont>(initial?.font ?? "default");
  const showAuthor = Boolean(initial?.author || author);
  const [composing, setComposing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [previewDate, setPreviewDate] = useState<string | null>(null);
  const preview = previewDate !== null;
  const [options] = useState(() => ({
    extensions: makeExtensions(),
    content: initial?.document ?? literalDocument(initial?.body ?? ""),
  }));
  const editor = useEditor({
    ...options,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: "note-text", role: "textbox", "aria-label": "正文", "aria-multiline": "true",
        spellcheck: "false", autocorrect: "off",
      },
      handleClickOn(view, _position, node, nodePosition) {
        if (node.type.name !== "inlineMath" && node.type.name !== "blockMath") return false;
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePosition)));
        view.focus();
        return true;
      },
    },
  });
  const files = useNoteFiles(editor, title, setTitle, checkAccess);
  const {
    draft, doc, dirty, state, empty, hasBody, validation, busy, canSave, error, conflict,
    confirmation, showDialog, save, confirm, blocker,
  } = useNoteDraft(editor, {
    initial,
    checkAccess,
    title,
    author,
    font,
    uploading: !!files.progress,
    paused: files.pending || composing || searching,
  });
  const dialog = confirmation && CONFIRMATIONS[confirmation];
  const pending = busy || !!files.progress;
  const charCount = doc.textContent.replace(/\s+/g, "").length;
  const readMinutes = charCount >= 180 ? Math.max(1, Math.round(charCount / 350)) : 0;

  async function onConfirm() {
    const kind = confirmation;
    await confirm();
    if (kind === "publish") notify("小记已发布");
    else if (kind === "update") notify("公开稿已更新");
    else if (kind === "withdraw") notify("小记已撤回");
    else if (kind === "remove") notify("草稿已删除");
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && (event.target as HTMLElement).matches(".note-title")) {
      event.preventDefault();
      editor.commands.focus("start");
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!event.repeat && !conflict) save();
    }
  }

  return (
    <div className="note-reading note-writing" onKeyDown={onKeyDown}>
      <title>{title.trim() ? `${title.trim()} · 编辑小记` : "编辑小记 · Noel"}</title>
      <div className="note-heading">
        <Link className="note-link text-sm" to="/workspace"><ArrowLeft size={16} aria-hidden />返回小记</Link>
        <div className="note-state" role="status">
          {conflict ? "版本冲突" : <>
            <span>{NOTE_STATES[state]}</span>
            {files.progress || (busy && !dialog ? "保存中…" : dirty ? "未保存" : draft && state !== "published" ? "已保存" : "")}
          </>}
        </div>
        {!conflict && charCount > 0 && (
          <span className="font-mono text-xs text-[var(--ink-muted)] tabular-nums">
            {charCount} 字{readMinutes > 0 ? ` · 约 ${readMinutes} 分钟` : ""}
          </span>
        )}
        <div className="note-actions">
          <button type="button" className="site-control px-3" disabled={pending || (empty && !preview)}
            onClick={() => setPreviewDate(preview ? null : new Date().toISOString())}>
            {preview ? "继续编辑" : "预览"}
          </button>
          <button type="button" className="site-control px-3" disabled={!canSave} onClick={save}>
            {conflict ? "另存为新草稿" : "保存草稿"}
          </button>
          {!conflict && state !== "published" && (
            <button
              type="button"
              className="workspace-primary"
              title={dirty ? "等待自动保存完成后可发布" : undefined}
              disabled={pending || !draft || dirty || !hasBody}
              onClick={() => showDialog(state === "revised" ? "update" : "publish")}
            >{state === "revised" ? "更新公开稿" : "发布"}</button>
          )}
        </div>
      </div>
      <div className="note-fonts" role="radiogroup" aria-label="整篇字体">
        <span aria-hidden>字体</span>
        {FONTS.map(([value, label, name]) => (
          <label key={value} title={name}>
            <input type="radio" name="note-font" value={value} checked={font === value} onChange={() => setFont(value)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <div className="note-page">
        {conflict && (
          <div role="alert" className="mb-4 text-sm">
            <p>{conflict === "changed" ? "这篇小记已在别处修改。" : "这篇小记已在别处删除。"}当前内容已保留，可以继续编辑或另存为新草稿。</p>
            {conflict === "changed" && (
              <button type="button" className="note-link" disabled={pending} onClick={() => showDialog("reload")}>重新读取</button>
            )}
          </div>
        )}
        {!dialog && (validation || error) && <p className="workspace-error mb-4" role="alert">{validation || error}</p>}
        {!dirty && draft && !hasBody && !conflict && <p className="mb-4 text-sm text-[var(--ink-muted)]">写下正文后才能发布。</p>}
        {preview && <NoteArticle title={title.trim()} author={author.trim() || undefined} font={font} body="" document={doc.toJSON() as NoteDocument}
          publishedAt={draft?.publishedAt ?? previewDate} />}
        <div hidden={preview} className="note-fields" data-font={font} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}>
          {!preview && <NoteFontStyle font={font} />}
          <h1 className="sr-only">{draft ? "编辑小记" : "写小记"}</h1>
          <input type="text" className="note-title" aria-label="标题" placeholder="标题（选填）" autoComplete="off" spellCheck={false}
            enterKeyHint="next" value={title} onChange={(event) => setTitle(event.target.value)} />
          {showAuthor && (
            <label className="note-author-field">
              <span>投稿署名</span>
              <input type="text" aria-label="投稿署名" placeholder="留空表示站长本人小记" autoComplete="off" spellCheck={false}
                value={author} onChange={(event) => setAuthor(event.target.value)} />
            </label>
          )}
          {!preview && <EditorTools editor={editor} onCommandMenuChange={setSearching} {...files.tools} />}
          {files.controls}
          <div className="note-canvas" {...files.events}>
            <EditorContent editor={editor} />
          </div>
        </div>
        {draft && !conflict && <CommentSwitch key={draft.code} code={draft.code} checkAccess={checkAccess} />}
        {draft && !conflict && (
          <div className="note-secondary">
            <button type="button" className="site-control note-remove" disabled={pending}
              onClick={() => showDialog(state === "draft" ? "remove" : "withdraw")}
            >{state === "draft" ? "删除草稿" : "撤回"}</button>
            {state !== "draft" && <Link to={`/notes/${draft.code}`} className="note-link text-sm">查看公开稿</Link>}
          </div>
        )}
      </div>
      {blocker.state === "blocked" ? (
        <Modal title="离开编辑页？" onClose={blocker.reset}>
          <p>离开后，当前未保存的内容会丢失。</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="site-control px-4" onClick={blocker.reset}>继续编辑</button>
            <button type="button" className="workspace-primary" onClick={blocker.proceed}>放弃并离开</button>
          </div>
        </Modal>
      ) : dialog && (
        <Modal title={dialog.title} busy={busy} onClose={() => showDialog(null)}>
          <p>{dialog.detail}</p>
          {error && <p role="alert" className="workspace-error mt-2">{error}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="site-btn-secondary" disabled={busy} onClick={() => showDialog(null)}>取消</button>
            <button
              type="button"
              className={confirmation === "remove" || confirmation === "withdraw" ? "site-btn-danger" : "workspace-primary"}
              disabled={busy}
              onClick={() => void onConfirm()}
            >{dialog.action}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function NoteEditor() {
  const { code } = useParams();
  // The first autosave replaces /new in place. Other visits get a fresh route key.
  const [entry] = useState(code);
  const read = useCallback(() => entry && entry !== "new" ? notesApi.draft(entry) : Promise.resolve(null), [entry]);
  return <NoteData read={read}>{(draft, checkAccess) => <Editor initial={draft} checkAccess={checkAccess} />}</NoteData>;
}
