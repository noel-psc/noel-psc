import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { CalendarClock, Sparkles } from "lucide-react";
import { ApiError, scheduleApi } from "../../lib/api";
import { saveScheduleManageToken } from "../../lib/storage";
import {
  buildUpcomingDates,
  computeGridCellCount,
  formatDateHeader,
  formatMinuteOfDay,
  getLocalTimezone,
  WEEKDAY_OPTIONS,
} from "./time";

const TIMEZONE_PRESETS = [
  "Asia/Shanghai",
  "Asia/Tokyo",
  "UTC",
  "America/Los_Angeles",
  "America/New_York",
  "Europe/London",
];

export function ScheduleCreatePage() {
  const navigate = useNavigate();

  const upcoming14 = useMemo(() => buildUpcomingDates(14), []);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dateMode, setDateMode] = useState<"specific_dates" | "weekdays">("specific_dates");
  const [selectedDates, setSelectedDates] = useState<string[]>(() => upcoming14.slice(0, 5));
  const [selectedWeekdays, setSelectedWeekdays] = useState<string[]>([
    "mon",
    "tue",
    "wed",
    "thu",
    "fri",
  ]);
  const [slotMinutes, setSlotMinutes] = useState<15 | 30 | 60>(30);
  const [startMinute, setStartMinute] = useState(9 * 60);
  const [endMinute, setEndMinute] = useState(21 * 60);
  const [timezone, setTimezone] = useState(() => getLocalTimezone());
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const activeDates = dateMode === "specific_dates" ? selectedDates : selectedWeekdays;
  const gridCells = computeGridCellCount(activeDates.length, startMinute, endMinute, slotMinutes);
  const exceedsGridLimit = gridCells > 672;

  const hourOptions = useMemo(() => {
    const out: number[] = [];
    for (let m = 0; m <= 1440; m += 60) {
      out.push(m);
    }
    return out;
  }, []);

  const tzOptions = useMemo(() => {
    const set = new Set([timezone, ...TIMEZONE_PRESETS]);
    return Array.from(set);
  }, [timezone]);

  const toggleDate = (dateKey: string) => {
    setSelectedDates((prev) => {
      if (prev.includes(dateKey)) {
        return prev.filter((d) => d !== dateKey);
      }
      if (prev.length >= 14) return prev;
      return [...prev, dateKey].sort();
    });
  };

  const toggleWeekday = (key: string) => {
    setSelectedWeekdays((prev) =>
      prev.includes(key) ? prev.filter((w) => w !== key) : [...prev, key],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    if (!title.trim()) {
      setErrorMsg("请填写活动标题");
      return;
    }
    if (activeDates.length === 0) {
      setErrorMsg("请至少选择一天");
      return;
    }
    if (startMinute >= endMinute) {
      setErrorMsg("结束时间必须晚于开始时间");
      return;
    }
    if (exceedsGridLimit) {
      setErrorMsg("总时间格超过 672 格，请缩短天数或每日时间区间");
      return;
    }

    setSubmitting(true);
    try {
      const created = await scheduleApi.createPoll({
        title: title.trim(),
        description: description.trim(),
        dateMode,
        dates: activeDates,
        startMinute,
        endMinute,
        slotMinutes,
        timezone,
      });
      saveScheduleManageToken(created.poll.code, created.manageToken);
      await navigate(`/tools/schedule/${created.poll.code}`, {
        state: { justCreatedManageToken: created.manageToken },
      });
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "创建活动失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" style={{ color: "var(--ink)" }}>
          约时间助理
        </h1>
        <p className="text-sm" style={{ color: "var(--ink-muted)" }}>
          发起免登录时间征集：支持 15/30/60 分钟精细粒度、拖拽填报、自动聚类 Top 3 黄金时段与 .ics 导出。
        </p>
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-6 rounded-[24px] border p-6 sm:p-8"
        style={{
          backgroundColor: "var(--surface-low)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="poll-title" className="block text-sm font-semibold" style={{ color: "var(--ink)" }}>
              活动标题 <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input
              id="poll-title"
              type="text"
              required
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：程园小二下周项目评审会"
              className="w-full rounded-2xl border px-4 py-2.5 text-sm"
              style={{
                backgroundColor: "var(--surface-high)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink)",
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="poll-desc" className="block text-sm font-semibold" style={{ color: "var(--ink)" }}>
              补充说明（可选）
            </label>
            <textarea
              id="poll-desc"
              rows={2}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="地点、预计时长、线上会议备注等..."
              className="w-full rounded-2xl border px-4 py-2.5 text-sm"
              style={{
                backgroundColor: "var(--surface-high)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink)",
              }}
            />
          </div>
        </div>

        <div className="space-y-3 border-t pt-5" style={{ borderColor: "var(--border-subtle)" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
              日期范围（已选 {activeDates.length} 天）
            </span>
            <div
              role="tablist"
              aria-label="日期模式"
              className="inline-flex rounded-full p-1"
              style={{ backgroundColor: "var(--surface-high)" }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={dateMode === "specific_dates"}
                onClick={() => setDateMode("specific_dates")}
                className="rounded-full px-3.5 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: dateMode === "specific_dates" ? "var(--primary-soft)" : "transparent",
                  color: dateMode === "specific_dates" ? "var(--primary)" : "var(--ink-muted)",
                }}
              >
                具体日期
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dateMode === "weekdays"}
                onClick={() => setDateMode("weekdays")}
                className="rounded-full px-3.5 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: dateMode === "weekdays" ? "var(--primary-soft)" : "transparent",
                  color: dateMode === "weekdays" ? "var(--primary)" : "var(--ink-muted)",
                }}
              >
                周常星期
              </button>
            </div>
          </div>

          {dateMode === "specific_dates" ? (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
              {upcoming14.map((d) => {
                const active = selectedDates.includes(d);
                const hdr = formatDateHeader("specific_dates", d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDate(d)}
                    className="spring-ease rounded-2xl border px-2 py-2 text-center transition-colors"
                    style={{
                      backgroundColor: active ? "var(--primary-soft)" : "var(--surface-high)",
                      borderColor: active ? "var(--primary)" : "var(--border-subtle)",
                      color: active ? "var(--primary)" : "var(--ink)",
                    }}
                  >
                    <div className="font-mono text-xs font-semibold">{hdr.primary}</div>
                    <div className="text-[11px] opacity-80">{hdr.secondary}</div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
              {WEEKDAY_OPTIONS.map((w) => {
                const active = selectedWeekdays.includes(w.key);
                return (
                  <button
                    key={w.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleWeekday(w.key)}
                    className="spring-ease rounded-2xl border px-2 py-2.5 text-center text-xs font-semibold transition-colors"
                    style={{
                      backgroundColor: active ? "var(--primary-soft)" : "var(--surface-high)",
                      borderColor: active ? "var(--primary)" : "var(--border-subtle)",
                      color: active ? "var(--primary)" : "var(--ink)",
                    }}
                  >
                    {w.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4 border-t pt-5" style={{ borderColor: "var(--border-subtle)" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold" style={{ color: "var(--ink)" }}>
              时间粒度与每日区间
            </span>
            <span
              className="font-mono text-xs"
              style={{ color: exceedsGridLimit ? "var(--danger)" : "var(--ink-muted)" }}
            >
              网格规模：{gridCells} / 672 格
            </span>
          </div>

          <div
            role="tablist"
            aria-label="时间粒度"
            className="grid grid-cols-3 gap-1 rounded-full p-1"
            style={{ backgroundColor: "var(--surface-high)" }}
          >
            {(
              [
                [60, "60 分钟"],
                [30, "30 分钟（默认）"],
                [15, "15 分钟（精细）"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                role="tab"
                aria-selected={slotMinutes === val}
                onClick={() => setSlotMinutes(val)}
                className="spring-ease rounded-full py-1.5 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: slotMinutes === val ? "var(--primary-soft)" : "transparent",
                  color: slotMinutes === val ? "var(--primary)" : "var(--ink-muted)",
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {slotMinutes === 15 ? (
            <p className="rounded-xl px-3 py-2 text-xs" style={{ backgroundColor: "var(--gold-soft)", color: "var(--gold-ink)" }}>
              提示：15 分钟适合课间/短时面试排期；建议把每日区间控制在 4–10 小时以内，手机端填报更清爽。
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs" style={{ color: "var(--ink-muted)" }}>
              <span>开始时间</span>
              <select
                value={startMinute}
                onChange={(e) => setStartMinute(Number(e.target.value))}
                className="w-full rounded-xl border px-3 py-2 font-mono text-sm"
                style={{
                  backgroundColor: "var(--surface-high)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink)",
                }}
              >
                {hourOptions.slice(0, -1).map((m) => (
                  <option key={m} value={m}>
                    {formatMinuteOfDay(m)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs" style={{ color: "var(--ink-muted)" }}>
              <span>结束时间</span>
              <select
                value={endMinute}
                onChange={(e) => setEndMinute(Number(e.target.value))}
                className="w-full rounded-xl border px-3 py-2 font-mono text-sm"
                style={{
                  backgroundColor: "var(--surface-high)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink)",
                }}
              >
                {hourOptions.slice(1).map((m) => (
                  <option key={m} value={m}>
                    {m === 1440 ? "24:00" : formatMinuteOfDay(m)}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs" style={{ color: "var(--ink-muted)" }}>
              <span>发起时区</span>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full rounded-xl border px-3 py-2 font-mono text-xs"
                style={{
                  backgroundColor: "var(--surface-high)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink)",
                }}
              >
                {tzOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {errorMsg ? (
          <p
            role="alert"
            className="rounded-xl px-4 py-2.5 text-xs font-medium"
            style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
          >
            {errorMsg}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={submitting || exceedsGridLimit}
          className="spring-ease inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{
            backgroundColor: "var(--primary)",
            color: "var(--primary-ink)",
          }}
        >
          <CalendarClock className="h-4 w-4" aria-hidden="true" />
          <span>{submitting ? "正在生成约时间活动..." : "创建并生成分享链接"}</span>
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
