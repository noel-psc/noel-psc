import type { AccessInfo } from "../../lib/api";

export const WEEKDAY_OPTIONS = [
  { key: "mon", label: "周一", short: "一" },
  { key: "tue", label: "周二", short: "二" },
  { key: "wed", label: "周三", short: "三" },
  { key: "thu", label: "周四", short: "四" },
  { key: "fri", label: "周五", short: "五" },
  { key: "sat", label: "周六", short: "六" },
  { key: "sun", label: "周日", short: "日" },
] as const;

const WEEKDAY_MAP: Record<string, string> = Object.fromEntries(
  WEEKDAY_OPTIONS.map((w) => [w.key, w.label]),
);

const WEEKDAY_INDEX: Record<string, number> = {
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
  sun: 0,
};

export function formatMinuteOfDay(minute: number): string {
  const normalized = ((minute % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatSlotRange(startMinute: number, endMinute: number): string {
  return `${formatMinuteOfDay(startMinute)}–${formatMinuteOfDay(endMinute)}`;
}

export function computeGridCellCount(
  dateCount: number,
  startMinute: number,
  endMinute: number,
  slotMinutes: number,
): number {
  if (dateCount <= 0 || slotMinutes <= 0 || endMinute <= startMinute) return 0;
  return dateCount * Math.floor((endMinute - startMinute) / slotMinutes);
}

export function formatDateHeader(
  dateMode: "specific_dates" | "weekdays",
  dateKey: string,
): { primary: string; secondary: string } {
  if (dateMode === "weekdays") {
    return {
      primary: WEEKDAY_MAP[dateKey] ?? dateKey,
      secondary: "每周",
    };
  }
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) {
    return { primary: dateKey, secondary: "" };
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return {
    primary: `${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}`,
    secondary: weekdays[dt.getUTCDay()] ?? "",
  };
}

/**
 * Returns timezone offset difference in minutes: (viewerOffset - originOffset).
 * Adding this delta to an origin minute shifts it into the viewer's local wall-clock.
 */
export function getTimezoneDeltaMinutes(
  originTimezone: string,
  viewerTimezone: string,
  sampleDate?: string,
): number {
  if (!originTimezone || !viewerTimezone || originTimezone === viewerTimezone) {
    return 0;
  }
  try {
    const ref = sampleDate && /^\d{4}-\d{2}-\d{2}$/.test(sampleDate)
      ? new Date(`${sampleDate}T12:00:00Z`)
      : new Date();
    const originOffset = getOffsetMinutes(ref, originTimezone);
    const viewerOffset = getOffsetMinutes(ref, viewerTimezone);
    return viewerOffset - originOffset;
  } catch {
    return 0;
  }
}

function getOffsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") {
      map[p.type] = Number(p.value);
    }
  }
  const hour = map.hour === 24 ? 0 : (map.hour ?? 0);
  const asUTC = Date.UTC(
    map.year ?? date.getUTCFullYear(),
    (map.month ?? 1) - 1,
    map.day ?? 1,
    hour,
    map.minute ?? 0,
    map.second ?? 0,
  );
  return Math.round((asUTC - date.getTime()) / 60000);
}

export function formatShiftedSlotLabel(minuteOfDay: number, deltaMinutes: number): string {
  if (deltaMinutes === 0) {
    return formatMinuteOfDay(minuteOfDay);
  }
  const shifted = minuteOfDay + deltaMinutes;
  const dayShift = Math.floor(shifted / 1440);
  const base = formatMinuteOfDay(shifted);
  if (dayShift > 0) return `${base} (+1天)`;
  if (dayShift < 0) return `${base} (-1天)`;
  return base;
}

export type HeatTier = 0 | 1 | 2 | 3 | 4 | "peak";

export function computeHeatTier(
  availableCount: number,
  maybeCount: number,
  totalParticipants: number,
  maxScore: number,
): HeatTier {
  const total = availableCount + maybeCount;
  if (total <= 0 || totalParticipants <= 0) return 0;
  const score = availableCount * 2 + maybeCount;
  if (availableCount === totalParticipants || (maxScore > 0 && score === maxScore && availableCount > 0)) {
    return "peak";
  }
  const ratio = total / totalParticipants;
  if (ratio <= 0.33) return 1;
  if (ratio <= 0.66) return 2;
  if (ratio < 1) return 3;
  return 4;
}

export function buildGroupNoticeText(options: {
  title: string;
  dateMode: "specific_dates" | "weekdays";
  dateKey: string;
  startMinute: number;
  endMinute: number;
  timezone: string;
  note?: string;
  mode: AccessInfo["mode"] | undefined;
  code: string;
  origin: string;
}): string {
  const header = formatDateHeader(options.dateMode, options.dateKey);
  const dateLabel =
    options.dateMode === "weekdays" ? header.primary : `${options.dateKey} (${header.secondary})`;
  const lines = [
    `【时间已敲定】${options.title}`,
    `时间：${dateLabel} ${formatSlotRange(options.startMinute, options.endMinute)} (${options.timezone})`,
  ];
  if (options.note) {
    lines.push(`备注：${options.note}`);
  }
  if (options.mode === "link" || options.mode === "password") {
    lines.push(`详情与日历下载：${options.origin}/tools/schedule/${encodeURIComponent(options.code)}`);
  }
  return lines.join("\n");
}

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  } catch {
    return "Asia/Shanghai";
  }
}

export function buildUpcomingDates(days: number): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = 0; i < days; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    out.push(`${yyyy}-${mm}-${dd}`);
  }
  return out;
}

export function weekdayNumberForKey(key: string): number | undefined {
  return WEEKDAY_INDEX[key];
}
