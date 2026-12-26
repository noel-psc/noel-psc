import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { ganttApi } from "../../lib/api";
import { readLocalGanttJson, saveGanttManageToken, saveLocalGanttJson } from "../../lib/storage";
import { createDemoBoard, parseBoardJson, type GanttBoardData } from "./engine";
import { ConfirmAction } from "./GanttAccess";
import { OnlineBoard } from "./OnlineBoard";
import { GanttWorkspace, downloadJson } from "./GanttWorkspace";
import "./gantt.css";

type Draft = { data: GanttBoardData; notice: string } | { invalid: string };

function loadDraft(): Draft {
  let raw: string | null;
  try {
    raw = readLocalGanttJson();
  } catch {
    return { data: createDemoBoard(), notice: "无法读取本机草稿，请在离开前导出 JSON" };
  }
  if (raw === null) return { data: createDemoBoard(), notice: "" };
  const result = parseBoardJson(raw);
  return result.ok ? { data: result.data, notice: "" } : { invalid: raw };
}

function LocalBoard() {
  const navigate = useNavigate();
  const [draft, setDraft] = useState(loadDraft);
  const [clearing, setClearing] = useState(false);

  async function save(data: GanttBoardData) {
    let notice = "";
    try {
      saveLocalGanttJson(JSON.stringify(data));
    } catch {
      notice = "本机保存失败，改动仅在本页有效。请在离开前导出 JSON。";
    }
    setDraft({ data, notice });
  }

  async function clear() {
    try {
      saveLocalGanttJson(null);
    } catch {
      throw new Error("未能清除本机草稿，请检查浏览器的存储权限");
    }
    setDraft({ data: { title: "未命名排期", note: "", tasks: [] }, notice: "" });
    setClearing(false);
  }

  if ("invalid" in draft) {
    return (
      <section className="gantt-lock">
        <h1>无法读取本机排期</h1>
        <p>原始内容仍在本机。请先下载备份，修正格式后再导入。</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button className="gantt-btn primary" onClick={() => downloadJson(draft.invalid)}>下载原始内容</button>
          <button className="gantt-btn danger" onClick={() => setClearing(true)}>清除本机草稿</button>
        </div>
        {clearing && <ConfirmAction title="清除草稿" onClose={() => setClearing(false)} onConfirm={clear}>
          删除后无法恢复这份排期。
        </ConfirmAction>}
      </section>
    );
  }

  async function publish(data: GanttBoardData, passphrase: string) {
    const { board, manageToken } = await ganttApi.create({ data, passphrase });
    let target = `/tools/gantt/${board.code}`;
    try {
      saveGanttManageToken(board.code, manageToken);
    } catch {
      // The destination consumes the fragment in memory when persistent storage is unavailable.
      target += `#manage=${encodeURIComponent(manageToken)}`;
    }
    await navigate(target, { state: { published: true } });
  }

  return <GanttWorkspace board={draft.data} notice={draft.notice} source={{ kind: "local", save, clear, publish }} />;
}

export function GanttPage() {
  const { code } = useParams<{ code: string }>();
  if (!code) return <LocalBoard />;
  if (!/^[a-z0-9]{10}$/.test(code)) return <h1 className="gantt-lock">看板链接无效</h1>;
  return <OnlineBoard key={code} code={code} />;
}
