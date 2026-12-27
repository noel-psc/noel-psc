import { useState } from "react";
import { useNavigate } from "react-router";
import { AccessFields, useCreateAccess } from "../../access/CreateAccess";
import { Modal } from "../../components/Modal";
import { ganttApi } from "../../lib/api";
import { MAX_TITLE_LEN, validateBoardData, type GanttBoardData } from "./engine";
import { errorText } from "./GanttAccess";
import { ImportPreview, JsonImportSource, useJsonImport } from "./GanttDialogs";
import { createLocalBoard } from "./localBoards";
import "./gantt.css";

type CreateGanttModalProps = { onClose: () => void } & (
  | { mode: "new" | "import" }
  | { mode: "copy" | "publish"; source: GanttBoardData }
);

type Destination = "local" | "online";

const labels = {
  new: { heading: "新建甘特图", action: "创建" },
  copy: { heading: "复制甘特图", action: "创建副本" },
  import: { heading: "导入 JSON", action: "导入为新甘特图" },
  publish: { heading: "创建线上看板", action: "创建线上看板" },
};

function copyTitle(title: string) {
  const suffix = "（副本）";
  return Array.from(title).slice(0, MAX_TITLE_LEN - suffix.length).join("") + suffix;
}

export function CreateGanttModal(props: CreateGanttModalProps) {
  const { mode, onClose } = props;
  const { heading, action } = labels[mode];
  const navigate = useNavigate();
  const creation = useCreateAccess("gantt");
  const draft = useJsonImport();
  const [name, setName] = useState(() => props.mode === "copy" ? copyTitle(props.source.title) : undefined);
  const [destination, setDestination] = useState<Destination | undefined>(mode === "publish" ? "online" : undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Pick a default once. Session changes must not redirect a pending save.
  if (!destination && (!creation.loading || creation.error)) {
    setDestination(creation.options.workspace ? "online" : "local");
  }

  if (mode === "import" && !draft.preview) {
    return (
      <Modal title={heading} onClose={onClose} busy={draft.reading} wide>
        <fieldset className="gantt-editor" disabled={draft.reading}>
          <p>预览后将创建独立的甘特图，已有项目保持不变。</p>
          <JsonImportSource draft={draft} onClose={onClose} />
        </fieldset>
      </Modal>
    );
  }

  const source = "source" in props ? props.source : draft.preview?.data;
  const title = name ?? source?.title ?? "";
  const ready = destination === "local" || (destination === "online" && creation.ready);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || !ready) return;
    const data: GanttBoardData = {
      title: mode === "publish" ? title : title.trim(),
      note: source?.note ?? "",
      tasks: source?.tasks ?? [],
    };
    const problem = validateBoardData(data);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (destination === "local") {
        const id = createLocalBoard(data);
        void navigate(`/tools/gantt/local/${id}`);
      } else {
        const created = await ganttApi.create({ data, access: creation.options });
        creation.complete(created.board.code, created.manageToken);
      }
      onClose();
    } catch (reason) {
      setError(errorText(reason));
      setSaving(false);
    }
  }

  return (
    <Modal title={heading} onClose={onClose} busy={saving} wide={mode === "import"}>
      <form onSubmit={submit} onChange={() => setError("")}>
        <fieldset className="gantt-editor" disabled={saving}>
          {mode === "publish" ? (
            <p>上传「{title}」的排期和备注。本机原稿会保留，之后两份排期各自更新。</p>
          ) : (
            <label className="gantt-editor-field">
              <span className="flex justify-between">甘特图名称<small>最多 {MAX_TITLE_LEN} 字</small></span>
              <input className="gantt-field" aria-label="甘特图名称" required value={title}
                onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          {mode === "copy" && <p className="gantt-editor-hint">副本保留任务、依赖和备注，访问权限单独设置。</p>}
          {draft.preview && <ImportPreview preview={draft.preview} />}
          {mode !== "publish" && (
            <label className="access-row">
              保存位置
              <select className="access-picker" aria-label="保存位置" value={destination ?? ""}
                onChange={(e) => setDestination(e.target.value as Destination)}>
                {!destination && <option value="" disabled>正在确认工作台…</option>}
                <option value="local">仅本机</option>
                <option value="online">{creation.options.workspace || creation.locked ? "线上（工作台）" : "线上"}</option>
              </select>
            </label>
          )}
          {destination === "local" && (
            <p className="gantt-editor-hint">仅保存在当前浏览器，清除网站数据会删除本机草稿。</p>
          )}
          {destination === "online" && (
            <>
              <AccessFields creation={creation} />
              {!creation.loading && !creation.error && !creation.locked && (
                <p className="gantt-editor-hint">
                  {creation.options.workspace
                    ? "工作台中的甘特图永久保存，归档后也不会自动清理。"
                    : "访客看板连续 30 天未修改会自动清理，归档后保留 90 天。"}
                </p>
              )}
            </>
          )}
          {error && <p role="alert" className="gantt-error">{error}</p>}
          <div className="gantt-editor-actions">
            {mode === "import" ? (
              <button type="button" className="gantt-btn" onClick={() => {
                draft.setPreviewing(false);
                setName(undefined);
                setError("");
              }}>返回修改</button>
            ) : (
              <button type="button" className="gantt-btn" onClick={onClose}>取消</button>
            )}
            <button type="submit" className="gantt-btn primary" disabled={saving || !ready}>
              {saving ? "正在创建…" : action}
            </button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
