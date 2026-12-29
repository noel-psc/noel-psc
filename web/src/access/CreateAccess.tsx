import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { Eye, EyeOff } from "lucide-react";
import { ACCESS_LABELS, type AccessMode, type CreateAccess, type ToolId } from "../lib/api";
import { saveManageToken } from "../lib/storage";
import { useWorkspace } from "./WorkspaceSession";
import "./access.css";

export function passwordIssue(value: string) {
  if (value.trim() !== value) return "首尾不能有空白";
  const length = Array.from(value).length;
  return length >= 8 && length <= 64 ? "" : "请使用 8–64 个字符";
}

export function ProjectPassword({ value, onChange, creating = false, error }: {
  value: string;
  onChange: (value: string) => void;
  creating?: boolean;
  error?: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const issue = creating && value ? passwordIssue(value) : error;
  return (
    <div className="access-password">
      <div>
        <input
          className="site-input" type={visible ? "text" : "password"} name="project-password" value={value}
          onChange={(event) => onChange(event.target.value)}
          required spellCheck={false} autoCapitalize="none" autoComplete={creating ? "new-password" : "off"}
          aria-label="项目口令" aria-invalid={Boolean(issue)} aria-describedby={issue ? id : undefined}
          placeholder={creating ? "设置项目口令，8–64 个字符" : "项目口令"}
        />
        <button type="button" aria-label={visible ? "隐藏口令" : "显示口令"} onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
        </button>
      </div>
      {issue && <span id={id} className="access-error" role={creating ? undefined : "alert"}>{issue}</span>}
    </div>
  );
}

export function ScopePicker({ owned, mode, onChange }: {
  owned: boolean;
  mode: AccessMode;
  onChange: (mode: AccessMode) => void;
}) {
  return (
    <select aria-label="访问范围" className="access-picker" value={mode}
      onChange={(e) => onChange(e.target.value as AccessMode)}>
      {owned && <option value="private">{ACCESS_LABELS.private}</option>}
      <option value="link">{ACCESS_LABELS.link}</option>
      <option value="password">{ACCESS_LABELS.password}</option>
    </select>
  );
}

interface Creation {
  options: CreateAccess;
  ready: boolean;
  locked: boolean;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
  setMode: (mode: AccessMode) => void;
  setPassphrase: (value: string) => void;
  complete: (code: string, manageToken?: string) => void;
}

export function useCreateAccess(tool: ToolId): Creation {
  const { status, error, refresh } = useWorkspace();
  const navigate = useNavigate();
  const [mode, setMode] = useState<AccessMode>();
  const [passphrase, setPassphrase] = useState("");
  const [startedAsOwner, setStartedAsOwner] = useState(false);
  // Losing the owner session must never turn a private creation into a link by default.
  if (status?.unlocked && !startedAsOwner) setStartedAsOwner(true);
  const locked = startedAsOwner && !status?.unlocked;
  const selected = mode ?? (status?.unlocked ? "private" : tool === "gantt" ? "password" : "link");
  const options: CreateAccess = {
    workspace: Boolean(status?.unlocked), mode: selected,
    ...(selected === "password" ? { passphrase } : {}),
  };
  const ready = Boolean(status) && !error && !locked && (selected !== "password" || !passwordIssue(passphrase));

  function complete(code: string, manageToken?: string) {
    let path = `/tools/${tool}/${code}`;
    if (manageToken) {
      try {
        saveManageToken(tool, code, manageToken);
      } catch {
        // One-time handoff for browsers with storage disabled. The destination strips it.
        path += `#manage=${encodeURIComponent(manageToken)}`;
      }
    }
    void navigate(path, { state: { showShare: selected !== "private" } });
  }

  return { options, ready, complete, setMode, setPassphrase, locked, loading: !status, error, refresh };
}

export function AccessFields({ creation }: { creation: Creation }) {
  const { options, locked, loading, error, refresh, setMode, setPassphrase } = creation;
  if (error) return <p role="alert" className="access-error">{error} <button type="button" onClick={refresh}>重试</button></p>;
  if (loading) return <p role="status" className="access-hint">正在确认访问范围…</p>;
  if (locked) return <p className="access-hint">工作台已锁定。<a target="_blank" rel="noreferrer" href="/workspace">重新解锁</a>后即可继续。</p>;
  return (
    <div className="access-fields">
      <div className="access-row">
        <span>访问范围</span>
        <ScopePicker owned={options.workspace} mode={options.mode} onChange={setMode} />
      </div>
      {options.mode === "password" && <ProjectPassword value={options.passphrase ?? ""} onChange={setPassphrase} creating />}
      <p className="access-hint">
        {options.workspace ? "保存到我的工作台。" : ""}
        {options.mode === "private" ? "仅解锁工作台后可访问。" : options.mode === "link" ? "任何拿到链接的人都能访问。" : "请将口令和成员链接分开发送。"}
      </p>
    </div>
  );
}
