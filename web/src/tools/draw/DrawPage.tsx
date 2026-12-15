import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import {
  Archive,
  Check,
  Copy,
  Dices,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
} from "lucide-react";
import { Toast, type ToastMessage } from "../../components/Toast";
import { ApiError, drawApi, type DrawRoom, type DrawRound } from "../../lib/api";
import { useRoomEvents } from "../../lib/realtime";
import {
  extractAndStripManageFragment,
  readDrawManageToken,
  saveDrawManageToken,
} from "../../lib/storage";
import {
  formatDrawResultText,
  parseCandidateList,
  runLocalDraw,
  type LocalDrawMode,
  type LocalDrawResult,
  type LocalGroupBy,
} from "./engine";

interface LocalHistoryItem extends LocalDrawResult {
  id: number;
  poolSize: number;
}

const DEFAULT_SAMPLE = "Alice\nBob\nCarol\nDave\nEve\nFrank";

export function DrawPage() {
  const { code } = useParams<{ code: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const isRoomMode = Boolean(code);
  const navState = location.state as { justCreated?: boolean } | null;

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const pushToast = useCallback((kind: "success" | "error", text: string) => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  // Shared mode controls
  const [mode, setMode] = useState<LocalDrawMode>("pick");
  const [count, setCount] = useState(1);
  const [groupBy, setGroupBy] = useState<LocalGroupBy>("group_count");
  const [withoutReplacement, setWithoutReplacement] = useState(true);
  const [skipAnimation, setSkipAnimation] = useState(false);
  const [revealKey, setRevealKey] = useState(0);

  // Local mode state
  const [localTitle, setLocalTitle] = useState("团队抽签");
  const [rawInput, setRawInput] = useState(DEFAULT_SAMPLE);
  const [localCandidates, setLocalCandidates] = useState<string[]>(() =>
    parseCandidateList(DEFAULT_SAMPLE),
  );
  const [localUsedSet, setLocalUsedSet] = useState<Set<string>>(() => new Set());
  const [localHistory, setLocalHistory] = useState<LocalHistoryItem[]>([]);
  const [allowSelfJoinOnCreate, setAllowSelfJoinOnCreate] = useState(true);
  const [creatingRoom, setCreatingRoom] = useState(false);

  // Room mode state
  const [manageToken, setManageToken] = useState(() => {
    if (!code) return "";
    const fragmentToken = extractAndStripManageFragment((t) =>
      saveDrawManageToken(code, t),
    );
    return fragmentToken || readDrawManageToken(code);
  });
  const [room, setRoom] = useState<DrawRoom | null>(null);
  const [loadingRoom, setLoadingRoom] = useState(Boolean(code));
  const [roomError, setRoomError] = useState("");
  const [selfJoinName, setSelfJoinName] = useState("");
  const [batchImportText, setBatchImportText] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const [showManageLinkModal, setShowManageLinkModal] = useState(() =>
    Boolean(navState?.justCreated),
  );

  const toastTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!toast) return;
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [toast]);

  const loadRoom = useCallback(
    async (roomCode: string, token: string) => {
      setLoadingRoom(true);
      setRoomError("");
      try {
        const fetched = await drawApi.getRoom(roomCode, token);
        setRoom(fetched);
      } catch (err) {
        if (err instanceof ApiError) {
          setRoomError(err.message);
        } else {
          setRoomError("加载抽签房间失败");
        }
        setRoom(null);
      } finally {
        setLoadingRoom(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    drawApi
      .getRoom(code, manageToken)
      .then((fetched) => {
        if (cancelled) return;
        setRoom(fetched);
        setRoomError("");
      })
      .catch((err) => {
        if (cancelled) return;
        setRoomError(err instanceof ApiError ? err.message : "加载抽签房间失败");
        setRoom(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingRoom(false);
      });
    return () => {
      cancelled = true;
    };
  }, [code, manageToken]);

  const { status: liveStatus, onlineCount } = useRoomEvents(
    code ? `/api/v1/draw/rooms/${encodeURIComponent(code)}/events` : null,
    {
      eventName: "room_updated",
      onEvent: (payload) => {
        if (!code) return;
        void drawApi
          .getRoom(code, manageToken)
          .then((fetched) => {
            setRoom(fetched);
            setRoomError("");
            if (payload.reason === "round_executed") {
              setRevealKey((k) => k + 1);
            }
          })
          .catch(() => {
            // Ignore transient refresh error; reconnect will resync.
          });
      },
    },
  );

  const handleApplyRawInput = () => {
    const parsed = parseCandidateList(rawInput);
    setLocalCandidates(parsed);
    setLocalUsedSet(new Set());
    pushToast("success", `已载入 ${parsed.length} 名去重候选人`);
  };

  const handleLocalDraw = () => {
    const pool =
      mode === "pick" && withoutReplacement
        ? localCandidates.filter((name) => !localUsedSet.has(name))
        : localCandidates;
    if (pool.length === 0) {
      pushToast("error", "剩余候选池为空，请先重置抽取池或添加名单");
      return;
    }
    if (mode === "pick" && count > pool.length) {
      pushToast("error", `剩余仅 ${pool.length} 人，无法一次抽取 ${count} 人`);
      return;
    }

    const res = runLocalDraw({ pool, mode, count, groupBy });
    if (mode === "pick" && withoutReplacement && res.winners) {
      setLocalUsedSet((prev) => {
        const next = new Set(prev);
        for (const w of res.winners!) next.add(w);
        return next;
      });
    }
    setLocalHistory((prev) => [
      { ...res, id: Date.now(), poolSize: pool.length },
      ...prev,
    ]);
    setRevealKey((k) => k + 1);
  };

  const handleCreateRoom = async () => {
    const title = localTitle.trim() || "团队抽签";
    setCreatingRoom(true);
    try {
      const created = await drawApi.createRoom({
        title,
        allowSelfJoin: allowSelfJoinOnCreate,
        candidates: localCandidates,
      });
      saveDrawManageToken(created.room.code, created.manageToken);
      setManageToken(created.manageToken);
      setRoom(created.room);
      setShowManageLinkModal(true);
      await navigate(`/tools/draw/${created.room.code}`, {
        state: { justCreated: true },
      });
      pushToast("success", "联机抽签室已创建，请记得保存管理链接");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "创建房间失败");
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleSelfJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code) return;
    const trimmed = selfJoinName.trim();
    if (!trimmed) {
      pushToast("error", "请输入你的名字");
      return;
    }
    setBusyAction(true);
    try {
      const res = await drawApi.addCandidates(code, [trimmed]);
      setSelfJoinName("");
      await loadRoom(code, manageToken);
      if (res.addedCount === 0 && res.skippedDuplicates > 0) {
        pushToast("error", "该名字已在候选池中");
      } else {
        pushToast("success", `已加入候选池：${trimmed}`);
      }
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "报名失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleManagerImport = async () => {
    if (!code || !manageToken) return;
    const names = parseCandidateList(batchImportText);
    if (names.length === 0) {
      pushToast("error", "请输入要导入的名单");
      return;
    }
    setBusyAction(true);
    try {
      const res = await drawApi.addCandidates(code, names, manageToken);
      setBatchImportText("");
      await loadRoom(code, manageToken);
      pushToast(
        "success",
        `已新增 ${res.addedCount} 人` +
          (res.skippedDuplicates > 0 ? `，跳过重复 ${res.skippedDuplicates} 人` : ""),
      );
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "导入失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteCandidate = async (candidateId: number) => {
    if (!code || !manageToken) return;
    setBusyAction(true);
    try {
      const updated = await drawApi.deleteCandidate(code, candidateId, manageToken);
      setRoom(updated);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "删除失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleRoomDraw = async () => {
    if (!code || !manageToken) return;
    setBusyAction(true);
    try {
      const res = await drawApi.executeRound(code, manageToken, {
        mode,
        count: mode === "order" ? undefined : count,
        groupBy: mode === "group" ? groupBy : undefined,
        withoutReplacement,
      });
      setRoom(res.room);
      setRevealKey((k) => k + 1);
      pushToast("success", `第 ${res.round.roundNumber} 轮抽取完成`);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "开奖失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleResetRoomPool = async () => {
    if (!code || !manageToken) return;
    setBusyAction(true);
    try {
      const updated = await drawApi.resetPool(code, manageToken);
      setRoom(updated);
      pushToast("success", "已重置抽签池，所有候选人重新入池");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "重置失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleRoomFlag = async (
    patch: Partial<Pick<DrawRoom, "allowSelfJoin" | "candidatesLocked" | "archived">>,
  ) => {
    if (!code || !manageToken) return;
    setBusyAction(true);
    try {
      const updated = await drawApi.updateRoom(code, manageToken, patch);
      setRoom(updated);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "更新房间设置失败");
    } finally {
      setBusyAction(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast("success", `已复制${label}`);
    } catch {
      pushToast("error", "复制失败，请手动选中复制");
    }
  };

  // Compute active view state
  const localRemaining =
    mode === "pick" && withoutReplacement
      ? localCandidates.filter((name) => !localUsedSet.has(name)).length
      : localCandidates.length;

  const roomRemaining = room
    ? mode === "pick" && withoutReplacement
      ? room.candidates.filter((c) => c.drawnCount === 0).length
      : room.candidates.length
    : 0;

  const latestLocal = localHistory[0] ?? null;
  const latestRoomRound: DrawRound | null = room?.rounds[0] ?? null;

  const shareUrl = code ? `${window.location.origin}/tools/draw/${code}` : "";
  const manageUrl =
    code && manageToken ? `${window.location.origin}/tools/draw/${code}#manage=${manageToken}` : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" style={{ color: "var(--ink)" }}>
              {isRoomMode ? (room?.title ?? "协作抽签室") : "团队抽签"}
            </h1>
            {isRoomMode && code ? (
              <span
                className="rounded-full px-2.5 py-0.5 font-mono text-xs font-medium"
                style={{ backgroundColor: "var(--surface-high)", color: "var(--ink-muted)" }}
              >
                {code}
              </span>
            ) : null}
            {isRoomMode && liveStatus !== "idle" ? (
              <span
                className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                style={{
                  backgroundColor: liveStatus === "live" ? "var(--primary-soft)" : "var(--surface-high)",
                  color: liveStatus === "live" ? "var(--primary)" : "var(--ink-muted)",
                }}
              >
                {liveStatus === "live"
                  ? `联机中 · ${onlineCount} 人在线`
                  : liveStatus === "reconnecting"
                    ? "重连中..."
                    : "连接中..."}
              </span>
            ) : null}
          </div>
          <p className="text-sm" style={{ color: "var(--ink-muted)" }}>
            {isRoomMode
              ? "多人联机实时同步 · 报名与开奖自动推送到所有在线成员，每轮附带 SHA-256 指纹"
              : "支持本地离线即抽，也可以一键开一个免登录的联机抽签室发到群里"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isRoomMode ? (
            <>
              <button
                type="button"
                onClick={() => void loadRoom(code!, manageToken)}
                className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: "var(--surface-low)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink)",
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>刷新</span>
              </button>
              <button
                type="button"
                onClick={() => void copyText(shareUrl, "公开分享链接")}
                className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: "var(--surface-low)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink)",
                }}
              >
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>复制分享链接</span>
              </button>
              {room?.canManage && manageUrl ? (
                <button
                  type="button"
                  onClick={() => void copyText(manageUrl, "发起人管理链接")}
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: "var(--gold-soft)",
                    color: "var(--gold-ink)",
                    border: "1px solid var(--gold)",
                  }}
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>复制管理链接</span>
                </button>
              ) : null}
              <Link
                to="/tools/draw"
                className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-medium"
                style={{ backgroundColor: "var(--surface-high)", color: "var(--ink-muted)" }}
              >
                返回本地抽签
              </Link>
            </>
          ) : null}
        </div>
      </div>

      {isRoomMode && showManageLinkModal && manageUrl ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm"
          style={{
            backgroundColor: "var(--gold-soft)",
            borderColor: "var(--gold)",
            color: "var(--gold-ink)",
          }}
        >
          <span>
            管理凭证已缓存在当前浏览器；如换设备管理，请复制并妥善保存管理链接（丢失不可找回）。
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText(manageUrl, "管理链接")}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold"
              style={{ backgroundColor: "var(--gold)", color: "var(--primary-ink)" }}
            >
              <Copy className="h-3 w-3" aria-hidden="true" />
              <span>复制管理链接</span>
            </button>
            <button
              type="button"
              onClick={() => setShowManageLinkModal(false)}
              className="rounded-full px-2 py-1 text-xs underline"
            >
              知道了
            </button>
          </div>
        </div>
      ) : null}

      {isRoomMode && loadingRoom && !room ? (
        <div
          className="rounded-[22px] border p-10 text-center text-sm"
          style={{
            backgroundColor: "var(--surface-low)",
            borderColor: "var(--border-subtle)",
            color: "var(--ink-muted)",
          }}
        >
          正在加载抽签室...
        </div>
      ) : null}

      {isRoomMode && roomError ? (
        <div
          className="space-y-3 rounded-[22px] border p-8 text-center"
          style={{
            backgroundColor: "var(--danger-soft)",
            borderColor: "var(--danger)",
            color: "var(--danger)",
          }}
        >
          <p className="text-base font-semibold">{roomError}</p>
          <Link
            to="/tools/draw"
            className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
            style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
          >
            新建本地或协作抽签
          </Link>
        </div>
      ) : null}

      {(!isRoomMode || room) ? (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left column: configuration & candidate pool */}
          <section className="space-y-5 lg:col-span-5">
            {/* Mode & Parameters (always available in local mode; manager-only in room mode) */}
            {(!isRoomMode || room?.canManage) ? (
              <div
                className="space-y-4 rounded-[22px] border p-5"
                style={{
                  backgroundColor: "var(--surface-low)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
                    抽取规则
                  </span>
                  <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                    当前可用：{isRoomMode ? roomRemaining : localRemaining} 人
                  </span>
                </div>

                <div
                  role="tablist"
                  aria-label="抽取模式"
                  className="grid grid-cols-3 gap-1 rounded-full p-1"
                  style={{ backgroundColor: "var(--surface-high)" }}
                >
                  {(
                    [
                      ["pick", "随机点名"],
                      ["group", "随机分组"],
                      ["order", "随机排序"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      role="tab"
                      aria-selected={mode === val}
                      onClick={() => setMode(val)}
                      className="spring-ease rounded-full py-1.5 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor: mode === val ? "var(--primary-soft)" : "transparent",
                        color: mode === val ? "var(--primary)" : "var(--ink-muted)",
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {mode !== "order" ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {mode === "group" ? (
                      <div className="flex items-center gap-1 rounded-full p-1" style={{ backgroundColor: "var(--surface-high)" }}>
                        <button
                          type="button"
                          onClick={() => setGroupBy("group_count")}
                          className="rounded-full px-3 py-1 text-xs font-medium"
                          style={{
                            backgroundColor: groupBy === "group_count" ? "var(--surface-low)" : "transparent",
                            color: "var(--ink)",
                          }}
                        >
                          分成 K 组
                        </button>
                        <button
                          type="button"
                          onClick={() => setGroupBy("group_size")}
                          className="rounded-full px-3 py-1 text-xs font-medium"
                          style={{
                            backgroundColor: groupBy === "group_size" ? "var(--surface-low)" : "transparent",
                            color: "var(--ink)",
                          }}
                        >
                          每组 N 人
                        </button>
                      </div>
                    ) : (
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs" style={{ color: "var(--ink)" }}>
                        <input
                          type="checkbox"
                          checked={withoutReplacement}
                          onChange={(e) => setWithoutReplacement(e.target.checked)}
                          className="accent-[var(--primary)]"
                        />
                        <span>不放回连抽</span>
                      </label>
                    )}

                    <div className="flex items-center gap-2">
                      <span className="text-xs" style={{ color: "var(--ink-muted)" }}>
                        {mode === "pick"
                          ? "抽取人数"
                          : groupBy === "group_count"
                            ? "组数"
                            : "每组人数"}
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        aria-label="抽取数量"
                        value={count}
                        onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                        className="w-16 rounded-xl border px-2.5 py-1 text-center font-mono text-sm"
                        style={{
                          backgroundColor: "var(--surface-high)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--ink)",
                        }}
                      />
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyAction || Boolean(room?.archived)}
                    onClick={isRoomMode ? () => void handleRoomDraw() : handleLocalDraw}
                    className="spring-ease inline-flex flex-1 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--primary)",
                      color: "var(--primary-ink)",
                    }}
                  >
                    <Dices className="h-4 w-4" aria-hidden="true" />
                    <span>{room?.archived ? "房间已归档" : "立即开奖"}</span>
                  </button>

                  {mode === "pick" && withoutReplacement ? (
                    <button
                      type="button"
                      disabled={busyAction || Boolean(room?.archived)}
                      onClick={
                        isRoomMode
                          ? () => void handleResetRoomPool()
                          : () => {
                              setLocalUsedSet(new Set());
                              pushToast("success", "已重置本地抽取池");
                            }
                      }
                      title="重置已抽中标记"
                      className="inline-flex items-center gap-1 rounded-full border px-3.5 py-2.5 text-xs font-medium disabled:opacity-50"
                      style={{
                        backgroundColor: "var(--surface-high)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--ink)",
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>重置池</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* Candidate list / self-join / create room */}
            <div
              className="space-y-4 rounded-[22px] border p-5"
              style={{
                backgroundColor: "var(--surface-low)",
                borderColor: "var(--border-subtle)",
              }}
            >
              {!isRoomMode ? (
                <>
                  <div className="flex items-center justify-between">
                    <label htmlFor="candidate-textarea" className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
                      候选名单（{localCandidates.length} 人）
                    </label>
                    <button
                      type="button"
                      onClick={handleApplyRawInput}
                      className="rounded-full px-3 py-1 text-xs font-semibold"
                      style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
                    >
                      解析并去重
                    </button>
                  </div>

                  <textarea
                    id="candidate-textarea"
                    rows={5}
                    value={rawInput}
                    onChange={(e) => setRawInput(e.target.value)}
                    placeholder="每行一个名字，或用逗号/制表符分隔..."
                    className="w-full rounded-2xl border p-3 text-sm"
                    style={{
                      backgroundColor: "var(--surface-high)",
                      borderColor: "var(--border-subtle)",
                      color: "var(--ink)",
                    }}
                  />

                  <div className="flex flex-wrap gap-1.5">
                    {localCandidates.map((name) => {
                      const used = withoutReplacement && mode === "pick" && localUsedSet.has(name);
                      return (
                        <span
                          key={name}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium"
                          style={{
                            backgroundColor: used ? "var(--gold-soft)" : "var(--surface-high)",
                            color: used ? "var(--gold-ink)" : "var(--ink)",
                            opacity: used ? 0.8 : 1,
                          }}
                        >
                          <span>{name}</span>
                          {used ? <span className="text-[10px]">已抽</span> : null}
                        </span>
                      );
                    })}
                  </div>

                  <div className="space-y-3 border-t pt-4" style={{ borderColor: "var(--border-subtle)" }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold" style={{ color: "var(--ink)" }}>
                        需要发链接让团队成员查看或自助报名？
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={localTitle}
                        onChange={(e) => setLocalTitle(e.target.value)}
                        aria-label="抽签房间标题"
                        placeholder="房间标题（如：周五值日抽签）"
                        className="min-w-0 flex-1 rounded-xl border px-3 py-1.5 text-sm"
                        style={{
                          backgroundColor: "var(--surface-high)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--ink)",
                        }}
                      />
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs" style={{ color: "var(--ink-muted)" }}>
                        <input
                          type="checkbox"
                          checked={allowSelfJoinOnCreate}
                          onChange={(e) => setAllowSelfJoinOnCreate(e.target.checked)}
                        />
                        <span>允许自助报名</span>
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={creatingRoom}
                      onClick={() => void handleCreateRoom()}
                      className="w-full rounded-full border px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50"
                      style={{
                        backgroundColor: "var(--surface-high)",
                        borderColor: "var(--border-subtle)",
                        color: "var(--primary)",
                      }}
                    >
                      {creatingRoom ? "正在创建联机抽签室..." : "创建联机抽签室（发群里同步看结果）"}
                    </button>
                  </div>
                </>
              ) : room ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
                      候选名单（{room.candidates.length} / 200）
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {room.candidatesLocked ? (
                        <span className="rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ backgroundColor: "var(--surface-high)", color: "var(--ink-muted)" }}>
                          已锁定
                        </span>
                      ) : null}
                      {room.archived ? (
                        <span className="rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}>
                          已归档
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Public self-join form */}
                  {room.allowSelfJoin && !room.candidatesLocked && !room.archived ? (
                    <form onSubmit={(e) => void handleSelfJoin(e)} className="flex gap-2">
                      <input
                        type="text"
                        value={selfJoinName}
                        onChange={(e) => setSelfJoinName(e.target.value)}
                        placeholder="输入你的名字加入抽签"
                        aria-label="自助报名姓名"
                        maxLength={60}
                        className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm"
                        style={{
                          backgroundColor: "var(--surface-high)",
                          borderColor: "var(--border-subtle)",
                          color: "var(--ink)",
                        }}
                      />
                      <button
                        type="submit"
                        disabled={busyAction}
                        className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-50"
                        style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>加入</span>
                      </button>
                    </form>
                  ) : null}

                  {/* Candidate chips */}
                  {room.candidates.length === 0 ? (
                    <p className="rounded-xl p-4 text-center text-xs" style={{ backgroundColor: "var(--surface-high)", color: "var(--ink-muted)" }}>
                      暂无候选人，{room.allowSelfJoin ? "可在上方自助报名" : "等待发起人导入名单"}。
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {room.candidates.map((c) => (
                        <span
                          key={c.id}
                          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
                          style={{
                            backgroundColor: c.drawnCount > 0 ? "var(--gold-soft)" : "var(--surface-high)",
                            color: c.drawnCount > 0 ? "var(--gold-ink)" : "var(--ink)",
                          }}
                        >
                          <span>{c.name}</span>
                          {c.drawnCount > 0 ? (
                            <span className="font-mono text-[10px]">×{c.drawnCount}</span>
                          ) : null}
                          {room.canManage && !room.archived ? (
                            <button
                              type="button"
                              aria-label={`移除 ${c.name}`}
                              onClick={() => void handleDeleteCandidate(c.id)}
                              className="rounded-full p-0.5 opacity-60 hover:opacity-100"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Manager tools */}
                  {room.canManage && !room.archived ? (
                    <div className="space-y-3 border-t pt-4" style={{ borderColor: "var(--border-subtle)" }}>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleToggleRoomFlag({ candidatesLocked: !room.candidatesLocked })}
                          className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                          style={{ backgroundColor: "var(--surface-high)", borderColor: "var(--border-subtle)", color: "var(--ink)" }}
                        >
                          {room.candidatesLocked ? (
                            <>
                              <Unlock className="h-3 w-3" aria-hidden="true" />
                              <span>解锁名单</span>
                            </>
                          ) : (
                            <>
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              <span>锁定名单</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleRoomFlag({ allowSelfJoin: !room.allowSelfJoin })}
                          className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                          style={{ backgroundColor: "var(--surface-high)", borderColor: "var(--border-subtle)", color: "var(--ink)" }}
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>{room.allowSelfJoin ? "关闭自助报名" : "开启自助报名"}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleRoomFlag({ archived: true })}
                          className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                          style={{ backgroundColor: "var(--danger-soft)", borderColor: "var(--danger)", color: "var(--danger)" }}
                        >
                          <Archive className="h-3 w-3" aria-hidden="true" />
                          <span>归档房间</span>
                        </button>
                      </div>

                      <div className="flex gap-2">
                        <textarea
                          rows={2}
                          value={batchImportText}
                          onChange={(e) => setBatchImportText(e.target.value)}
                          placeholder="发起人批量补充名单（换行或逗号分隔）"
                          className="min-w-0 flex-1 rounded-xl border p-2 text-xs"
                          style={{
                            backgroundColor: "var(--surface-high)",
                            borderColor: "var(--border-subtle)",
                            color: "var(--ink)",
                          }}
                        />
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleManagerImport()}
                          className="inline-flex items-center gap-1 self-end rounded-full px-3.5 py-2 text-xs font-semibold"
                          style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>导入</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          </section>

          {/* Right column: Ceremonial reveal stage & verifiable history */}
          <section className="space-y-5 lg:col-span-7">
            <div
              className="rounded-[24px] border p-6"
              style={{
                backgroundColor: "var(--surface-low)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
                <div className="flex items-center gap-2">
                  <span style={{ color: "var(--gold)" }} aria-hidden="true">
                    ✦
                  </span>
                  <h2 className="text-base font-semibold" style={{ color: "var(--ink)" }}>
                    开奖结果舞台
                  </h2>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs" style={{ color: "var(--ink-muted)" }}>
                  <input
                    type="checkbox"
                    checked={skipAnimation}
                    onChange={(e) => setSkipAnimation(e.target.checked)}
                  />
                  <span>跳过揭晓动效</span>
                </label>
              </div>

              {isRoomMode && latestRoomRound ? (
                <ResultStage
                  key={`${latestRoomRound.id}-${revealKey}`}
                  skipAnimation={skipAnimation}
                  title={room?.title ?? "团队抽签"}
                  subtitle={`第 ${latestRoomRound.roundNumber} 轮 · 参与池 ${latestRoomRound.poolSize} 人`}
                  result={latestRoomRound.result}
                  mode={latestRoomRound.mode as LocalDrawMode}
                  digest={latestRoomRound.digestSha256}
                  onCopy={(md) =>
                    void copyText(
                      formatDrawResultText(
                        `${room?.title ?? "团队抽签"}（第 ${latestRoomRound.roundNumber} 轮）`,
                        { mode: latestRoomRound.mode as LocalDrawMode, ...latestRoomRound.result },
                        md,
                      ),
                      md ? "Markdown 结果" : "文本结果",
                    )
                  }
                />
              ) : !isRoomMode && latestLocal ? (
                <ResultStage
                  key={`${latestLocal.id}-${revealKey}`}
                  skipAnimation={skipAnimation}
                  title={localTitle || "团队抽签"}
                  subtitle={`本地 CSPRNG · 参与池 ${latestLocal.poolSize} 人 · ${latestLocal.timestamp}`}
                  result={latestLocal}
                  mode={latestLocal.mode}
                  onCopy={(md) =>
                    void copyText(
                      formatDrawResultText(localTitle || "团队抽签", latestLocal, md),
                      md ? "Markdown 结果" : "文本结果",
                    )
                  }
                />
              ) : (
                <div
                  className="rounded-2xl p-10 text-center text-sm"
                  style={{ backgroundColor: "var(--surface-high)", color: "var(--ink-muted)" }}
                >
                  {isRoomMode
                    ? "尚未执行开奖，等待发起人点击「立即开奖」。"
                    : "在左侧确认候选名单后，点击「立即开奖」即可揭晓结果。"}
                </div>
              )}
            </div>

            {/* History / Audit trail */}
            <div
              className="space-y-3 rounded-[22px] border p-5"
              style={{
                backgroundColor: "var(--surface-low)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <h3 className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
                历次抽取记录
              </h3>

              {isRoomMode && room ? (
                room.rounds.length === 0 ? (
                  <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                    暂无历史轮次。
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {room.rounds.map((r) => (
                      <li
                        key={r.id}
                        className="rounded-2xl p-3.5 text-xs"
                        style={{ backgroundColor: "var(--surface-high)" }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
                          <span className="font-semibold" style={{ color: "var(--ink)" }}>
                            第 {r.roundNumber} 轮 · {modeLabel(r.mode)}
                          </span>
                          <span className="font-mono" style={{ color: "var(--ink-muted)" }}>
                            池 {r.poolSize} 人 · {new Date(r.createdAt).toLocaleString("zh-CN")}
                          </span>
                        </div>
                        <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>
                          {summarizeResult(r.mode as LocalDrawMode, r.result)}
                        </p>
                        <p className="mt-1 truncate font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                          SHA-256: {r.digestSha256}
                        </p>
                      </li>
                    ))}
                  </ul>
                )
              ) : localHistory.length === 0 ? (
                <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                  本地抽取记录会保留在当前页面，方便连续核对。
                </p>
              ) : (
                <ul className="space-y-2">
                  {localHistory.map((item, idx) => (
                    <li
                      key={item.id}
                      className="rounded-2xl p-3 text-xs"
                      style={{ backgroundColor: "var(--surface-high)" }}
                    >
                      <div className="flex items-center justify-between pb-1" style={{ color: "var(--ink-muted)" }}>
                        <span className="font-semibold" style={{ color: "var(--ink)" }}>
                          第 {localHistory.length - idx} 次 · {modeLabel(item.mode)}
                        </span>
                        <span className="font-mono">{item.timestamp}</span>
                      </div>
                      <p className="text-sm" style={{ color: "var(--ink)" }}>
                        {summarizeResult(item.mode, item)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      ) : null}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function ResultStage({
  title: _title,
  subtitle,
  mode,
  result,
  digest,
  skipAnimation,
  onCopy,
}: {
  title: string;
  subtitle: string;
  mode: LocalDrawMode;
  result: { winners?: string[]; groups?: string[][]; order?: string[] };
  digest?: string;
  skipAnimation: boolean;
  onCopy: (markdown: boolean) => void;
}) {
  const animClass = skipAnimation ? "" : "animate-draw-reveal";

  return (
    <div
      className={`space-y-4 rounded-2xl border p-5 ${animClass}`}
      style={{
        backgroundColor: "var(--gold-soft)",
        borderColor: "var(--gold)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: "var(--gold-ink)" }}>
        <span>{subtitle}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onCopy(false)}
            className="rounded-full px-2.5 py-1 font-medium"
            style={{ backgroundColor: "var(--surface-low)", color: "var(--ink)" }}
          >
            复制文本
          </button>
          <button
            type="button"
            onClick={() => onCopy(true)}
            className="rounded-full px-2.5 py-1 font-medium"
            style={{ backgroundColor: "var(--surface-low)", color: "var(--ink)" }}
          >
            复制 Markdown
          </button>
        </div>
      </div>

      {mode === "pick" && result.winners ? (
        <div className="flex flex-wrap gap-2.5">
          {result.winners.map((w, idx) => (
            <div
              key={`${w}-${idx}`}
              className={`rounded-2xl px-4 py-2.5 text-lg font-bold shadow-xs ${animClass}`}
              style={{
                backgroundColor: "var(--surface-low)",
                color: "var(--ink)",
                animationDelay: skipAnimation ? undefined : `${idx * 65}ms`,
              }}
            >
              {w}
            </div>
          ))}
        </div>
      ) : null}

      {mode === "group" && result.groups ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {result.groups.map((members, idx) => (
            <div
              key={idx}
              className="rounded-2xl p-3.5"
              style={{ backgroundColor: "var(--surface-low)" }}
            >
              <div className="pb-1.5 text-xs font-semibold" style={{ color: "var(--primary)" }}>
                第 {idx + 1} 组（{members.length} 人）
              </div>
              <div className="flex flex-wrap gap-1.5 text-sm font-medium" style={{ color: "var(--ink)" }}>
                {members.join("、")}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {mode === "order" && result.order ? (
        <ol className="grid gap-2 sm:grid-cols-2">
          {result.order.map((name, idx) => (
            <li
              key={`${name}-${idx}`}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium"
              style={{ backgroundColor: "var(--surface-low)", color: "var(--ink)" }}
            >
              <span className="font-mono text-xs font-bold" style={{ color: "var(--gold-ink)" }}>
                #{idx + 1}
              </span>
              <span>{name}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {digest ? (
        <div className="pt-1 font-mono text-[11px]" style={{ color: "var(--gold-ink)" }}>
          校验指纹：{digest}
        </div>
      ) : null}
    </div>
  );
}

function modeLabel(mode: string): string {
  if (mode === "pick") return "随机点名";
  if (mode === "group") return "随机分组";
  return "随机排序";
}

function summarizeResult(
  mode: LocalDrawMode,
  res: { winners?: string[]; groups?: string[][]; order?: string[] },
): string {
  if (mode === "pick" && res.winners) return res.winners.join("、");
  if (mode === "group" && res.groups) {
    return res.groups.map((g, idx) => `第${idx + 1}组(${g.join("、")})`).join(" · ");
  }
  if (res.order) return res.order.join(" → ");
  return "";
}
