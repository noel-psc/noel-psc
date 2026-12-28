import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Eye, RotateCcw } from "lucide-react";
import { Link, useParams } from "react-router";
import { WorkspaceData } from "../../access/WorkspaceData";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyDefinition, type SurveyDraft } from "./api";
import { Respondent } from "./Respondent";
import { SurveyBatches } from "./SurveyBatches";
import { SurveyEditor } from "./SurveyEditor";
import { useSurveyDraft } from "./useSurveyDraft";
import "./survey.css";

const tabs = [
  ["design", "设计问卷"], ["publish", "发放管理"], ["results", "查看结果"],
] as const;
type View = (typeof tabs)[number][0];

function Preview({ definition, onBack }: { definition: SurveyDefinition; onBack: () => void }) {
  const [phone, setPhone] = useState(true);
  const [run, setRun] = useState(0);
  const top = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    top.current?.focus({ preventScroll: true });
  }, [run]);
  return <div className="survey-preview">
    <div className="survey-actions">
      <button type="button" className="site-control px-2" onClick={onBack}><ArrowLeft size={16} aria-hidden />返回编辑</button>
      <h1 tabIndex={-1} ref={top}>受访者预览</h1>
      <div className="site-segmented" role="group" aria-label="预览设备">
        <button aria-pressed={phone} onClick={() => setPhone(true)}>手机</button>
        <button aria-pressed={!phone} onClick={() => setPhone(false)}>电脑</button>
      </div>
      <button type="button" className="site-control px-2" onClick={() => setRun(run + 1)}><RotateCcw size={16} aria-hidden />重新试填</button>
    </div>
    <p className="my-4 text-center text-sm text-[var(--ink-muted)]">试填不计入回收。正式填写时，卷首会显示发放说明与同意选项。</p>
    <div className="survey-viewport" data-device={phone ? "phone" : "desktop"}>
      <Respondent key={run} definition={definition} />
    </div>
  </div>;
}

interface ManagerProps {
  initial: SurveyDraft | null;
  checkAccess: (cause: unknown) => boolean;
  onUnauthorized: () => void;
}

function Manager({ initial, checkAccess, onUnauthorized }: ManagerProps) {
  const { draft, definition, edit, setComposing, busy, dirty, conflict, failure, save, blocker, replace, updateBatches } = useSurveyDraft(initial, checkAccess);
  const [view, setView] = useState<View>("design");
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState<"delete" | "reload">();
  const [deleting, setDeleting] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const previewButton = useRef<HTMLButtonElement>(null);
  const previousScroll = useRef<number | null>(null);
  const title = definition.title.trim() || "未命名问卷";
  const ready = draft && !busy && !dirty && !conflict;
  const saveState = busy ? "正在保存…" : conflict ? "保存冲突" : dirty ? "未保存" : draft ? "已保存" : "空白草稿";

  useLayoutEffect(() => {
    if (!preview && previousScroll.current !== null) {
      window.scrollTo(0, previousScroll.current);
      previousScroll.current = null;
      previewButton.current?.focus({ preventScroll: true });
    }
  }, [preview]);

  async function remove() {
    if (!draft || deleting) return;
    setDeleting(true);
    setRemoveError("");
    try {
      await surveyApi.delete(draft.code, draft.revision);
      replace("/tools/survey");
    } catch (cause) {
      if (checkAccess(cause)) return;
      setRemoveError(cause instanceof ApiError ? cause.message : "未能确认删除结果，请回到问卷列表核对。");
      setDeleting(false);
    }
  }

  return <>
    <title>{`${title} · 问卷`}</title>
    <div hidden={preview}>
      <header className="survey-actions survey-management">
        <Link to="/tools/survey" className="site-control"><ArrowLeft size={16} aria-hidden />全部问卷</Link>
        <h1 title={title}>{title}</h1>
        <nav aria-label="问卷管理">
          {tabs.map(([id, label]) => <button type="button" key={id} aria-current={view === id ? "page" : undefined}
            disabled={id !== "design" && !ready} onClick={() => setView(id)}>{label}</button>)}
        </nav>
        <div className="survey-save">
          <span role="status">{saveState}</span>
          {dirty && !conflict && <button className="site-control px-2" type="button" disabled={busy} onClick={() => void save()}>
            {failure ? "重试保存" : "保存草稿"}
          </button>}
        </div>
        <button className="site-btn-secondary" type="button" ref={previewButton} disabled={!definition.pages[0].questions.length}
          onClick={() => { previousScroll.current = window.scrollY; setPreview(true); }}>
          <Eye size={16} aria-hidden />预览与试填
        </button>
      </header>
      {failure && <p className="workspace-error my-3" role="alert">{failure}</p>}
      {conflict && <div className="survey-conflict">
        <p role="alert">{conflict === "removed" ? "这份问卷已被删除。" : "问卷在另一处有更新，已停止自动保存。"}你的修改仍在本页。</p>
        <button className="workspace-primary" disabled={busy} onClick={() => void save(true)}>另存为新问卷</button>
        {draft && conflict === "changed" && <button className="site-btn-secondary" onClick={() => setConfirm("reload")}>读取最新稿</button>}
      </div>}
      <div hidden={view !== "design"} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}>
        <SurveyEditor definition={definition} onChange={edit} />
        {ready && <footer className="survey-manage-footer">
          <button className="site-control px-3 text-[var(--danger)]" onClick={() => { setRemoveError(""); setConfirm("delete"); }}>删除问卷</button>
        </footer>}
      </div>
      {view !== "design" && draft && <SurveyBatches draft={draft} view={view} onChange={updateBatches} onUnauthorized={onUnauthorized} />}
    </div>
    {preview && <Preview definition={definition} onBack={() => setPreview(false)} />}
    {blocker.state === "blocked" ? <ConfirmDialog title="离开编辑页？" confirmLabel="放弃并离开" cancelLabel="继续编辑" danger
      busy={busy} onConfirm={blocker.proceed} onClose={blocker.reset}>离开后，当前未保存的内容会丢失。</ConfirmDialog>
      : confirm === "reload" && draft ? <ConfirmDialog title="读取最新稿？" confirmLabel="放弃修改并读取" danger
        onConfirm={() => replace(`/tools/survey/${draft.code}`)} onClose={() => setConfirm(undefined)}>本页尚未保存的修改会丢失。</ConfirmDialog>
      : confirm === "delete" && <ConfirmDialog title="删除这份问卷？" danger busy={deleting} confirmLabel="永久删除" onConfirm={remove} onClose={() => setConfirm(undefined)}>
        <p>《{title}》的所有填写链接会失效，所有批次和答卷都会删除。此操作无法撤销。</p>
        {removeError && <p role="alert" className="workspace-error">{removeError}</p>}
      </ConfirmDialog>}
  </>;
}

export default function SurveyPage() {
  const { code } = useParams();
  const [entry] = useState(code);
  const read = useCallback(() => entry && entry !== "new" ? surveyApi.get(entry) : Promise.resolve(null), [entry]);
  return <WorkspaceData subject="问卷" read={read}>
    {(draft, checkAccess, deny) => <Manager initial={draft} checkAccess={checkAccess} onUnauthorized={deny} />}
  </WorkspaceData>;
}
