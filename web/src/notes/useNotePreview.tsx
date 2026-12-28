import { useLayoutEffect, useRef, useState } from "react";
import { notesApi, type CreateNoteRequest, type NoteDraft, type NoteFont, type NotePreview } from "../lib/api";
import { NoteArticle } from "./NoteArticle";

interface Preview {
  input: CreateNoteRequest;
  date: string;
}

export function useNotePreview(readInput: () => CreateNoteRequest, font: NoteFont, draft: NoteDraft | null,
  checkAccess: (cause: unknown) => boolean) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [home, setHome] = useState<NotePreview | "loading" | "error" | null>(null);
  const request = useRef(0);
  useLayoutEffect(() => () => { request.current++; }, []);

  function showFull() {
    request.current++;
    setHome(null);
  }

  function toggle() {
    if (preview) {
      showFull();
      setPreview(null);
    } else {
      setPreview({ input: readInput(), date: new Date().toISOString() });
    }
  }

  async function showHome() {
    if (!preview || (home !== null && home !== "error")) return;
    const id = ++request.current;
    setHome("loading");
    try {
      const result = await notesApi.preview({ ...preview.input, font });
      if (id === request.current) setHome(result);
    } catch (cause) {
      if (id === request.current && !checkAccess(cause)) setHome("error");
    }
  }

  return {
    active: !!preview,
    toggle,
    controls: preview && <div role="group" aria-label="预览范围" className="note-preview-switch">
      <button type="button" aria-pressed={home === null} onClick={showFull}>全文</button>
      <button type="button" aria-pressed={home !== null} onClick={() => void showHome()}>首页</button>
    </div>,
    article: preview && (home === "loading" ? <p role="status" className="text-sm text-[var(--ink-muted)]">正在生成首页预览…</p>
      : home === "error" ? <div role="alert" className="workspace-error">
        首页预览失败，请重试。
        <button type="button" className="site-control px-3" onClick={() => void showHome()}>重试</button>
      </div> : <div className={home ? "journal-reading note-home-preview" : undefined}>
        <NoteArticle title={preview.input.title.trim()} author={preview.input.author || undefined}
          font={font} publishedAt={draft?.publishedAt ?? preview.date} code={home ? draft?.code : undefined}
          body={home ? home.body : preview.input.body ?? ""} document={home ? home.document : preview.input.document}
          homePreview={!!home} truncated={home?.truncated} onContinue={showFull} />
      </div>),
  };
}
