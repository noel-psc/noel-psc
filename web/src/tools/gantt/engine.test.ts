import { describe, expect, it } from "vitest";
import {
  collectBoardOwners,
  computeTimelineRange,
  createDemoBoard,
  diffDays,
  extractOwnerNames,
  formatProgressBroadcast,
  isValidDateKey,
  matchesOwnerFilter,
  nextTaskId,
  parseBoardJson,
  shiftDateKey,
  validateBoardData,
  type GanttBoardData,
} from "./engine";

describe("gantt engine date helpers", () => {
  it("validates real calendar dates and rejects invalid ones", () => {
    expect(isValidDateKey("2026-12-26")).toBe(true);
    expect(isValidDateKey("2024-02-29")).toBe(true);
    expect(isValidDateKey("2026-02-29")).toBe(false);
    expect(isValidDateKey("2026-02-30")).toBe(false);
    expect(isValidDateKey("2026-13-01")).toBe(false);
    expect(isValidDateKey("2026/12/26")).toBe(false);
  });

  it("shifts dates across month and year boundaries without DST drift", () => {
    expect(shiftDateKey("2026-12-30", 3)).toBe("2027-01-02");
    expect(shiftDateKey("2027-01-01", -2)).toBe("2026-12-30");
    expect(diffDays("2026-12-26", "2027-01-04")).toBe(9);
  });
});

describe("gantt engine validation & parsing", () => {
  it("parses valid JSON with optional fields omitted", () => {
    const raw = JSON.stringify({
      title: "精简排期",
      tasks: [
        { id: "T1", task: "立项", start: "2026-12-26", end: "2026-12-27" },
        {
          id: "T2",
          task: "执行",
          start: "2026-12-28",
          end: "2026-12-29",
          status: "in_progress",
          milestone: true,
          dependsOn: ["T1", "T1"],
        },
      ],
    });
    const res = parseBoardJson(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.note).toBe("");
    expect(res.data.tasks[0].status).toBe("pending");
    expect(res.data.tasks[0].dependsOn).toEqual([]);
    expect(res.data.tasks[1].dependsOn).toEqual(["T1"]);
    expect(res.data.tasks[1].milestone).toBe(true);
  });

  it("rejects reversed dates, missing dependencies, cycles, and >180 day span", () => {
    const reversed: GanttBoardData = {
      title: "测试",
      note: "",
      tasks: [
        {
          id: "T1",
          task: "逆序任务",
          owner: "",
          start: "2026-12-28",
          end: "2026-12-26",
          status: "pending",
          milestone: false,
          dependsOn: [],
          deliverable: "",
        },
      ],
    };
    expect(validateBoardData(reversed)).toContain("不能晚于结束日期");

    const missingDep: GanttBoardData = {
      title: "测试",
      note: "",
      tasks: [
        {
          id: "T1",
          task: "缺依赖",
          owner: "",
          start: "2026-12-26",
          end: "2026-12-26",
          status: "pending",
          milestone: false,
          dependsOn: ["T99"],
          deliverable: "",
        },
      ],
    };
    expect(validateBoardData(missingDep)).toContain("T99");

    const cycle: GanttBoardData = {
      title: "测试",
      note: "",
      tasks: [
        {
          id: "T1",
          task: "任务一",
          owner: "",
          start: "2026-12-26",
          end: "2026-12-26",
          status: "pending",
          milestone: false,
          dependsOn: ["T2"],
          deliverable: "",
        },
        {
          id: "T2",
          task: "任务二",
          owner: "",
          start: "2026-12-27",
          end: "2026-12-27",
          status: "pending",
          milestone: false,
          dependsOn: ["T1"],
          deliverable: "",
        },
      ],
    };
    expect(validateBoardData(cycle)).toContain("循环");

    const tooLong: GanttBoardData = {
      title: "测试",
      note: "",
      tasks: [
        {
          id: "T1",
          task: "超长跨度",
          owner: "",
          start: "2026-01-01",
          end: "2026-08-01",
          status: "pending",
          milestone: false,
          dependsOn: [],
          deliverable: "",
        },
      ],
    };
    expect(validateBoardData(tooLong)).toContain("180");
  });
});

describe("gantt engine owners, timeline & broadcast", () => {
  it("extracts owner names stripping parenthetical roles and filters directly", () => {
    expect(extractOwnerNames("成员A（主改）、成员B, 成员C（运维）/成员A")).toEqual([
      "成员A",
      "成员B",
      "成员C",
    ]);

    const board = createDemoBoard("2026-12-26");
    const owners = collectBoardOwners(board.tasks);
    expect(owners[owners.length - 1]).toBe("全员");

    expect(matchesOwnerFilter(board.tasks[1], "成员A")).toBe(true);
    expect(matchesOwnerFilter(board.tasks[1], "成员C")).toBe(false);
    expect(matchesOwnerFilter(board.tasks[3], "成员A")).toBe(false);
    expect(matchesOwnerFilter(board.tasks[3], "全员")).toBe(true);
  });

  it("computes timeline range and today index", () => {
    const board = createDemoBoard("2026-12-26");
    const range = computeTimelineRange(board.tasks, "2026-12-26");
    expect(range.startDate).toBe("2026-12-24");
    expect(range.endDate).toBe("2026-12-29");
    expect(range.todayIndex).toBe(2);
    expect(range.days[range.todayIndex].isToday).toBe(true);
    expect(nextTaskId(board.tasks)).toBe("T5");
  });

  it("formats status-grouped broadcast summary", () => {
    const board = createDemoBoard("2026-12-26");
    const summary = formatProgressBroadcast(board);
    expect(summary).toContain("已完成 1/4");
    expect(summary).toContain("## 阻塞（1）");
    expect(summary).toContain("✦里程碑");
  });
});
