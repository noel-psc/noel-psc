import { describe, expect, it } from "vitest";
import { applyLocalChange, decodeLocalBoard } from "./localBoards";

const schedule = {
  title: "试映排期",
  tasks: [
    { id: "T1", task: "剪辑", start: "2026-12-01", end: "2026-12-02", status: "done" },
    { id: "T2", task: "放映", start: "2026-12-03", end: "2026-12-03", dependsOn: ["T1"] },
  ],
};
const legacy = JSON.stringify(schedule);
const empty = { title: "下一场试映", note: "", tasks: [] };

describe("local Gantt records", () => {
  it("keeps the original schedule when archiving a legacy draft and persists the freeze across reads", () => {
    const original = decodeLocalBoard("v1", legacy);
    const archived = decodeLocalBoard("v1", applyLocalChange(original, { revision: 1, archived: true })!);
    expect(archived.data).toEqual(original.data);
    expect(archived.data?.tasks[0].status).toBe("done");
    expect(archived.data?.tasks[1].dependsOn).toEqual(["T1"]);
    expect(archived.data && archived.archived).toBe(true);
    expect(() => applyLocalChange(archived, { revision: 2, data: empty })).toThrowError(/已归档/);
    expect(applyLocalChange(archived, { revision: 2, remove: true })).toBe(null);
  });

  it("keeps an emptied draft and refuses stale saves, archives and deletes after it changed", () => {
    const previous = decodeLocalBoard("v1", legacy);
    const current = decodeLocalBoard("v1", applyLocalChange(previous, { revision: 1, data: empty })!);
    expect(current.data).toEqual(empty);
    expect(() => applyLocalChange(current, { revision: 1, data: previous.data! })).toThrowError(/更新/);
    expect(() => applyLocalChange(current, { revision: 1, archived: true })).toThrowError(/更新/);
    expect(() => applyLocalChange(current, { revision: 1, remove: true })).toThrowError(/更新/);
    expect(() => applyLocalChange(current, { revision: null, remove: true })).toThrowError(/更新/);
  });

  it("preserves corrupt text and never treats missing or partial metadata as an active legacy board", () => {
    for (const [id, raw] of [
      ["v1", ""],
      ["v1", "  {broken\n"],
      ["v1", JSON.stringify({ ...empty, archived: true })],
      ["v1", JSON.stringify({ ...empty, archived: "false", revision: 2, updatedAt: 1 })],
      ["v1", JSON.stringify({ ...schedule, tasks: schedule.tasks.slice(1) })],
      ["another", legacy],
    ]) {
      const damaged = decodeLocalBoard(id, raw);
      expect(damaged.data).toBe(null);
      expect(damaged.raw).toBe(raw);
      expect(() => applyLocalChange(damaged, { revision: 1, data: empty })).toThrowError(/更新/);
      expect(applyLocalChange(damaged, { revision: null, remove: true })).toBe(null);
    }
  });
});
