import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, Ellipsis, Eye, FileJson, FileText, List, LockKeyhole, Monitor, Moon, PanelRight, Redo2, RotateCcw, Smartphone, Sun, Trash2, Undo2, Upload } from "lucide-react";
import { Link, useLocation, useOutletContext, useParams } from "react-router";
import { WorkspaceData } from "../../access/WorkspaceData";
import { useWorkspace } from "../../access/WorkspaceSession";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/ToastContext";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyDraft } from "./api";
import { SurveyPreview } from "./Respondent";
import { SurveyRevisionImport } from "./SurveyImport";
import { SurveyAppearanceEditor } from "./SurveyAppearanceEditor";
import { SurveyScoringEditor } from "./SurveyScoringEditor";
import type { TrialRecord } from "./previewAnswers";
import { SaveCheckDialog, SurveyChecks } from "./SurveyChecks";
import { SurveyBatches } from "./SurveyBatches";
import { SurveyEditor, SurveyOutline } from "./SurveyEditor";
import { QuestionPanel } from "./QuestionPanel";
import { useSurveyDraft } from "./useSurveyDraft";
import { useSurveyCreation } from "./useSurveyCreation";
import { useSurveyEditing, useWidePreview } from "./useSurveyEditing";
import "./survey-theme.css";
import "./survey.css";
import { ThemeMode } from "../../lib/storage";
import { workshopExample } from "./example";
import { SurveyFileError } from "./fileSource";
import { downloadSurvey } from "./surveyFiles";
import { questionCount } from "./surveyModel";

const tabs = [
  ["design", "设计问卷"], ["publish", "发放管理"], ["results", "回收数据"],
] as const;
type View = (typeof tabs)[number][0];

interface ManagerProps {
  initial: SurveyDraft | null;
  template?: SurveyDraft["definition"];
  checkAccess: (cause: unknown) => boolean;
  onUnauthorized: () => void;
}

function ExportActions({ definition, close }: { definition: SurveyDraft["definition"]; close: () => void }) {
  const [error, setError] = useState("");
  function download(format: "md" | "json") {
    try {
      downloadSurvey(definition, format);
      close();
    } catch (cause) {
      if (!(cause instanceof SurveyFileError)) throw cause;
      setError(cause.message);
    }
  }
  return <>
    <p className="sq-setting-note sq-export-note">导出的是完整私稿，包含题目和规则，不含答卷。请勿发给填写者。</p>
    <button className="sq-item" type="button" onClick={() => download("md")}><FileText size={17}/>导出 Markdown</button>
    <button className="sq-item" type="button" onClick={() => download("json")}><FileJson size={17}/>导出 JSON</button>
    {error && <p className="workspace-error p-2" role="alert">{error}</p>}
  </>;
}

function CopySurvey({ definition, close }: { definition: SurveyDraft["definition"]; close: () => void }) {
  const { create, saving, failure } = useSurveyCreation();
  const [title, setTitle] = useState(() => {
    const base = definition.title.trim() || "未命名问卷";
    const suggested = `${base}（副本）`;
    return Array.from(suggested).length <= 100 ? suggested : base;
  });
  const name = title.trim();
  const tooLong = name.length > 100 && Array.from(name).length > 100;
  return <Modal title="复制问卷" onClose={close} busy={saving}>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (name && !tooLong) void create({ ...definition, title: name });
    }}>
      <label className="block">新问卷标题
        <input className="site-input mt-1" autoComplete="off" required readOnly={saving || !!failure}
          value={title} aria-invalid={tooLong} onChange={event => setTitle(event.target.value)}/>
      </label>
      {tooLong && <p className="workspace-error" role="alert">问卷标题最多 100 字。</p>}
      <p className="text-sm text-[var(--ink-muted)]">{definition.english ? "复制中英文两版的题目和规则，英文标题不变。" : "复制当前稿的题目和规则。"}发放链接和答卷只留在原卷。</p>
      {failure && <p className="workspace-error" role="alert">{failure}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className="site-btn-secondary" disabled={saving} onClick={close}>取消</button>
        <button type="submit" className="workspace-primary" disabled={saving || !name || tooLong}>
          {saving ? "正在创建…" : failure ? "重试复制" : "创建副本"}
        </button>
      </div>
    </form>
  </Modal>;
}

function Manager({ initial, template, checkAccess, onUnauthorized }: ManagerProps) {
  const { draft, definition, edit, setComposing, busy, dirty, conflict, failure, canSave, save, saveRevision, blocker, replace, updateBatches } = useSurveyDraft(initial, checkAccess, template);
  const { notify } = useToast();
  const { state } = useLocation();
  const imported = Boolean(initial && state?.importPreview);
  const { requestLock, theme, toggleTheme } = useOutletContext<{
    requestLock: () => void; theme: ThemeMode; toggleTheme: () => void;
  }>();
  const { concealed, error } = useWorkspace();
  const author = useSurveyEditing(definition, edit, draft?.revision);
  const { wide, split, toggle } = useWidePreview();
  const [view, setView] = useState<View>("design");
  const [preview, setPreview] = useState(imported);
  const [settingsHost, setSettingsHost] = useState<HTMLDivElement | null>(null);
  const [phone, setPhone] = useState(true);
  const [panel, setPanel] = useState<{kind: "outline" | "actions"; anchor: HTMLElement}>();
  const [confirm, setConfirm] = useState<"delete" | "reload" | "copy" | "checks" | "appearance" | "scoring" | "revision">();
  const [trialToSave, setTrialToSave] = useState<TrialRecord>();
  const [deleting, setDeleting] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const previewButton = useRef<HTMLButtonElement>(null);
  const previewTitle = useRef<HTMLHeadingElement>(null);
  const trialScroll = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const title = definition.title.trim() || "未命名问卷";
  const ready = draft && !busy && !dirty && !conflict;
  const editing = view === "design";
  const canTry = !!author.questions.length || (author.hasEnglish &&
    (author.language === "en" ? definition : definition.english!).pages.some(page => page.questions.length));
  const visible = !concealed && !error;
  const saveState = busy ? "保存中" : conflict ? "有冲突" : failure ? "待确认" : dirty ? "未保存" : draft ? "已保存" : template ? "存草稿" : "新建";

  useLayoutEffect(() => {
    if (preview) previewTitle.current?.focus({ preventScroll: true });
    else if (returnTo.current) {
      returnTo.current.focus({ preventScroll: true });
      returnTo.current = null;
    }
  }, [preview]);

  // A long last page and its report share a scroller. Focusing a report taller
  // than the viewport does not by itself bring the start back into view.
  useLayoutEffect(() => { trialScroll.current?.scrollTo(0, 0); }, [author.preview.done]);

  const { restore } = author;
  useEffect(() => {
    if (!editing || !visible || preview) return;
    function undo(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.target instanceof Element && event.target.closest("input,textarea,select,dialog,[contenteditable]")) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      restore(event.shiftKey || key === "y");
    }
    document.addEventListener("keydown", undo);
    return () => document.removeEventListener("keydown", undo);
  }, [editing, visible, preview, restore]);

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

  function leaveTrial(field?: string, publish = false) {
    if (imported && draft) {
      replace(`/tools/survey/${draft.code}`, true);
      if (publish) setView("publish");
      else author.editFromTrial(field);
    }
    setPreview(false);
  }

  const ThemeIcon = theme === "dark" ? Sun : Moon;
  const themeLabel = theme === "dark" ? "切换到白昼" : "切换到夜幕";
  const themeButton = <button type="button" className="sq-tool sq-theme" aria-label={themeLabel} title={themeLabel} onClick={toggleTheme}>
    <ThemeIcon size={18} aria-hidden/>
  </button>;
  const trial = visible && canTry && <SurveyPreview definition={definition} state={author.preview} onChange={author.setPreview}
    settingsHost={settingsHost} onCheck={ready ? setTrialToSave : undefined} onEdit={imported && preview ? leaveTrial : undefined}/>;
  const checks = draft && ready && visible && !preview && (view === "publish" || confirm === "checks") &&
    <SurveyChecks key={`${draft.code}:${draft.revision}`} draft={draft} open={confirm === "checks"} onUnauthorized={onUnauthorized}
      show={() => setConfirm("checks")} close={() => setConfirm(undefined)}/>;
  const closePanel = () => setPanel(undefined);
  return <div className="sq-app" data-split={split}>
    <title>{preview ? "试填 · 问卷" : `${tabs.find(([id]) => id === view)![1]} · Noel`}</title>
    <h1 className="sr-only" hidden={preview}>{title}</h1>
    <header className="sq-bar" hidden={preview}>
      <div className="sq-start">
        <Link to="/tools/survey" className="sq-action" aria-label="全部问卷"><ArrowLeft size={17}/>全部问卷</Link>
        {editing && <button className="sq-action sq-toc" aria-haspopup="dialog" disabled={!author.questions.length && author.edition.pages.length === 1}
          onClick={e => setPanel({kind:"outline",anchor:e.currentTarget})}>
          <List size={17}/>大纲 <span>{questionCount(author.questions)}</span>
        </button>}
      </div>
      <nav aria-label="问卷管理">
        {tabs.map(([id,label]) => <button key={id} type="button" aria-current={view === id ? "page" : undefined}
          disabled={id !== "design" && !ready} onClick={() => setView(id)}>{label}</button>)}
      </nav>
      <div className="sq-end">
        {editing && <>
          <button className="sq-save" aria-label="保存草稿" title="保存草稿 (Ctrl / ⌘ S)" disabled={!canSave} onClick={() => void save()}>
            <span role="status">{saveState}</span>
          </button>
          <button className="sq-tool" title="撤销" aria-label="撤销修改" disabled={!author.canUndo} onClick={() => author.restore(false)}><Undo2 size={17}/></button>
          <button className="sq-tool sq-redo" title="重做" aria-label="重做修改" disabled={!author.canRedo} onClick={() => author.restore(true)}><Redo2 size={17}/></button>
          {wide && <button className="sq-tool sq-split-toggle" aria-label="实时试填" aria-pressed={split}
            title={split ? "收起实时试填" : "展开实时试填"} onClick={toggle}><PanelRight size={18}/></button>}
        </>}
        <button className="workspace-primary sq-try" aria-label="预览与试填" ref={previewButton} disabled={!canTry}
          onPointerDown={() => {
            const current = document.activeElement;
            if (current instanceof HTMLTextAreaElement && current.dataset.field && matchMedia("(pointer: fine)").matches) returnTo.current = current;
          }} onClick={() => { returnTo.current ??= previewButton.current; setPreview(true); }}>
          <Eye size={17} aria-hidden/>试填
        </button>
        {!preview && themeButton}
        <button type="button" className="sq-tool" title="锁定工作台" aria-label="锁定工作台" onClick={requestLock}><LockKeyhole size={17}/></button>
        <button type="button" className="sq-tool" aria-haspopup="dialog" aria-label="问卷操作" title="问卷操作"
          onClick={e => setPanel({kind:"actions",anchor:e.currentTarget})}><Ellipsis size={19}/></button>
      </div>
    </header>
    <div hidden={preview} className="sq-content">
      {failure && <div className="sq-notice" role="alert">{failure}
        <button className="site-btn-secondary" disabled={busy} onClick={() => void save(!!conflict)}>重试保存</button>
      </div>}
      {conflict && <div className="sq-notice" role="alert">
        <p>{conflict === "removed" ? "这份问卷已被删除。" : "问卷在另一处有更新，已停止自动保存。"}你的修改仍在本页。</p>
        <button className="workspace-primary" disabled={busy} onClick={() => void save(true)}>另存为新问卷</button>
        {draft && conflict === "changed" && <button className="site-btn-secondary" onClick={() => setConfirm("reload")}>读取最新稿</button>}
      </div>}
      <div hidden={!editing} className="sq-work" onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onBlur={author.endTyping}>
        <SurveyEditor edit={author} compact={split} definition={definition} draft={draft} onUnauthorized={onUnauthorized}/>
        {split && editing && !preview && <aside className="sq-preview" aria-label="实时试填区">
          <header><span>{author.preview.done ? "试填核对" : <><Smartphone size={16}/>手机试填</>}</span>
            {canTry && <button className="sq-action" onClick={author.restartPreview}><RotateCcw size={15}/>重新填</button>}
          </header>
          <div className="sq-trial-settings" ref={setSettingsHost}/>
          {trial ? <div className="sq-reader" ref={trialScroll}>{trial}</div> : <p className="sq-preview-empty">添加第一题后，在这里试填。</p>}
        </aside>}
      </div>
      {draft && <div className="sq-reports" hidden={editing}>
        {!editing && checks}
        {!editing && <SurveyBatches draft={draft} view={view} onChange={updateBatches} onUnauthorized={onUnauthorized}/>}
      </div>}
    </div>
    {preview && <section className="sq-trial" onKeyDown={e => {
      if (e.key === "Escape" && !e.nativeEvent.isComposing && !(e.target instanceof Element && e.target.closest("dialog"))) leaveTrial();
    }}>
      <div className="sq-trial-bar" data-imported={imported || undefined}>
        {imported && <Link className="sq-tool" to="/tools/survey" aria-label="全部问卷"><ArrowLeft size={18}/></Link>}
        <button className="sq-action" onClick={() => leaveTrial()}>{imported ? "编辑问卷" : <><ArrowLeft size={17}/>返回编辑</>}</button>
        <h1 ref={previewTitle} tabIndex={-1}>{author.preview.done ? "试填核对" : "受访者预览"}</h1>
        {!author.preview.done && <div className="site-segmented" role="group" aria-label="预览设备">
          <button aria-pressed={phone} onClick={() => setPhone(true)}><Smartphone size={16}/>手机</button>
          <button aria-pressed={!phone} onClick={() => setPhone(false)}><Monitor size={16}/>电脑</button>
        </div>}
        <button className="sq-action" onClick={() => { author.restartPreview(); previewTitle.current?.focus(); }}><RotateCcw size={15}/>重新试填</button>
        {themeButton}
        {imported && <>
          <button type="button" className="sq-tool" aria-label="锁定工作台" onClick={requestLock}><LockKeyhole size={17}/></button>
          <button type="button" className="workspace-primary sq-publish" aria-label="发放管理" disabled={!ready}
            onClick={() => leaveTrial(undefined, true)}>发放管理</button>
        </>}
      </div>
      <div className="sq-trial-scroll" ref={trialScroll}>
        {!author.preview.done && <p>{imported ? "已存为私人草稿。点题干可直接修改，试填不计入回收。" : "试填不计入回收。正式填写时会先显示用途和同意选项。"}</p>}
        <div className="sq-trial-settings" data-desktop={!phone || author.preview.done} ref={setSettingsHost}/>
        <div className="sq-reader" data-desktop={!phone || author.preview.done}>{trial}</div>
      </div>
    </section>}
    {editing && checks}
    {draft && ready && trialToSave && <SaveCheckDialog record={trialToSave} draft={draft}
      onUnauthorized={onUnauthorized} close={() => setTrialToSave(undefined)}/>}
    {visible && panel?.kind === "outline" && <SurveyOutline anchor={panel.anchor} edit={author} close={closePanel}/>}
    {visible && panel?.kind === "actions" && <QuestionPanel title="问卷操作" anchor={panel.anchor} onClose={closePanel}>
      <button className="sq-item" disabled={!canSave} onClick={() => {closePanel();void save();}}>保存草稿<small>{saveState}</small></button>
      {editing && <button className="sq-item sq-redo-menu" disabled={!author.canRedo} onClick={() => {closePanel();author.restore(true);}}><Redo2 size={16}/>重做修改</button>}
      {editing && <button className="sq-item" type="button" aria-haspopup="dialog" onClick={() => { closePanel(); setConfirm("appearance"); }}>填写外观</button>}
      {editing && <button className="sq-item" type="button" aria-haspopup="dialog" onClick={() => { closePanel(); setConfirm("scoring"); }}>研究计分</button>}
      {draft && <button className="sq-item" type="button" disabled={!ready} onClick={() => { closePanel(); setConfirm("checks"); }}><List size={17}/>路径检查</button>}
      {draft && <button className="sq-item" type="button" disabled={!ready} onClick={() => { closePanel(); setConfirm("copy"); }}><Copy size={17}/>复制问卷</button>}
      {editing && draft && <button className="sq-item" type="button" aria-haspopup="dialog" disabled={!ready}
        onClick={() => { closePanel(); setConfirm("revision"); }}><Upload size={17}/>导入修订稿{!ready && <small>请先保存</small>}</button>}
      {editing && <ExportActions definition={definition} close={closePanel}/>}
      {draft && <button className="sq-item sq-danger" disabled={!ready} onClick={() => {closePanel();setRemoveError("");setConfirm("delete");}}><Trash2 size={17}/>删除问卷</button>}
    </QuestionPanel>}
    {editing && draft && confirm === "revision" && <SurveyRevisionImport draft={draft} saving={busy}
      close={() => setConfirm(undefined)} onUnauthorized={onUnauthorized} apply={async (base, candidate) => {
        if (!await saveRevision(base.revision, candidate)) return;
        author.acceptRevision(base.definition, candidate);
        setConfirm(undefined);
        notify("修订稿已保存。可以撤销，已发链接不变。");
      }}/>}
    {visible && editing && confirm === "scoring" && <SurveyScoringEditor edit={author} close={() => setConfirm(undefined)}/>}
    {editing && confirm === "appearance" && <SurveyAppearanceEditor definition={definition} language={author.language} visible={visible}
      close={() => setConfirm(undefined)} onUnauthorized={onUnauthorized} apply={(next, report) => author.change(next, { report })}/>}
    {visible && (blocker.state === "blocked" ? <ConfirmDialog title="离开编辑页？" confirmLabel="放弃并离开" cancelLabel="继续编辑" danger
      busy={busy} onConfirm={blocker.proceed} onClose={blocker.reset}>离开后，当前未保存的内容会丢失。</ConfirmDialog>
      : confirm === "copy" && draft ? <CopySurvey definition={draft.definition} close={() => setConfirm(undefined)}/>
      : confirm === "reload" && draft ? <ConfirmDialog title="读取最新稿？" confirmLabel="放弃修改并读取" danger
        onConfirm={() => replace(`/tools/survey/${draft.code}`)} onClose={() => setConfirm(undefined)}>本页尚未保存的修改会丢失。</ConfirmDialog>
      : confirm === "delete" && <ConfirmDialog title="删除这份问卷？" danger busy={deleting} confirmLabel="永久删除" onConfirm={remove} onClose={() => setConfirm(undefined)}>
        <p>《{title}》的所有填写链接会失效，路径检查、批次和答卷都会删除。此操作无法撤销。</p>
        {removeError && <p role="alert" className="workspace-error">{removeError}</p>}
      </ConfirmDialog>)}
  </div>;
}

export default function SurveyPage() {
  const { code } = useParams();
  const [entry] = useState(code);
  const template = entry === "example" ? workshopExample : undefined;
  const read = useCallback(() => entry && entry !== "new" && !template ? surveyApi.get(entry) : Promise.resolve(null), [entry, template]);
  const exit = <Link to="/tools/survey" className="site-btn-secondary"><ArrowLeft size={16} aria-hidden/>返回全部问卷</Link>;
  return <WorkspaceData subject="问卷" read={read} exit={exit}>
    {(draft, checkAccess, deny) => <Manager initial={draft} template={template} checkAccess={checkAccess} onUnauthorized={deny}/>}
  </WorkspaceData>;
}
