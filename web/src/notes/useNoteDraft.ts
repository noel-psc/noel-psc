import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useBlocker, useLocation, useNavigate, useOutletContext } from "react-router";
import { useEditorState, type Editor } from "@tiptap/react";
import type { Node } from "@tiptap/pm/model";
import { useWorkspace } from "../access/WorkspaceSession";
import { ApiError, notesApi, type CreateNoteRequest, type NoteDraft, type NoteFont } from "../lib/api";
import { noteContent } from "./homeBreak";

function useDraftNavigation(unsaved: boolean) {
  const { setDirty, lockPending } = useOutletContext<{ setDirty: (dirty: boolean) => void; lockPending: boolean }>();
  const { state, key } = useLocation();
  const navigate = useNavigate();
  const destination = useRef<string | null>(null);
  const blocker = useBlocker(({ historyAction, nextLocation }) =>
    unsaved && !(historyAction === "REPLACE" && nextLocation.pathname === destination.current));

  useEffect(() => {
    if (!unsaved) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    setDirty(true);
    window.addEventListener("beforeunload", warn);
    return () => {
      setDirty(false);
      window.removeEventListener("beforeunload", warn);
    };
  }, [setDirty, unsaved]);

  useEffect(() => {
    if (!unsaved && blocker.state === "blocked") blocker.proceed();
  }, [blocker, unsaved]);

  function replace(path: string, keepEditor = false) {
    destination.current = path;
    // Giving the first save a permalink must not reset the caret or undo history.
    void navigate(path, { replace: true, state: keepEditor ? { draftKey: state?.draftKey ?? key } : null });
  }
  return { blocker, lockPending, replace };
}

// ProseMirror nodes are immutable. Keep the submitted tree, not the live editor,
// as the baseline when an in-flight save completes after the next keystroke.
interface Snapshot {
  draft: NoteDraft | null;
  doc: Node;
  title: string;
  author: string;
}

export type Confirmation = "publish" | "update" | "remove" | "withdraw" | "reload";

function validationIssue(title: string, author: string, doc: Node, empty: boolean) {
  if (title.length > 120 && Array.from(title).length > 120) return "标题最多 120 字。";
  if (author.length > 32 && Array.from(author).length > 32) return "署名最多 32 字。";
  if (doc.content.size > 50000 && Array.from(doc.textContent).length > 50000) return "正文最多 50,000 字。";
  if (empty) return "标题和正文至少填写一项。";
  return "";
}

function hasContent(node: Node): boolean {
  if (node.isText) return /\S/.test(node.text!);
  if (node.isLeaf) return node.type.name === "image" || node.type.name === "inlineMath" || node.type.name === "blockMath";
  for (let i = 0; i < node.childCount; i++) if (hasContent(node.child(i))) return true;
  return false;
}

interface DraftOptions {
  initial: NoteDraft | null;
  checkAccess: (cause: unknown) => boolean;
  title: string;
  author: string;
  font: NoteFont;
  uploading: boolean;
  paused: boolean;
}

export function useNoteDraft(editor: Editor, { initial, title, author, font, checkAccess, uploading, paused }: DraftOptions) {
  const doc = useEditorState({ editor, selector: ({ editor }) => editor.state.doc, equalityFn: Object.is });
  const [saved, setSaved] = useState<Snapshot>(() => ({ draft: initial, title, author, doc }));
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<"changed" | "deleted" | null>(null);
  const { concealed, status, error: sessionError } = useWorkspace();
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const { draft } = saved;
  const bodyChanged = !doc.eq(saved.doc);
  // A new blank page with just a typeface selected is not a draft yet.
  const dirty = title !== saved.title || author !== saved.author || bodyChanged || (draft !== null && font !== draft.font);
  const { blocker, lockPending, replace } = useDraftNavigation(dirty || busy || uploading || !!conflict);
  const hasBody = hasContent(doc);
  const empty = !hasBody && !title.trim();
  const validation = dirty || conflict ? validationIssue(title, author, doc, empty) : "";
  const canSave = !!(dirty || conflict) && !busy && !uploading && !validation && !empty;
  const state = dirty && draft?.state === "published" ? "revised" : draft?.state ?? "draft";
  const writable = status?.unlocked && !concealed && !sessionError && !lockPending;

  function draftInput(): CreateNoteRequest {
    // Reuse untouched rich text and keep legacy prose literal for both save and preview.
    const content = !draft || bodyChanged ? noteContent(doc)
      : draft.document ? { document: draft.document, excerptAfter: draft.excerptAfter } : { body: draft.body };
    return {
      title, font, ...content,
      ...(author !== saved.author || draft?.author ? { author: author.trim() } : {}),
    };
  }

  function showDialog(action: Confirmation | null) {
    setError("");
    setConfirmation(action);
  }

  async function run(action: Confirmation | "save") {
    if (busy || !writable || uploading) return;
    if (action === "reload" && draft) {
      replace(`/workspace/notes/${draft.code}`);
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (action === "save") {
        const input = draftInput();
        const result = draft && !conflict
          ? await notesApi.save(draft.code, { ...input, revision: draft.revision })
          : await notesApi.create(input);
        if (!active.current) return;
        setSaved({ draft: result, doc, title, author });
        if (result.code !== draft?.code) replace(`/workspace/notes/${result.code}`, true);
      } else if (draft) {
        const { code, revision } = draft;
        if (action === "remove") {
          await notesApi.remove(code, revision);
          if (active.current) replace("/workspace");
          return;
        }
        const result = await (action === "withdraw" ? notesApi.withdraw : notesApi.publish)(code, revision);
        if (!active.current) return;
        // Withdrawal can happen with unsaved changes. Only the saved revision changed.
        setSaved({ ...saved, draft: result });
      }
      setConflict(null);
      setConfirmation(null);
    } catch (cause) {
      if (!active.current || checkAccess(cause)) return;
      if (cause instanceof ApiError && (cause.status === 409 || cause.status === 404)) {
        setConfirmation(null);
        setConflict(cause.status === 409 ? "changed" : "deleted");
      } else if (cause instanceof ApiError && cause.status === 429) {
        setError("操作过于频繁，请稍后重试。");
      } else if (cause instanceof ApiError && cause.status === 400) {
        setError(cause.message);
      } else {
        setError(action === "save" ? "保存失败，请检查网络后重试。" : "操作失败，请检查网络后重试。");
      }
    } finally {
      if (active.current) setBusy(false);
    }
  }

  const autoSave = useEffectEvent(() => {
    if (!document.hidden && !editor.view.composing) void run("save");
  });
  const automatic = canSave && writable && !paused && !conflict && !error && !confirmation && blocker.state === "unblocked";
  useEffect(() => {
    if (!automatic) return;
    const timer = window.setTimeout(autoSave, 1600);
    return () => window.clearTimeout(timer);
  }, [automatic, title, author, font, doc]);

  return {
    draft, draftInput, doc, dirty, state, empty, hasBody, validation, busy, canSave, error, conflict,
    blocker, confirmation, showDialog,
    save: () => { if (canSave && !confirmation) void run("save"); },
    confirm: () => { if (confirmation) void run(confirmation); },
  };
}
