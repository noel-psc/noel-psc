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
  mergeBoardTasks,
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

  it("merges incoming tasks by id and validates whole board", () => {
    const base = createDemoBoard("2026-12-26");
    const incoming: GanttBoardData = {
      title: "更新标题",
      note: "",
      tasks: [
        {
          ...base.tasks[0],
          task: "已修订的任务一",
          status: "in_progress",
        },
        {
          id: "T99",
          task: "新增收尾任务",
          owner: "成员E",
          start: "2027-01-03",
          end: "2027-01-04",
          status: "pending",
          milestone: false,
          dependsOn: ["T7"],
          deliverable: "归档清单",
        },
      ],
    };
    const merged = mergeBoardTasks(base, incoming);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.updated).toBe(1);
    expect(merged.added).toBe(1);
    expect(merged.data.tasks[0].task).toBe("已修订的任务一");
    expect(merged.data.tasks.find((t) => t.id === "T99")?.owner).toBe("成员E");
  });
});

describe("gantt engine owners, timeline & broadcast", () => {
  it("extracts owner names stripping parenthetical roles and filters cleanly", () => {
    expect(extractOwnerNames("成员A（主改）、成员B, 成员C（运维）/成员A")).toEqual([
      "成员A",
      "成员B",
      "成员C",
    ]);

    const board = createDemoBoard("2026-12-26");
    const owners = collectBoardOwners(board.tasks);
    expect(owners[owners.length - 1]).toBe("全员");

    const allTeamTask = board.tasks.find((t) => t.owner === "全员")!;
    expect(matchesOwnerFilter(allTeamTask, "成员A", true)).toBe(true);
    expect(matchesOwnerFilter(allTeamTask, "成员A", false)).toBe(false);
    expect(matchesOwnerFilter(board.tasks[2], "成员A", false)).toBe(true);
  });

  it("computes timeline range and today index", () => {
    const board = createDemoBoard("2026-12-26");
    const range = computeTimelineRange(board.tasks, "2026-12-26");
    expect(range.startDate).toBe("2026-12-24");
    expect(range.endDate).toBe("2027-01-02");
    expect(range.todayIndex).toBe(2);
    expect(range.days[range.todayIndex].isToday).toBe(true);
    expect(nextTaskId(board.tasks)).toBe("T8");
  });

  it("formats status and owner broadcast summaries", () => {
    const board = createDemoBoard("2026-12-26");
    const byStatus = formatProgressBroadcast(board, "status");
    expect(byStatus).toContain("已完成 1/7");
    expect(byStatus).toContain("## 阻塞（1）");
    expect(byStatus).toContain("✦里程碑");

    const byOwner = formatProgressBroadcast(board, "owner");
    expect(byOwner).toContain("## 成员A（");
    expect(byOwner).toContain("## 全员（");
  });
});
