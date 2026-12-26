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
  prepareBoardImport,
  removeBoardTask,
  shiftDateKey,
  validateBoardData,
  type GanttBoardData,
  type GanttTask,
} from "./engine";

function task(id: string, fields: Partial<GanttTask> = {}): GanttTask {
  return {
    id,
    task: `任务${id}`,
    owner: "",
    start: "2026-12-26",
    end: "2026-12-26",
    status: "pending",
    milestone: false,
    dependsOn: [],
    deliverable: "",
    ...fields,
  };
}

function board(...tasks: GanttTask[]): GanttBoardData {
  return { title: "试映", note: "保留原片画幅", tasks };
}

describe("gantt engine date helpers", () => {
  it("validates real calendar dates and rejects invalid ones", () => {
    expect(isValidDateKey("2026-12-26")).toBe(true);
    expect(isValidDateKey("2024-02-29")).toBe(true);
    expect(isValidDateKey("2026-02-29")).toBe(false);
    expect(isValidDateKey("2026-02-30")).toBe(false);
    expect(isValidDateKey("2026-13-01")).toBe(false);
    expect(isValidDateKey("2026/12/26")).toBe(false);
    expect(isValidDateKey("2026-04-31")).toBe(false);
    expect(isValidDateKey("2026-1-01")).toBe(false);
    expect(isValidDateKey("1900-02-29")).toBe(false);
    expect(isValidDateKey("2000-02-29")).toBe(true);
    expect(isValidDateKey("0000-01-01")).toBe(false);
    expect(isValidDateKey("0004-02-29")).toBe(true);
  });

  it("shifts dates across month and year boundaries without DST drift", () => {
    expect(shiftDateKey("2026-12-30", 3)).toBe("2027-01-02");
    expect(shiftDateKey("2027-01-01", -2)).toBe("2026-12-30");
    expect(diffDays("2026-12-26", "2027-01-04")).toBe(9);
    expect(shiftDateKey("0099-12-30", 3)).toBe("0100-01-02");
    expect(shiftDateKey("2024-03-02", -3)).toBe("2024-02-28");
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

  it("rejects malformed or incorrectly typed imports without coercing fields", () => {
    expect(parseBoardJson("{").ok).toBe(false);
    for (const input of [null, [], { tasks: [] }, { title: "试映" },
      { title: "试映", note: null, tasks: [] }, { title: "试映", tasks: [null] }]) {
      expect(parseBoardJson(JSON.stringify(input)).ok).toBe(false);
    }
    for (const fields of [
      { id: 1 }, { task: " " }, { status: "started" }, { owner: null }, { milestone: "false" },
      { start: "2026-02-29" }, { end: "2026-12-30T00:00:00Z" }, { deliverable: [] },
      { dependsOn: "T1" }, { dependsOn: [1] },
    ]) {
      const raw = JSON.stringify({ title: "试映", tasks: [{ ...task("T1"), ...fields }] });
      expect(parseBoardJson(raw).ok).toBe(false);
    }
  });

  it("rejects missing, blank, self-referencing or cyclic dependencies", () => {
    for (const invalid of ["", "   ", "\t", "T99", " T2 "]) {
      const invalidBoard = board(task("T1"), task("T2", { dependsOn: ["T1", invalid] }));
      expect(validateBoardData(invalidBoard)).toContain("T2");
      expect(parseBoardJson(JSON.stringify(invalidBoard)).ok).toBe(false);
    }
    expect(validateBoardData(board(task("T1"), task("T1")))).toContain("重复");
    expect(validateBoardData(board(
      task("A", { dependsOn: ["B"] }),
      task("B", { dependsOn: ["C"] }),
      task("C", { dependsOn: ["A"] }),
    ))).toContain("循环");
  });

  it("counts the two endpoints and permits same-day handoffs", () => {
    const first = task("T1", { start: "2026-01-01", end: "2026-06-29" });
    const next = task("T2", { start: first.end, end: first.end, dependsOn: [first.id] });
    expect(validateBoardData(board(next, first))).toBe(null);
    expect(validateBoardData(board(first, { ...next, end: "2026-06-30" }))).toContain("180");
    expect(validateBoardData(board({ ...first, end: "2025-12-31" }))).toContain("不能晚于结束日期");
  });

  it("counts Unicode code points for every field, including imported IDs", () => {
    const character = "𠮷";
    const first = task(character.repeat(64), {
      task: character.repeat(80),
      owner: character.repeat(60),
      deliverable: character.repeat(300),
    });
    const data = {
      title: character.repeat(80),
      note: character.repeat(500),
      tasks: [first, task("T2", { dependsOn: [first.id] })],
    };
    expect(parseBoardJson(JSON.stringify(data))).toEqual({ ok: true, data });
    for (const field of ["title", "note"] as const) {
      const long = { ...data, [field]: data[field] + "字" };
      expect(parseBoardJson(JSON.stringify(long)).ok).toBe(false);
    }
    for (const field of ["id", "task", "owner", "deliverable"] as const) {
      const long = { ...first, [field]: first[field] + "字" };
      expect(parseBoardJson(JSON.stringify(board(long))).ok).toBe(false);
    }
  });

  it("accepts 100 tasks with 99 prerequisites and rejects a 101st task", () => {
    const tasks = Array.from({ length: 99 }, (_, n) => task(`A${n}`));
    tasks.push(task("B", { dependsOn: tasks.map((item) => item.id) }));
    const full = board(...tasks);
    expect(parseBoardJson(JSON.stringify(full)).ok).toBe(true);
    expect(validateBoardData(board(...tasks, task("C")))).toContain("100");
    expect(prepareBoardImport(JSON.stringify(board(task("C"))), full).ok).toBe(false);
  });
});

describe("gantt board editing", () => {
  it("allocates safe task IDs even when imports contain non-incrementable numbers", () => {
    const tasks = [task("T1"), task("T9007199254740992"), task(`T${"9".repeat(63)}`)];
    expect(nextTaskId(tasks)).toBe("T2");
    expect(nextTaskId([...tasks, task("T9007199254740991")])).toBe("T2");
    expect(nextTaskId([task("T4"), task("T9")])).toBe("T10");
  });

  it("replaces matching IDs in place and resolves dependencies against retained tasks", () => {
    const current = board(task("A"), task("B"), task("C"));
    const update = task("B", { task: "补录片尾字幕", dependsOn: ["A"] });
    const added = task("D", { dependsOn: ["B", "C"] });
    const raw = JSON.stringify({ title: "新片", note: "新备注", tasks: [added, update] });
    expect(prepareBoardImport(raw).ok).toBe(false);
    const result = prepareBoardImport(raw, current);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toEqual(board(task("A"), update, task("C"), added));
    expect(result.incoming).toEqual([added, update]);
    expect(current).toEqual(board(task("A"), task("B"), task("C")));
  });

  it("overwrites the entire board, including metadata and task order", () => {
    const incoming = { title: "迎新晚会", note: "室内", tasks: [task("T3"), task("T1")] };
    const result = prepareBoardImport(JSON.stringify(incoming));
    expect(result.ok && result.data).toEqual(incoming);
  });

  it("rejects duplicate input IDs, cross-board cycles, dangling references and excess span", () => {
    const current = board(task("A"), task("B", { dependsOn: ["A"] }));
    for (const incoming of [
      board(task("A"), task(" A ")),
      board(task("A", { dependsOn: ["B"] })),
      board(task("C", { dependsOn: ["D"] })),
      board(task("C", { start: "2027-12-26", end: "2027-12-26" })),
    ]) {
      expect(prepareBoardImport(JSON.stringify(incoming), current).ok).toBe(false);
    }
  });

  it("detaches deleted tasks without changing other dependencies or the original draft", () => {
    const original = board(task("A"), task("B", { dependsOn: ["A"] }), task("C", { dependsOn: ["A", "B"] }));
    const updated = removeBoardTask(original, "A");
    expect(updated).toEqual(board(task("B"), task("C", { dependsOn: ["B"] })));
    expect(original.tasks[2].dependsOn).toEqual(["A", "B"]);
  });
});

describe("gantt engine owners, timeline & broadcast", () => {
  it("filters by exact owner, preserving all-team tasks and ignoring separators inside roles", () => {
    const pair = task("A", { owner: "小禾（策划、执行）、阿蓝, 小禾/阿蓝（排版）" });
    const everyone = task("B", { owner: "全员（到场）" });
    const other = task("C", { owner: "木舟(音效/剪辑)＋小禾" });
    expect(extractOwnerNames(pair.owner)).toEqual(["小禾", "阿蓝"]);
    expect(collectBoardOwners([pair, everyone, other])).toEqual(["小禾", "阿蓝", "木舟", "全员"]);
    expect(matchesOwnerFilter(pair, "阿蓝")).toBe(true);
    expect(matchesOwnerFilter(pair, "阿")).toBe(false);
    expect(matchesOwnerFilter(pair, "全员")).toBe(false);
    expect(matchesOwnerFilter(everyone, "阿蓝")).toBe(true);
    expect(matchesOwnerFilter(everyone, "全员")).toBe(true);
    expect(matchesOwnerFilter(task("D"), "阿蓝")).toBe(false);
    expect(matchesOwnerFilter(task("D"), "")).toBe(true);
  });

  it("computes the full timeline across a year boundary and handles an empty board", () => {
    const range = computeTimelineRange([
      task("B", { start: "2027-01-01", end: "2027-01-02" }),
      task("A", { start: "2026-12-30", end: "2026-12-31" }),
    ], "2027-01-01");
    expect(range.startDate).toBe("2026-12-30");
    expect(range.endDate).toBe("2027-01-02");
    expect(range.todayIndex).toBe(2);
    expect(range.days[range.todayIndex].isToday).toBe(true);
    expect(range.days[3].isWeekend).toBe(true);
    expect(computeTimelineRange([], "2026-12-30").endDate).toBe("2027-01-05");
    expect(computeTimelineRange([task("A")], "2027-01-01").todayIndex).toBe(-1);
  });

  it("offers a valid example with current work, blockers and an upcoming team milestone", () => {
    const today = "2026-12-31";
    const demo = createDemoBoard(today);
    expect(validateBoardData(demo)).toBe(null);
    const active = demo.tasks.filter((item) => item.start <= today && item.end >= today);
    const states = active.map((item) => item.status);
    expect(states).toContain("in_progress");
    expect(states).toContain("blocked");
    expect(demo.tasks.some((item) => item.start > today && item.milestone && item.owner === "全员")).toBe(true);
  });

  it("formats both Markdown and plain-text broadcasts, giving blockers priority", () => {
    const data = board(
      task("T1", { task: "试映", owner: "全员", status: "done", milestone: true }),
      task("T2", { task: "备份", owner: "木舟", status: "blocked", end: "2026-12-27" }),
    );
    const markdown = formatProgressBroadcast(data);
    expect(markdown).toContain("已完成 1/2");
    expect(markdown).toContain("## 阻塞（1）\n- [T2] 备份（12/26–12/27 | 木舟）");
    expect(markdown).toContain("里程碑");
    const text = formatProgressBroadcast(data, "text");
    expect(text).toContain("保留原片画幅");
    expect(text).toContain("阻塞（1）\n• T2 备份");
    expect(text).toContain("全员） 里程碑");
    expect(text.indexOf("T2")).toBeLessThan(text.indexOf("T1"));
    expect(text).not.toContain("##");
    expect(text).not.toContain("[T2]");
    expect(text).not.toContain("待办");
  });
});
