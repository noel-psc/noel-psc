import { describe, expect, it } from "vitest";
import { formatDrawResultText, parseCandidateList, runLocalDraw } from "./engine";

describe("draw engine", () => {
  it("parses mixed delimiters and deduplicates case-insensitively", () => {
    const parsed = parseCandidateList("Alice, bob，CAROL\n  alice \t Dave；Bob");
    expect(parsed).toEqual(["Alice", "bob", "CAROL", "Dave"]);
  });

  it("picks exact unique count and balances groups cleanly", () => {
    const pool = ["A", "B", "C", "D", "E"];
    const picked = runLocalDraw({ pool, mode: "pick", count: 3, groupBy: "group_count" });
    expect(picked.winners).toHaveLength(3);
    expect(new Set(picked.winners).size).toBe(3);

    const grouped = runLocalDraw({ pool, mode: "group", count: 2, groupBy: "group_count" });
    expect(grouped.groups).toHaveLength(2);
    expect(grouped.groups?.flat().sort()).toEqual(pool);
    expect(Math.abs((grouped.groups?.[0]?.length ?? 0) - (grouped.groups?.[1]?.length ?? 0))).toBeLessThanOrEqual(1);

    const ordered = runLocalDraw({ pool, mode: "order", count: 1, groupBy: "group_count" });
    expect(ordered.order?.slice().sort()).toEqual(pool);
  });

  it("formats plain text and markdown results", () => {
    const md = formatDrawResultText("值日抽签", { mode: "pick", winners: ["Noel", "Mina"] }, true);
    expect(md).toContain("**值日抽签**");
    expect(md).toContain("1. Noel");
  });
});
