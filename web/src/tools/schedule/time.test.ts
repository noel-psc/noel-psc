import { describe, expect, it } from "vitest";
import {
  buildGroupNoticeText,
  computeGridCellCount,
  computeHeatTier,
  formatMinuteOfDay,
  formatShiftedSlotLabel,
  getTimezoneDeltaMinutes,
} from "./time";

describe("schedule time helpers", () => {
  it("formats minutes and computes grid capacity accurately", () => {
    expect(formatMinuteOfDay(15)).toBe("00:15");
    expect(formatMinuteOfDay(1440)).toBe("00:00");
    expect(computeGridCellCount(7, 8 * 60, 20 * 60, 15)).toBe(336);
    expect(computeGridCellCount(14, 8 * 60, 22 * 60, 30)).toBe(392);
  });

  it("buckets heatmap tiers with peak highlight", () => {
    expect(computeHeatTier(0, 0, 5, 10)).toBe(0);
    expect(computeHeatTier(5, 0, 5, 10)).toBe("peak");
    expect(computeHeatTier(1, 0, 5, 10)).toBe(1);
    expect(computeHeatTier(3, 0, 5, 10)).toBe(2);
  });

  it("handles cross-timezone shift and group notice formatting", () => {
    const delta = getTimezoneDeltaMinutes("Asia/Shanghai", "UTC", "2026-12-16");
    expect(delta).toBe(-480);
    expect(formatShiftedSlotLabel(9 * 60, delta)).toBe("01:00");

    const notice = buildGroupNoticeText({
      title: "产品评审",
      dateMode: "specific_dates",
      dateKey: "2026-12-16",
      startMinute: 19 * 60,
      endMinute: 20 * 60,
      timezone: "Asia/Shanghai",
      note: "301室",
      mode: "password",
      code: "example123",
      origin: "https://example.test",
    });
    expect(notice).toContain("【时间已敲定】产品评审");
    expect(notice).toContain("19:00–20:00");
    expect(notice).toContain("https://example.test/tools/schedule/example123");
  });

  it("keeps the date and time but omits the project link from private notices", () => {
    const notice = buildGroupNoticeText({
      title: "排练",
      dateMode: "weekdays",
      dateKey: "mon",
      startMinute: 540,
      endMinute: 600,
      timezone: "Asia/Shanghai",
      mode: "private",
      code: "example123",
      origin: "https://example.test",
    });
    expect(notice).toContain("周一 09:00–10:00");
    expect(notice).not.toContain("example.test");
    expect(notice).not.toContain("example123");
    expect(notice).not.toContain("详情与日历下载");
  });
});
