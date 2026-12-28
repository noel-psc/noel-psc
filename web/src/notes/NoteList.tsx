import { useState } from "react";
import { ChevronRight, House } from "lucide-react";
import { Link } from "react-router";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useToast } from "../components/ToastContext";
import { ApiError, notesApi, type NoteState, type WorkspaceNote } from "../lib/api";
import { WorkspaceData } from "../access/WorkspaceData";
import { NOTE_STATES } from "./state";

const UPDATED_AT = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

type FilterMode = "all" | NoteState;

const NOTE_ROW = "grid grid-cols-[minmax(0,1fr)_2.75rem] items-center gap-x-4";

interface NotesProps {
  initialNotes: WorkspaceNote[];
  checkAccess: (cause: unknown) => boolean;
}

function Notes({ initialNotes, checkAccess }: NotesProps) {
  const { notify } = useToast();
  const [notes, setNotes] = useState(initialNotes);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<WorkspaceNote | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; reload: boolean } | null>(null);
  const previous = target && !target.home ? notes.find((note) => note.home) : undefined;

  function close() {
    setTarget(null);
    setFailure(null);
  }

  async function confirm() {
    if (!target || busy) return;
    setBusy(true);
    try {
      if (failure?.reload) {
        setNotes(await notesApi.list());
      } else {
        await notesApi.setHome(target.code, {
          revision: target.revision,
          selected: !target.home,
          ...(previous && { previous: previous.code }),
        });
        setNotes(notes.map((note) => note === target || note === previous ? { ...note, home: note === target && !target.home } : note));
        notify(target.home ? "已取消首页展示" : "已设为首页文章");
      }
      close();
    } catch (cause) {
      if (checkAccess(cause)) return;
      if (failure?.reload) {
        setFailure({ message: "读取失败，请检查网络后重试。", reload: true });
      } else if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) {
        setFailure({ message: "小记或首页文章已变动，请重新读取列表后再选择。", reload: true });
      } else {
        setFailure({ message: "未能更新首页，请稍后重试。", reload: false });
      }
    } finally {
      setBusy(false);
    }
  }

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
      {(notes.length >= 3 || query || filter !== "all") && (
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
          <div className={NOTE_ROW} aria-hidden="true">
            <div className="workspace-columns workspace-heading note-columns">
              <span>小记</span><span>状态</span><span>最近修改</span>
            </div>
            <span className="hidden pb-2.5 text-center text-[13px] text-[var(--ink-muted)] sm:block">首页</span>
          </div>
          <ul className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
            {visible.map((note) => (
              <li key={note.code} className={NOTE_ROW}>
                <Link to={`/workspace/notes/${note.code}`} className="workspace-columns workspace-project note-columns group min-w-0">
                  <span id={`note-label-${note.code}`} className="w-full text-base font-semibold text-[var(--ink)] [overflow-wrap:anywhere] group-hover:text-[var(--primary)]">
                    {note.label}
                    {note.author && (
                      <span className="ml-2 text-sm font-normal text-[var(--ink-muted)]">
                        投稿 · <bdi>{note.author}</bdi>
                      </span>
                    )}
                  </span>
                  <span>
                    {NOTE_STATES[note.state]}
                    {note.home && <strong className="ml-2 text-[var(--primary)]">首页</strong>}
                  </span>
                  <time dateTime={note.updatedAt}>
                    <span className="sr-only">最近修改</span>
                    {UPDATED_AT.format(new Date(note.updatedAt))}
                  </time>
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Link>
                {note.state !== "draft" && (
                  <button
                    type="button"
                    className={`site-control ${note.home ? "text-[var(--primary)]" : "text-[var(--ink-muted)]"}`}
                    aria-label={note.home ? "取消首页展示" : "设为首页文章"}
                    aria-describedby={`note-label-${note.code}`}
                    aria-haspopup="dialog"
                    title={note.home ? "取消首页展示" : "设为首页文章"}
                    onClick={() => setTarget(note)}
                  >
                    <House size={18} fill={note.home ? "currentColor" : "none"} aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {target && (
        <ConfirmDialog
          title={target.home ? "取消首页展示？" : previous ? "更换首页文章？" : "设为首页文章？"}
          confirmLabel={failure?.reload ? "重新读取" : target.home ? "确认取消" : "确认设置"}
          cancelLabel="返回"
          busy={busy}
          onClose={close}
          onConfirm={confirm}
        >
          {!failure?.reload && (target.home ? (
            <p>首页将只显示目录，「<bdi>{target.label}</bdi>」的公开稿仍可从目录阅读。</p>
          ) : (
            <p>
              首页将展示「<bdi>{target.label}</bdi>」的公开稿。
              {previous && <>原首页文章「<bdi>{previous.label}</bdi>」将回到目录。</>}
            </p>
          ))}
          {!failure?.reload && <p>未确认发布的修改不会公开。</p>}
          {failure && <p className="workspace-error" role="alert">{failure.message}</p>}
        </ConfirmDialog>
      )}
    </div>
  );
}

export default function NoteList() {
  return (
    <WorkspaceData subject="小记" read={notesApi.list}>
      {(notes, checkAccess) => <Notes initialNotes={notes} checkAccess={checkAccess} />}
    </WorkspaceData>
  );
}
