import { useState } from "react";
import { Check, Copy, KeyRound, Link2 } from "lucide-react";
import { Modal } from "../components/Modal";
import { useToast } from "../components/ToastContext";
import { ACCESS_LABELS, ApiError, projectApi, type AccessInfo, type AccessMode, type ToolId } from "../lib/api";
import { ProjectPassword, ScopePicker, passwordIssue } from "./CreateAccess";
import { useWorkspace } from "./WorkspaceSession";

function CopyLink({ label, url }: { label: string; url: string }) {
  const { notify } = useToast();
  const [action, setAction] = useState<"copy" | "done" | "manual">("copy");
  return (
    <div className="access-copy space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          readOnly
          aria-label={label}
          value={url}
          className="site-input font-mono"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button className="site-btn-secondary" data-copied={action === "done" || undefined} type="button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setAction("done");
            notify(`已复制${label}`);
            window.setTimeout(() => setAction((prev) => (prev === "done" ? "copy" : prev)), 2000);
          } catch {
            setAction("manual");
            notify("复制失败，请手动选中复制", "error");
          }
        }}>
          {action === "done" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          <span className="min-w-[7em]">{action === "done" ? "已复制" : "复制"}{label}</span>
        </button>
      </div>
      {action === "manual" && <p className="access-hint">请选中上方链接手动复制。</p>}
    </div>
  );
}

interface ShareProps {
  tool: ToolId;
  code: string;
  info: AccessInfo;
  manageToken: string;
  onClose: () => void;
  onClaim: () => Promise<void>;
  onLeave: () => Promise<void>;
  refresh: () => Promise<void>;
}

type Action = "scope" | "claim" | "issue" | "revoke" | "leave";

export function SharePanel({ tool, code, info, manageToken, onClose, onClaim, onLeave, refresh }: ShareProps) {
  const { status } = useWorkspace();
  const { notify } = useToast();
  const api = projectApi(tool, code);
  const [step, setStep] = useState<{ action: Action; version: number }>();
  const [mode, setMode] = useState<AccessMode>(info.mode);
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issued, setIssued] = useState<{ version: number; token: string }>();
  const url = `${window.location.origin}/tools/${tool}/${code}`;
  const owner = info.role === "owner";
  const manager = info.role === "manager";
  const canChange = owner || (manager && !info.owned);
  const isPrivate = info.mode === "private";
  const password = mode === "password";
  const rotate = password && info.mode === "password";
  const linkToken = owner && issued?.version === info.version ? issued.token : manageToken;
  const fresh = step?.version === info.version;

  function begin(action?: Action) {
    setStep(action ? { action, version: info.version } : undefined);
    setError("");
    setMode(info.mode);
    setPassphrase("");
  }

  const confirmation = {
    scope: {
      title: "访问设置",
      text: mode === "private" ? "仅你解锁工作台后可访问。已有管理链接和成员会话将立即失效。"
        : mode === "link" ? "任何拿到链接的人都可以访问，包括以前收到过链接的人。"
        : "已解锁的成员将退出，需要用新口令重新进入。请将口令与成员链接分开发送。",
      submit: rotate ? "确认更换" : "保存访问设置",
    },
    claim: {
      title: "收纳到工作台",
      text: (tool === "gantt" ? "收纳后，这张甘特图将由工作台长期保存。" : "此项目将归入你的工作台。") +
        "原管理链接和已解锁的成员会话会失效，成员链接及访问范围不变。",
      submit: "确认收纳",
    },
    issue: {
      title: info.hasManagementLink ? "重置管理链接" : "生成管理链接",
      text: "持有者能编辑和归档此项目，不能更改访问设置或打开工作台。旧管理链接和已解锁的成员会话会失效。",
      submit: info.hasManagementLink ? "确认重置" : "确认生成",
    },
    revoke: {
      title: "撤销管理链接",
      text: "旧管理链接将失效，成员需要重新输入口令。你仍可从工作台管理此项目。",
      submit: "确认撤销",
    },
    leave: {
      title: "退出项目",
      text: "本机会移除管理权限。请先备份管理链接，否则可能无法再编辑此项目。",
      submit: "确认退出",
    },
  };

  async function submit() {
    if (!step || !fresh || busy) return;
    setBusy(true);
    setError("");
    try {
      switch (step.action) {
        case "scope":
          await api.update(manageToken, { version: step.version, mode, ...(password ? { passphrase } : {}) });
          await refresh();
          if (mode === "private") {
            notify("已改为仅自己可见");
            onClose();
          } else {
            notify("访问范围已更新，可直接复制链接");
            setStep(undefined);
            setPassphrase("");
          }
          break;
        case "issue": {
          const result = await api.issue(step.version);
          setIssued({ token: result.manageToken, version: result.access.version });
          await refresh();
          notify(info.hasManagementLink ? "管理链接已重置" : "管理链接已生成");
          begin();
          break;
        }
        case "revoke":
          await api.revoke(step.version);
          setIssued(undefined);
          await refresh();
          notify("管理链接已撤销");
          begin();
          break;
        case "claim":
          await onClaim();
          notify("已收纳到工作台");
          break;
        case "leave":
          await onLeave();
          break;
      }
    } catch (err) {
      if (err instanceof ApiError && [401, 403, 404, 409].includes(err.status)) await refresh();
      setError(err instanceof ApiError ? err.message : "操作失败，请检查网络后重试。");
    } finally {
      setBusy(false);
    }
  }

  if (step) {
    const action = confirmation[step.action];
    const disabled = step.action === "scope" && (password ? Boolean(passwordIssue(passphrase)) : mode === info.mode);
    return (
      <Modal title={action.title} busy={busy} onClose={onClose}>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <fieldset className="access-fields" disabled={busy}>
            {step.action === "scope" && <>
              <div className="access-row">
                <span>访问范围</span><ScopePicker owned={owner} mode={mode} onChange={setMode} />
              </div>
              {password && <ProjectPassword creating value={passphrase} onChange={setPassphrase} />}
            </>}
            <p className="access-hint">{action.text}</p>
            {!fresh && !busy ? <p role="alert" className="access-error">访问设置已更改，请返回后重新确认。</p>
              : error && <p role="alert" className="access-error">{error}</p>}
            <div className="access-controls">
              <button type="button" className="site-btn-secondary" onClick={() => begin()}>返回</button>
              <button className="workspace-primary" disabled={busy || disabled || !fresh}>{busy ? "正在处理…" : action.submit}</button>
            </div>
          </fieldset>
        </form>
      </Modal>
    );
  }

  return (
    <Modal title={isPrivate ? "访问设置" : info.role === "member" ? "分享" : "分享与管理"} onClose={onClose}>
      <section className="access-section">
        <div className="access-row">
          <h3><Link2 size={17} aria-hidden />{ACCESS_LABELS[info.mode]}</h3>
          {canChange && <button type="button" className="access-text" onClick={() => begin("scope")}>更改范围{info.mode === "password" && "或口令"}</button>}
        </div>
        <p className="access-hint">{isPrivate ? "仅解锁工作台后可访问。更改访问范围后才能分享。"
          : info.mode === "password" ? "成员链接不含口令，请分开发送。" : "任何拿到成员链接的人都能访问。"}</p>
        {!isPrivate && <CopyLink url={url} label="成员链接" />}
      </section>
      {!isPrivate && (manager || owner) && <section className="access-section">
        <h3><KeyRound size={17} aria-hidden />管理权限</h3>
        {linkToken ? <>
          <p className="access-hint">{owner ? "新链接仅在本次窗口中显示。" : "请单独备份管理链接。"}持有者可以管理此项目。</p>
          <CopyLink key={info.version} url={`${url}#manage=${encodeURIComponent(linkToken)}`} label="管理链接" />
        </> : <p className="access-hint">{info.hasManagementLink ? "已签发独立管理链接，遗失后可重置。" : "目前只有你能从工作台管理此项目。"}</p>}
        <div className="access-controls">
          {owner && <button className="access-text" onClick={() => begin("issue")}>{info.hasManagementLink ? "重置管理链接" : "生成管理链接"}</button>}
          {owner && info.hasManagementLink && <button className="access-text caution" onClick={() => begin("revoke")}>撤销管理链接</button>}
          {manager && !info.owned && status?.unlocked && <button className="access-text" onClick={() => begin("claim")}>收纳到工作台</button>}
          {manager && <button className="access-text caution" onClick={() => begin("leave")}>退出项目</button>}
        </div>
      </section>}
    </Modal>
  );
}
