import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import {
    Archive,
    CalendarCheck2,
    CalendarPlus,
    Check,
    Copy,
    Download,
    Globe, Trash2,
    X
} from "lucide-react";
import { ProjectActions, useProjectAccess } from "../../access/ProjectAccess";
import { Toast, type ToastMessage } from "../../components/Toast";
import {
    ApiError,
    scheduleApi,
    type RecommendedWindow,
    type SchedulePoll,
    type UpdateSchedulePollRequest,
} from "../../lib/api";
import { useRoomEvents } from "../../lib/realtime";
import {
    clearScheduleParticipantToken, readScheduleParticipantToken, saveScheduleParticipantToken
} from "../../lib/storage";
import { entriesToMap, mapToEntries, TimeGrid, type BrushMode, type GridViewMode } from "./TimeGrid";
import {
    buildGroupNoticeText,
    formatDateHeader,
    formatShiftedSlotLabel,
    formatSlotRange,
    getLocalTimezone,
    getTimezoneDeltaMinutes,
} from "./time";

export default function SchedulePollPage() {
  const { code } = useParams<{ code: string }>();
  const { manageToken, info, refresh } = useProjectAccess();
  const viewerTimezone = useMemo(() => getLocalTimezone(), []);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const pushToast = useCallback((kind: "success" | "error", text: string) => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  const [poll, setPoll] = useState<SchedulePoll | null>(null);
  const canEdit = poll?.canManage && !poll.archived;
  const [errorMsg, setErrorMsg] = useState("");
  const [participantToken, setParticipantToken] = useState(() =>
    code ? readScheduleParticipantToken(code) : "",
  );

  // Interactive painting & inspection state
  const [selectedView, setViewMode] = useState<GridViewMode>("paint");
  const viewMode = poll?.archived ? "heatmap" : selectedView;
  const [brush, setBrush] = useState<BrushMode>("available");
  const [mobilePaintEnabled, setMobilePaintEnabled] = useState(false);
  // Freeze both fields on the first edit, even if a refresh arrives mid-stroke.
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
  const [inspectedCell, setInspectedCell] = useState<{ dateKey: string; minuteOfDay: number } | null>(
    null,
  );
  const [finalizeNote, setFinalizeNote] = useState("");

  const toastTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!toast) return;
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [toast]);

  // The newest request may be an SSE refresh triggered by a different device.
  const pollRequest = useRef(0);
  const acceptPoll = useCallback((request: number, fetched: SchedulePoll) => {
    if (request !== pollRequest.current) return;
    setPoll(fetched);
    setErrorMsg("");
    setInspectedCell((prev) => prev ?? { dateKey: fetched.dates[0], minuteOfDay: fetched.startMinute });
  }, []);

  const loadPoll = useCallback(() => {
    if (!code) return;
    const request = ++pollRequest.current;
    return scheduleApi.getPoll(code, manageToken, participantToken).then((poll) => acceptPoll(request, poll), (err) => {
      if (request !== pollRequest.current) return;
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
        setPoll(null);
        void refresh();
      }
      setErrorMsg(err instanceof ApiError ? err.message : "加载活动失败");
    });
  }, [acceptPoll, code, manageToken, participantToken, refresh]);

  useEffect(() => {
    function invalidate() { pollRequest.current++; }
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
      pushToast("error", "请先填写你的显示昵称");
      return;
    }

    const request = ++pollRequest.current;
    setSaving(true);
    try {
      const res = await scheduleApi.upsertResponse(
        code,
        {
          name: cleaned,
          slots: mapToEntries(mySlots),
        },
        participantToken,
        manageToken,
      );
      if (res.participantToken) {
        saveScheduleParticipantToken(code, res.participantToken);
        setParticipantToken(res.participantToken);
      }
      setDraft(null);
      acceptPoll(request, res.poll);
      pushToast("success", "已保存你的空闲时间");
      setViewMode("heatmap");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteParticipant = async (participantId: number, isSelf: boolean) => {
    if (!code || poll?.archived || (!canEdit && !isSelf)) return;
    const request = ++pollRequest.current;
    setSaving(true);
    try {
      const updated = await scheduleApi.deleteParticipant(
        code,
        participantId,
        manageToken,
        participantToken,
      );
      if (isSelf) {
        clearScheduleParticipantToken(code);
        setParticipantToken("");
        setDraft(null);
      }
      acceptPoll(request, updated);
      pushToast("success", "已删除参与记录");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "删除失败");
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
      // PATCH carries no participant token. Keep the participant-aware snapshot from GET.
      if (request === pollRequest.current) {
        setPoll((current) => current && {
          ...current,
          archived: updated.archived,
          finalizedSlot: updated.finalizedSlot,
        });
      }
      pushToast("success", message);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "更新活动失败");
    } finally {
      setSaving(false);
    }
  };

  const handleFinalizeWindow = (win: RecommendedWindow) =>
    updatePoll({
      finalizedSlot: {
        dateKey: win.dateKey,
        startMinute: win.startMinute,
        endMinute: win.endMinute,
        note: finalizeNote.trim() || undefined,
      },
    }, "已敲定最终会议时间");

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast("success", `已复制${label}`);
    } catch {
      pushToast("error", "复制失败，请手动选中复制");
    }
  };

  const timezoneDelta = useMemo(() => {
    if (!poll || !useViewerTimezone) return 0;
    return getTimezoneDeltaMinutes(poll.timezone, viewerTimezone, poll.dates[0]);
  }, [poll, useViewerTimezone, viewerTimezone]);

  const inspectedDetails = useMemo(() => {
    if (!poll || !inspectedCell) {
      return { avail: [] as string[], maybe: [] as string[], unavail: [] as string[] };
    }
    const avail: string[] = [];
    const maybe: string[] = [];
    const unavail: string[] = [];
    for (const p of poll.participants) {
      const found = p.slots.find(
        (s) =>
          s.dateKey === inspectedCell.dateKey &&
          s.minuteOfDay === inspectedCell.minuteOfDay,
      );
      if (found?.status === "available") avail.push(p.name);
      else if (found?.status === "maybe") maybe.push(p.name);
      else unavail.push(p.name);
    }
    return { avail, maybe, unavail };
  }, [poll, inspectedCell]);

  if (!poll && !errorMsg) {
    return (
      <div
        className="rounded-[22px] border p-10 text-center text-sm"
        style={{
          backgroundColor: "var(--surface-low)",
          borderColor: "var(--border-subtle)",
          color: "var(--ink-muted)",
        }}
      >
        正在加载约时间活动...
      </div>
    );
  }

  const errorBanner = errorMsg ? (
    <div
      className="flex flex-wrap items-center justify-center gap-4 rounded-[22px] border p-4"
      style={{
        backgroundColor: "var(--danger-soft)",
        borderColor: "var(--danger)",
        color: "var(--danger)",
      }}
    >
      <p role="alert" className="text-base font-semibold">{errorMsg}</p>
      <button
        type="button"
        onClick={() => void loadPoll()}
        className="min-h-11 rounded-full px-4 py-2 text-xs font-semibold"
        style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
      >
        重试
      </button>
      {!poll ? <Link to="/tools/schedule" className="inline-flex min-h-11 items-center">发起新的约时间活动</Link> : null}
    </div>
  ) : null;
  if (!poll) return errorBanner;

  return (
    <div className="space-y-5 wrap-anywhere">
      {errorBanner}
      {/* Header & share actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="wrap-anywhere text-2xl font-bold tracking-tight sm:text-3xl" style={{ color: "var(--ink)" }}>
              {poll.title}
            </h1>
            <span
              className="rounded-full px-2.5 py-0.5 font-mono text-xs"
              style={{ backgroundColor: "var(--surface-high)", color: "var(--ink-muted)" }}
            >
              {poll.slotMinutes}m · {poll.participants.length} 人已填
            </span>
            {liveStatus !== "idle" ? (
              <span
                className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                style={{
                  backgroundColor: liveStatus === "live" ? "var(--primary-soft)" : "var(--surface-high)",
                  color: liveStatus === "live" ? "var(--primary)" : "var(--ink-muted)",
                }}
              >
                {liveStatus === "live"
                  ? `在线 ${onlineCount} 人`
                  : liveStatus === "reconnecting"
                    ? "重连中"
                    : "连接中"}
              </span>
            ) : null}
            {poll.archived ? (
              <span
                className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
              >
                已归档
              </span>
            ) : null}
          </div>

          {poll.description ? (
            <p className="max-w-[68ch] text-sm" style={{ color: "var(--ink-muted)" }}>
              {poll.description}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: "var(--ink-muted)" }}>
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              当前显示时区：
              <strong className="font-mono" style={{ color: "var(--ink)" }}>
                {useViewerTimezone ? viewerTimezone : poll.timezone}
              </strong>
              {viewerTimezone !== poll.timezone ? `（发起原时区：${poll.timezone}）` : ""}
            </span>
            {viewerTimezone !== poll.timezone ? (
              <button
                type="button"
                onClick={() => setUseViewerTimezone((v) => !v)}
                className="underline"
                style={{ color: "var(--primary)" }}
              >
                切换至{useViewerTimezone ? poll.timezone : viewerTimezone}
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ProjectActions />
          <Link
            to="/tools/schedule"
            className="inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{ backgroundColor: "var(--surface-high)", color: "var(--ink-muted)" }}
          >
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>新建</span>
          </Link>
        </div>
      </div>

      {/* Finalized Slot banner */}
      {poll.finalizedSlot ? (
        <div
          className="flex flex-wrap items-center justify-between gap-4 rounded-[22px] border p-5"
          style={{
            backgroundColor: "var(--gold-soft)",
            borderColor: "var(--gold)",
            color: "var(--gold-ink)",
          }}
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <CalendarCheck2 className="h-4 w-4" aria-hidden="true" />
              <span>已敲定</span>
            </div>
            <p className="font-mono text-lg font-bold" style={{ color: "var(--ink)" }}>
              {formatDateHeader(poll.dateMode, poll.finalizedSlot.dateKey).primary}{" "}
              ({formatDateHeader(poll.dateMode, poll.finalizedSlot.dateKey).secondary}){" "}
              {formatSlotRange(
                poll.finalizedSlot.startMinute,
                poll.finalizedSlot.endMinute,
              )}{" "}
              <span className="text-xs font-normal">({poll.timezone})</span>
            </p>
            {poll.finalizedSlot.note ? (
              <p className="text-xs" style={{ color: "var(--ink)" }}>
                备注：{poll.finalizedSlot.note}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={scheduleApi.icsUrl(poll.code)}
              download
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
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
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold"
              style={{
                backgroundColor: "var(--surface-low)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink)",
              }}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>复制通知</span>
            </button>

            {canEdit ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void updatePoll({ finalizedSlot: null }, "已取消时间锁定")}
                className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 py-2 text-xs font-medium underline"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>取消锁定</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Top 3 Recommended Windows */}
      {poll.recommendedWindows.length > 0 ? (
        <section
          aria-label="最佳重叠时段推荐"
          className="space-y-2.5 rounded-[22px] border p-4 sm:p-5"
          style={{
            backgroundColor: "var(--surface-low)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold" style={{ color: "var(--ink)" }}>
              最佳时段
            </span>
            {canEdit ? (
              <input
                type="text"
                value={finalizeNote}
                onChange={(e) => setFinalizeNote(e.target.value)}
                placeholder="敲定备注（可选，如会议室/腾讯会议）"
                className="rounded-xl border px-3 py-1 text-xs"
                style={{
                  backgroundColor: "var(--surface-high)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink)",
                }}
              />
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            {poll.recommendedWindows.map((win, idx) => {
              const hdr = formatDateHeader(poll.dateMode, win.dateKey);
              const isSelected =
                highlightedWindow?.dateKey === win.dateKey &&
                highlightedWindow?.startMinute === win.startMinute &&
                highlightedWindow?.endMinute === win.endMinute;
              return (
                <div
                  key={`${win.dateKey}-${win.startMinute}-${idx}`}
                  className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-2xl border px-3 py-1.5 text-xs sm:rounded-full"
                  style={{
                    backgroundColor: win.allAvailable ? "var(--gold-soft)" : "var(--surface-high)",
                    borderColor: isSelected || win.allAvailable ? "var(--gold)" : "var(--border-subtle)",
                    color: win.allAvailable ? "var(--gold-ink)" : "var(--ink)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setHighlightedWindow(isSelected ? null : win)}
                    className="flex min-h-11 flex-wrap items-center gap-1.5 font-medium"
                  >
                    <span className="font-mono">
                      {hdr.primary} {formatSlotRange(win.startMinute, win.endMinute)}
                    </span>
                    <span className="font-mono opacity-80">
                      ({win.availableCount}/{win.totalParticipants}
                      {win.maybeCount > 0 ? ` +${win.maybeCount}可协调` : ""})
                    </span>
                  </button>

                  {canEdit ? (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleFinalizeWindow(win)}
                      className="min-h-11 min-w-11 rounded-full px-2.5 py-0.5 text-xs font-semibold disabled:opacity-50"
                      style={{
                        backgroundColor: "var(--primary)",
                        color: "var(--primary-ink)",
                      }}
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

      {/* Main Workspace: Matrix + Inspector */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-8">
          {/* Toolbar: View Switch + Participant Submit Form */}
          <div
            className="space-y-4 rounded-[22px] border p-4 sm:p-5"
            style={{
              backgroundColor: "var(--surface-low)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="视图模式"
                className="inline-flex rounded-full p-1"
                style={{ backgroundColor: "var(--surface-high)" }}
              >
                <button
                  type="button"
                  role="tab"
                  disabled={poll.archived}
                  aria-selected={viewMode === "paint"}
                  onClick={() => setViewMode("paint")}
                  className="min-h-11 rounded-full px-3.5 py-1 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: viewMode === "paint" ? "var(--primary-soft)" : "transparent",
                    color: viewMode === "paint" ? "var(--primary)" : "var(--ink-muted)",
                  }}
                >
                  填写
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "heatmap"}
                  onClick={() => setViewMode("heatmap")}
                  className="min-h-11 rounded-full px-3.5 py-1 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: viewMode === "heatmap" ? "var(--primary-soft)" : "transparent",
                    color: viewMode === "heatmap" ? "var(--primary)" : "var(--ink-muted)",
                  }}
                >
                  汇总
                </button>
              </div>

              {viewMode === "paint" && !poll.archived ? (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-full p-1" style={{ backgroundColor: "var(--surface-high)" }}>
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
                        onClick={() => setBrush(b)}
                        className="min-h-11 rounded-full px-3 py-1 text-xs font-medium"
                        style={{
                          backgroundColor: brush === b ? "var(--primary)" : "transparent",
                          color: brush === b ? "var(--primary-ink)" : "var(--ink-muted)",
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setMobilePaintEnabled((v) => !v)}
                    className="min-h-11 rounded-full border px-3 py-1 text-xs font-medium md:hidden"
                    style={{
                      backgroundColor: mobilePaintEnabled ? "var(--primary-soft)" : "var(--surface-high)",
                      borderColor: mobilePaintEnabled ? "var(--primary)" : "var(--border-subtle)",
                      color: mobilePaintEnabled ? "var(--primary)" : "var(--ink)",
                    }}
                  >
                    {mobilePaintEnabled ? "滑动涂抹：开启" : "滑动涂抹：关闭"}
                  </button>
                </div>
              ) : null}
            </div>

            {viewMode === "paint" && !poll.archived ? (
              <form
                onSubmit={(e) => void handleSaveAvailability(e)}
                className="flex flex-wrap items-center gap-2.5 border-t pt-3"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <input
                  type="text"
                  value={nickname}
                  disabled={saving}
                  onChange={(e) => setDraft({ name: e.target.value, slots: mySlots })}
                  maxLength={40}
                  placeholder="你的昵称"
                  aria-label="参与者昵称"
                  className="min-h-11 min-w-[180px] flex-1 rounded-xl border px-3.5 py-2 text-sm"
                  style={{
                    backgroundColor: "var(--surface-high)",
                    borderColor: "var(--border-subtle)",
                    color: "var(--ink)",
                  }}
                />
                <span className="font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
                  已标 {mySlots.size} 格
                </span>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
                  style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{saving ? "保存中..." : "保存"}</span>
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
            onInspectCell={setInspectedCell}
            onChangeMySlots={(slots) => setDraft({ name: nickname, slots })}
          />
        </div>

        {/* Right column: Cell Inspector + Participants list + Manager actions */}
        <aside className="space-y-4 lg:col-span-4">
          <div
            className="space-y-3 rounded-[22px] border p-5"
            style={{
              backgroundColor: "var(--surface-low)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h2 className="text-base font-semibold" style={{ color: "var(--ink)" }}>
              此时段
            </h2>
            {inspectedCell ? (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl px-3 py-2 font-mono font-semibold" style={{ backgroundColor: "var(--surface-high)", color: "var(--ink)" }}>
                  {formatDateHeader(poll.dateMode, inspectedCell.dateKey).primary}{" "}
                  {formatShiftedSlotLabel(inspectedCell.minuteOfDay, timezoneDelta)}
                </div>

                <div>
                  <span className="font-semibold" style={{ color: "var(--primary)" }}>
                    空闲（{inspectedDetails.avail.length}）：
                  </span>
                  <span style={{ color: "var(--ink)" }}>
                    {inspectedDetails.avail.length > 0 ? inspectedDetails.avail.join("、") : "暂无"}
                  </span>
                </div>

                <div>
                  <span className="font-semibold" style={{ color: "var(--gold-ink)" }}>
                    可协调（{inspectedDetails.maybe.length}）：
                  </span>
                  <span style={{ color: "var(--ink)" }}>
                    {inspectedDetails.maybe.length > 0 ? inspectedDetails.maybe.join("、") : "暂无"}
                  </span>
                </div>

                <div>
                  <span className="font-semibold" style={{ color: "var(--ink-muted)" }}>
                    未空闲（{inspectedDetails.unavail.length}）：
                  </span>
                  <span style={{ color: "var(--ink-muted)" }}>
                    {inspectedDetails.unavail.length > 0 ? inspectedDetails.unavail.join("、") : "暂无"}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                点选格子查看人员
              </p>
            )}
          </div>

          <div
            className="space-y-3 rounded-[22px] border p-5"
            style={{
              backgroundColor: "var(--surface-low)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h2 className="text-base font-semibold" style={{ color: "var(--ink)" }}>
              已填（{poll.participants.length}）
            </h2>

            {poll.participants.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                还没有人填
              </p>
            ) : (
              <ul className="space-y-1.5">
                {poll.participants.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center justify-between rounded-xl px-3 py-2 text-xs"
                    style={{ backgroundColor: "var(--surface-high)" }}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-medium" style={{ color: "var(--ink)" }}>
                        {p.name}
                      </span>
                      {p.isSelf ? (
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
                        >
                          本机
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono" style={{ color: "var(--ink-muted)" }}>
                        {p.slots.length} 格
                      </span>
                      {(poll.canManage || p.isSelf) && !poll.archived ? (
                        <button
                          type="button"
                          aria-label={`删除 ${p.name}`}
                          disabled={saving}
                          onClick={() => void handleDeleteParticipant(p.id, p.isSelf)}
                          className="inline-flex size-11 items-center justify-center rounded-full opacity-60 hover:opacity-100 sm:size-6"
                          style={{ color: "var(--danger)" }}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {canEdit ? (
              <div className="border-t pt-3" style={{ borderColor: "var(--border-subtle)" }}>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void updatePoll({ archived: true }, "活动已归档")}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--danger-soft)",
                    borderColor: "var(--danger)",
                    color: "var(--danger)",
                  }}
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>结束活动</span>
                </button>
              </div>
            ) : null}
          </div>
        </aside>
      </div>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
