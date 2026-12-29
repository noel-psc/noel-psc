import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "../../access/WorkspaceSession";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyDefinition, type SurveyDraft, type SurveySource, type SurveySummary } from "./api";
import { useSurveyCreation } from "./useSurveyCreation";

interface ActionProps {
  close: () => void;
  checkAccess: (cause: unknown) => boolean;
}

function StaleSurvey({ missing, refresh, close }: { missing: boolean; refresh?: () => void; close: () => void }) {
  return <Modal title={missing ? "问卷已被删除" : "问卷已有更新"} onClose={refresh ?? close}>
    <p role="alert">{missing ? "这份问卷已不存在。" : "问卷在另一处有修改，请重新核对后再操作。"}</p>
    <div className="mt-5 flex justify-end">
      <button type="button" className="workspace-primary" onClick={refresh ?? close}>{refresh ? "刷新列表" : "关闭提示"}</button>
    </div>
  </Modal>;
}

interface CopyProps extends ActionProps {
  survey: SurveyDraft | SurveySummary;
  refresh?: () => void;
}

export function CopySurvey({ survey, close, checkAccess, refresh }: CopyProps) {
  const { concealed, error } = useWorkspace();
  const { create, saving, failure } = useSurveyCreation();
  const [result, setResult] = useState<SurveyDefinition | "failed" | "changed" | "missing" | undefined>(
    "definition" in survey ? survey.definition : undefined,
  );
  const [title, setTitle] = useState(() => {
    const base = ("definition" in survey ? survey.definition.title : survey.title).trim() || "未命名问卷";
    const suggested = `${base}（副本）`;
    return Array.from(suggested).length <= 100 ? suggested : base;
  });
  const pending = useRef<Promise<SurveySource> | null>(null);
  useEffect(() => {
    if (result !== undefined) return;
    let active = true;
    const read = pending.current ??= surveyApi.source(survey.code);
    read.then(source => {
      if (active) setResult(source.revision === survey.revision ? source.definition : "changed");
    }, cause => {
      if (!active || checkAccess(cause)) return;
      setResult(cause instanceof ApiError && cause.status === 404 ? "missing" : "failed");
    });
    return () => { active = false; };
  }, [survey, result, checkAccess]);

  if (concealed || error) return null;
  if (result === "missing" || result === "changed") return <StaleSurvey missing={result === "missing"} refresh={refresh} close={close}/>;
  if (!result || result === "failed") return <Modal title="复制问卷" onClose={close}>
    {result === "failed" ? <p role="alert" className="workspace-error">问卷读取失败，请检查网络后重试。</p> : <p role="status">正在读取问卷…</p>}
    <div className="mt-5 flex flex-wrap justify-end gap-3">
      <button type="button" className="site-btn-secondary" onClick={close}>取消</button>
      {result === "failed" && <button type="button" className="workspace-primary" onClick={() => {
        pending.current = null;
        setResult(undefined);
      }}>重试读取</button>}
    </div>
  </Modal>;

  const definition = result;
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

interface DeleteProps extends ActionProps {
  survey: Pick<SurveySummary, "code" | "revision">;
  title: string;
  refresh?: () => void;
  onDeleted: () => void;
}

export function DeleteSurvey({ survey, title, close, checkAccess, refresh, onDeleted }: DeleteProps) {
  const { concealed, error } = useWorkspace();
  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState("");
  const [stale, setStale] = useState<"missing" | "changed">();
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setFailure("");
    try {
      await surveyApi.delete(survey.code, survey.revision);
      if (active.current) onDeleted();
    } catch (cause) {
      if (!active.current || checkAccess(cause)) return;
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) {
        setStale(cause.status === 404 ? "missing" : "changed");
      } else {
        setFailure(cause instanceof ApiError ? cause.message : "未能确认删除结果，请刷新问卷列表核对。");
      }
      setDeleting(false);
    }
  }

  if (concealed || error) return null;
  if (stale) return <StaleSurvey missing={stale === "missing"} refresh={refresh} close={close}/>;
  return <ConfirmDialog title="删除这份问卷？" danger busy={deleting} confirmLabel="永久删除" onConfirm={remove} onClose={close}>
    <p>《{title}》的所有填写链接会失效，路径检查、批次和答卷都会删除。此操作无法撤销。</p>
    {failure && <p role="alert" className="workspace-error">{failure}</p>}
  </ConfirmDialog>;
}
