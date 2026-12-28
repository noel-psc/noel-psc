import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { AccessFields, useCreateAccess } from "../../access/CreateAccess";
import { ApiError, scheduleApi } from "../../lib/api";
import {
  buildUpcomingDates,
  computeGridCellCount,
  formatDateHeader,
  formatMinuteOfDay,
  getLocalTimezone,
  WEEKDAY_OPTIONS,
} from "./time";
import "./schedule-create.css";

function buildShiftedDates(startOffsetDays: number, count: number): string[] {
  const base = buildUpcomingDates(startOffsetDays + count);
  return base.slice(startOffsetDays, startOffsetDays + count);
}

const TIMEZONE_PRESETS = [
  "Asia/Shanghai",
  "Asia/Tokyo",
  "UTC",
  "America/Los_Angeles",
  "America/New_York",
  "Europe/London",
];

export default function ScheduleCreatePage() {
  const creation = useCreateAccess("schedule");

  const [weekOffset, setWeekOffset] = useState(0);
  const upcoming14 = useMemo(() => buildShiftedDates(weekOffset * 7, 14), [weekOffset]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dateMode, setDateMode] = useState<"specific_dates" | "weekdays">("specific_dates");
  const [selectedDates, setSelectedDates] = useState<string[]>(() => buildUpcomingDates(5));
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
    for (let m = 0; m <= 1440; m += 60) out.push(m);
    return out;
  }, []);

  const tzOptions = useMemo(() => Array.from(new Set([timezone, ...TIMEZONE_PRESETS])), [timezone]);

  const toggleDate = (dateKey: string) => {
    setSelectedDates((prev) => {
      if (prev.includes(dateKey)) return prev.filter((d) => d !== dateKey);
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
    if (submitting || !creation.ready) return;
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
        access: creation.options,
        title: title.trim(),
        description: description.trim(),
        dateMode,
        dates: activeDates,
        startMinute,
        endMinute,
        slotMinutes,
        timezone,
      });
      creation.complete(created.poll.code, created.manageToken);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : "创建活动失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="schedule-page">
      <title>约时间 · Noel</title>
      <header className="schedule-header">
        <h1 className="site-title">约时间</h1>
        <p className="schedule-subtitle">圈选候选时段，生成热力矩阵链接</p>
      </header>

      <form onSubmit={(e) => void handleSubmit(e)} className="schedule-form">
        {/* Left column: Event info, access scope & submit */}
        <section className="schedule-panel" aria-label="活动信息">
          <div className="schedule-field">
            <label htmlFor="poll-title" className="schedule-label">
              活动标题 <span className="schedule-required">*</span>
            </label>
            <input
              id="poll-title"
              type="text"
              required
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="会议或活动名称"
              className="site-input"
            />
          </div>

          <div className="schedule-field">
            <label htmlFor="poll-desc" className="schedule-label">
              补充说明（可选）
            </label>
            <textarea
              id="poll-desc"
              rows={3}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="地点、议题或参会提醒"
              className="site-input"
            />
          </div>

          <div className="schedule-divider">
            <AccessFields creation={creation} />
          </div>

          {errorMsg ? (
            <p role="alert" className="schedule-error">
              {errorMsg}
            </p>
          ) : null}

          <div className="schedule-submit-bar">
            <button
              type="submit"
              disabled={submitting || exceedsGridLimit || !creation.ready}
              className="schedule-cta"
            >
              {submitting ? "创建中..." : "创建"}
            </button>
            <p className="schedule-meta" data-error={exceedsGridLimit || undefined}>
              共 {activeDates.length} 天 · {gridCells} / 672 格
            </p>
          </div>
        </section>

        {/* Right column: Date range & time granularity */}
        <section className="schedule-panel" aria-label="候选日期与时间">
          <div className="schedule-row-head">
            <span className="schedule-label">
              日期范围（已选 {activeDates.length} 天）
            </span>
            <div role="tablist" aria-label="日期模式" className="site-segmented">
              <button
                type="button"
                role="tab"
                aria-selected={dateMode === "specific_dates"}
                onClick={() => setDateMode("specific_dates")}
              >
                具体日期
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dateMode === "weekdays"}
                onClick={() => setDateMode("weekdays")}
              >
                周常星期
              </button>
            </div>
          </div>

          {dateMode === "specific_dates" ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
                <button
                  type="button"
                  disabled={weekOffset === 0}
                  onClick={() => setWeekOffset((v) => Math.max(0, v - 1))}
                  className="inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-full px-2 whitespace-nowrap hover:bg-[var(--surface-high)] disabled:opacity-40"
                >
                  <ChevronLeft size={14} aria-hidden />上一周
                </button>
                <span className="truncate font-mono tabular-nums">
                  {upcoming14[0].slice(5).replace("-", "/")} – {upcoming14[upcoming14.length - 1].slice(5).replace("-", "/")}
                </span>
                <button
                  type="button"
                  disabled={weekOffset >= 12}
                  onClick={() => setWeekOffset((v) => Math.min(12, v + 1))}
                  className="inline-flex min-h-9 shrink-0 items-center gap-0.5 rounded-full px-2 whitespace-nowrap hover:bg-[var(--surface-high)] disabled:opacity-40"
                >
                  下一周<ChevronRight size={14} aria-hidden />
                </button>
              </div>
              <div className="schedule-date-grid">
                {upcoming14.map((d) => {
                  const active = selectedDates.includes(d);
                  const hdr = formatDateHeader("specific_dates", d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleDate(d)}
                      className="schedule-date-tile"
                    >
                      <span className="schedule-date-primary">{hdr.primary}</span>
                      <span className="schedule-date-secondary">{hdr.secondary}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="schedule-date-grid">
              {WEEKDAY_OPTIONS.map((w) => {
                const active = selectedWeekdays.includes(w.key);
                return (
                  <button
                    key={w.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleWeekday(w.key)}
                    className="schedule-date-tile"
                  >
                    <span className="schedule-date-primary">{w.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="schedule-divider schedule-field" style={{ gap: "1rem" }}>
            <div className="schedule-row-head">
              <span className="schedule-label">时间粒度与每日区间</span>
              <span className="schedule-meta" data-error={exceedsGridLimit || undefined}>
                {gridCells} / 672 格
              </span>
            </div>

            <div
              role="tablist"
              aria-label="时间粒度"
              className="site-segmented schedule-granularity"
            >
              {(
                [
                  [60, "60 分钟"],
                  [30, "30 分钟"],
                  [15, "15 分钟"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  role="tab"
                  aria-selected={slotMinutes === val}
                  onClick={() => setSlotMinutes(val)}
                >
                  {label}
                </button>
              ))}
            </div>

            {startMinute >= endMinute ? (
              <p role="alert" className="schedule-error">结束时间必须晚于开始时间。</p>
            ) : null}

            <div className="schedule-select-grid">
              <label className="schedule-select-label">
                <span>开始时间</span>
                <select
                  value={startMinute}
                  onChange={(e) => setStartMinute(Number(e.target.value))}
                  className="site-input"
                >
                  {hourOptions.slice(0, -1).map((m) => (
                    <option key={m} value={m}>
                      {formatMinuteOfDay(m)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="schedule-select-label">
                <span>结束时间</span>
                <select
                  value={endMinute}
                  onChange={(e) => setEndMinute(Number(e.target.value))}
                  className="site-input"
                >
                  {hourOptions.slice(1).map((m) => (
                    <option key={m} value={m}>
                      {m === 1440 ? "24:00" : formatMinuteOfDay(m)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="schedule-select-label">
                <span>发起时区</span>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="site-input"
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
        </section>
      </form>
    </div>
  );
}
