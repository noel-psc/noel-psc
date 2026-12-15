import { useMemo, useRef, useState } from "react";
import type { AvailabilityEntry, FinalizedSlot, ScheduleParticipant } from "../../lib/api";
import {
  computeHeatTier,
  formatDateHeader,
  formatShiftedSlotLabel,
  type HeatTier,
} from "./time";

export type BrushMode = "available" | "maybe" | "erase";
export type GridViewMode = "paint" | "heatmap";

interface TimeGridProps {
  dateMode: "specific_dates" | "weekdays";
  dates: string[];
  startMinute: number;
  endMinute: number;
  slotMinutes: number;
  participants: ScheduleParticipant[];
  mySlots: Map<string, "available" | "maybe">;
  viewMode: GridViewMode;
  brush: BrushMode;
  mobilePaintEnabled: boolean;
  disabled?: boolean;
  timezoneDeltaMinutes: number;
  highlightedWindow?: { dateKey: string; startMinute: number; endMinute: number } | null;
  finalizedSlot?: FinalizedSlot | null;
  inspectedCell: { dateKey: string; minuteOfDay: number } | null;
  onInspectCell: (cell: { dateKey: string; minuteOfDay: number }) => void;
  onChangeMySlots: (next: Map<string, "available" | "maybe">) => void;
}

export function slotKey(dateKey: string, minuteOfDay: number): string {
  return `${dateKey}|${minuteOfDay}`;
}

export function entriesToMap(entries: AvailabilityEntry[]): Map<string, "available" | "maybe"> {
  const map = new Map<string, "available" | "maybe">();
  for (const e of entries) {
    map.set(slotKey(e.dateKey, e.minuteOfDay), e.status);
  }
  return map;
}

export function mapToEntries(map: Map<string, "available" | "maybe">): AvailabilityEntry[] {
  const entries: AvailabilityEntry[] = [];
  for (const [k, status] of map.entries()) {
    const [dateKey, minStr] = k.split("|");
    if (!dateKey || !minStr) continue;
    entries.push({
      dateKey,
      minuteOfDay: Number(minStr),
      status,
    });
  }
  return entries;
}

export function TimeGrid({
  dateMode,
  dates,
  startMinute,
  endMinute,
  slotMinutes,
  participants,
  mySlots,
  viewMode,
  brush,
  mobilePaintEnabled,
  disabled,
  timezoneDeltaMinutes,
  highlightedWindow,
  finalizedSlot,
  inspectedCell,
  onInspectCell,
  onChangeMySlots,
}: TimeGridProps) {
  const [dragging, setDragging] = useState(false);
  const pointerHandledRef = useRef(false);
  const paintActionRef = useRef<"available" | "maybe" | "erase">("available");
  const dragStartCellRef = useRef<{ colIdx: number; rowIdx: number } | null>(null);
  const baseSnapshotRef = useRef<Map<string, "available" | "maybe"> | null>(null);

  const rows = useMemo(() => {
    const list: number[] = [];
    for (let m = startMinute; m < endMinute; m += slotMinutes) {
      list.push(m);
    }
    return list;
  }, [startMinute, endMinute, slotMinutes]);

  const { countsByKey, maxScore } = useMemo(() => {
    const map = new Map<string, { avail: number; maybe: number }>();
    let best = 0;
    for (const p of participants) {
      for (const s of p.slots) {
        const key = slotKey(s.dateKey, s.minuteOfDay);
        const cur = map.get(key) ?? { avail: 0, maybe: 0 };
        if (s.status === "available") cur.avail++;
        else cur.maybe++;
        map.set(key, cur);
        const score = cur.avail * 2 + cur.maybe;
        if (score > best) best = score;
      }
    }
    return { countsByKey: map, maxScore: best };
  }, [participants]);

  const applyRectangle = (endCol: number, endRow: number) => {
    const start = dragStartCellRef.current;
    const base = baseSnapshotRef.current;
    if (!start || !base) return;
    const next = new Map(base);
    const cMin = Math.min(start.colIdx, endCol);
    const cMax = Math.max(start.colIdx, endCol);
    const rMin = Math.min(start.rowIdx, endRow);
    const rMax = Math.max(start.rowIdx, endRow);
    const action = paintActionRef.current;

    for (let c = cMin; c <= cMax; c++) {
      const dateKey = dates[c];
      if (!dateKey) continue;
      for (let r = rMin; r <= rMax; r++) {
        const minuteOfDay = rows[r];
        if (minuteOfDay === undefined) continue;
        const k = slotKey(dateKey, minuteOfDay);
        if (action === "erase") {
          next.delete(k);
        } else {
          next.set(k, action);
        }
      }
    }
    onChangeMySlots(next);
  };

  const handleCellPointerDown = (
    e: React.PointerEvent,
    colIdx: number,
    rowIdx: number,
    dateKey: string,
    minuteOfDay: number,
  ) => {
    onInspectCell({ dateKey, minuteOfDay });
    if (disabled || viewMode !== "paint") {
      pointerHandledRef.current = false;
      return;
    }
    if (e.pointerType === "touch" && !mobilePaintEnabled) {
      pointerHandledRef.current = false;
      return;
    }

    e.preventDefault();
    pointerHandledRef.current = true;
    const k = slotKey(dateKey, minuteOfDay);
    const existing = mySlots.get(k);
    const action: "available" | "maybe" | "erase" =
      brush === "erase"
        ? "erase"
        : existing === brush
          ? "erase"
          : brush;

    paintActionRef.current = action;
    dragStartCellRef.current = { colIdx, rowIdx };
    baseSnapshotRef.current = new Map(mySlots);
    setDragging(true);
    applyRectangle(colIdx, rowIdx);
  };

  const handleCellPointerEnter = (
    colIdx: number,
    rowIdx: number,
    dateKey: string,
    minuteOfDay: number,
  ) => {
    onInspectCell({ dateKey, minuteOfDay });
    if (!dragging || disabled || viewMode !== "paint") return;
    applyRectangle(colIdx, rowIdx);
  };

  const handleCellClick = (dateKey: string, minuteOfDay: number) => {
    if (pointerHandledRef.current) {
      pointerHandledRef.current = false;
      return;
    }
    onInspectCell({ dateKey, minuteOfDay });
    if (disabled || viewMode !== "paint") return;
    const next = new Map(mySlots);
    const k = slotKey(dateKey, minuteOfDay);
    const existing = next.get(k);
    if (brush === "erase" || existing === brush) {
      next.delete(k);
    } else {
      next.set(k, brush);
    }
    onChangeMySlots(next);
  };

  const stopDragging = () => {
    if (!dragging) return;
    setDragging(false);
    dragStartCellRef.current = null;
    baseSnapshotRef.current = null;
  };

  const rowHeightClass = slotMinutes === 15 ? "h-6" : slotMinutes === 30 ? "h-8" : "h-10";

  return (
    <div
      className={`select-none overflow-x-auto rounded-2xl border ${mobilePaintEnabled && viewMode === "paint" ? "touch-none" : ""}`}
      style={{
        backgroundColor: "var(--surface-low)",
        borderColor: "var(--border-subtle)",
      }}
      onPointerUp={stopDragging}
      onPointerLeave={stopDragging}
      onPointerCancel={stopDragging}
    >
      <table className="w-full min-w-[460px] border-collapse text-xs">
        <thead>
          <tr style={{ backgroundColor: "var(--surface-high)" }}>
            <th
              scope="col"
              className="sticky left-0 z-10 w-20 border-b border-r px-2 py-2 text-left font-mono text-[11px] font-medium"
              style={{
                backgroundColor: "var(--surface-high)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink-muted)",
              }}
            >
              时段
            </th>
            {dates.map((d) => {
              const hdr = formatDateHeader(dateMode, d);
              return (
                <th
                  key={d}
                  scope="col"
                  className="min-w-[68px] border-b border-r px-2 py-2 text-center last:border-r-0"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <div className="font-mono text-xs font-semibold" style={{ color: "var(--ink)" }}>
                    {hdr.primary}
                  </div>
                  <div className="text-[11px] font-normal" style={{ color: "var(--ink-muted)" }}>
                    {hdr.secondary}
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((minuteOfDay, rowIdx) => {
            const isHourBoundary = minuteOfDay % 60 === 0;
            const showLabel = slotMinutes >= 30 || isHourBoundary || minuteOfDay % 30 === 0;
            return (
              <tr key={minuteOfDay}>
                <th
                  scope="row"
                  className={`sticky left-0 z-10 border-r px-2 text-left font-mono text-[11px] font-normal ${rowHeightClass}`}
                  style={{
                    backgroundColor: "var(--surface-low)",
                    borderColor: "var(--border-subtle)",
                    borderTop: isHourBoundary ? "1.5px solid var(--border-subtle)" : "1px dashed color-mix(in oklab, var(--border-subtle) 70%, transparent)",
                    color: isHourBoundary ? "var(--ink)" : "var(--ink-muted)",
                  }}
                >
                  {showLabel ? formatShiftedSlotLabel(minuteOfDay, timezoneDeltaMinutes) : ""}
                </th>
                {dates.map((dateKey, colIdx) => {
                  const k = slotKey(dateKey, minuteOfDay);
                  const counts = countsByKey.get(k) ?? { avail: 0, maybe: 0 };
                  const myStatus = mySlots.get(k);
                  const tier = computeHeatTier(
                    counts.avail,
                    counts.maybe,
                    participants.length,
                    maxScore,
                  );

                  const isFinalized =
                    finalizedSlot !== null &&
                    finalizedSlot !== undefined &&
                    finalizedSlot.dateKey === dateKey &&
                    minuteOfDay >= finalizedSlot.startMinute &&
                    minuteOfDay < finalizedSlot.endMinute;

                  const isHighlighted =
                    highlightedWindow !== null &&
                    highlightedWindow !== undefined &&
                    highlightedWindow.dateKey === dateKey &&
                    minuteOfDay >= highlightedWindow.startMinute &&
                    minuteOfDay < highlightedWindow.endMinute;

                  const isInspected =
                    inspectedCell?.dateKey === dateKey &&
                    inspectedCell?.minuteOfDay === minuteOfDay;

                  const cellStyle = resolveCellStyle({
                    viewMode,
                    myStatus,
                    tier,
                    hasMaybe: counts.maybe > 0,
                    isFinalized,
                    isHighlighted,
                    isInspected,
                  });

                  const labelParts = [
                    `${dateKey} ${formatShiftedSlotLabel(minuteOfDay, timezoneDeltaMinutes)}`,
                    `空闲 ${counts.avail} 人`,
                  ];
                  if (counts.maybe > 0) labelParts.push(`可协调 ${counts.maybe} 人`);

                  return (
                    <td
                      key={k}
                      className={`relative border-r p-0 last:border-r-0 ${rowHeightClass}`}
                      style={{
                        borderColor: "var(--border-subtle)",
                        borderTop: isHourBoundary
                          ? "1.5px solid var(--border-subtle)"
                          : "1px dashed color-mix(in oklab, var(--border-subtle) 65%, transparent)",
                      }}
                    >
                      <button
                        type="button"
                        aria-label={labelParts.join("，")}
                        data-slot={`${dateKey}|${minuteOfDay}`}
                        onPointerDown={(e) =>
                          handleCellPointerDown(e, colIdx, rowIdx, dateKey, minuteOfDay)
                        }
                        onPointerEnter={() =>
                          handleCellPointerEnter(colIdx, rowIdx, dateKey, minuteOfDay)
                        }
                        onClick={() => handleCellClick(dateKey, minuteOfDay)}
                        className={`flex h-full w-full items-center justify-center font-mono text-[10px] transition-colors ${cellStyle.extraClass}`}
                        style={cellStyle.style}
                      >
                        {isFinalized || (viewMode === "heatmap" && tier === "peak") ? (
                          <span aria-hidden="true">✦</span>
                        ) : viewMode === "heatmap" && counts.avail + counts.maybe > 0 ? (
                          <span>
                            {counts.avail + counts.maybe}
                          </span>
                        ) : viewMode === "paint" && myStatus === "maybe" ? (
                          <span>~</span>
                        ) : viewMode === "paint" && counts.avail > 0 ? (
                          <span className="opacity-55">{counts.avail}</span>
                        ) : null}
                      </button>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function resolveCellStyle(opts: {
  viewMode: GridViewMode;
  myStatus?: "available" | "maybe";
  tier: HeatTier;
  hasMaybe: boolean;
  isFinalized: boolean;
  isHighlighted: boolean;
  isInspected: boolean;
}): { style: React.CSSProperties; extraClass: string } {
  const { viewMode, myStatus, tier, hasMaybe, isFinalized, isHighlighted, isInspected } = opts;

  let backgroundColor = "transparent";
  let color = "var(--ink-muted)";
  let extraClass = "";

  if (viewMode === "paint") {
    if (myStatus === "available") {
      backgroundColor = "var(--primary)";
      color = "var(--primary-ink)";
    } else if (myStatus === "maybe") {
      backgroundColor = "var(--primary-soft)";
      color = "var(--primary)";
      extraClass = "maybe-hatch";
    }
  } else {
    switch (tier) {
      case "peak":
        backgroundColor = "var(--heat-peak)";
        color = "var(--heat-peak-ink)";
        break;
      case 4:
        backgroundColor = "var(--heat-4)";
        color = "var(--heat-4-ink)";
        break;
      case 3:
        backgroundColor = "var(--heat-3)";
        color = "var(--heat-3-ink)";
        break;
      case 2:
        backgroundColor = "var(--heat-2)";
        color = "var(--ink)";
        break;
      case 1:
        backgroundColor = "var(--heat-1)";
        color = "var(--ink)";
        break;
      default:
        backgroundColor = "transparent";
        color = "var(--ink-muted)";
    }
    if (hasMaybe && tier !== 0) {
      extraClass = "maybe-hatch";
    }
  }

  let boxShadow: string | undefined;
  if (isFinalized) {
    boxShadow = "inset 0 0 0 2px var(--gold)";
  } else if (isHighlighted) {
    boxShadow = "inset 0 0 0 2px var(--primary)";
  } else if (isInspected) {
    boxShadow = "inset 0 0 0 1.5px var(--ink)";
  }

  return {
    extraClass,
    style: {
      backgroundColor,
      color,
      boxShadow,
    },
  };
}
