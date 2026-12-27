import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { saveManageToken } from "../../lib/storage";
import { useProjectAccess } from "../../access/ProjectAccess";
import { ApiError, ganttApi, type GanttBoard, type UpdateGanttBoardRequest } from "../../lib/api";
import { useRoomEvents } from "../../lib/realtime";
import { errorText } from "./GanttAccess";
import { GanttWorkspace } from "./GanttWorkspace";

function LiveStatus({ code, refresh }: { code: string; refresh: () => Promise<void> }) {
  const { status, onlineCount } = useRoomEvents(ganttApi.events(code), {
    eventName: "board_updated",
    onEvent: () => void refresh(),
    // Fetch after subscription too, closing the gap after the initial GET.
    onOpen: () => void refresh(),
  });
  return <span>{status === "live" ? `${onlineCount} 人在线` : status === "reconnecting" ? "正在重连" : "正在连接"}</span>;
}

type BoardState = GanttBoard | "loading" | "missing" | "unavailable";

export function OnlineBoard({ code }: { code: string }) {
  const { info, manageToken, refresh: refreshAccess } = useProjectAccess();
  const [state, setState] = useState<BoardState>("loading");
  const [notice, setNotice] = useState("");
  const generation = useRef(0);

  const handleAccessError = useCallback((error: unknown) => {
    if (!(error instanceof ApiError)) return false;
    if (error.status === 404) {
      setState("missing");
    } else if (error.status === 401 || error.status === 403) {
      setState("unavailable");
      setNotice(errorText(error));
      void refreshAccess();
    } else {
      return false;
    }
    generation.current++;
    return true;
  }, [refreshAccess]);

  const refresh = useCallback(() => {
    const request = ++generation.current;
    return ganttApi.get(code, manageToken).then((snapshot) => {
      if (request !== generation.current) return;
      setState((current) => typeof current === "object" && current.revision > snapshot.revision ? current : snapshot);
      setNotice("");
    }, (error) => {
      if (request !== generation.current || handleAccessError(error)) return;
      setNotice(errorText(error));
      setState((current) => typeof current === "object" ? current : "unavailable");
    });
  }, [code, manageToken, handleAccessError]);

  useEffect(() => {
    function invalidate() { generation.current++; }
    void refresh();
    return invalidate;
  }, [refresh]);

  async function update(body: UpdateGanttBoardRequest) {
    try {
      const snapshot = await ganttApi.update(code, manageToken, body);
      // A late write must not restore a closed board or replace a newer live snapshot.
      setState((current) => typeof current === "object" && current.revision < snapshot.revision ? snapshot : current);
      setNotice("");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        void refresh();
        throw new Error("看板已更新，未覆盖其他人的改动。请保留你的修改，关闭后重新编辑。");
      }
      handleAccessError(error);
      throw new Error(errorText(error));
    }
  }

  async function remove(revision: number) {
    try {
      await ganttApi.remove(code, manageToken, { revision });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        void refresh();
        throw new Error("甘特图已更新，未执行删除。请核对新内容后再试。");
      }
      handleAccessError(error);
      throw new Error(errorText(error));
    }
    if (manageToken) {
      try { saveManageToken("gantt", code, ""); } catch {
        // The deleted capability is no longer valid, even if local storage is disabled.
      }
    }
  }

  if (state === "loading") return <p className="gantt-lock" role="status">正在读取看板…</p>;
  if (state === "missing") return <div className="gantt-lock">
    <h1>看板不存在或已过期</h1>
    <Link to="/tools/gantt" className="gantt-btn">全部甘特图</Link>
  </div>;
  if (state === "unavailable") return <div className="gantt-lock">
    <p role="alert">{notice}</p>
    <button className="gantt-btn mt-4" onClick={() => void refresh()}>重新加载</button>
  </div>;
  return <GanttWorkspace
    board={state.data}
    notice={notice}
    source={{
      kind: "online", snapshot: state, update,
      remove: info.role === "owner" || (info.role === "manager" && !info.owned) ? remove : undefined,
      live: <LiveStatus code={code} refresh={refresh} />,
    }}
  />;
}
