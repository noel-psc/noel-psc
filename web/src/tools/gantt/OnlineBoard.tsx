import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ApiError, ganttApi, type GanttBoard, type UpdateGanttBoardRequest } from "../../lib/api";
import { useRoomEvents } from "../../lib/realtime";
import { extractAndStripManageFragment, readGanttManageToken, saveGanttManageToken } from "../../lib/storage";
import { errorText, PassphraseForm } from "./GanttAccess";
import { GanttWorkspace } from "./GanttWorkspace";

interface LiveProps {
  code: string;
  refresh: (closed?: boolean) => Promise<void>;
}

function LiveStatus({ code, refresh }: LiveProps) {
  const { status, onlineCount } = useRoomEvents(ganttApi.events(code), {
    eventName: "board_updated",
    onEvent: () => void refresh(),
    // Fetch after subscription too, closing the gap after the initial GET.
    onOpen: () => void refresh(),
    onDisconnect: (closed) => void refresh(closed),
  });
  return <span>{status === "live" ? `${onlineCount} 人在线` : status === "reconnecting" ? "正在重连" : "正在连接"}</span>;
}

type BoardState = GanttBoard | "loading" | "locked" | "missing" | "unavailable";

export function OnlineBoard({ code }: { code: string }) {
  const [state, setState] = useState<BoardState>("loading");
  const [notice, setNotice] = useState("");
  const [streamKey, setStreamKey] = useState(0);
  const [storageWarning, setStorageWarning] = useState("");
  const location = useLocation();
  const navigate = useNavigate();
  const [published, setPublished] = useState(Boolean(location.state?.published));
  const token = useRef("");
  const [managementLinkToken, setManagementLinkToken] = useState("");
  const generation = useRef(0);
  const leaving = useRef(false);

  const closeAccess = useCallback((next: "locked" | "missing") => {
    generation.current++;
    token.current = "";
    setManagementLinkToken("");
    setState(next);
    setPublished(false);
    setNotice("");
    setStorageWarning("");
  }, []);

  const accept = useCallback((next: GanttBoard) => {
    setState((current) => typeof current === "object" && current.revision > next.revision ? current : next);
    setNotice("");
  }, []);

  const refresh = useCallback(async (closed = false) => {
    if (leaving.current) return;
    const request = ++generation.current;
    const manageToken = token.current;
    try {
      const snapshot = await ganttApi.get(code, manageToken);
      if (request !== generation.current) return;
      if (snapshot.canManage) setManagementLinkToken(manageToken);
      if (snapshot.canManage && manageToken && readGanttManageToken(code) !== manageToken) {
        try {
          saveGanttManageToken(code, manageToken);
        } catch {
          setStorageWarning("本机无法保存管理权限，请立即备份管理链接。");
        }
      }
      accept(snapshot);
      // Rotation terminates the old stream. A manager GET issues a new viewing cookie.
      if (closed && snapshot.canManage) setStreamKey(snapshot.revision);
    } catch (error) {
      if (request !== generation.current) return;
      if (error instanceof ApiError) {
        if (error.status === 404) return closeAccess("missing");
        if (error.status === 401 || error.status === 403) {
          closeAccess("locked");
          if (manageToken) setNotice("管理链接无效，可用查看口令进入。");
          return;
        }
      }
      setNotice(errorText(error));
      setState((prev) => typeof prev === "object" ? prev : "unavailable");
    }
  }, [code, accept, closeAccess]);

  useEffect(() => {
    extractAndStripManageFragment((incoming) => { token.current = incoming; });
    if (!token.current) token.current = readGanttManageToken(code);
    void refresh();
    // A StrictMode remount must retain the fragment that was already stripped.
    function invalidateRequests() {
      generation.current++;
    }
    const onHide = (event: PageTransitionEvent) => {
      if (event.persisted) {
        invalidateRequests();
        setState("loading");
      }
    };
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      token.current = readGanttManageToken(code);
      void refresh();
    };
    const onStorage = (event: StorageEvent) => {
      if (token.current && event.oldValue === token.current && !event.newValue) closeAccess("locked");
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("storage", onStorage);
    return () => {
      invalidateRequests();
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("storage", onStorage);
    };
  }, [code, refresh, closeAccess]);

  useEffect(() => {
    if (location.state?.published) void navigate(location.pathname, { replace: true });
  }, [location, navigate]);

  async function unlock(passphrase: string) {
    const snapshot = await ganttApi.unlock(code, { passphrase });
    generation.current++;
    accept(snapshot);
  }

  async function leave() {
    if (token.current && readGanttManageToken(code)) {
      try {
        saveGanttManageToken(code, "");
      } catch {
        throw new Error("无法移除本机管理凭证，请检查浏览器存储权限");
      }
    }
    leaving.current = true;
    generation.current++;
    try {
      await ganttApi.leave(code);
      closeAccess("locked");
    } finally {
      leaving.current = false;
    }
  }

  async function update(body: UpdateGanttBoardRequest) {
    const manageToken = token.current;
    try {
      const snapshot = await ganttApi.update(code, manageToken, body);
      if (manageToken && token.current === manageToken) accept(snapshot);
      if (body.passphrase) await refresh(true);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404) closeAccess("missing");
        if (error.status === 401 || error.status === 403) closeAccess("locked");
        if (error.status === 409) {
          void refresh();
          throw new Error("看板已更新，未覆盖其他人的改动。请保留你的修改，关闭后重新编辑。");
        }
      }
      throw new Error(errorText(error));
    }
  }

  if (state === "loading") return <p className="gantt-lock" role="status">正在读取看板…</p>;
  if (state === "missing") return <h1 className="gantt-lock">看板不存在或已过期</h1>;
  if (state === "unavailable") return <div className="gantt-lock">
    <p role="alert">{notice}</p>
    <button className="gantt-btn mt-4" onClick={() => void refresh()}>重新加载</button>
  </div>;
  if (state === "locked") return <>
    {notice && <p role="status" className="text-center">{notice}</p>}
    <PassphraseForm mode="unlock" onSubmit={unlock} />
  </>;
  return <GanttWorkspace
    board={state.data}
    notice={storageWarning || notice}
    source={{ kind: "online", snapshot: state, token: managementLinkToken, published,
      update, leave, live: <LiveStatus key={streamKey} code={code} refresh={refresh} /> }}
  />;
}
