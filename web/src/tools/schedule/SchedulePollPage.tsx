import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import {
  Archive,
  CalendarCheck2,
  CalendarPlus,
  Check,
  Copy,
  Download,
  Globe,
  Trash2,
  X,
} from "lucide-react";
import { ProjectActions, useProjectAccess } from "../../access/ProjectAccess";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useToast } from "../../components/ToastContext";
import {
  ApiError,
  scheduleApi,
  type RecommendedWindow,
  type ScheduleParticipant,
  type SchedulePoll,
  type UpdateSchedulePollRequest,
} from "../../lib/api";
import { useRoomEvents } from "../../lib/realtime";
import {
  clearScheduleParticipantToken,
  readScheduleParticipantToken,
  saveScheduleParticipantToken,
} from "../../lib/storage";
import { entriesToMap, mapToEntries, slotKey, TimeGrid, type BrushMode, type GridViewMode } from "./TimeGrid";
import {
  buildGroupNoticeText,
  formatDateHeader,
  formatShiftedSlotLabel,
  formatSlotRange,
  getLocalTimezone,
  getTimezoneDeltaMinutes,
} from "./time";
import "./schedule-poll.css";

function formatShiftedRange(startMinute: number, endMinute: number, delta: number): string {
  const s = formatShiftedSlotLabel(startMinute, delta);
  const e = formatShiftedSlotLabel(endMinute, delta);
  return `${s}–${e}`;
}

export default function SchedulePollPage() {
  const { code } = useParams<{ code: string }>();
  const { manageToken, info, refresh } = useProjectAccess();
  const { notify } = useToast();
  const viewerTimezone = useMemo(() => getLocalTimezone(), []);
  const isCoarsePointer = useMemo(
    () => typeof window !== "undefined" && window.matchMedia("(any-pointer: coarse)").matches,
    [],
  );

  const [poll, setPoll] = useState<SchedulePoll | null>(null);
  const canEdit = Boolean(poll?.canManage && !poll.archived);
  const [errorMsg, setErrorMsg] = useState("");
  const [participantToken, setParticipantToken] = useState(() =>
    code ? readScheduleParticipantToken(code) : "",
  );

  // Interactive painting & inspection state
  const [selectedView, setViewMode] = useState<GridViewMode>("paint");
  const viewMode = poll?.archived ? "heatmap" : selectedView;
  const [brush, setBrush] = useState<BrushMode>("available");
  const [mobilePaintEnabled, setMobilePaintEnabled] = useState(false);
  const [draft, setDraft] = useState<{
    name: string;
    slots: Map<string, "available" | "maybe">;
  } | null>(null);
  const self = poll?.participants.find((p) => p.isSelf);
  const nickname = draft?.name ?? self?.name ?? "";
  const mySlots = useMemo(
    () => draft?.slots ?? entriesToMap(self?.slots ?? []),
    [draft?.slots, self?.slots],
  );
  const [saving, setSaving] = useState(false);
  const [useViewerTimezone, setUseViewerTimezone] = useState(true);
  const [highlightedWindow, setHighlightedWindow] = useState<RecommendedWindow | null>(null);
  const [pinnedCell, setPinnedCell] = useState<{ dateKey: string; minuteOfDay: number } | null>(null);
  const [hoveredCell, setHoveredCell] = useState<{ dateKey: string; minuteOfDay: number } | null>(null);
  const [focusedParticipantId, setFocusedParticipantId] = useState<number | null>(null);
  const [finalizeNote, setFinalizeNote] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [pendingDeleteParticipant, setPendingDeleteParticipant] = useState<ScheduleParticipant | null>(null);

  const inspectedCell = pinnedCell ?? hoveredCell;

  const pollRequest = useRef(0);
  const acceptPoll = useCallback((request: number, fetched: SchedulePoll) => {
    if (request !== pollRequest.current) return;
    setPoll(fetched);
    setErrorMsg("");
    setHoveredCell((prev) => prev ?? { dateKey: fetched.dates[0], minuteOfDay: fetched.startMinute });
  }, []);

  const loadPoll = useCallback(() => {
    if (!code) return;
    const request = ++pollRequest.current;
    return scheduleApi.getPoll(code, manageToken, participantToken).then(
      (fetched) => acceptPoll(request, fetched),
      (err) => {
        if (request !== pollRequest.current) return;
        if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
          setPoll(null);
          void refresh();
        }
        setErrorMsg(err instanceof ApiError ? err.message : "加载活动失败");
      },
    );
  }, [acceptPoll, code, manageToken, participantToken, refresh]);

  useEffect(() => {
    function invalidate() {
      pollRequest.current++;
    }
    void loadPoll();
    return invalidate;
  }, [loadPoll]);

  const { status: liveStatus, onlineCount } = useRoomEvents(
    code ? `/api/v1/schedule/polls/${encodeURIComponent(code)}/events` : null,
    {
      eventName: "poll_updated",
      onOpen: () => void loadPoll(),
      onEvent: () => void loadPoll(),
    },
  );

  const handleSaveAvailability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code || saving || poll?.archived) return;
    const cleaned = nickname.trim();
    if (!cleaned) {
      notify("请先填写你的显示昵称", "error");
      return;
    }

    const request = ++pollRequest.current;
    setSaving(true);
    try {
      const res = await scheduleApi.upsertResponse(
        code,
        { name: cleaned, slots: mapToEntries(mySlots) },
        participantToken,
        manageToken,
      );
      if (res.participantToken) {
        saveScheduleParticipantToken(code, res.participantToken);
        setParticipantToken(res.participantToken);
      }
      setDraft(null);
      acceptPoll(request, res.poll);
      notify("已保存你的空闲时间");
      setViewMode("heatmap");
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteParticipant = async (participant: ScheduleParticipant) => {
    if (!code || poll?.archived || (!canEdit && !participant.isSelf)) return;
    const request = ++pollRequest.current;
    setSaving(true);
    try {
      const updated = await scheduleApi.deleteParticipant(
        code,
        participant.id,
        manageToken,
        participantToken,
      );
      if (participant.isSelf) {
        clearScheduleParticipantToken(code);
        setParticipantToken("");
        setDraft(null);
      }
      if (focusedParticipantId === participant.id) setFocusedParticipantId(null);
      setPendingDeleteParticipant(null);
      acceptPoll(request, updated);
      notify("已删除参与记录");
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "删除失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const updatePoll = async (patch: UpdateSchedulePollRequest, message: string) => {
    if (!code || !canEdit) return;
    const request = ++pollRequest.current;
    setSaving(true);
    try {
      const updated = await scheduleApi.updatePoll(code, manageToken, patch);
      if (request === pollRequest.current) {
        setPoll((current) => current && {
          ...current,
          archived: updated.archived,
          finalizedSlot: updated.finalizedSlot,
        });
      }
      setConfirmArchive(false);
      notify(message);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : "更新活动失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleFinalizeWindow = (win: RecommendedWindow) =>
    updatePoll(
      {
        finalizedSlot: {
          dateKey: win.dateKey,
          startMinute: win.startMinute,
          endMinute: win.endMinute,
          note: finalizeNote.trim() || undefined,
        },
      },
      "已敲定最终会议时间",
    );

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`已复制${label}`);
    } catch {
      notify("复制失败，请手动选中复制", "error");
    }
  };

  const activeTimezone = poll ? (useViewerTimezone ? viewerTimezone : poll.timezone) : viewerTimezone;
  const timezoneDelta = useMemo(() => {
    if (!poll || !useViewerTimezone) return 0;
    return getTimezoneDeltaMinutes(poll.timezone, viewerTimezone, poll.dates[0]);
  }, [poll, useViewerTimezone, viewerTimezone]);

  const focusedParticipantSlots = useMemo(() => {
    if (!poll || focusedParticipantId === null) return null;
    const target = poll.participants.find((p) => p.id === focusedParticipantId);
    if (!target) return null;
    return new Set(target.slots.map((s) => slotKey(s.dateKey, s.minuteOfDay)));
  }, [focusedParticipantId, poll]);

  const inspectedDetails = useMemo(() => {
    if (!poll || !inspectedCell) {
      return { avail: [] as string[], maybe: [] as string[], unavail: [] as string[] };
    }
    const avail: string[] = [];
    const maybe: string[] = [];
    const unavail: string[] = [];
    for (const p of poll.participants) {
      const found = p.slots.find(
        (s) => s.dateKey === inspectedCell.dateKey && s.minuteOfDay === inspectedCell.minuteOfDay,
      );
      if (found?.status === "available") avail.push(p.name);
      else if (found?.status === "maybe") maybe.push(p.name);
      else unavail.push(p.name);
    }
    return { avail, maybe, unavail };
  }, [poll, inspectedCell]);

  const handleInspect = useCallback((cell: { dateKey: string; minuteOfDay: number }, pin = false) => {
    if (pin) {
      setPinnedCell((prev) =>
        prev && prev.dateKey === cell.dateKey && prev.minuteOfDay === cell.minuteOfDay ? null : cell,
      );
      setHoveredCell(cell);
    } else {
      setHoveredCell(cell);
    }
  }, []);

  if (!poll && !errorMsg) {
    return (
      <div className="poll-page">
        <title>约时间 · Noel</title>
        <div className="poll-notice" role="status">正在加载约时间活动…</div>
      </div>
    );
  }

  const errorBanner = errorMsg ? (
    <div className="poll-error-banner">
      <p role="alert" className="font-semibold">{errorMsg}</p>
      <button type="button" onClick={() => void loadPoll()} className="workspace-primary">重试</button>
      {!poll ? <Link to="/tools/schedule" className="site-btn-secondary">发起新的约时间活动</Link> : null}
    </div>
  ) : null;
  if (!poll) return errorBanner;

  return (
    <div className="poll-page">
      <title>{`${poll.title} · 约时间`}</title>
      {errorBanner}

      <header className="poll-header">
        <div className="poll-title-wrap">
          <div className="poll-title-row">
            <h1 className="site-title wrap-anywhere">{poll.title}</h1>
            <span className="poll-pill">{poll.slotMinutes}m · {poll.participants.length} 人已填</span>
            {liveStatus !== "idle" ? (
              <span className="poll-pill" data-tone={liveStatus === "live" ? "live" : undefined}>
                {liveStatus === "live"
                  ? `在线 ${onlineCount} 人`
                  : liveStatus === "reconnecting"
                    ? "重连中"
                    : "连接中"}
              </span>
            ) : null}
            {poll.archived ? <span className="poll-pill" data-tone="danger">已归档</span> : null}
          </div>

          {poll.description ? <p className="poll-desc">{poll.description}</p> : null}

          <div className="poll-tz-row">
            <Globe size={14} aria-hidden="true" />
            <span>
              当前显示时区：<strong>{activeTimezone}</strong>
              {viewerTimezone !== poll.timezone ? `（发起原时区：${poll.timezone}）` : ""}
            </span>
            {viewerTimezone !== poll.timezone ? (
              <button
                type="button"
                onClick={() => setUseViewerTimezone((v) => !v)}
                className="poll-tz-toggle"
              >
                切换至{useViewerTimezone ? poll.timezone : viewerTimezone}
              </button>
            ) : null}
          </div>
        </div>

        <div className="poll-actions">
          <ProjectActions />
          <Link to="/tools/schedule" className="site-btn-secondary">
            <CalendarPlus size={15} aria-hidden="true" />
            <span>新建</span>
          </Link>
        </div>
      </header>

      {/* Finalized Slot banner (timezone-consistent with grid) */}
      {poll.finalizedSlot ? (
        <div className="poll-finalized">
          <div>
            <div className="poll-finalized-tag">
              <CalendarCheck2 size={16} aria-hidden="true" />
              <span>已敲定</span>
            </div>
            <p className="poll-finalized-time">
              {formatDateHeader(poll.dateMode, poll.finalizedSlot.dateKey).primary}{" "}
              ({formatDateHeader(poll.dateMode, poll.finalizedSlot.dateKey).secondary}){" "}
              {timezoneDelta === 0
                ? formatSlotRange(poll.finalizedSlot.startMinute, poll.finalizedSlot.endMinute)
                : formatShiftedRange(poll.finalizedSlot.startMinute, poll.finalizedSlot.endMinute, timezoneDelta)}{" "}
              <span className="poll-finalized-tz">({activeTimezone})</span>
            </p>
            {poll.finalizedSlot.note ? <p className="poll-finalized-note">备注：{poll.finalizedSlot.note}</p> : null}
          </div>

          <div className="poll-actions">
            <a href={scheduleApi.icsUrl(poll.code)} download className="poll-cta">
              <Download size={15} aria-hidden="true" />
              <span>下载 .ics</span>
            </a>

            <button
              type="button"
              onClick={() =>
                void copyText(
                  buildGroupNoticeText({
                    title: poll.title,
                    dateMode: poll.dateMode,
                    dateKey: poll.finalizedSlot!.dateKey,
                    startMinute: poll.finalizedSlot!.startMinute,
                    endMinute: poll.finalizedSlot!.endMinute,
                    timezone: poll.timezone,
                    note: poll.finalizedSlot!.note,
                    mode: info?.mode,
                    code: poll.code,
                    origin: window.location.origin,
                  }),
                  "群通知文案",
                )
              }
              className="site-btn-secondary"
            >
              <Copy size={15} aria-hidden="true" />
              <span>复制通知</span>
            </button>

            {canEdit ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void updatePoll({ finalizedSlot: null }, "已取消时间锁定")}
                className="site-btn-secondary"
              >
                <X size={15} aria-hidden="true" />
                <span>取消锁定</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Top 3 Recommended Windows (timezone-consistent with grid) */}
      {poll.recommendedWindows.length > 0 ? (
        <section aria-label="最佳重叠时段推荐" className="poll-card">
          <div className="poll-card-head">
            <span className="poll-section-title">最佳时段（{activeTimezone}）</span>
            {canEdit ? (
              <input
                type="text"
                value={finalizeNote}
                aria-label="敲定备注"
                onChange={(e) => setFinalizeNote(e.target.value)}
                placeholder="敲定备注（可选，如会议室/腾讯会议）"
                className="site-input poll-note-input"
              />
            ) : null}
          </div>

          <div className="poll-rec-list">
            {poll.recommendedWindows.map((win, idx) => {
              const hdr = formatDateHeader(poll.dateMode, win.dateKey);
              const range = timezoneDelta === 0
                ? formatSlotRange(win.startMinute, win.endMinute)
                : formatShiftedRange(win.startMinute, win.endMinute, timezoneDelta);
              const isSelected =
                highlightedWindow?.dateKey === win.dateKey &&
                highlightedWindow?.startMinute === win.startMinute &&
                highlightedWindow?.endMinute === win.endMinute;
              return (
                <div
                  key={`${win.dateKey}-${win.startMinute}-${idx}`}
                  className="poll-rec-chip"
                  data-peak={win.allAvailable || undefined}
                  data-selected={isSelected || undefined}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      const next = isSelected ? null : win;
                      setHighlightedWindow(next);
                      if (next) {
                        setPinnedCell({ dateKey: win.dateKey, minuteOfDay: win.startMinute });
                        setHoveredCell({ dateKey: win.dateKey, minuteOfDay: win.startMinute });
                      }
                    }}
                    className="poll-rec-pick"
                  >
                    <span>{hdr.primary} {range}</span>
                    <span className="poll-rec-count">
                      ({win.availableCount}/{win.totalParticipants}
                      {win.maybeCount > 0 ? ` +${win.maybeCount}可协调` : ""})
                    </span>
                  </button>

                  {canEdit ? (
                    <button
                      type="button"
                      aria-label={`敲定 ${hdr.primary} ${range}`}
                      disabled={saving}
                      onClick={() => void handleFinalizeWindow(win)}
                      className="poll-rec-finalize"
                    >
                      敲定
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <div className="poll-layout">
        <div className="poll-main-col">
          <div className="poll-card">
            <div className="poll-toolbar-row">
              <div role="group" aria-label="视图模式" className="site-segmented">
                <button
                  type="button"
                  disabled={poll.archived}
                  aria-pressed={viewMode === "paint"}
                  onClick={() => setViewMode("paint")}
                >
                  填写
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === "heatmap"}
                  onClick={() => setViewMode("heatmap")}
                >
                  汇总
                </button>
              </div>

              {viewMode === "paint" && !poll.archived ? (
                <div className="poll-brush-group">
                  <div role="group" aria-label="画笔模式" className="site-segmented">
                    {(
                      [
                        ["available", "空闲"],
                        ["maybe", "可协调"],
                        ["erase", "擦除"],
                      ] as const
                    ).map(([b, label]) => (
                      <button
                        key={b}
                        type="button"
                        aria-pressed={brush === b}
                        onClick={() => setBrush(b)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {isCoarsePointer ? (
                    <button
                      type="button"
                      aria-label="滑动涂抹"
                      aria-pressed={mobilePaintEnabled}
                      onClick={() => setMobilePaintEnabled((v) => !v)}
                      className="poll-swipe-btn"
                    >
                      {mobilePaintEnabled ? "滑动涂抹：开启" : "滑动涂抹：关闭"}
                    </button>
                  ) : null}
                </div>
              ) : draft ? (
                <span className="poll-dirty-dot">有未保存改动</span>
              ) : null}
            </div>

            {viewMode === "paint" && !poll.archived ? (
              <form onSubmit={(e) => void handleSaveAvailability(e)} className="poll-save-form">
                <input
                  type="text"
                  value={nickname}
                  disabled={saving}
                  onChange={(e) => setDraft({ name: e.target.value, slots: mySlots })}
                  maxLength={40}
                  placeholder="你的昵称"
                  aria-label="参与者昵称"
                  className="site-input"
                />
                <div className="poll-draft-meta">
                  <span>已标 {mySlots.size} 格</span>
                  {draft ? <span className="poll-dirty-dot">未保存</span> : null}
                  {mySlots.size > 0 ? (
                    <button
                      type="button"
                      className="poll-clear-btn"
                      onClick={() => setDraft({ name: nickname, slots: new Map() })}
                    >
                      清空
                    </button>
                  ) : null}
                </div>
                <button type="submit" disabled={saving} className="poll-cta">
                  <Check size={15} aria-hidden="true" />
                  <span>{saving ? "保存中…" : "保存"}</span>
                </button>
              </form>
            ) : null}
          </div>

          <TimeGrid
            dateMode={poll.dateMode}
            dates={poll.dates}
            startMinute={poll.startMinute}
            endMinute={poll.endMinute}
            slotMinutes={poll.slotMinutes}
            participants={poll.participants}
            mySlots={mySlots}
            viewMode={viewMode}
            brush={brush}
            mobilePaintEnabled={mobilePaintEnabled}
            disabled={poll.archived || saving}
            timezoneDeltaMinutes={timezoneDelta}
            highlightedWindow={highlightedWindow}
            finalizedSlot={poll.finalizedSlot}
            inspectedCell={inspectedCell}
            focusedParticipantSlots={focusedParticipantSlots}
            onInspectCell={handleInspect}
            onChangeMySlots={(slots) => setDraft({ name: nickname, slots })}
          />
        </div>

        <aside className="poll-side-col">
          <div className="poll-card">
            <h2 className="poll-section-title">此时段</h2>
            {inspectedCell ? (
              <div className="space-y-2.5">
                <div className="poll-inspector-time">
                  <span>
                    {formatDateHeader(poll.dateMode, inspectedCell.dateKey).primary}{" "}
                    {formatShiftedSlotLabel(inspectedCell.minuteOfDay, timezoneDelta)}
                  </span>
                  {pinnedCell ? (
                    <button
                      type="button"
                      aria-label="取消锁定此时段的参与者列表"
                      className="poll-pin-tag"
                      onClick={() => setPinnedCell(null)}
                    >
                      已锁定 ×
                    </button>
                  ) : null}
                </div>

                <p className="poll-inspector-row">
                  <span className="poll-inspector-label-avail">空闲（{inspectedDetails.avail.length}）：</span>
                  <span>{inspectedDetails.avail.length > 0 ? inspectedDetails.avail.join("、") : "暂无"}</span>
                </p>

                <p className="poll-inspector-row">
                  <span className="poll-inspector-label-maybe">可协调（{inspectedDetails.maybe.length}）：</span>
                  <span>{inspectedDetails.maybe.length > 0 ? inspectedDetails.maybe.join("、") : "暂无"}</span>
                </p>

                <p className="poll-inspector-row text-[var(--ink-muted)]">
                  <span className="poll-inspector-label-muted">未空闲（{inspectedDetails.unavail.length}）：</span>
                  <span>{inspectedDetails.unavail.length > 0 ? inspectedDetails.unavail.join("、") : "暂无"}</span>
                </p>
              </div>
            ) : (
              <p className="text-sm text-[var(--ink-muted)]">点选格子查看人员</p>
            )}
          </div>

          <div className="poll-card">
            <div className="poll-card-head">
              <h2 className="poll-section-title">已填（{poll.participants.length}）</h2>
              {focusedParticipantId !== null ? (
                <button
                  type="button"
                  className="poll-clear-btn"
                  onClick={() => setFocusedParticipantId(null)}
                >
                  取消高亮
                </button>
              ) : null}
            </div>

            {poll.participants.length === 0 ? (
              <p className="text-sm text-[var(--ink-muted)]">还没有人填</p>
            ) : (
              <ul className="poll-participant-list">
                {poll.participants.map((p) => {
                  const focused = focusedParticipantId === p.id;
                  return (
                    <li key={p.id} className="poll-participant-item" data-active={focused || undefined}>
                      <button
                        type="button"
                        aria-pressed={focused}
                        title="高亮此人已选的时段"
                        onClick={() => setFocusedParticipantId(focused ? null : p.id)}
                        className="poll-participant-toggle"
                      >
                        <span className="flex items-center gap-2">
                          <span className="poll-participant-name">{p.name}</span>
                          {p.isSelf ? <span className="poll-self-badge">本机</span> : null}
                        </span>
                        <span className="poll-participant-meta">{p.slots.length} 格</span>
                      </button>
                      {(poll.canManage || p.isSelf) && !poll.archived ? (
                        <button
                          type="button"
                          aria-label={`删除 ${p.name}`}
                          disabled={saving}
                          onClick={() => setPendingDeleteParticipant(p)}
                          className="poll-participant-del"
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}

            {canEdit ? (
              <div className="poll-archive-wrap">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmArchive(true)}
                  className="poll-archive-btn"
                >
                  <Archive size={15} aria-hidden="true" />
                  <span>结束活动</span>
                </button>
              </div>
            ) : null}
          </div>
        </aside>
      </div>

      {confirmArchive ? (
        <ConfirmDialog
          title="结束这个约时间活动？"
          confirmLabel={saving ? "归档中…" : "确认结束"}
          danger
          busy={saving}
          onConfirm={() => void updatePoll({ archived: true }, "活动已归档")}
          onClose={() => setConfirmArchive(false)}
        >
          <p>结束后参与者将无法继续修改或提交空闲时间，结果仍可查看与导出。</p>
        </ConfirmDialog>
      ) : null}

      {pendingDeleteParticipant ? (
        <ConfirmDialog
          title="删除参与记录？"
          confirmLabel={saving ? "删除中…" : "确认删除"}
          danger
          busy={saving}
          onConfirm={() => void handleDeleteParticipant(pendingDeleteParticipant)}
          onClose={() => setPendingDeleteParticipant(null)}
        >
          <p>确定移除「{pendingDeleteParticipant.name}」的 {pendingDeleteParticipant.slots.length} 格空闲记录吗？</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
