export type LocalDrawMode = "pick" | "group" | "order";
export type LocalGroupBy = "group_count" | "group_size";

export interface LocalDrawResult {
  mode: LocalDrawMode;
  winners?: string[];
  groups?: string[][];
  order?: string[];
  timestamp: string;
}

/**
 * Splits raw pasted text by newlines, commas, Chinese commas, semicolons, or tabs,
 * normalizes whitespace, and removes case-insensitive duplicates while preserving order.
 */
export function parseCandidateList(raw: string): string[] {
  const tokens = raw.split(/[\r\n,，;；\t]+/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokens) {
    const cleaned = token.trim().replace(/\s+/g, " ");
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

/**
 * Cryptographically unbiased random integer in [0, maxExclusive).
 */
function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const maxUint32 = 0xffffffff;
  const limit = maxUint32 - ((maxUint32 + 1) % maxExclusive);
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    const val = buf[0] ?? 0;
    if (val <= limit) {
      return val % maxExclusive;
    }
  }
}

export function shuffleStrings(items: string[]): string[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

export function runLocalDraw(options: {
  pool: string[];
  mode: LocalDrawMode;
  count: number;
  groupBy: LocalGroupBy;
}): LocalDrawResult {
  const { pool, mode, count, groupBy } = options;
  if (pool.length === 0) {
    throw new Error("当前候选池为空，请先输入名单或重置抽取池");
  }

  const shuffled = shuffleStrings(pool);
  const timestamp = new Date().toLocaleTimeString("zh-CN", { hour12: false });

  if (mode === "pick") {
    const target = Math.max(1, Math.min(count, shuffled.length));
    return {
      mode,
      winners: shuffled.slice(0, target),
      timestamp,
    };
  }

  if (mode === "group") {
    const rawCount = Math.max(1, count);
    const numGroups = Math.min(
      shuffled.length,
      groupBy === "group_size" ? Math.ceil(shuffled.length / rawCount) : rawCount,
    );
    const groups: string[][] = Array.from({ length: numGroups }, () => []);
    shuffled.forEach((name, idx) => {
      groups[idx % numGroups]!.push(name);
    });
    return {
      mode,
      groups,
      timestamp,
    };
  }

  return {
    mode: "order",
    order: shuffled,
    timestamp,
  };
}

export function formatDrawResultText(
  title: string,
  res: {
    mode: LocalDrawMode;
    winners?: string[];
    groups?: string[][];
    order?: string[];
  },
  markdown: boolean,
): string {
  const header = markdown ? `**${title}**` : title;
  if (res.mode === "pick" && res.winners) {
    if (markdown) {
      return `${header}\n${res.winners.map((w, i) => `${i + 1}. ${w}`).join("\n")}`;
    }
    return `${header}：${res.winners.join("、")}`;
  }
  if (res.mode === "group" && res.groups) {
    const lines = res.groups.map((members, idx) =>
      markdown
        ? `- 第 ${idx + 1} 组：${members.join("、")}`
        : `第 ${idx + 1} 组：${members.join("、")}`,
    );
    return `${header}\n${lines.join("\n")}`;
  }
  if (res.order) {
    const lines = res.order.map((name, idx) => `${idx + 1}. ${name}`);
    return `${header}\n${lines.join("\n")}`;
  }
  return header;
}
