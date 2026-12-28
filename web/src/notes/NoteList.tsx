import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { notesApi, type NoteState, type WorkspaceNote } from "../lib/api";
import { NoteData, NOTE_STATES } from "./NoteData";

const UPDATED_AT = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

type FilterMode = "all" | NoteState;

function Notes({ notes }: { notes: WorkspaceNote[] }) {
  const [filter, setFilter] = useState<FilterMode>("all");
  const [query, setQuery] = useState("");

  if (notes.length === 0) {
    return <p role="status" className="py-6 text-[15px] text-[var(--ink-muted)]">还没有小记。点「新建」，选择「写小记」。</p>;
  }

  const trimmed = query.trim().toLowerCase();
  const visible = notes.filter((note) => {
    if (filter === "published" && note.state !== "published" && note.state !== "revised") return false;
    if (filter === "draft" && note.state !== "draft") return false;
    if (!trimmed) return true;
    return (
      note.label.toLowerCase().includes(trimmed) ||
      (note.author?.toLowerCase().includes(trimmed) ?? false)
    );
  });

  return (
    <div className="space-y-4">
      {notes.length >= 3 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="小记状态筛选" className="site-segmented">
            <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>全部</button>
            <button type="button" aria-pressed={filter === "draft"} onClick={() => setFilter("draft")}>草稿</button>
            <button type="button" aria-pressed={filter === "published"} onClick={() => setFilter("published")}>已发布</button>
          </div>
          <input
            type="search"
            aria-label="搜索小记"
            placeholder="按标题或署名筛选…"
            className="site-input max-w-64"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      {visible.length === 0 ? (
        <p role="status" className="py-6 text-[15px] text-[var(--ink-muted)]">没有匹配的小记。</p>
      ) : (
        <div>
          <div className="workspace-columns workspace-heading note-columns" aria-hidden="true">
            <span>小记</span><span>状态</span><span>最近修改</span>
          </div>
          <ul className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
            {visible.map((note) => (
              <li key={note.code}>
                <Link to={`/workspace/notes/${note.code}`} className="workspace-columns workspace-project note-columns group">
                  <span className="w-full text-base font-semibold text-[var(--ink)] [overflow-wrap:anywhere] group-hover:text-[var(--primary)]">
                    {note.label}
                    {note.author && (
                      <span className="ml-2 text-sm font-normal text-[var(--ink-muted)]">
                        投稿 · <bdi>{note.author}</bdi>
                      </span>
                    )}
                  </span>
                  <span>{NOTE_STATES[note.state]}</span>
                  <time dateTime={note.updatedAt}>
                    <span className="sr-only">最近修改</span>
                    {UPDATED_AT.format(new Date(note.updatedAt))}
                  </time>
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function NoteList() {
  return <NoteData read={notesApi.list}>{(notes) => <Notes notes={notes} />}</NoteData>;
}
