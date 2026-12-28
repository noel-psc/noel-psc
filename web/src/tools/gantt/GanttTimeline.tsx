import { ChevronDown, UserRound } from "lucide-react";
import { Fragment, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  diffDays,
  formatShortDate,
  getTodayDateKey,
  STATUS_LABEL,
  STATUS_ORDER,
  type GanttTask,
  type GanttTaskStatus,
  type TimelineDay,
  type TimelineRange,
} from "./engine";
import "./Timeline.css";

interface TaskActions {
  onSelectTask: (task: GanttTask) => void;
  onChangeStatus?: (task: GanttTask, status: GanttTaskStatus) => void;
  disabled?: boolean;
}

interface GanttTimelineProps extends TaskActions {
  tasks: GanttTask[];
  allTasks: GanttTask[];
  timeline: TimelineRange;
}

type ViewProps = Omit<GanttTimelineProps, "allTasks">;

function dateRange(start: string, end: string, showYear = false) {
  const full = showYear || start.slice(0, 4) !== end.slice(0, 4);
  const first = full ? start.replaceAll("-", "/") : formatShortDate(start);
  if (start === end) return first;
  return `${first} – ${full ? end.replaceAll("-", "/") : formatShortDate(end)}`;
}

interface TaskInfoProps extends TaskActions {
  item: GanttTask;
  relation?: "前置" | "后续";
}

function TaskInfo({ item, relation, onSelectTask, onChangeStatus, disabled }: TaskInfoProps) {
  const metaId = useId();
  const hatch = item.status === "blocked" ? " blocked-hatch" : "";
  return (
    <div className="gtl-info">
      <button
        className="gtl-task"
        type="button"
        aria-label={`查看 ${item.id} ${item.task}`}
        aria-describedby={metaId}
        title={`${item.id} ${item.task}`}
        onClick={() => onSelectTask(item)}
      >
        <span className="gtl-name">
          <span className="gtl-id">{item.id}</span>
          {item.task}
        </span>
        <span id={metaId} className="gtl-meta">
          <span>{dateRange(item.start, item.end)}</span>
          <span className="gtl-owner">
            <UserRound size={14} aria-hidden="true" />
            {item.owner || "未分配"}
          </span>
          {item.milestone && <span className="gtl-milestone">里程碑</span>}
          {item.dependsOn.length > 0 && <span>前置 {item.dependsOn.length} 项</span>}
        </span>
      </button>
      {onChangeStatus ? (
        <span className="gtl-picker">
          <select
            className={`gantt-field${hatch}`}
            aria-label={`修改 ${item.id} 状态`}
            disabled={disabled}
            value={item.status}
            onChange={(event) => onChangeStatus(item, event.currentTarget.value as GanttTaskStatus)}
          >
            {STATUS_ORDER.map((status) => (
              <option value={status} key={status}>
                {STATUS_LABEL[status]}
              </option>
            ))}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      ) : (
        <span className={`gtl-status${hatch}`}>{STATUS_LABEL[item.status]}</span>
      )}
      {relation && <span className="gtl-relation">{relation}</span>}
    </div>
  );
}

const PERIODS = ["今日", "逾期", "接下来", "已完成"] as const;

type Period = (typeof PERIODS)[number];

function groupAgenda(tasks: GanttTask[], today: string) {
  const groups = new Map<string, { period: Period; date: string; items: GanttTask[] }>();
  for (const item of tasks) {
    const period = item.status === "done" ? "已完成"
      : item.end < today ? "逾期"
      : item.start > today ? "接下来" : "今日";
    const date = period === "今日" ? today : period === "接下来" ? item.start : item.end;
    const key = period + date;
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { period, date, items: [item] });
  }
  return [...groups.values()].sort((a, b) => {
    const order = PERIODS.indexOf(a.period) - PERIODS.indexOf(b.period);
    if (order) return order;
    return a.period === "接下来" ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date);
  });
}

function Agenda({ tasks, timeline, ...actions }: ViewProps) {
  const today = timeline.days[timeline.todayIndex]?.dateKey ?? getTodayDateKey();
  const groups = groupAgenda(tasks, today);
  return (
    <div className="gtl-agenda">
      {groups.map(({ period, date, items }, index) => {
        const day = timeline.days[diffDays(timeline.startDate, date)];
        const year = date.slice(0, 4);
        return (
          <section key={period + date} data-period={period}>
            <h3 className="gtl-agenda-heading">
              <span className={groups[index - 1]?.period === period ? "sr-only" : undefined}>
                {period}
              </span>
              <time dateTime={date}>
                {day
                  ? `${year !== today.slice(0, 4) ? `${year}年` : ""}${day.monthLabel}${day.dayNum}日 周${day.weekdayLabel}`
                  : date}
                {period === "逾期" && " 到期"}
              </time>
            </h3>
            <ul>
              {items.map((item) => (
                <li key={item.id} data-status={item.status}>
                  <TaskInfo item={item} {...actions} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function groupMonths(days: TimelineDay[]) {
  const months: { key: string; label: string; span: number }[] = [];
  for (const day of days) {
    const key = day.dateKey.slice(0, 7);
    const last = months.at(-1);
    if (last?.key === key) last.span++;
    else months.push({ key, label: day.monthLabel, span: 1 });
  }
  return months;
}

function TimelineHeader({ timeline, overflowing }: { timeline: TimelineRange; overflowing: boolean }) {
  const today = useRef<HTMLTimeElement>(null);
  return (
    <div className="gtl-header">
      <div className="gtl-corner">
        <div className="gtl-range">
          {dateRange(timeline.startDate, timeline.endDate, true)}
          {timeline.todayIndex >= 0 && (overflowing || timeline.days.length > 16) && (
            <button
              type="button"
              className="gantt-btn"
              onClick={() => today.current?.scrollIntoView({ block: "nearest", inline: "center" })}
            >
              定位今天
            </button>
          )}
        </div>
        <span>任务</span>
        <span>状态</span>
      </div>
      <div className="gtl-axis">
        {groupMonths(timeline.days).map((month) => (
          <div key={month.key} className="gtl-month" style={{ gridColumn: `span ${month.span}` }}>
            <time dateTime={month.key}>
              <span>{month.key.slice(0, 4)}年</span>{month.label}
            </time>
          </div>
        ))}
        {timeline.days.map((day) => (
          <time
            key={day.dateKey}
            ref={day.isToday ? today : undefined}
            className="gtl-day"
            dateTime={day.dateKey}
            aria-current={day.isToday ? "date" : undefined}
            data-weekend={day.isWeekend || undefined}
            title={`${day.dateKey} 周${day.weekdayLabel}`}
          >
            <strong>{day.dayNum}</strong>
            {day.isToday ? "今日" : day.weekdayLabel}
          </time>
        ))}
      </div>
    </div>
  );
}

interface TaskPosition {
  item: GanttTask;
  row: number;
  start: number;
  duration: number;
}

// Each task spans two equal grid tracks. Their shared line stays at the bar's
// center even when a long title wraps, so links need no DOM measurements.
function Dependency({ from, to, days }: { from: TaskPosition; to: TaskPosition; days: number }) {
  const top = Math.min(from.row, to.row) * 2 + 2;
  const bottom = Math.max(from.row, to.row) * 2 + 2;
  const y = from.row < to.row ? 0 : 2;
  return (
    <svg
      className="gtl-link"
      style={{ gridRow: `${top} / ${bottom}` }}
      aria-hidden="true"
      viewBox={`0 0 ${days} 2`}
      preserveAspectRatio="none"
    >
      <path
        d={`M${from.start + from.duration - 0.5} ${y} V1 H${to.start + 0.5} V${2 - y}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function TaskBar({
  position,
  onSelectTask,
}: { position: TaskPosition; onSelectTask: TaskActions["onSelectTask"] }) {
  const { item, start, duration } = position;
  const label = `${item.milestone ? "里程碑" : "排期"} ${item.id} ${item.task}，${dateRange(item.start, item.end, true)}，${STATUS_LABEL[item.status]}`;
  return (
    <button
      type="button"
      className="gtl-bar"
      style={{ gridColumn: `${start + 2} / span ${duration}` }}
      aria-label={label}
      title={label}
      onClick={() => onSelectTask(item)}
    >
      {(!item.milestone || duration > 1) && (
        <span className={`gtl-band${item.status === "blocked" ? " blocked-hatch" : ""}`}>
          <span style={item.milestone ? { marginRight: `${100 / duration}%` } : undefined}>
            <span className="gtl-duration">{duration} 天</span>
          </span>
        </span>
      )}
      {item.milestone && <span className="gtl-diamond" style={{ right: `${50 / duration}%` }} />}
    </button>
  );
}

function ChartRows({
  positions,
  days,
  ...actions
}: TaskActions & { positions: TaskPosition[]; days: number }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const active = positions.find(({ item }) => item.id === (hovered ?? focused));

  return positions.map((position) => {
    const { item, row } = position;
    const relation = active?.item.dependsOn.includes(item.id) ? "前置"
      : active && item.dependsOn.includes(active.item.id) ? "后续" : undefined;
    return (
      <Fragment key={item.id}>
        <div
          className="gtl-row"
          style={{ gridRow: `${row * 2 + 1} / span 2` }}
          data-status={item.status}
          data-active={active === position || undefined}
          data-relation={relation}
          onMouseEnter={() => setHovered(item.id)}
          onMouseLeave={() => setHovered(null)}
          onFocus={() => {
            setHovered(null);
            setFocused(item.id);
          }}
          onBlur={() => setFocused(null)}
        >
          <TaskInfo item={item} relation={relation} {...actions} />
          <TaskBar position={position} onSelectTask={actions.onSelectTask} />
        </div>
        {active && relation && (
          <Dependency
            from={relation === "前置" ? position : active}
            to={relation === "前置" ? active : position}
            days={days}
          />
        )}
      </Fragment>
    );
  });
}

function Chart({ tasks, timeline, ...actions }: ViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScrolledRef = useRef(false);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setOverflowing(el.scrollWidth > el.clientWidth + 4);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (!autoScrolledRef.current && timeline.todayIndex >= 0 && el.scrollWidth > el.clientWidth + 4) {
      autoScrolledRef.current = true;
      el.querySelector<HTMLElement>('[aria-current="date"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    }
    return () => observer.disconnect();
  }, [timeline.days.length, timeline.todayIndex]);

  const positions = tasks.map((item, row) => ({
    item,
    row,
    start: diffDays(timeline.startDate, item.start),
    duration: diffDays(item.start, item.end) + 1,
  }));
  return (
    <div
      ref={scrollRef}
      className="gtl-scroll"
      tabIndex={0}
      role="region"
      aria-label="任务甘特图"
      style={{ "--gtl-days": timeline.days.length } as CSSProperties}
    >
      <div className="gtl-canvas">
        <TimelineHeader timeline={timeline} overflowing={overflowing} />
        <div className="gtl-body">
          <div className="gtl-columns" aria-hidden="true">
            {timeline.days.map((day) => (
              <div
                key={day.dateKey}
                data-weekend={day.isWeekend || undefined}
                data-today={day.isToday || undefined}
                data-month-start={day.dayNum === 1 || undefined}
              />
            ))}
          </div>
          <ChartRows positions={positions} days={timeline.days.length} {...actions} />
        </div>
      </div>
    </div>
  );
}

export function GanttTimeline({ allTasks, ...view }: GanttTimelineProps) {
  const [desktop, setDesktop] = useState(() =>
    typeof window === "undefined" || window.matchMedia("(min-width: 768px)").matches,
  );
  const [mobileView, setMobileView] = useState<"agenda" | "chart">("agenda");
  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const update = (event: MediaQueryListEvent) => setDesktop(event.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  if (view.tasks.length === 0) {
    return (
      <div className="gtl-empty" role="status">
        <strong>{allTasks.length ? "暂无匹配任务" : "暂无任务"}</strong>
        {allTasks.length ? "调整上方的筛选条件查看其他任务。"
          : view.onChangeStatus && "点击「新建任务」开始排期。"}
      </div>
    );
  }
  if (desktop) return <Chart {...view} />;
  return (
    <div className="space-y-3">
      <div role="group" aria-label="移动端视图切换" className="site-segmented">
        <button type="button" aria-pressed={mobileView === "agenda"} onClick={() => setMobileView("agenda")}>议程</button>
        <button type="button" aria-pressed={mobileView === "chart"} onClick={() => setMobileView("chart")}>时间轴</button>
      </div>
      {mobileView === "agenda" ? <Agenda {...view} /> : <Chart {...view} />}
    </div>
  );
}
