import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { AvailabilityEntry, FinalizedSlot, ScheduleParticipant } from "../../lib/api";
import { computeHeatTier, formatDateHeader, formatShiftedSlotLabel } from "./time";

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
  focusedParticipantSlots?: Set<string> | null;
  onInspectCell: (cell: { dateKey: string; minuteOfDay: number }, pin?: boolean) => void;
  onChangeMySlots: (next: Map<string, "available" | "maybe">) => void;
}

export function slotKey(dateKey: string, minuteOfDay: number): string {
  return `${dateKey}|${minuteOfDay}`;
}

export function entriesToMap(entries: AvailabilityEntry[]): Map<string, "available" | "maybe"> {
  const map = new Map<string, "available" | "maybe">();
  for (const e of entries) map.set(slotKey(e.dateKey, e.minuteOfDay), e.status);
  return map;
}

export function mapToEntries(map: Map<string, "available" | "maybe">): AvailabilityEntry[] {
  const entries: AvailabilityEntry[] = [];
  for (const [k, status] of map.entries()) {
    const [dateKey, minStr] = k.split("|");
    if (!dateKey || !minStr) continue;
    entries.push({ dateKey, minuteOfDay: Number(minStr), status });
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
  focusedParticipantSlots,
  onInspectCell,
  onChangeMySlots,
}: TimeGridProps) {
  const [dragging, setDragging] = useState(false);
  const [roving, setRoving] = useState({ col: 0, row: 0 });
  const pointerHandledRef = useRef(false);
  const paintActionRef = useRef<"available" | "maybe" | "erase">("available");
  const dragStartCellRef = useRef<{ colIdx: number; rowIdx: number } | null>(null);
  const baseSnapshotRef = useRef<Map<string, "available" | "maybe"> | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const touchPainting = mobilePaintEnabled && viewMode === "paint" && !disabled;

  useEffect(() => {
    if (!touchPainting) return;
    const table = tableRef.current!;
    // Chromium can treat a fast stroke as a fling and swallow the next tap
    // even with touch-action:none. Only claim a stroke that started on a slot.
    function paintMove(event: TouchEvent) {
      if (event.cancelable && event.touches.length === 1 && pointerHandledRef.current &&
        event.target instanceof Element && event.target.closest("[data-slot]")) event.preventDefault();
    }
    table.addEventListener("touchmove", paintMove, { passive: false });
    return () => table.removeEventListener("touchmove", paintMove);
  }, [touchPainting]);

  const headers = useMemo(() => dates.map((d) => formatDateHeader(dateMode, d)), [dateMode, dates]);

  const rows = useMemo(() => {
    const list: number[] = [];
    for (let m = startMinute; m < endMinute; m += slotMinutes) list.push(m);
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

  const applyRectangle = useCallback((endCol: number, endRow: number) => {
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
        if (action === "erase") next.delete(k);
        else next.set(k, action);
      }
    }
    onChangeMySlots(next);
  }, [dates, onChangeMySlots, rows]);

  const stopDragging = useCallback(() => {
    setDragging(false);
    dragStartCellRef.current = null;
    baseSnapshotRef.current = null;
  }, []);

  useEffect(() => {
    if (!dragging) return;
    window.addEventListener("pointerup", stopDragging, { once: true });
    window.addEventListener("pointercancel", stopDragging, { once: true });
    return () => {
      window.removeEventListener("pointerup", stopDragging);
      window.removeEventListener("pointercancel", stopDragging);
    };
  }, [dragging, stopDragging]);

  const focusCell = (col: number, row: number) => {
    const c = Math.max(0, Math.min(dates.length - 1, col));
    const r = Math.max(0, Math.min(rows.length - 1, row));
    setRoving({ col: c, row: r });
    const dateKey = dates[c];
    const minuteOfDay = rows[r];
    if (!dateKey || minuteOfDay === undefined) return;
    const btn = tableRef.current?.querySelector<HTMLButtonElement>(`button[data-slot="${dateKey}|${minuteOfDay}"]`);
    btn?.focus();
    onInspectCell({ dateKey, minuteOfDay }, false);
  };

  const handleCellPointerDown = (
    e: PointerEvent<HTMLButtonElement>,
    colIdx: number,
    rowIdx: number,
    dateKey: string,
    minuteOfDay: number,
  ) => {
    if (!e.isPrimary || e.button !== 0) return;
    // Leave taps to click so scrolling cannot pin a slot or start a stroke.
    pointerHandledRef.current = false;
    if (disabled || viewMode !== "paint" || (e.pointerType === "touch" && !mobilePaintEnabled)) return;

    e.preventDefault();
    pointerHandledRef.current = true;
    setRoving({ col: colIdx, row: rowIdx });
    onInspectCell({ dateKey, minuteOfDay }, true);
    const k = slotKey(dateKey, minuteOfDay);
    const existing = mySlots.get(k);
    const action: "available" | "maybe" | "erase" =
      brush === "erase" ? "erase" : existing === brush ? "erase" : brush;

    paintActionRef.current = action;
    dragStartCellRef.current = { colIdx, rowIdx };
    baseSnapshotRef.current = new Map(mySlots);
    setDragging(true);
    applyRectangle(colIdx, rowIdx);
  };

  // Resolve target cell via elementFromPoint so touch implicit pointer capture never breaks multi-cell swipe painting.
  const handleGridPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging || !e.isPrimary || disabled || viewMode !== "paint") return;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-slot]");
    const slot = hit?.dataset.slot;
    if (!slot) return;
    const [dateKey, minStr] = slot.split("|");
    const colIdx = dates.indexOf(dateKey);
    const rowIdx = rows.indexOf(Number(minStr));
    if (colIdx < 0 || rowIdx < 0) return;
    onInspectCell({ dateKey, minuteOfDay: Number(minStr) }, false);
    applyRectangle(colIdx, rowIdx);
  };

  const handleCellClick = (dateKey: string, minuteOfDay: number, colIdx: number, rowIdx: number, detail: number) => {
    if (detail > 0 && pointerHandledRef.current) return;
    setRoving({ col: colIdx, row: rowIdx });
    onInspectCell({ dateKey, minuteOfDay }, true);
    if (disabled || viewMode !== "paint") return;
    const next = new Map(mySlots);
    const k = slotKey(dateKey, minuteOfDay);
    const existing = next.get(k);
    if (brush === "erase" || existing === brush) next.delete(k);
    else next.set(k, brush);
    onChangeMySlots(next);
  };

  const handleCellKeyDown = (e: KeyboardEvent<HTMLButtonElement>, colIdx: number, rowIdx: number) => {
    let nextCol = colIdx;
    let nextRow = rowIdx;
    switch (e.key) {
      case "ArrowRight": nextCol = Math.min(dates.length - 1, colIdx + 1); break;
      case "ArrowLeft": nextCol = Math.max(0, colIdx - 1); break;
      case "ArrowDown": nextRow = Math.min(rows.length - 1, rowIdx + 1); break;
      case "ArrowUp": nextRow = Math.max(0, rowIdx - 1); break;
      case "Home": nextCol = 0; break;
      case "End": nextCol = dates.length - 1; break;
      default: return;
    }
    e.preventDefault();
    if (e.shiftKey && !disabled && viewMode === "paint") {
      const targetKey = slotKey(dates[nextCol], rows[nextRow]);
      if (!baseSnapshotRef.current) {
        dragStartCellRef.current = { colIdx, rowIdx };
        baseSnapshotRef.current = new Map(mySlots);
        paintActionRef.current = brush === "erase" ? "erase" : brush;
      }
      if (dates[nextCol] && rows[nextRow] !== undefined && targetKey) {
        applyRectangle(nextCol, nextRow);
      }
    } else {
      dragStartCellRef.current = null;
      baseSnapshotRef.current = null;
    }
    focusCell(nextCol, nextRow);
  };

  const rowHeightClass = slotMinutes === 15 ? "timegrid-row-15" : slotMinutes === 30 ? "timegrid-row-30" : "timegrid-row-60";
  const safeRovingCol = Math.min(roving.col, Math.max(0, dates.length - 1));
  const safeRovingRow = Math.min(roving.row, Math.max(0, rows.length - 1));

  return (
    <div
      className="timegrid-wrap"
      data-touch-paint={touchPainting || undefined}
      onPointerMove={handleGridPointerMove}
      onPointerUp={stopDragging}
      onPointerCancel={stopDragging}
    >
      <table ref={tableRef} className="timegrid-table" role="grid" aria-label="时间选择矩阵">
        <thead>
          <tr>
            <th scope="col" className="timegrid-corner">时段</th>
            {headers.map((hdr, colIdx) => (
              <th key={dates[colIdx]} scope="col" className="timegrid-day-head">
                <div className="timegrid-day-primary">{hdr.primary}</div>
                <div className="timegrid-day-secondary">{hdr.secondary}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((minuteOfDay, rowIdx) => {
            const isHourBoundary = minuteOfDay % 60 === 0;
            const showLabel = slotMinutes >= 30 || isHourBoundary || minuteOfDay % 30 === 0;
            return (
              <tr key={minuteOfDay}>
                <th scope="row" className={`timegrid-time-col ${rowHeightClass}`} data-hour={isHourBoundary || undefined}>
                  {showLabel ? formatShiftedSlotLabel(minuteOfDay, timezoneDeltaMinutes) : ""}
                </th>
                {dates.map((dateKey, colIdx) => {
                  const k = slotKey(dateKey, minuteOfDay);
                  const counts = countsByKey.get(k) ?? { avail: 0, maybe: 0 };
                  const myStatus = mySlots.get(k);
                  const tier = computeHeatTier(counts.avail, counts.maybe, participants.length, maxScore);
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
                  const dimmed = focusedParticipantSlots ? !focusedParticipantSlots.has(k) : undefined;
                  const mark = isInspected || isHighlighted || isFinalized
                    ? [isInspected && "inspected", isHighlighted && "highlighted", isFinalized && "finalized"].filter(Boolean).join(" ")
                    : undefined;
                  const hatch =
                    (viewMode === "paint" && myStatus === "maybe") ||
                    (viewMode === "heatmap" && counts.maybe > 0 && tier !== 0);

                  const labelParts = [
                    `${dateMode === "weekdays" ? headers[colIdx].primary : dateKey} ${formatShiftedSlotLabel(minuteOfDay, timezoneDeltaMinutes)}`,
                    `空闲 ${counts.avail} 人`,
                  ];
                  if (counts.maybe > 0) labelParts.push(`可协调 ${counts.maybe} 人`);
                  if (viewMode === "paint" && myStatus) {
                    labelParts.push(myStatus === "available" ? "你：空闲" : "你：可协调");
                  }
                  if (viewMode === "heatmap" && tier === "peak") {
                    labelParts.push(counts.avail === participants.length ? "全员空闲" : "峰值");
                  }
                  if (dimmed !== undefined) labelParts.push(dimmed ? "高亮参与者未选" : "高亮参与者已选");
                  if (isHighlighted) labelParts.push("选中的推荐时段");
                  if (isFinalized) labelParts.push("已敲定");

                  const isTabStop = colIdx === safeRovingCol && rowIdx === safeRovingRow;

                  return (
                    <td key={k} className={`timegrid-cell ${rowHeightClass}`} data-hour={isHourBoundary || undefined}>
                      <button
                        type="button"
                        tabIndex={isTabStop ? 0 : -1}
                        aria-label={labelParts.join("，")}
                        aria-current={isInspected || undefined}
                        aria-pressed={viewMode === "paint" ? Boolean(myStatus) : undefined}
                        data-slot={k}
                        data-tier={viewMode === "heatmap" && tier !== 0 ? String(tier) : undefined}
                        data-mine={viewMode === "paint" ? myStatus : undefined}
                        data-mark={mark}
                        data-dim={dimmed}
                        onFocus={() => onInspectCell({ dateKey, minuteOfDay }, false)}
                        onPointerDown={(e) => handleCellPointerDown(e, colIdx, rowIdx, dateKey, minuteOfDay)}
                        onPointerEnter={(e) => {
                          if (!dragging && e.pointerType !== "touch") onInspectCell({ dateKey, minuteOfDay }, false);
                        }}
                        onKeyDown={(e) => handleCellKeyDown(e, colIdx, rowIdx)}
                        onClick={(e) => handleCellClick(dateKey, minuteOfDay, colIdx, rowIdx, e.detail)}
                        className={`timegrid-btn${hatch ? " maybe-hatch" : ""}`}
                      >
                        {viewMode === "heatmap" && tier === "peak" ? (
                          <span aria-hidden="true">✦</span>
                        ) : viewMode === "heatmap" && counts.avail + counts.maybe > 0 ? (
                          <span>{counts.avail + counts.maybe}</span>
                        ) : viewMode === "paint" && myStatus === "maybe" ? (
                          <span>~</span>
                        ) : viewMode === "paint" && counts.avail > 0 ? (
                          <span>{counts.avail}</span>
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

      <div className="timegrid-legend" aria-label="图例">
        {viewMode === "heatmap" ? (
          <>
            <span className="timegrid-count-key">数字为可参与人数（含可协调）</span>
            <span className="timegrid-legend-item timegrid-scale">
              <span className="timegrid-swatch" style={{ backgroundColor: "var(--heat-1)" }} aria-hidden />少
              <span className="timegrid-swatch" style={{ backgroundColor: "var(--heat-3)" }} aria-hidden />多
            </span>
            <span className="timegrid-legend-item">
              <span className="timegrid-swatch timegrid-scale" style={{ backgroundColor: "var(--heat-peak)" }} aria-hidden />✦ 全员/峰值
            </span>
            <span className="timegrid-legend-item">
              <span className="timegrid-swatch maybe-hatch" aria-hidden />含可协调
            </span>
          </>
        ) : (
          <>
            <span className="timegrid-legend-item">
              <span className="timegrid-swatch timegrid-available" aria-hidden />空闲
            </span>
            <span className="timegrid-legend-item">
              <span className="timegrid-swatch maybe-hatch" aria-hidden />可协调（~）
            </span>
            <span className="timegrid-legend-item">方向键移动，Shift + 方向键连选</span>
          </>
        )}
      </div>
    </div>
  );
}
