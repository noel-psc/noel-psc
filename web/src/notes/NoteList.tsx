import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { notesApi, type WorkspaceNote } from "../lib/api";
import { NoteData, NOTE_STATES } from "./NoteData";

const UPDATED_AT = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

function Notes({ notes }: { notes: WorkspaceNote[] }) {
  if (notes.length === 0) {
    return <p role="status" className="py-6 text-[15px] text-[var(--ink-muted)]">还没有小记。点「新建」，选择「写小记」。</p>;
  }
  return (
    <div>
      <div className="workspace-columns workspace-heading note-columns" aria-hidden="true">
        <span>小记</span><span>状态</span><span>最近修改</span>
      </div>
      <ul className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
        {notes.map((note) => (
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
  );
}

export default function NoteList() {
  return <NoteData read={notesApi.list}>{(notes) => <Notes notes={notes} />}</NoteData>;
}
