import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import {
  Archive,
  Check,
  Copy,
  Dices,
  Lock,
  Plus,
  RotateCcw,
  Trash2,
  Unlock,
  UserPlus,
} from "lucide-react";
import { AccessFields, useCreateAccess } from "../../access/CreateAccess";
import { ProjectActions, useProjectAccess } from "../../access/ProjectAccess";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/ToastContext";
import { ApiError, drawApi, type DrawRoom, type DrawRound } from "../../lib/api";
import { useRoomEvents } from "../../lib/realtime";
import {
  formatDrawResultText,
  parseCandidateList,
  runLocalDraw,
  type LocalDrawMode,
  type LocalDrawResult,
  type LocalGroupBy,
} from "./engine";
import "./draw.css";

interface LocalHistoryItem extends LocalDrawResult {
  id: number;
  poolSize: number;
}

const DEFAULT_SAMPLE = "张三\n李四\n王五\n赵六";

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export default function DrawPage() {
  const { code } = useParams<{ code: string }>();
  const { manageToken, refresh } = useProjectAccess("optional");
  const { notify } = useToast();
  const isRoomMode = Boolean(code);

  // Shared mode controls
  const [mode, setMode] = useState<LocalDrawMode>("pick");
  const [countInput, setCountInput] = useState("1");
  const parsedCount = Math.max(1, Math.min(200, Number.parseInt(countInput, 10) || 1));
  const [groupBy, setGroupBy] = useState<LocalGroupBy>("group_count");
  const [withoutReplacement, setWithoutReplacement] = useState(true);

  // Local mode state
  const [localTitle, setLocalTitle] = useState("");
  const [rawInput, setRawInput] = useState(DEFAULT_SAMPLE);
  const [localCandidates, setLocalCandidates] = useState<string[]>(() =>
    parseCandidateList(DEFAULT_SAMPLE),
  );
  const [localUsedSet, setLocalUsedSet] = useState<Set<string>>(() => new Set());
  const [localHistory, setLocalHistory] = useState<LocalHistoryItem[]>([]);

  const parsedRaw = useMemo(() => parseCandidateList(rawInput), [rawInput]);
  const listDirty = !isRoomMode && !arraysEqual(parsedRaw, localCandidates);

  // Room mode state
  const [room, setRoom] = useState<DrawRoom | null>(null);
  const canEdit = Boolean(room?.canManage && !room.archived);
  const [roomError, setRoomError] = useState("");
  const [selfJoinName, setSelfJoinName] = useState("");
  const [batchImportText, setBatchImportText] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const roomRequest = useRef(0);
  const acceptRoom = useCallback((request: number, next: DrawRoom) => {
    if (request !== roomRequest.current) return;
    setRoom(next);
    setRoomError("");
  }, []);

  const loadRoom = useCallback(() => {
    if (!code) return;
    const request = ++roomRequest.current;
    return drawApi.getRoom(code, manageToken).then(
      (next) => acceptRoom(request, next),
      (err) => {
        if (request !== roomRequest.current) return;
        if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
          setRoom(null);
          void refresh?.();
        }
        setRoomError(err instanceof ApiError ? err.message : "加载抽签房间失败");
      },
    );
  }, [acceptRoom, code, manageToken, refresh]);

  useEffect(() => {
    function invalidate() {
      roomRequest.current++;
    }
    void loadRoom();
    return invalidate;
  }, [loadRoom]);

  const { status: liveStatus, onlineCount } = useRoomEvents(
    code ? `/api/v1/draw/rooms/${encodeURIComponent(code)}/events` : null,
    {
      eventName: "room_updated",
      onOpen: () => void loadRoom(),
      onEvent: () => void loadRoom(),
    },
  );

  const handleApplyRawInput = () => {
    const parsed = parseCandidateList(rawInput);
    const allowed = new Set(parsed);
    setLocalCandidates(parsed);
    setLocalUsedSet((prev) => new Set([...prev].filter((name) => allowed.has(name))));
    notify(`已载入 ${parsed.length} 名去重候选人`);
  };

  const handleLocalDraw = () => {
    let activeCandidates = localCandidates;
    let activeUsed = localUsedSet;
    if (listDirty) {
      activeCandidates = parsedRaw;
      const allowed = new Set(activeCandidates);
      activeUsed = new Set([...localUsedSet].filter((name) => allowed.has(name)));
      setLocalCandidates(activeCandidates);
      setLocalUsedSet(activeUsed);
    }

    const pool =
      mode === "pick" && withoutReplacement
        ? activeCandidates.filter((name) => !activeUsed.has(name))
        : activeCandidates;
    if (pool.length === 0) {
      notify("剩余候选池为空，请先重置抽取池或添加名单", "error");
      return;
    }
    if (mode === "pick" && parsedCount > pool.length) {
      notify(`剩余仅 ${pool.length} 人，无法一次抽取 ${parsedCount} 人`, "error");
      return;
    }

    const res = runLocalDraw({ pool, mode, count: parsedCount, groupBy });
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
  };

  const handleSelfJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code) return;
    const trimmed = selfJoinName.trim();
    if (!trimmed) {
      notify("请输入你的名字", "error");
      return;
    }
    setBusyAction(true);
    try {
      const res = await drawApi.addCandidates(code, [trimmed], manageToken);
      setSelfJoinName("");
      await loadRoom();
      if (res.addedCount === 0 && res.skippedDuplicates > 0) {
        notify("该名字已在候选池中", "error");
      } else {
        notify(`已加入候选池：${trimmed}`);
      }
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "报名失败", "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handleManagerImport = async () => {
    if (!code || !canEdit) return;
    const names = parseCandidateList(batchImportText);
    if (names.length === 0) {
      notify("请输入要导入的名单", "error");
      return;
    }
    setBusyAction(true);
    try {
      const res = await drawApi.addCandidates(code, names, manageToken);
      setBatchImportText("");
      await loadRoom();
      notify(
        `已新增 ${res.addedCount} 人` +
          (res.skippedDuplicates > 0 ? `，跳过重复 ${res.skippedDuplicates} 人` : ""),
      );
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "导入失败", "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteCandidate = async (candidateId: number, name: string) => {
    if (!code || !canEdit) return;
    const request = ++roomRequest.current;
    setBusyAction(true);
    try {
      const updated = await drawApi.deleteCandidate(code, candidateId, manageToken);
      acceptRoom(request, updated);
      notify(`已移除 ${name}`);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "删除失败", "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handleRoomDraw = async () => {
    if (!code || !canEdit) return;
    const request = ++roomRequest.current;
    setBusyAction(true);
    try {
      const res = await drawApi.executeRound(code, manageToken, {
        mode,
        count: mode === "order" ? undefined : parsedCount,
        groupBy: mode === "group" ? groupBy : undefined,
        withoutReplacement,
      });
      acceptRoom(request, res.room);
      notify(`第 ${res.round.roundNumber} 轮抽取完成`);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "开奖失败", "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handleResetRoomPool = async () => {
    if (!code || !canEdit) return;
    const request = ++roomRequest.current;
    setBusyAction(true);
    try {
      const updated = await drawApi.resetPool(code, manageToken);
      acceptRoom(request, updated);
      notify("已重置抽签池，所有候选人重新入池");
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "重置失败", "error");
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleRoomFlag = async (
    patch: Partial<Pick<DrawRoom, "allowSelfJoin" | "candidatesLocked" | "archived">>,
    successMessage: string,
  ) => {
    if (!code || !canEdit) return;
    const request = ++roomRequest.current;
    setBusyAction(true);
    try {
      const updated = await drawApi.updateRoom(code, manageToken, patch);
      acceptRoom(request, updated);
      setConfirmArchive(false);
      notify(successMessage);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "更新房间设置失败", "error");
    } finally {
      setBusyAction(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`已复制${label}`);
    } catch {
      notify("复制失败，请手动选中复制", "error");
    }
  };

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
  const pageTitle = isRoomMode && room ? `${room.title} · 团队抽签` : "团队抽签 · Noel";

  return (
    <div className="draw-page">
      <title>{pageTitle}</title>
      <header className="draw-header">
        <div className="draw-title-row">
          <h1 className="site-title wrap-anywhere">
            {isRoomMode ? (room?.title ?? "抽签室") : "团队抽签"}
          </h1>
          {isRoomMode && code ? <span className="draw-code-badge">{code}</span> : null}
          {isRoomMode && liveStatus !== "idle" ? (
            <span className="draw-live-badge" data-live={liveStatus === "live" || undefined}>
              {liveStatus === "live"
                ? `在线 ${onlineCount} 人`
                : liveStatus === "reconnecting"
                  ? "重连中"
                  : "连接中"}
            </span>
          ) : null}
        </div>

        {isRoomMode ? (
          <div className="flex flex-wrap items-center gap-2">
            <ProjectActions />
            <Link to="/tools/draw" className="access-button">
              新建本地抽签
            </Link>
          </div>
        ) : null}
      </header>

      {isRoomMode && !room && !roomError ? (
        <div className="draw-state-notice" role="status">加载中…</div>
      ) : null}

      {isRoomMode && roomError ? (
        <div className="draw-state-error">
          <p role="alert" className="text-base font-semibold">{roomError}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button type="button" onClick={() => void loadRoom()} className="workspace-primary">
              重试
            </button>
            {!room ? (
              <Link to="/tools/draw" className="site-btn-secondary">
                新建抽签
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      {(!isRoomMode || room) ? (
        <div className="draw-grid">
          <section className="draw-panel" aria-label="抽签设置与名单">
            {(!isRoomMode || canEdit) ? (
              <div className="draw-section">
                <div className="draw-section-head">
                  <span className="draw-section-title">模式</span>
                  <span className="draw-section-meta">
                    剩余 {isRoomMode ? roomRemaining : localRemaining} 人
                  </span>
                </div>

                <div role="group" aria-label="抽取模式" className="site-segmented w-full">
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
                      aria-pressed={mode === val}
                      onClick={() => setMode(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {mode !== "order" ? (
                  <div className="draw-params-row">
                    {mode === "group" ? (
                      <div role="group" aria-label="分组方式" className="site-segmented">
                        <button
                          type="button"
                          aria-pressed={groupBy === "group_count"}
                          onClick={() => setGroupBy("group_count")}
                        >
                          分成 K 组
                        </button>
                        <button
                          type="button"
                          aria-pressed={groupBy === "group_size"}
                          onClick={() => setGroupBy("group_size")}
                        >
                          每组 N 人
                        </button>
                      </div>
                    ) : (
                      <label className="draw-check">
                        <input
                          type="checkbox"
                          checked={withoutReplacement}
                          onChange={(e) => setWithoutReplacement(e.target.checked)}
                        />
                        <span>不放回连抽</span>
                      </label>
                    )}

                    <label className="draw-count-field">
                      <span>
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
                        value={countInput}
                        onChange={(e) => setCountInput(e.target.value)}
                        onBlur={() => setCountInput(String(parsedCount))}
                        className="site-input"
                      />
                    </label>
                  </div>
                ) : null}

                <div className="draw-actions">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={isRoomMode ? () => void handleRoomDraw() : handleLocalDraw}
                    className="draw-cta"
                  >
                    <Dices className="h-4 w-4" aria-hidden="true" />
                    <span>抽签</span>
                  </button>

                  {mode === "pick" && withoutReplacement ? (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={
                        isRoomMode
                          ? () => void handleResetRoomPool()
                          : () => {
                              setLocalUsedSet(new Set());
                              notify("已重置本地抽取池");
                            }
                      }
                      title="重置已抽中标记"
                      className="site-btn-secondary"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>重置池</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="draw-section">
              {!isRoomMode ? (
                <>
                  <div className="draw-section-head">
                    <label htmlFor="candidate-textarea" className="draw-section-title">
                      候选名单（{listDirty ? parsedRaw.length : localCandidates.length} 人）
                      {listDirty ? (
                        <span className="ml-2 text-xs font-normal text-[var(--gold-ink)]">
                          名单已改，抽签时自动生效
                        </span>
                      ) : null}
                    </label>
                    <button
                      type="button"
                      onClick={handleApplyRawInput}
                      className="site-btn-secondary"
                    >
                      更新名单
                    </button>
                  </div>

                  <CandidateInput value={rawInput} onChange={setRawInput} />

                  {mode === "pick" && withoutReplacement && localUsedSet.size > 0 ? (
                    <div className="draw-chip-list">
                      {localCandidates.map((name) => {
                        const used = localUsedSet.has(name);
                        return (
                          <span key={name} className="draw-chip" data-drawn={used || undefined}>
                            <span>{name}</span>
                            {used ? <span className="text-[11px]">已抽</span> : null}
                          </span>
                        );
                      })}
                    </div>
                  ) : null}
                </>
              ) : room ? (
                <>
                  <div className="draw-section-head">
                    <span className="draw-section-title">
                      候选名单（{room.candidates.length} / 200）
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {room.candidatesLocked ? (
                        <span className="draw-live-badge">已锁定</span>
                      ) : null}
                      {room.archived ? (
                        <span className="draw-code-badge" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}>
                          已归档
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {room.allowSelfJoin && !room.candidatesLocked && !room.archived ? (
                    <form onSubmit={(e) => void handleSelfJoin(e)} className="draw-join-row">
                      <input
                        type="text"
                        value={selfJoinName}
                        onChange={(e) => setSelfJoinName(e.target.value)}
                        placeholder="输入你的名字加入抽签"
                        aria-label="自助报名姓名"
                        maxLength={60}
                        className="site-input"
                      />
                      <button type="submit" disabled={busyAction} className="draw-cta">
                        <UserPlus className="h-4 w-4" aria-hidden="true" />
                        <span>加入</span>
                      </button>
                    </form>
                  ) : !room.archived ? (
                    <p className="text-xs text-[var(--ink-muted)]">
                      {room.candidatesLocked ? "发起人已锁定名单，当前不可报名。" : "当前已关闭自助报名。"}
                    </p>
                  ) : null}

                  {room.candidates.length === 0 ? (
                    <p className="draw-empty">还没有人加入</p>
                  ) : (
                    <div className="draw-chip-list">
                      {room.candidates.map((c) => (
                        <span
                          key={c.id}
                          className="draw-chip"
                          data-drawn={c.drawnCount > 0 || undefined}
                        >
                          <span>{c.name}</span>
                          {c.drawnCount > 0 ? (
                            <span className="font-mono text-[11px]">×{c.drawnCount}</span>
                          ) : null}
                          {canEdit ? (
                            <button
                              type="button"
                              aria-label={`移除 ${c.name}`}
                              disabled={busyAction}
                              onClick={() => void handleDeleteCandidate(c.id, c.name)}
                              className="draw-chip-remove"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  )}

                  {canEdit ? (
                    <div className="draw-section">
                      <div className="draw-manager-tools">
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() =>
                            void handleToggleRoomFlag(
                              { candidatesLocked: !room.candidatesLocked },
                              room.candidatesLocked ? "已解锁候选名单" : "已锁定候选名单",
                            )
                          }
                          className="site-btn-secondary"
                        >
                          {room.candidatesLocked ? (
                            <>
                              <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>解锁名单</span>
                            </>
                          ) : (
                            <>
                              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>锁定名单</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() =>
                            void handleToggleRoomFlag(
                              { allowSelfJoin: !room.allowSelfJoin },
                              room.allowSelfJoin ? "已关闭自助报名" : "已开启自助报名",
                            )
                          }
                          className="site-btn-secondary"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{room.allowSelfJoin ? "关闭自助报名" : "开启自助报名"}</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => setConfirmArchive(true)}
                          className="site-btn-secondary"
                          style={{
                            borderColor: "color-mix(in oklch, var(--danger) 50%, var(--border-subtle))",
                            color: "var(--danger)",
                          }}
                        >
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>归档房间</span>
                        </button>
                      </div>

                      <div className="draw-join-row">
                        <textarea
                          rows={2}
                          value={batchImportText}
                          onChange={(e) => setBatchImportText(e.target.value)}
                          placeholder="发起人批量补充名单（换行或逗号分隔）"
                          className="site-input"
                        />
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleManagerImport()}
                          className="site-btn-secondary self-end"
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

            {!isRoomMode ? (
              <div className="draw-section">
                <RoomCreation
                  title={localTitle}
                  onTitleChange={setLocalTitle}
                  candidates={listDirty ? parsedRaw : localCandidates}
                  onError={(message) => notify(message, "error")}
                />
              </div>
            ) : null}
          </section>

          <section className="draw-stage-panel" aria-label="抽签结果与历史">
            <div className="draw-stage-head">
              <h2 className="draw-stage-title">结果</h2>
            </div>

            <div aria-live="polite">
              {isRoomMode && latestRoomRound ? (
                <ResultStage
                  key={latestRoomRound.id}
                  subtitle={`第 ${latestRoomRound.roundNumber} 轮 · ${latestRoomRound.poolSize} 人`}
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
                      md ? "Markdown" : "文本",
                    )
                  }
                  onCopyDigest={(hash) => void copyText(hash, "校验哈希")}
                />
              ) : !isRoomMode && latestLocal ? (
                <ResultStage
                  key={latestLocal.id}
                  subtitle={`${latestLocal.poolSize} 人 · ${latestLocal.timestamp}`}
                  result={latestLocal}
                  mode={latestLocal.mode}
                  onCopy={(md) =>
                    void copyText(
                      formatDrawResultText(localTitle || "团队抽签", latestLocal, md),
                      md ? "Markdown" : "文本",
                    )
                  }
                />
              ) : (
                <div className="draw-empty">
                  <span className="draw-empty-mark" aria-hidden="true">✦</span>
                  <span>{isRoomMode ? "等待抽签" : "点「抽签」出结果"}</span>
                </div>
              )}
            </div>

            <div className="draw-history">
              <h3 className="draw-stage-title mb-2">历史</h3>

              {isRoomMode && room ? (
                room.rounds.length === 0 ? (
                  <p className="draw-history-empty">暂无记录</p>
                ) : (
                  <ul className="draw-history-list">
                    {room.rounds.map((r) => (
                      <li key={r.id} className="draw-history-item">
                        <div className="draw-history-head">
                          <strong>
                            第 {r.roundNumber} 轮 · {modeLabel(r.mode)}
                          </strong>
                          <span className="draw-history-time">
                            {r.poolSize} 人 · {new Date(r.createdAt).toLocaleString("zh-CN")}
                          </span>
                        </div>
                        <p className="draw-history-result">
                          {summarizeResult(r.mode as LocalDrawMode, r.result)}
                        </p>
                        <div className="flex items-center gap-2">
                          <p className="draw-history-digest">SHA-256: {r.digestSha256}</p>
                          <button
                            type="button"
                            className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded px-1.5 text-xs text-[var(--ink-muted)] hover:text-[var(--primary)]"
                            aria-label="复制校验哈希"
                            onClick={() => void copyText(r.digestSha256, "校验哈希")}
                          >
                            <Copy size={12} aria-hidden />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )
              ) : localHistory.length === 0 ? (
                <p className="draw-history-empty">暂无记录</p>
              ) : (
                <ul className="draw-history-list">
                  {localHistory.map((item, idx) => (
                    <li key={item.id} className="draw-history-item">
                      <div className="draw-history-head">
                        <strong>
                          第 {localHistory.length - idx} 次 · {modeLabel(item.mode)}
                        </strong>
                        <span className="draw-history-time">{item.timestamp}</span>
                      </div>
                      <p className="draw-history-result">{summarizeResult(item.mode, item)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      ) : null}

      {confirmArchive ? (
        <ConfirmDialog
          title="归档抽签房间？"
          confirmLabel={busyAction ? "归档中…" : "确认归档"}
          danger
          busy={busyAction}
          onConfirm={() => void handleToggleRoomFlag({ archived: true }, "抽签房间已归档")}
          onClose={() => setConfirmArchive(false)}
        >
          <p>归档后不能继续报名或开奖，已有轮次与校验哈希仍可查看。</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function CandidateInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <textarea
      id="candidate-textarea"
      rows={4}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="每行一个名字，或用逗号/制表符分隔..."
      className="site-input draw-textarea"
    />
  );
}

export function DrawCreatePage() {
  const [title, setTitle] = useState("");
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const candidates = parseCandidateList(input);
  return (
    <div className="draw-page">
      <title>发起抽签 · Noel</title>
      <h1 className="site-title">发起抽签</h1>
      <div className="draw-panel">
        <div className="draw-section">
          <label className="draw-section-title" htmlFor="candidate-textarea">
            候选名单（{candidates.length} 人）
          </label>
          <CandidateInput value={input} onChange={setInput} />
        </div>
        <div className="draw-section">
          <RoomCreation
            title={title}
            onTitleChange={setTitle}
            candidates={candidates}
            onError={setError}
            primary
          />
          {error && <p role="alert" className="workspace-error">{error}</p>}
        </div>
      </div>
    </div>
  );
}

function RoomCreation({
  title,
  onTitleChange,
  candidates,
  onError,
  primary = false,
}: {
  title: string;
  onTitleChange: (title: string) => void;
  candidates: string[];
  onError: (message: string) => void;
  primary?: boolean;
}) {
  const creation = useCreateAccess("draw");
  const [allowSelfJoin, setAllowSelfJoin] = useState(true);
  const [creating, setCreating] = useState(false);

  const createRoom = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (creating || !creation.ready) return;
    setCreating(true);
    try {
      const created = await drawApi.createRoom({
        title: title.trim() || "团队抽签",
        allowSelfJoin,
        candidates,
        access: creation.options,
      });
      creation.complete(created.room.code, created.manageToken);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "创建房间失败");
    } finally {
      setCreating(false);
    }
  };

  return (
    <form className="draw-room-form" onSubmit={(e) => void createRoom(e)}>
      <p className="draw-section-title">联机房间</p>
      <div className="draw-room-top">
        <input
          type="text"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          aria-label="抽签房间标题"
          placeholder="房间标题（如：周五值日抽签）"
          maxLength={80}
          className="site-input"
        />
        <label className="draw-check">
          <input
            type="checkbox"
            checked={allowSelfJoin}
            onChange={(e) => setAllowSelfJoin(e.target.checked)}
          />
          <span>允许自助报名</span>
        </label>
      </div>
      <AccessFields creation={creation} />
      <button
        type="submit"
        disabled={creating || !creation.ready}
        className={primary ? "draw-cta w-full" : "site-btn-secondary w-full"}
      >
        {creating ? "创建中…" : "创建联机房间"}
      </button>
    </form>
  );
}

function ResultStage({
  subtitle,
  mode,
  result,
  digest,
  onCopy,
  onCopyDigest,
}: {
  subtitle: string;
  mode: LocalDrawMode;
  result: { winners?: string[]; groups?: string[][]; order?: string[] };
  digest?: string;
  onCopy: (markdown: boolean) => void;
  onCopyDigest?: (digest: string) => void;
}) {
  return (
    <div className="animate-draw-reveal draw-reveal-card">
      <div className="draw-reveal-meta">
        <span>{subtitle}</span>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => onCopy(false)} className="draw-copy-btn">
            复制
          </button>
          <button type="button" onClick={() => onCopy(true)} className="draw-copy-btn">
            Markdown
          </button>
        </div>
      </div>

      {mode === "pick" && result.winners ? (
        <div className="draw-winners">
          {result.winners.map((w, idx) => (
            <div
              key={`${w}-${idx}`}
              className="animate-draw-reveal draw-winner-tile"
              style={{ animationDelay: `${Math.min(idx * 45, 270)}ms` }}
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
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--input-bg)] p-3.5"
            >
              <div className="pb-1.5 text-xs font-semibold text-[var(--primary)]">
                第 {idx + 1} 组（{members.length} 人）
              </div>
              <div className="flex flex-wrap gap-1.5 text-sm font-medium text-[var(--ink)]">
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
              className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--input-bg)] px-3 py-2 text-sm font-medium text-[var(--ink)]"
            >
              <span className="font-mono text-xs font-bold text-[var(--gold-ink)]">
                #{idx + 1}
              </span>
              <span>{name}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {digest ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="draw-digest">SHA-256: {digest}</div>
          {onCopyDigest ? (
            <button type="button" className="draw-copy-btn" onClick={() => onCopyDigest(digest)}>
              <Copy size={13} aria-hidden className="mr-1" />复制哈希
            </button>
          ) : null}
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
