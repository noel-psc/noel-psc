import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import {
  Archive,
  CalendarCheck2,
  CalendarPlus,
  Check,
  Copy,
  Download,
  Globe,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { Toast, type ToastMessage } from "../../components/Toast";
import { ApiError, scheduleApi, type RecommendedWindow, type SchedulePoll } from "../../lib/api";
import { useRoomEvents } from "../../lib/realtime";
import {
  clearScheduleParticipantToken,
  extractAndStripManageFragment,
  readScheduleManageToken,
  readScheduleParticipantToken,
  saveScheduleManageToken,
  saveScheduleParticipantToken,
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

export function SchedulePollPage() {
  const { code } = useParams<{ code: string }>();
  const location = useLocation();
  const viewerTimezone = useMemo(() => getLocalTimezone(), []);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const pushToast = useCallback((kind: "success" | "error", text: string) => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  const navState = location.state as { justCreatedManageToken?: string } | null;

  const [poll, setPoll] = useState<SchedulePoll | null>(null);
  const [loading, setLoading] = useState(Boolean(code));
  const [errorMsg, setErrorMsg] = useState("");
  const [manageToken] = useState(() => {
    if (!code) return "";
    const fragmentToken = extractAndStripManageFragment((t) =>
      saveScheduleManageToken(code, t),
    );
    return fragmentToken || navState?.justCreatedManageToken || readScheduleManageToken(code);
  });
  const [participantToken, setParticipantToken] = useState(() =>
    code ? readScheduleParticipantToken(code) : "",
  );
  const [showManageBanner, setShowManageBanner] = useState(() =>
    Boolean(navState?.justCreatedManageToken),
  );

  // Interactive painting & inspection state
  const [viewMode, setViewMode] = useState<GridViewMode>("paint");
  const [brush, setBrush] = useState<BrushMode>("available");
  const [mobilePaintEnabled, setMobilePaintEnabled] = useState(false);
  const [nickname, setNickname] = useState("");
  const [mySlots, setMySlots] = useState<Map<string, "available" | "maybe">>(() => new Map());
  const dirtyDraftRef = useRef(false);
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

  const hydrateFromPoll = useCallback((fetched: SchedulePoll, preserveDraft = false) => {
    setPoll(fetched);
    if (!preserveDraft) {
      const self = fetched.participants.find((p) => p.isSelf);
      if (self) {
        setNickname(self.name);
        setMySlots(entriesToMap(self.slots));
      }
      dirtyDraftRef.current = false;
    }
    setInspectedCell((prev) => {
      if (prev) return prev;
      if (fetched.dates[0]) {
        return { dateKey: fetched.dates[0], minuteOfDay: fetched.startMinute };
      }
      return null;
    });
  }, []);

  const loadPoll = useCallback(
    async (pollCode: string, mToken: string, pToken: string) => {
      setLoading(true);
      setErrorMsg("");
      try {
        const fetched = await scheduleApi.getPoll(pollCode, mToken, pToken);
        hydrateFromPoll(fetched);
      } catch (err) {
        setErrorMsg(err instanceof ApiError ? err.message : "加载活动失败");
        setPoll(null);
      } finally {
        setLoading(false);
      }
    },
    [hydrateFromPoll],
  );

  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    scheduleApi
      .getPoll(code, manageToken, participantToken)
      .then((fetched) => {
        if (cancelled) return;
        hydrateFromPoll(fetched);
        setErrorMsg("");
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof ApiError ? err.message : "加载活动失败");
        setPoll(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [code, hydrateFromPoll, manageToken, participantToken]);

  const { status: liveStatus, onlineCount } = useRoomEvents(
    code ? `/api/v1/schedule/polls/${encodeURIComponent(code)}/events` : null,
    {
      eventName: "poll_updated",
      onEvent: () => {
        if (!code) return;
        void scheduleApi
          .getPoll(code, manageToken, participantToken)
          .then((fetched) => {
            hydrateFromPoll(fetched, dirtyDraftRef.current);
            setErrorMsg("");
          })
          .catch(() => {
            // Ignore transient refresh failure; reconnect will resync.
          });
      },
    },
  );

  const handleChangeMySlots = useCallback((next: Map<string, "available" | "maybe">) => {
    dirtyDraftRef.current = true;
    setMySlots(next);
  }, []);

  const handleSaveAvailability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code) return;
    const cleaned = nickname.trim();
    if (!cleaned) {
      pushToast("error", "请先填写你的显示昵称");
      return;
    }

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
      let nextPToken = participantToken;
      if (res.participantToken) {
        nextPToken = res.participantToken;
        saveScheduleParticipantToken(code, res.participantToken);
        setParticipantToken(res.participantToken);
      }
      dirtyDraftRef.current = false;
      hydrateFromPoll(res.poll, false);
      pushToast("success", "已保存你的空闲时间");
      if (nextPToken && res.participant.id) {
        setViewMode("heatmap");
      }
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteParticipant = async (participantId: number, isSelf: boolean) => {
    if (!code) return;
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
        setNickname("");
        setMySlots(new Map());
      }
      hydrateFromPoll(updated);
      pushToast("success", "已删除参与记录");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "删除失败");
    } finally {
      setSaving(false);
    }
  };

  const handleFinalizeWindow = async (win: RecommendedWindow) => {
    if (!code || !manageToken) return;
    setSaving(true);
    try {
      const updated = await scheduleApi.updatePoll(code, manageToken, {
        finalizedSlot: {
          dateKey: win.dateKey,
          startMinute: win.startMinute,
          endMinute: win.endMinute,
          note: finalizeNote.trim() || undefined,
        },
      });
      hydrateFromPoll(updated);
      pushToast("success", "已敲定最终会议时间");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "敲定失败");
    } finally {
      setSaving(false);
    }
  };

  const handleClearFinalized = async () => {
    if (!code || !manageToken) return;
    setSaving(true);
    try {
      const updated = await scheduleApi.updatePoll(code, manageToken, {
        finalizedSlot: null,
      });
      hydrateFromPoll(updated);
      pushToast("success", "已取消时间锁定");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "取消锁定失败");
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    if (!code || !manageToken) return;
    setSaving(true);
    try {
      const updated = await scheduleApi.updatePoll(code, manageToken, { archived: true });
      hydrateFromPoll(updated);
      pushToast("success", "活动已归档");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "归档失败");
    } finally {
      setSaving(false);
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

  const shareUrl = code ? `${window.location.origin}/tools/schedule/${code}` : "";
  const manageUrl =
    code && manageToken
      ? `${window.location.origin}/tools/schedule/${code}#manage=${manageToken}`
      : "";

  if (loading && !poll) {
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

  if (errorMsg || !poll) {
    return (
      <div
        className="space-y-4 rounded-[22px] border p-8 text-center"
        style={{
          backgroundColor: "var(--danger-soft)",
          borderColor: "var(--danger)",
          color: "var(--danger)",
        }}
      >
        <p className="text-base font-semibold">{errorMsg || "活动不存在"}</p>
        <Link
          to="/tools/schedule"
          className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
          style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
        >
          发起新的约时间活动
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & share actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" style={{ color: "var(--ink)" }}>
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
                  ? `联机中 · ${onlineCount} 人在线`
                  : liveStatus === "reconnecting"
                    ? "重连中..."
                    : "连接中..."}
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
          <button
            type="button"
            onClick={() => void loadPoll(poll.code, manageToken, participantToken)}
            className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium"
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
            onClick={() => void copyText(shareUrl, "填报链接")}
            className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium"
            style={{
              backgroundColor: "var(--surface-low)",
              borderColor: "var(--border-subtle)",
              color: "var(--ink)",
            }}
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>复制填报链接</span>
          </button>

          {poll.canManage && manageUrl ? (
            <button
              type="button"
              onClick={() => void copyText(manageUrl, "管理链接")}
              className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: "var(--gold-soft)",
                borderColor: "var(--gold)",
                color: "var(--gold-ink)",
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>复制管理链接</span>
            </button>
          ) : null}

          <Link
            to="/tools/schedule"
            className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{ backgroundColor: "var(--surface-high)", color: "var(--ink-muted)" }}
          >
            <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>发起新活动</span>
          </Link>
        </div>
      </div>

      {showManageBanner && manageUrl ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm"
          style={{
            backgroundColor: "var(--gold-soft)",
            borderColor: "var(--gold)",
            color: "var(--gold-ink)",
          }}
        >
          <span>
            活动已创建！管理凭证已保存至本机，建议复制管理链接备份以防更换设备后需要敲定时间。
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText(manageUrl, "管理链接")}
              className="rounded-full px-3 py-1 text-xs font-semibold"
              style={{ backgroundColor: "var(--gold)", color: "var(--primary-ink)" }}
            >
              复制管理链接
            </button>
            <button
              type="button"
              onClick={() => setShowManageBanner(false)}
              className="text-xs underline"
            >
              关闭
            </button>
          </div>
        </div>
      ) : null}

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
              <span>✦ 发起人已敲定最终时间</span>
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
              className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>下载 .ics 日历</span>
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
                    shareUrl,
                  }),
                  "群通知文案",
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold"
              style={{
                backgroundColor: "var(--surface-low)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink)",
              }}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>复制群通知</span>
            </button>

            {poll.canManage && !poll.archived ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleClearFinalized()}
                className="inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-medium underline"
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
              ✦ 最佳重合时段推荐（Top {poll.recommendedWindows.length}）
            </span>
            {poll.canManage && !poll.archived ? (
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
                  className="inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs"
                  style={{
                    backgroundColor: win.allAvailable ? "var(--gold-soft)" : "var(--surface-high)",
                    borderColor: isSelected || win.allAvailable ? "var(--gold)" : "var(--border-subtle)",
                    color: win.allAvailable ? "var(--gold-ink)" : "var(--ink)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setHighlightedWindow(isSelected ? null : win)}
                    className="flex items-center gap-1.5 font-medium"
                  >
                    <span className="font-mono">
                      {hdr.primary} {formatSlotRange(win.startMinute, win.endMinute)}
                    </span>
                    <span className="font-mono opacity-80">
                      ({win.availableCount}/{win.totalParticipants}
                      {win.maybeCount > 0 ? ` +${win.maybeCount}可协调` : ""})
                    </span>
                  </button>

                  {poll.canManage && !poll.archived ? (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleFinalizeWindow(win)}
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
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
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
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
                  aria-selected={viewMode === "paint"}
                  onClick={() => setViewMode("paint")}
                  className="rounded-full px-3.5 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: viewMode === "paint" ? "var(--primary-soft)" : "transparent",
                    color: viewMode === "paint" ? "var(--primary)" : "var(--ink-muted)",
                  }}
                >
                  填报我的时间
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "heatmap"}
                  onClick={() => setViewMode("heatmap")}
                  className="rounded-full px-3.5 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: viewMode === "heatmap" ? "var(--primary-soft)" : "transparent",
                    color: viewMode === "heatmap" ? "var(--primary)" : "var(--ink-muted)",
                  }}
                >
                  团队热力总览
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
                        className="rounded-full px-3 py-1 text-xs font-medium"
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
                    className="rounded-full border px-3 py-1 text-xs font-medium md:hidden"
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
                  onChange={(e) => setNickname(e.target.value)}
                  maxLength={40}
                  placeholder="输入你的昵称（点击或拖拽下方网格）"
                  aria-label="参与者昵称"
                  className="min-w-[180px] flex-1 rounded-xl border px-3.5 py-2 text-sm"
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
                  className="inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold disabled:opacity-50"
                  style={{ backgroundColor: "var(--primary)", color: "var(--primary-ink)" }}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{saving ? "保存中..." : "提交时间"}</span>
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
            disabled={poll.archived}
            timezoneDeltaMinutes={timezoneDelta}
            highlightedWindow={highlightedWindow}
            finalizedSlot={poll.finalizedSlot}
            inspectedCell={inspectedCell}
            onInspectCell={setInspectedCell}
            onChangeMySlots={handleChangeMySlots}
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
              时段人员明细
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
                点击或悬停任意时间格查看详细人员状态。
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
              已提交成员（{poll.participants.length}）
            </h2>

            {poll.participants.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                尚无人提交，成为第一位填写时间的人吧。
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
                          onClick={() => void handleDeleteParticipant(p.id, p.isSelf)}
                          className="rounded-full p-1 opacity-60 hover:opacity-100"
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

            {poll.canManage && !poll.archived ? (
              <div className="border-t pt-3" style={{ borderColor: "var(--border-subtle)" }}>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleArchive()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: "var(--danger-soft)",
                    borderColor: "var(--danger)",
                    color: "var(--danger)",
                  }}
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>归档并停止填报</span>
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
