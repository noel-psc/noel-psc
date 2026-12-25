import { useState } from "react";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import {
  diffDays,
  formatShortDate,
  STATUS_LABEL,
  type GanttTask,
  type GanttTaskStatus,
  type TimelineRange,
} from "./engine";

export type GanttViewMode = "timeline" | "cards";

interface GanttTimelineProps {
  tasks: GanttTask[];
  allTasks: GanttTask[];
  timeline: TimelineRange;
  viewMode: GanttViewMode;
  onSelectTask: (task: GanttTask) => void;
  onCycleStatus: (taskId: string) => void;
  onShiftTask: (taskId: string, deltaDays: number) => void;
}

const DAY_COL_WIDTH = 46;
const ROW_HEIGHT = 56;
const HEADER_HEIGHT = 56;
const LEFT_COL_WIDTH = 280;

function statusBadgeStyle(status: GanttTaskStatus): {
  backgroundColor: string;
  color: string;
  borderColor: string;
} {
  switch (status) {
    case "done":
      return {
        backgroundColor: "var(--success-soft)",
        color: "var(--success-ink)",
        borderColor: "color-mix(in oklab, var(--success) 38%, transparent)",
      };
    case "in_progress":
      return {
        backgroundColor: "var(--primary-soft)",
        color: "var(--primary)",
        borderColor: "color-mix(in oklab, var(--primary) 35%, transparent)",
      };
    case "blocked":
      return {
        backgroundColor: "var(--danger-soft)",
        color: "var(--danger)",
        borderColor: "color-mix(in oklab, var(--danger) 42%, transparent)",
      };
    case "pending":
      return {
        backgroundColor: "var(--surface-high)",
        color: "var(--ink-muted)",
        borderColor: "var(--border-subtle)",
      };
  }
}

function statusBarStyle(status: GanttTaskStatus): {
  backgroundColor: string;
  color: string;
  borderColor: string;
} {
  switch (status) {
    case "done":
      return {
        backgroundColor: "var(--success)",
        color: "var(--primary-ink)",
        borderColor: "var(--success)",
      };
    case "in_progress":
      return {
        backgroundColor: "var(--primary)",
        color: "var(--primary-ink)",
        borderColor: "var(--primary)",
      };
    case "blocked":
      return {
        backgroundColor: "var(--danger-soft)",
        color: "var(--danger)",
        borderColor: "var(--danger)",
      };
    case "pending":
      return {
        backgroundColor: "var(--surface-high)",
        color: "var(--ink)",
        borderColor: "var(--border-subtle)",
      };
  }
}

interface MonthSegment {
  label: string;
  span: number;
}

function groupMonthSegments(timeline: TimelineRange): MonthSegment[] {
  const segments: MonthSegment[] = [];
  for (const day of timeline.days) {
    const prev = segments[segments.length - 1];
    if (prev && prev.label === day.monthLabel) {
      prev.span += 1;
    } else {
      segments.push({ label: day.monthLabel, span: 1 });
    }
  }
  return segments;
}

export function GanttTimeline({
  tasks,
  allTasks,
  timeline,
  viewMode,
  onSelectTask,
  onCycleStatus,
  onShiftTask,
}: GanttTimelineProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  if (tasks.length === 0) {
    return (
      <div
        className="rounded-[20px] border border-dashed px-6 py-12 text-center"
        style={{
          borderColor: "var(--border-subtle)",
          backgroundColor: "var(--surface-low)",
        }}
      >
        <p className="text-sm font-medium text-[var(--ink)]">当前筛选条件下没有任务</p>
        <p className="mt-1 text-xs text-[var(--ink-muted)]">
          可调整状态或负责人筛选，或直接新建任务。
        </p>
      </div>
    );
  }

  if (viewMode === "cards") {
    const sorted = [...tasks].sort((a, b) =>
      a.start === b.start ? a.id.localeCompare(b.id) : a.start.localeCompare(b.start),
    );
    return (
      <div className="space-y-2.5">
        {sorted.map((item) => {
          const badge = statusBadgeStyle(item.status);
          return (
            <article
              key={item.id}
              className="rounded-[18px] border p-4"
              style={{
                backgroundColor: "var(--surface-low)",
                borderColor: item.milestone
                  ? "color-mix(in oklab, var(--gold) 55%, var(--border-subtle))"
                  : "var(--border-subtle)",
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[var(--ink-muted)]">
                      {item.id}
                    </span>
                    {item.milestone && (
                      <span
                        className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: "var(--gold-soft)",
                          color: "var(--gold-ink)",
                        }}
                      >
                        <span aria-hidden="true">✦</span>
                        里程碑
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onCycleStatus(item.id)}
                      aria-label={`切换 ${item.id} 状态（当前：${STATUS_LABEL[item.status]}）`}
                      className={`spring-ease inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        item.status === "blocked" ? "blocked-hatch" : ""
                      }`}
                      style={badge}
                    >
                      {STATUS_LABEL[item.status]}
                    </button>
                  </div>
                  <h3 className="text-sm font-semibold leading-snug text-[var(--ink)]">
                    {item.task}
                  </h3>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectTask(item)}
                  aria-label={`编辑任务 ${item.id}`}
                  className="spring-ease inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] text-[var(--ink-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[var(--ink-muted)]">
                <span className="font-mono text-[var(--ink)]">
                  {formatShortDate(item.start)}
                  {item.start !== item.end ? `–${formatShortDate(item.end)}` : ""}
                </span>
                {item.owner && <span>负责人：{item.owner}</span>}
                {item.dependsOn.length > 0 && (
                  <span className="font-mono">前置：{item.dependsOn.join(", ")}</span>
                )}
              </div>

              {item.deliverable && (
                <p className="mt-2 rounded-xl bg-[var(--surface-high)] px-3 py-1.5 text-xs text-[var(--ink-muted)]">
                  {item.deliverable}
                </p>
              )}

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onShiftTask(item.id, -1)}
                  aria-label={`${item.id} 整体前移 1 天`}
                  className="spring-ease inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  前移 1 天
                </button>
                <button
                  type="button"
                  onClick={() => onShiftTask(item.id, 1)}
                  aria-label={`${item.id} 整体后移 1 天`}
                  className="spring-ease inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-high)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                >
                  后移 1 天
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  const gridWidth = timeline.days.length * DAY_COL_WIDTH;
  const bodyHeight = tasks.length * ROW_HEIGHT;
  const monthSegments = groupMonthSegments(timeline);

  const rowIndexById = new Map<string, number>();
  const taskById = new Map<string, GanttTask>();
  for (const t of allTasks) {
    taskById.set(t.id, t);
  }
  tasks.forEach((t, idx) => rowIndexById.set(t.id, idx));

  const relatedIds = new Set<string>();
  if (hoveredId) {
    relatedIds.add(hoveredId);
    const activeTask = taskById.get(hoveredId);
    if (activeTask) {
      for (const dep of activeTask.dependsOn) {
        relatedIds.add(dep);
      }
    }
    for (const candidate of tasks) {
      if (candidate.dependsOn.includes(hoveredId)) {
        relatedIds.add(candidate.id);
      }
    }
  }

  const edges: Array<{
    key: string;
    path: string;
    highlighted: boolean;
  }> = [];

  for (let rowIdx = 0; rowIdx < tasks.length; rowIdx += 1) {
    const target = tasks[rowIdx];
    const targetStartIdx = diffDays(timeline.startDate, target.start);
    const x2 = targetStartIdx * DAY_COL_WIDTH + 3;
    const y2 = rowIdx * ROW_HEIGHT + ROW_HEIGHT / 2;

    for (const depId of target.dependsOn) {
      const sourceRowIdx = rowIndexById.get(depId);
      const source = taskById.get(depId);
      if (sourceRowIdx === undefined || !source) continue;
      const sourceEndIdx = diffDays(timeline.startDate, source.end);
      const x1 = (sourceEndIdx + 1) * DAY_COL_WIDTH - 3;
      const y1 = sourceRowIdx * ROW_HEIGHT + ROW_HEIGHT / 2;

      const bendX = Math.max(x1 + 10, (x1 + x2) / 2);
      const path =
        x2 >= x1 + 8
          ? `M ${x1} ${y1} L ${bendX} ${y1} L ${bendX} ${y2} L ${x2} ${y2}`
          : `M ${x1} ${y1} L ${x1 + 10} ${y1} L ${x1 + 10} ${(y1 + y2) / 2} L ${x2 - 10} ${(y1 + y2) / 2} L ${x2 - 10} ${y2} L ${x2} ${y2}`;

      const highlighted =
        hoveredId !== null && (hoveredId === target.id || hoveredId === depId);

      edges.push({ key: `${depId}->${target.id}`, path, highlighted });
    }
  }

  return (
    <div
      className="overflow-hidden rounded-[20px] border"
      style={{
        backgroundColor: "var(--surface-low)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="overflow-x-auto">
        <div
          className="relative"
          style={{ width: `${LEFT_COL_WIDTH + gridWidth}px`, minWidth: "100%" }}
        >
          {/* Sticky Header */}
          <div className="flex border-b border-[var(--border-subtle)]" style={{ height: `${HEADER_HEIGHT}px` }}>
            <div
              className="sticky left-0 z-30 flex shrink-0 items-end justify-between border-r border-[var(--border-subtle)] px-4 pb-2.5"
              style={{
                width: `${LEFT_COL_WIDTH}px`,
                backgroundColor: "var(--surface-low)",
              }}
            >
              <span className="text-xs font-semibold text-[var(--ink-muted)]">任务</span>
              <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                {tasks.length} 项
              </span>
            </div>

            <div className="flex flex-col" style={{ width: `${gridWidth}px` }}>
              <div className="flex h-6 border-b border-[var(--border-subtle)]">
                {monthSegments.map((seg, idx) => (
                  <div
                    key={`${seg.label}-${idx}`}
                    className="flex items-center border-r border-[var(--border-subtle)] px-2 font-mono text-[11px] font-semibold text-[var(--ink-muted)] last:border-r-0"
                    style={{ width: `${seg.span * DAY_COL_WIDTH}px` }}
                  >
                    {seg.label}
                  </div>
                ))}
              </div>
              <div className="flex flex-1">
                {timeline.days.map((day) => (
                  <div
                    key={day.dateKey}
                    className="flex shrink-0 flex-col items-center justify-center border-r border-[var(--border-subtle)] last:border-r-0"
                    style={{
                      width: `${DAY_COL_WIDTH}px`,
                      backgroundColor: day.isToday
                        ? "var(--primary-soft)"
                        : day.isWeekend
                          ? "var(--surface-high)"
                          : "transparent",
                    }}
                  >
                    <span
                      className="font-mono text-xs font-semibold leading-none"
                      style={{ color: day.isToday ? "var(--primary)" : "var(--ink)" }}
                    >
                      {day.dayNum}
                    </span>
                    <span
                      className="mt-0.5 text-[10px] leading-none"
                      style={{ color: day.isToday ? "var(--primary)" : "var(--ink-muted)" }}
                    >
                      {day.isToday ? "今日" : day.weekdayLabel}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Body Rows */}
          <div className="relative flex">
            {/* Left Task Column */}
            <div
              className="sticky left-0 z-20 shrink-0 border-r border-[var(--border-subtle)]"
              style={{
                width: `${LEFT_COL_WIDTH}px`,
                backgroundColor: "var(--surface-low)",
              }}
            >
              {tasks.map((item) => {
                const isRelated = hoveredId !== null && relatedIds.has(item.id);
                const badge = statusBadgeStyle(item.status);
                return (
                  <div
                    key={item.id}
                    onMouseEnter={() => setHoveredId(item.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    className="group flex items-center gap-2 border-b border-[var(--border-subtle)] px-3 transition-colors last:border-b-0"
                    style={{
                      height: `${ROW_HEIGHT}px`,
                      backgroundColor: isRelated
                        ? "color-mix(in oklab, var(--primary-soft) 50%, var(--surface-low))"
                        : "var(--surface-low)",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTask(item)}
                      className="min-w-0 flex-1 text-left focus-visible:rounded-lg"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[11px] font-semibold text-[var(--ink-muted)]">
                          {item.id}
                        </span>
                        {item.milestone && (
                          <span
                            className="text-xs leading-none"
                            style={{ color: "var(--gold)" }}
                            title="里程碑"
                            aria-label="里程碑"
                          >
                            ✦
                          </span>
                        )}
                        <span className="truncate text-[13px] font-semibold text-[var(--ink)] group-hover:text-[var(--primary)]">
                          {item.task}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                        <span className="truncate">{item.owner || "未分配"}</span>
                      </div>
                    </button>

                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <button
                        type="button"
                        onClick={() => onCycleStatus(item.id)}
                        title="点击切换状态"
                        aria-label={`切换 ${item.id} 状态（当前：${STATUS_LABEL[item.status]}）`}
                        className={`spring-ease rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-none ${
                          item.status === "blocked" ? "blocked-hatch" : ""
                        }`}
                        style={badge}
                      >
                        {STATUS_LABEL[item.status]}
                      </button>
                      <div className="flex items-center gap-0.5 opacity-80 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => onShiftTask(item.id, -1)}
                          aria-label={`${item.id} 整体前移 1 天`}
                          title="整体前移 1 天"
                          className="inline-flex h-4 w-4 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--surface-high)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                        >
                          <ChevronLeft className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onShiftTask(item.id, 1)}
                          aria-label={`${item.id} 整体后移 1 天`}
                          title="整体后移 1 天"
                          className="inline-flex h-4 w-4 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--surface-high)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                        >
                          <ChevronRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right Timeline Grid */}
            <div className="relative" style={{ width: `${gridWidth}px`, height: `${bodyHeight}px` }}>
              {/* Background Day Columns */}
              <div className="pointer-events-none absolute inset-0 flex">
                {timeline.days.map((day) => (
                  <div
                    key={day.dateKey}
                    className="h-full shrink-0 border-r border-[var(--border-subtle)] last:border-r-0"
                    style={{
                      width: `${DAY_COL_WIDTH}px`,
                      backgroundColor: day.isToday
                        ? "color-mix(in oklab, var(--primary-soft) 38%, transparent)"
                        : day.isWeekend
                          ? "color-mix(in oklab, var(--surface-high) 60%, transparent)"
                          : "transparent",
                    }}
                  />
                ))}
              </div>

              {/* Horizontal Row Lines */}
              {tasks.map((item, rowIdx) => {
                const isRelated = hoveredId !== null && relatedIds.has(item.id);
                return (
                  <div
                    key={`bg-${item.id}`}
                    className="pointer-events-none absolute inset-x-0 border-b border-[var(--border-subtle)] last:border-b-0"
                    style={{
                      top: `${rowIdx * ROW_HEIGHT}px`,
                      height: `${ROW_HEIGHT}px`,
                      backgroundColor: isRelated
                        ? "color-mix(in oklab, var(--primary-soft) 30%, transparent)"
                        : "transparent",
                    }}
                  />
                );
              })}

              {/* Today Reference Line */}
              {timeline.todayIndex >= 0 && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 z-10 w-[2px]"
                  style={{
                    left: `${timeline.todayIndex * DAY_COL_WIDTH + DAY_COL_WIDTH / 2 - 1}px`,
                    backgroundColor: "var(--primary)",
                    opacity: 0.72,
                  }}
                />
              )}

              {/* Dependency SVG Layer */}
              {edges.length > 0 && (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-10"
                  width={gridWidth}
                  height={bodyHeight}
                >
                  {edges.map((edge) => (
                    <path
                      key={edge.key}
                      d={edge.path}
                      fill="none"
                      stroke={edge.highlighted ? "var(--primary)" : "var(--ink-muted)"}
                      strokeWidth={edge.highlighted ? 2 : 1.25}
                      strokeOpacity={hoveredId === null ? 0.34 : edge.highlighted ? 0.95 : 0.14}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  ))}
                </svg>
              )}

              {/* Task Bars */}
              {tasks.map((item, rowIdx) => {
                const startIdx = diffDays(timeline.startDate, item.start);
                const duration = diffDays(item.start, item.end) + 1;
                const left = startIdx * DAY_COL_WIDTH + 4;
                const width = Math.max(DAY_COL_WIDTH - 8, duration * DAY_COL_WIDTH - 8);
                const barStyle = statusBarStyle(item.status);
                const isSingleDayMilestone = item.milestone && duration === 1;
                const isDimmed = hoveredId !== null && !relatedIds.has(item.id);

                return (
                  <div
                    key={`bar-${item.id}`}
                    className="absolute z-20 flex items-center"
                    style={{
                      top: `${rowIdx * ROW_HEIGHT}px`,
                      height: `${ROW_HEIGHT}px`,
                      left: `${left}px`,
                      width: `${width}px`,
                      opacity: isDimmed ? 0.45 : 1,
                      transition: "opacity 180ms cubic-bezier(0.2, 0, 0, 1)",
                    }}
                    onMouseEnter={() => setHoveredId(item.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  >
                    {isSingleDayMilestone ? (
                      <button
                        type="button"
                        onClick={() => onSelectTask(item)}
                        title={`${item.id} ${item.task}（${formatShortDate(item.start)}）`}
                        aria-label={`查看里程碑 ${item.id}：${item.task}`}
                        className="spring-ease mx-auto flex h-7 w-7 rotate-45 items-center justify-center rounded-[5px] border-2 hover:scale-110"
                        style={{
                          backgroundColor: "var(--gold)",
                          borderColor: "var(--surface-low)",
                        }}
                      >
                        <span
                          className="-rotate-45 text-[10px] font-bold leading-none"
                          style={{ color: "var(--primary-ink)" }}
                          aria-hidden="true"
                        >
                          ✦
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectTask(item)}
                        title={`${item.id} ${item.task}（${formatShortDate(item.start)}–${formatShortDate(item.end)}）`}
                        className={`spring-ease relative flex h-8 w-full items-center gap-1.5 rounded-[10px] border px-2.5 text-left text-xs font-semibold hover:brightness-95 ${
                          item.status === "blocked" ? "blocked-hatch" : ""
                        }`}
                        style={barStyle}
                      >
                        <span className="truncate font-mono text-[11px]">
                          {duration >= 2
                            ? `${formatShortDate(item.start)}–${formatShortDate(item.end)}`
                            : `${duration}d`}
                        </span>
                        {item.milestone && (
                          <span
                            aria-hidden="true"
                            className="absolute -right-2 top-1/2 h-4 w-4 -translate-y-1/2 rotate-45 rounded-[3px] border-2"
                            style={{
                              backgroundColor: "var(--gold)",
                              borderColor: "var(--surface-low)",
                            }}
                          />
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
