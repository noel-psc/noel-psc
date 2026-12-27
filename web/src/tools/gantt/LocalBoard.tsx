import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ConfirmAction } from "./GanttAccess";
import { GanttWorkspace, downloadJson } from "./GanttWorkspace";
import { changeLocalBoard, decodeLocalBoard, LOCAL_READ_ERROR, readLocalBoard, watchLocalBoard } from "./localBoards";

export function LocalBoard({ id }: { id: string }) {
  return <LocalDraft key={id} id={id} />;
}

function LocalDraft({ id }: { id: string }) {
  const navigate = useNavigate();
  const [raw, setRaw] = useState(() => readLocalBoard(id));
  const [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const draft = useMemo(() => typeof raw === "string" ? decodeLocalBoard(id, raw) : null, [id, raw]);

  const refresh = useCallback(() => {
    const current = readLocalBoard(id);
    if (current === undefined) {
      // Keep an open editor available if storage permission changes during a save.
      setNotice(LOCAL_READ_ERROR);
      return;
    }
    setRaw(current);
    setDeleting((previous) => previous === current ? previous : null);
    setNotice("");
  }, [id]);

  useEffect(() => watchLocalBoard(id, refresh), [id, refresh]);

  async function commit(change: Promise<void>) {
    try {
      await change;
    } finally {
      // Storage events only reach other tabs. Re-read after conflicts as well as saves.
      refresh();
    }
  }

  if (draft?.data) {
    return <GanttWorkspace board={draft.data} notice={notice} source={{
      kind: "local", revision: draft.revision, archived: draft.archived,
      update: (body) => commit(changeLocalBoard(id, draft, body)),
      remove: (revision) => commit(changeLocalBoard(id, draft, { remove: true, revision })),
    }} />;
  }

  return (
    <section className="gantt-lock">
      {draft ? <>
        <h1>本机草稿已损坏</h1>
        <p>草稿（{id.slice(0, 8)}）的原始内容仍在本机。请先下载备份，修正格式后再导入。</p>
        {notice && <p role="alert" className="gantt-error mt-3">{notice}</p>}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button className="gantt-btn primary" onClick={() => downloadJson(draft.raw, `本机草稿-${id}`)}>下载原始内容</button>
          <button className="gantt-btn danger" onClick={() => setDeleting(draft.raw)}>删除本机草稿</button>
        </div>
        {deleting === draft.raw && <ConfirmAction title="删除本机草稿" onClose={() => setDeleting(null)} onConfirm={async () => {
          await commit(changeLocalBoard(id, draft, { remove: true, revision: null }));
          await navigate("/tools/gantt", { replace: true });
        }}>
          删除这份损坏的本机草稿（{id.slice(0, 8)}）后，原始内容将无法恢复。其他甘特图不受影响。
        </ConfirmAction>}
      </> : raw === undefined || notice ? <>
        <h1>本机存储不可用</h1>
        <p role="alert">{LOCAL_READ_ERROR}</p>
        <button className="gantt-btn mt-4" onClick={refresh}>重新加载</button>
      </> : <>
        <h1>找不到这份本机草稿</h1>
        <p>请在保存草稿的浏览器中打开，或检查草稿是否已删除。</p>
      </>}
      <div className="mt-4"><Link className="site-control px-4" to="/tools/gantt">全部甘特图</Link></div>
    </section>
  );
}
