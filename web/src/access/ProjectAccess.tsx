import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { LockKeyhole, LogOut, Settings2, Share2 } from "lucide-react";
import { ApiError, projectApi, type AccessInfo, type ToolId } from "../lib/api";
import { extractAndStripManageFragment, managerKey, readManageToken, saveManageToken } from "../lib/storage";
import { ProjectPassword, passwordIssue } from "./CreateAccess";
import { SharePanel } from "./SharePanel";
import { useWorkspace } from "./WorkspaceSession";

interface Project {
  info: AccessInfo;
  manageToken: string;
  refresh: () => Promise<void>;
  openShare: () => void;
  leave: () => Promise<void>;
}

const ProjectContext = createContext<Project | null>(null);
const local = { info: null, manageToken: "", refresh: undefined };

export function useProjectAccess(): Project;
export function useProjectAccess(scope: "optional"): Project | typeof local;
export function useProjectAccess(scope?: "optional") {
  const value = useContext(ProjectContext);
  if (value) return value;
  if (scope === "optional") return local;
  throw new Error("Project access requires a project route");
}

export function ProjectActions() {
  const { info, openShare, leave } = useProjectAccess();
  const managing = info.role !== "member";
  const privateItem = info.mode === "private";
  return <>
    <button type="button" className="access-button" onClick={openShare}>
      {privateItem ? <Settings2 size={16} aria-hidden /> : <Share2 size={16} aria-hidden />}
      {privateItem ? "访问设置" : managing ? "分享与管理" : "分享"}
    </button>
    {!managing && info.mode === "password" && <button type="button" className="access-button" onClick={() => void leave()}>
      <LogOut size={16} aria-hidden />退出项目
    </button>}
  </>;
}

type GateState = "loading" | "password" | "private" | "missing" | "invalid" | "offline" | {
  info: AccessInfo;
  manageToken: string;
};

function PasswordGate({ unlock }: { unlock: (passphrase: string) => Promise<void> }) {
  const [passphrase, setPassphrase] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <section className="access-gate">
      <LockKeyhole size={28} aria-hidden />
      <h1>输入项目口令</h1>
      <p>请向发起人索取口令。本机解锁后可访问 24 小时。</p>
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        const issue = passwordIssue(passphrase);
        if (issue) return setError(issue);
        setPending(true);
        try {
          await unlock(passphrase);
        } catch (err) {
          setError(err instanceof ApiError ? err.message : "连接失败，请稍后重试");
        } finally {
          setPending(false);
        }
      }}>
        <fieldset disabled={pending} aria-invalid={Boolean(error)}>
          <ProjectPassword value={passphrase} onChange={(v) => { setPassphrase(v); setError(""); }} />
          {error && <p id="access-gate-error" className="access-error" role="alert">{error}</p>}
          <button className="access-button primary" disabled={pending || !passphrase}>{pending ? "正在验证…" : "进入项目"}</button>
        </fieldset>
      </form>
    </section>
  );
}

const TOOL_HOME: Record<ToolId, { path: string; label: string }> = {
  draw: { path: "/tools/draw", label: "返回团队抽签" },
  schedule: { path: "/tools/schedule", label: "发起新的约时间" },
  gantt: { path: "/tools/gantt", label: "全部甘特图" },
};

export function ProjectGate({ tool, children }: { tool: ToolId; children: ReactNode }) {
  const { code = "" } = useParams();
  if (!/^[a-z0-9]{10}$/.test(code)) {
    return (
      <section className="access-gate">
        <h1>项目链接无效</h1>
        <p>请检查链接是否完整。</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link className="access-button primary" to={TOOL_HOME[tool].path}>{TOOL_HOME[tool].label}</Link>
          <Link className="access-button" to="/tools">返回工具箱</Link>
        </div>
      </section>
    );
  }
  return <ProjectSession key={`${tool}:${code}`} tool={tool} code={code}>{children}</ProjectSession>;
}

function ProjectSession({ tool, code, children }: { tool: ToolId; code: string; children: ReactNode }) {
  const api = useMemo(() => projectApi(tool, code), [tool, code]);
  const workspace = useWorkspace();
  const unlocked = workspace.status?.unlocked;
  const location = useLocation();
  const navigate = useNavigate();
  const [sharing, setSharing] = useState(Boolean(location.state?.showShare));
  const [state, setState] = useState<GateState>("loading");
  const [notice, setNotice] = useState("");
  const candidate = useRef("");
  const generation = useRef(0);
  const leaving = useRef(false);

  const refresh = useCallback(async () => {
    if (leaving.current) return;
    const request = ++generation.current;
    const token = candidate.current;
    try {
      const info = await api.get(token);
      if (request !== generation.current) return;
      const manageToken = info.role === "manager" ? token : "";
      candidate.current = manageToken;
      setState({ info, manageToken });
      setNotice("");
      if (manageToken !== readManageToken(tool, code)) {
        try {
          saveManageToken(tool, code, manageToken);
        } catch {
          setNotice("浏览器无法保存管理权限。请先备份管理链接。");
          if (manageToken) setSharing(true);
        }
      }
    } catch (err) {
      if (request !== generation.current) return;
      const reason = err instanceof ApiError ? err.code : "";
      if (reason === "INVALID_MANAGER") setState("invalid");
      else if (reason === "PRIVATE") setState("private");
      else if (reason === "PASSWORD_REQUIRED" || reason === "SESSION_EXPIRED") setState("password");
      else if (err instanceof ApiError && err.status === 404) setState("missing");
      else setState("offline");
      setSharing(false);
    }
  }, [api, tool, code]);

  useLayoutEffect(() => {
    // StrictMode can run this twice after the fragment has already been removed.
    candidate.current = extractAndStripManageFragment() || candidate.current || readManageToken(tool, code);
  }, [code, tool, location.hash]);

  useEffect(() => {
    if (location.state?.showShare) void navigate(location.pathname, { replace: true });
  }, [location, navigate]);

  useEffect(() => {
    if (unlocked === undefined) return;
    void refresh();
    const invalidate = () => { generation.current++; };
    const hide = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      invalidate();
      candidate.current = "";
      flushSync(() => { setState("loading"); setSharing(false); });
    };
    const restore = (event: PageTransitionEvent | StorageEvent) => {
      if ("persisted" in event ? !event.persisted : event.key && event.key !== managerKey(tool, code)) return;
      candidate.current = readManageToken(tool, code);
      setState("loading");
      setSharing(false);
      void refresh();
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    window.addEventListener("storage", restore);
    return () => {
      invalidate();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("storage", restore);
    };
  }, [code, tool, refresh, unlocked, location.hash]);

  async function unlock(passphrase: string) {
    const request = ++generation.current;
    const info = await api.unlock(passphrase);
    if (request === generation.current) setState({ info, manageToken: "" });
  }

  async function leave() {
    if (leaving.current) return;
    leaving.current = true;
    generation.current++;
    try {
      await api.leave();
      if (readManageToken(tool, code)) saveManageToken(tool, code, "");
      candidate.current = "";
      setSharing(false);
      setState("loading");
    } catch {
      setNotice("未能完全退出，请检查网络和浏览器存储权限后重试。");
      setSharing(false);
      return;
    } finally {
      leaving.current = false;
    }
    await refresh();
  }

  function ignoreInvalidLink() {
    const stored = readManageToken(tool, code);
    if (stored && stored === candidate.current) {
      try { saveManageToken(tool, code, ""); } catch { setNotice("无法移除本机已失效的凭证。"); }
    }
    candidate.current = stored === candidate.current ? "" : stored;
    setState("loading");
    void refresh();
  }

  if (state === "offline" || workspace.error) return <section className="access-gate">
    <h1>暂时无法验证访问权限</h1>
    <button className="access-button" onClick={workspace.error ? workspace.refresh : refresh}>重新加载</button>
  </section>;
  if (state === "loading" || unlocked === undefined || (typeof state === "object" && state.info.role === "owner" && !unlocked)) {
    return <p className="access-gate" role="status">正在验证访问权限…</p>;
  }
  if (state === "missing") return <section className="access-gate">
    <h1>项目不存在或已过期</h1>
    <div className="flex flex-wrap justify-center gap-2">
      <Link className="access-button primary" to={TOOL_HOME[tool].path}>{TOOL_HOME[tool].label}</Link>
      <Link className="access-button" to="/tools">返回工具箱</Link>
    </div>
  </section>;
  if (state === "private") return <section className="access-gate">
    <LockKeyhole size={28} aria-hidden />
    <h1>仅工作台所有者可访问</h1>
    <Link className="access-button" to="/workspace">前往工作台</Link>
  </section>;
  if (state === "invalid") return <section className="access-gate">
    <h1>管理链接无效或已撤销</h1>
    <button className="access-button" onClick={ignoreInvalidLink}>忽略此管理链接</button>
  </section>;
  if (state === "password") return <PasswordGate unlock={unlock} />;

  const { info, manageToken } = state;
  return (
    <ProjectContext.Provider key={info.role} value={{ info, manageToken, refresh, openShare: () => setSharing(true), leave }}>
      {notice && <p role="alert" className="access-error">{notice}</p>}
      {children}
      {sharing && <SharePanel tool={tool} code={code} info={info} manageToken={manageToken}
        onClose={() => setSharing(false)} onLeave={leave} refresh={refresh}
        onClaim={async () => {
          await api.claim(manageToken, info.version);
          candidate.current = "";
          setSharing(false);
          await refresh();
        }} />}
    </ProjectContext.Provider>
  );
}
