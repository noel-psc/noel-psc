import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronRight } from "lucide-react";
import { Link, useBlocker, useNavigate, useOutletContext, useParams } from "react-router";
import { Modal } from "../components/Modal";
import { ApiError, notesApi, type NoteDraft } from "../lib/api";
import { NoteArticle } from "./NoteArticle";
import { NoteData, NOTE_STATES } from "./NoteData";
import "./editor.css";

const LIST = "/workspace/notes";
const CONFIRMATIONS = {
  publish: { title: "发布小记？", action: "确认发布", detail: "发布后，任何人都可以在首页和小记链接中阅读这篇文字。" },
  update: { title: "更新公开稿？", action: "确认更新", detail: "当前草稿将替换公开稿，任何人都可以阅读。原链接和发布日期不变。" },
  withdraw: { title: "撤回小记？", action: "确认撤回", detail: "小记将从首页移除，原链接也将无法访问。草稿会保留。" },
  remove: { title: "删除草稿？", action: "确认删除", detail: "这篇小记和未保存的修改都将永久删除，无法恢复。" },
  reload: { title: "重新读取？", action: "确认重新读取", detail: "将用最近保存的草稿替换当前内容，未保存的修改会丢失。" },
};
type Confirmation = keyof typeof CONFIRMATIONS;

function useDraftNavigation(unsaved: boolean) {
  const { setDirty } = useOutletContext<{ setDirty: (dirty: boolean) => void }>();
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
    // A pending save may have completed while the user was going back.
    if (!unsaved && blocker.state === "blocked") blocker.proceed();
  }, [blocker, unsaved]);

  function replace(path: string) {
    destination.current = path;
    void navigate(path, { replace: true });
  }
  return { blocker, replace };
}

// HTML maxlength counts UTF-16 code units. The API counts Unicode code points.
function tooLong(text: string, limit: number) {
  if (text.length <= limit) return false;
  if (text.length > limit * 2) return true;
  let length = 0;
  for (const _ of text) if (++length > limit) return true;
  return false;
}

interface EditorProps {
  initial: NoteDraft | null;
  checkAccess: (cause: unknown) => boolean;
}

function Editor({ initial, checkAccess }: EditorProps) {
  const [draft, setDraft] = useState(initial);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [previewDate, setPreviewDate] = useState<string | null>(null);
  const preview = previewDate !== null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<"changed" | "deleted" | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const dirty = title !== (draft?.title ?? "") || body !== (draft?.body ?? "");
  const { blocker, replace } = useDraftNavigation(dirty || !!conflict);
  const state = dirty && draft?.state === "published" ? "revised" : draft?.state ?? "draft";
  const hasBody = /\S/.test(body);
  const empty = !hasBody && !/\S/.test(title);
  const validation = tooLong(title, 120) ? "标题最多 120 字。"
    : tooLong(body, 50000) ? "正文最多 50,000 字。"
    : dirty && empty ? "标题和正文至少填写一项。" : "";
  const canSave = !busy && !empty && !validation && (dirty || !!conflict);

  async function perform(request: () => Promise<NoteDraft | void>) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await request();
      if (!active.current) return;
      if (!result || result.code !== draft?.code) {
        replace(result ? `${LIST}/${result.code}` : LIST);
        return;
      }
      setDraft(result);
      // Withdrawal is independent of any edits still in the text fields.
      if (confirmation !== "withdraw") {
        setTitle(result.title);
        setBody(result.body);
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
        setError("请检查标题和正文后重试。");
      } else {
        setError(confirmation ? "操作失败，请检查网络后重试。" : "保存失败，请检查网络后重试。");
      }
    }
    setBusy(false);
  }

  function save() {
    if (!canSave) return;
    void perform(() => draft && !conflict
      ? notesApi.save(draft.code, { title, body, revision: draft.revision })
      : notesApi.create({ title, body }));
  }

  function confirm() {
    if (!draft) return;
    const { code, revision } = draft;
    switch (confirmation) {
      case "publish":
      case "update": return perform(() => notesApi.publish(code, revision));
      case "withdraw": return perform(() => notesApi.withdraw(code, revision));
      case "remove": return perform(() => notesApi.remove(code, revision));
      case "reload": return perform(() => notesApi.draft(code));
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    // Safari may clear isComposing before the keystroke that accepts an IME candidate.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      textarea.current?.focus();
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!event.repeat && !conflict) save();
    }
  }

  function showDialog(next: Confirmation | null) {
    setError("");
    setConfirmation(next);
  }

  const dialog = confirmation && CONFIRMATIONS[confirmation];
  return (
    <>
      <div className="note-state" role="status">
        {conflict ? "版本冲突" : <span>{NOTE_STATES[state]}</span>}
        {dirty ? <span>未保存</span> : draft && !conflict && state !== "published" && <span>已保存</span>}
      </div>
      <div className="note-actions">
        <button type="button" className="site-control px-3" disabled={busy || (empty && !preview)}
          onClick={() => setPreviewDate(preview ? null : new Date().toISOString())}>
          {preview ? "继续编辑" : "预览"}
        </button>
        <button type="button" className="workspace-primary" disabled={!canSave} onClick={save}>
          {busy && !dialog ? "保存中…" : conflict ? "另存为新草稿" : "保存草稿"}
        </button>
        {!conflict && state !== "published" && (
          <button
            type="button" className="site-control px-3 text-[var(--primary)]"
            disabled={busy || !draft || dirty || !hasBody}
            onClick={() => showDialog(state === "revised" ? "update" : "publish")}
          >{state === "revised" ? "更新公开稿" : "发布"}</button>
        )}
      </div>
      <div className="note-page">
        {conflict && (
          <div role="alert" className="mb-4 text-sm">
            <p>{conflict === "changed" ? "这篇小记已在别处修改。" : "这篇小记已在别处删除。"}当前内容已保留，可以继续编辑或另存为新草稿。</p>
            {conflict === "changed" && (
              <button type="button" className="note-link" disabled={busy} onClick={() => showDialog("reload")}>重新读取</button>
            )}
          </div>
        )}
        {!dialog && (validation || error) && <p className="workspace-error mb-4" role="alert">{validation || error}</p>}
        {!dirty && draft && !hasBody && !conflict && <p className="mb-4 text-sm text-[var(--ink-muted)]">写下正文后才能发布。</p>}
        {preview && <NoteArticle title={title.trim()} body={body} publishedAt={draft?.publishedAt ?? previewDate} />}
        <div hidden={preview} className="note-fields" onKeyDown={onKeyDown}>
          <h1 className="sr-only">{draft ? "编辑小记" : "写小记"}</h1>
          <input
            type="text" aria-label="标题" placeholder="标题（选填）" autoComplete="off" spellCheck={false}
            enterKeyHint="next" readOnly={busy} value={title}
            onChange={(event) => { setTitle(event.target.value); setError(""); }}
          />
          <textarea
            ref={textarea} aria-label="正文" placeholder="正文" autoComplete="off" spellCheck={false}
            className="note-text" readOnly={busy} value={body}
            onChange={(event) => { setBody(event.target.value); setError(""); }}
          />
        </div>
        {draft && !conflict && (
          <div className="mt-6 flex items-center justify-between">
            <button
              type="button" className="site-control note-remove" disabled={busy}
              onClick={() => showDialog(state === "draft" ? "remove" : "withdraw")}
            >{state === "draft" ? "删除草稿" : "撤回"}</button>
            {state !== "draft" && <Link to={`/notes/${draft.code}`} className="note-link text-sm">查看公开稿</Link>}
          </div>
        )}
      </div>
      {blocker.state === "blocked" && !busy && (dirty || conflict) ? (
        <Modal title="离开编辑页？" onClose={blocker.reset}>
          <p>离开后，当前未保存的内容会丢失。</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="site-control px-4" onClick={blocker.reset}>继续编辑</button>
            <button type="button" className="workspace-primary" onClick={blocker.proceed}>放弃并离开</button>
          </div>
        </Modal>
      ) : dialog && (
        <Modal title={dialog.title} busy={busy} onClose={() => showDialog(null)}>
          <p>{dialog.detail}{confirmation === "withdraw" && dirty && "未保存的修改仍需手动保存。"}</p>
          {error && <p role="alert" className="workspace-error mt-2">{error}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="site-control px-4" disabled={busy} onClick={() => showDialog(null)}>取消</button>
            <button type="button" className="workspace-primary" disabled={busy} onClick={confirm}>{dialog.action}</button>
          </div>
        </Modal>
      )}
    </>
  );
}

export default function NoteEditor() {
  const { code } = useParams<{ code: string }>();
  const read = useCallback(() => code ? notesApi.draft(code) : Promise.resolve(null), [code]);
  return (
    <div className="note-reading note-writing">
      <Link className="note-link text-sm" to={LIST}>
        <ChevronRight className="size-4 rotate-180" aria-hidden="true" />我的小记
      </Link>
      <NoteData read={read}>{(draft, checkAccess) => <Editor initial={draft} checkAccess={checkAccess} />}</NoteData>
    </div>
  );
}
