import type { components } from "../../lib/api-schema.d.ts";

export type GanttTask = components["schemas"]["GanttTask"];
export type GanttBoardData = components["schemas"]["GanttBoardData"];
export type GanttTaskStatus = GanttTask["status"];

export interface TimelineDay {
  dateKey: string;
  monthLabel: string;
  dayNum: number;
  weekdayLabel: string;
  isWeekend: boolean;
  isToday: boolean;
}

export interface TimelineRange {
  days: TimelineDay[];
  startDate: string;
  endDate: string;
  todayIndex: number;
}

export const MAX_GANTT_TASKS = 100;
export const MAX_SPAN_DAYS = 180;
export const MAX_TITLE_LEN = 80;
export const MAX_NOTE_LEN = 500;
export const MAX_OWNER_LEN = 60;
export const MAX_DELIVERABLE_LEN = 300;
export const MAX_TASK_ID_LEN = 64;

export const STATUS_ORDER: readonly GanttTaskStatus[] = [
  "pending",
  "in_progress",
  "done",
  "blocked",
];

export const STATUS_LABEL: Record<GanttTaskStatus, string> = {
  pending: "待办",
  in_progress: "进行中",
  done: "已完成",
  blocked: "阻塞",
};

const VALID_STATUSES = new Set<string>(STATUS_ORDER);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];
const MS_PER_DAY = 86_400_000;

export function isValidDateKey(value: string): boolean {
  if (!DATE_KEY_RE.test(value) || value.startsWith("0000")) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && utcMsToDateKey(ms) === value;
}

function utcMsToDateKey(ms: number): string {
  const dt = new Date(ms);
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function diffDays(start: string, end: string): number {
  return (Date.parse(end) - Date.parse(start)) / MS_PER_DAY;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  return utcMsToDateKey(Date.parse(dateKey) + deltaDays * MS_PER_DAY);
}

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatShortDate(dateKey: string): string {
  if (!isValidDateKey(dateKey)) return dateKey;
  return `${dateKey.slice(5, 7)}/${dateKey.slice(8, 10)}`;
}

// OpenAPI 的 maxLength 按 Unicode 码点计数，字符串的 length 按 UTF-16 码元计数。
function tooLong(value: string, limit: number): boolean {
  if (value.length <= limit) return false;
  let count = 0;
  for (const _char of value) {
    if (++count > limit) return true;
  }
  return false;
}

function validateBoardHeader(board: GanttBoardData): string | null {
  if (!board.title.trim()) return "看板标题不能为空";
  if (tooLong(board.title, MAX_TITLE_LEN)) return `看板标题不能超过 ${MAX_TITLE_LEN} 字`;
  if (tooLong(board.note, MAX_NOTE_LEN)) return `看板备注不能超过 ${MAX_NOTE_LEN} 字`;
  return null;
}

export function validateBoardData(board: GanttBoardData): string | null {
  const headerError = validateBoardHeader(board);
  if (headerError) return headerError;
  if (board.tasks.length > MAX_GANTT_TASKS) {
    return `单个看板最多支持 ${MAX_GANTT_TASKS} 条任务`;
  }

  const dependents = new Map<string, string[]>();
  let minStart: string | null = null;
  let maxEnd: string | null = null;

  for (let i = 0; i < board.tasks.length; i += 1) {
    const item = board.tasks[i];
    const id = item.id.trim();
    if (!id) return `第 ${i + 1} 条任务缺少 ID`;
    if (tooLong(item.id, MAX_TASK_ID_LEN)) {
      return `第 ${i + 1} 条任务的 ID 超过 ${MAX_TASK_ID_LEN} 个字符`;
    }
    if (dependents.has(id)) return `存在重复的任务 ID：${id}`;
    dependents.set(id, []);

    const label = `任务 ${id}`;
    if (!item.task.trim()) return `${label} 标题不能为空`;
    if (tooLong(item.task, MAX_TITLE_LEN)) {
      return `${label} 标题不能超过 ${MAX_TITLE_LEN} 字`;
    }
    if (tooLong(item.owner, MAX_OWNER_LEN)) {
      return `${label} 负责人不能超过 ${MAX_OWNER_LEN} 字`;
    }
    if (tooLong(item.deliverable, MAX_DELIVERABLE_LEN)) {
      return `${label} 交付物/备注不能超过 ${MAX_DELIVERABLE_LEN} 字`;
    }
    if (!VALID_STATUSES.has(item.status)) {
      return `${label} 状态无效：${String(item.status)}`;
    }
    if (!isValidDateKey(item.start)) {
      return `${label} 开始日期无效：${item.start}`;
    }
    if (!isValidDateKey(item.end)) {
      return `${label} 结束日期无效：${item.end}`;
    }
    if (item.start > item.end) {
      return `${label} 开始日期（${item.start}）不能晚于结束日期（${item.end}）`;
    }

    if (minStart === null || item.start < minStart) minStart = item.start;
    if (maxEnd === null || item.end > maxEnd) maxEnd = item.end;
  }

  if (minStart !== null && maxEnd !== null) {
    const spanDays = diffDays(minStart, maxEnd) + 1;
    if (spanDays > MAX_SPAN_DAYS) {
      return `整体时间跨度为 ${spanDays} 天，超过上限 ${MAX_SPAN_DAYS} 天`;
    }
  }

  const remaining = new Map<string, number>();
  const queue: string[] = [];
  for (const item of board.tasks) {
    const id = item.id.trim();
    const deps = new Set<string>();
    for (const depRaw of item.dependsOn) {
      const dep = depRaw.trim();
      if (!dep) return `任务 ${id} 的前置依赖 ID 不能为空`;
      if (tooLong(depRaw, MAX_TASK_ID_LEN)) {
        return `任务 ${id} 的前置依赖 ID 超过 ${MAX_TASK_ID_LEN} 个字符`;
      }
      if (dep === id) return `任务 ${id} 不能依赖自身`;
      if (deps.has(dep)) return `任务 ${id} 重复引用了前置依赖：${dep}`;
      const children = dependents.get(dep);
      if (!children) return `任务 ${id} 引用了不存在的前置依赖：${dep}`;
      children.push(id);
      deps.add(dep);
    }
    remaining.set(id, deps.size);
    if (!deps.size) queue.push(id);
  }

  // 每个前置任务只出队一次。若仍有任务无法入队，依赖链中存在环。
  for (const current of queue) {
    for (const next of dependents.get(current)!) {
      const count = remaining.get(next)! - 1;
      remaining.set(next, count);
      if (count === 0) queue.push(next);
    }
  }
  if (queue.length !== board.tasks.length) {
    return "任务依赖存在循环，请检查前置依赖";
  }

  return null;
}

export type ParseBoardResult =
  | { ok: true; data: GanttBoardData }
  | { ok: false; error: string };

export function parseBoardJson(raw: string): ParseBoardResult {
  const parsed = prepareBoardImport(raw);
  return parsed.ok ? { ok: true, data: parsed.data } : parsed;
}

export function prepareBoardImport(
  raw: string,
  mergeInto?: GanttBoardData,
): { ok: true; data: GanttBoardData; incoming: GanttTask[] } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "JSON 格式错误，无法解析" };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: "JSON 顶层必须是对象，包含 title 与 tasks" };
  }

  const obj = parsed as Record<string, unknown>;
  if (typeof obj.title !== "string") {
    return { ok: false, error: "缺少字符串类型的 title 字段" };
  }
  if (obj.note !== undefined && typeof obj.note !== "string") {
    return { ok: false, error: "note 字段必须是字符串" };
  }
  if (!Array.isArray(obj.tasks)) {
    return { ok: false, error: "缺少数组类型的 tasks 字段" };
  }
  if (obj.tasks.length > MAX_GANTT_TASKS) {
    return { ok: false, error: `单个看板最多支持 ${MAX_GANTT_TASKS} 条任务` };
  }

  const tasks: GanttTask[] = [];
  for (let i = 0; i < obj.tasks.length; i += 1) {
    const entry = obj.tasks[i];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { ok: false, error: `tasks[${i}] 必须是对象` };
    }
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== "string") {
      return { ok: false, error: `tasks[${i}] 缺少字符串类型的 id` };
    }
    if (typeof row.task !== "string") {
      return { ok: false, error: `任务 ${row.id || i + 1} 缺少字符串类型的 task` };
    }
    if (typeof row.start !== "string" || typeof row.end !== "string") {
      return { ok: false, error: `任务 ${row.id || i + 1} 缺少字符串类型的 start/end` };
    }
    if (row.owner !== undefined && typeof row.owner !== "string") {
      return { ok: false, error: `任务 ${row.id || i + 1} 的 owner 必须是字符串` };
    }
    if (row.deliverable !== undefined && typeof row.deliverable !== "string") {
      return { ok: false, error: `任务 ${row.id || i + 1} 的 deliverable 必须是字符串` };
    }
    if (row.milestone !== undefined && typeof row.milestone !== "boolean") {
      return { ok: false, error: `任务 ${row.id || i + 1} 的 milestone 必须是布尔值` };
    }

    const statusRaw = row.status === undefined ? "pending" : row.status;
    if (typeof statusRaw !== "string" || !VALID_STATUSES.has(statusRaw)) {
      return { ok: false, error: `任务 ${row.id || i + 1} 的 status 无效` };
    }

    let dependsOn: string[] = [];
    if (row.dependsOn !== undefined) {
      if (!Array.isArray(row.dependsOn) || row.dependsOn.some((d) => typeof d !== "string")) {
        return { ok: false, error: `任务 ${row.id || i + 1} 的 dependsOn 必须是字符串数组` };
      }
      dependsOn = [...new Set(row.dependsOn.map((d) => d.trim()))];
    }

    tasks.push({
      id: row.id.trim(),
      task: row.task.trim(),
      owner: typeof row.owner === "string" ? row.owner.trim() : "",
      start: row.start.trim(),
      end: row.end.trim(),
      status: statusRaw as GanttTaskStatus,
      milestone: Boolean(row.milestone),
      dependsOn,
      deliverable: typeof row.deliverable === "string" ? row.deliverable.trim() : "",
    });
  }

  let data: GanttBoardData = {
    title: obj.title.trim(),
    note: typeof obj.note === "string" ? obj.note.trim() : "",
    tasks,
  };

  if (mergeInto) {
    const headerError = validateBoardHeader(data);
    if (headerError) return { ok: false, error: headerError };
    const incoming = new Map<string, GanttTask>();
    for (const task of tasks) {
      if (incoming.has(task.id)) return { ok: false, error: `存在重复的任务 ID：${task.id}` };
      incoming.set(task.id, task);
    }
    const merged = mergeInto.tasks.map((original) => {
      const replacement = incoming.get(original.id);
      if (!replacement) return original;
      incoming.delete(original.id);
      return replacement;
    });
    merged.push(...incoming.values());
    data = { ...mergeInto, tasks: merged };
  }

  // 合并时允许引用原看板中的任务，依赖与跨度必须按最终排期校验。
  const error = validateBoardData(data);
  return error ? { ok: false, error } : { ok: true, data, incoming: tasks };
}

export function removeBoardTask(board: GanttBoardData, id: string): GanttBoardData {
  const tasks: GanttTask[] = [];
  for (const task of board.tasks) {
    if (task.id === id) continue;
    tasks.push(task.dependsOn.includes(id)
      ? { ...task, dependsOn: task.dependsOn.filter((dep) => dep !== id) }
      : task);
  }
  return { ...board, tasks };
}

export function extractOwnerNames(ownerText: string): string[] {
  const cleaned = ownerText.trim();
  if (!cleaned) return [];
  const parts = cleaned
    .replace(/\([^)]*\)|（[^）]*）/g, "")
    .split(/[、,，/;；+＋&＆|\n\r]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return [...new Set(parts)];
}

export function collectBoardOwners(tasks: GanttTask[]): string[] {
  const set = new Set<string>();
  let hasAllTeam = false;
  for (const task of tasks) {
    for (const name of extractOwnerNames(task.owner)) {
      if (name === "全员") {
        hasAllTeam = true;
      } else {
        set.add(name);
      }
    }
  }
  const result = [...set];
  if (hasAllTeam) result.push("全员");
  return result;
}

export function matchesOwnerFilter(task: GanttTask, selectedOwner: string): boolean {
  if (!selectedOwner) return true;
  const names = extractOwnerNames(task.owner);
  return names.includes(selectedOwner) || names.includes("全员");
}

export function computeTimelineRange(
  tasks: GanttTask[],
  todayKey: string = getTodayDateKey(),
): TimelineRange {
  let startDate = todayKey;
  let endDate: string;

  if (tasks.length > 0) {
    startDate = tasks[0].start;
    endDate = tasks[0].end;
    for (let i = 1; i < tasks.length; i += 1) {
      if (tasks[i].start < startDate) startDate = tasks[i].start;
      if (tasks[i].end > endDate) endDate = tasks[i].end;
    }
  } else {
    endDate = shiftDateKey(todayKey, 6);
  }

  const startMs = Date.parse(startDate);
  const totalDays = (Date.parse(endDate) - startMs) / MS_PER_DAY + 1;
  const days: TimelineDay[] = [];
  let todayIndex = -1;

  for (let i = 0; i < totalDays; i += 1) {
    const dt = new Date(startMs + i * MS_PER_DAY);
    const dateKey = dt.toISOString().slice(0, 10);
    const dayOfWeek = dt.getUTCDay();
    const month = dt.getUTCMonth() + 1;
    const dayNum = dt.getUTCDate();
    const isToday = dateKey === todayKey;
    if (isToday) todayIndex = i;

    days.push({
      dateKey,
      monthLabel: `${month}月`,
      dayNum,
      weekdayLabel: WEEKDAY_LABELS[dayOfWeek],
      isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
      isToday,
    });
  }

  return { days, startDate, endDate, todayIndex };
}

export function nextTaskId(tasks: GanttTask[]): string {
  let maxNum = 0;
  for (const task of tasks) {
    const match = /^T(\d+)$/i.exec(task.id.trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isSafeInteger(n) && n > maxNum) maxNum = n;
    }
  }
  if (maxNum < Number.MAX_SAFE_INTEGER) return `T${maxNum + 1}`;

  const existing = new Set(tasks.map((task) => task.id.trim()));
  let free = 1;
  while (existing.has(`T${free}`)) free += 1;
  return `T${free}`;
}

export function formatProgressBroadcast(
  board: GanttBoardData,
  format: "text" | "markdown" = "markdown",
): string {
  const markdown = format === "markdown";
  const groups: Record<GanttTaskStatus, GanttTask[]> = {
    blocked: [], in_progress: [], pending: [], done: [],
  };
  for (const task of board.tasks) groups[task.status].push(task);
  const lines = [
    `【${board.title}】进度同步（已完成 ${groups.done.length}/${board.tasks.length}）`,
  ];
  if (board.note) lines.push(`备注：${board.note}`);

  for (const status of ["blocked", "in_progress", "pending", "done"] as const) {
    const group = groups[status];
    if (!group.length) continue;
    lines.push("", `${markdown ? "## " : ""}${STATUS_LABEL[status]}（${group.length}）`);
    for (const t of group) {
      const dates = t.start === t.end
        ? formatShortDate(t.start)
        : `${formatShortDate(t.start)}–${formatShortDate(t.end)}`;
      const owner = t.owner ? ` | ${t.owner}` : "";
      const mark = t.milestone ? " 里程碑" : "";
      const prefix = markdown ? `- [${t.id}]` : `• ${t.id}`;
      lines.push(`${prefix} ${t.task}（${dates}${owner}）${mark}`);
    }
  }
  return lines.join("\n");
}

export function createDemoBoard(anchorDateKey: string = getTodayDateKey()): GanttBoardData {
  const day = (offset: number) => shiftDateKey(anchorDateKey, offset);
  return {
    title: "校园影展筹备",
    note: "小剧场连映三部学生短片，映后留半小时交流。",
    tasks: [
      {
        id: "T1",
        task: "敲定片单和场次",
        owner: "小禾",
        start: day(-3),
        end: day(-2),
        status: "done",
        milestone: false,
        dependsOn: [],
        deliverable: "放映顺序、片长及主创名单",
      },
      {
        id: "T2",
        task: "设计海报与节目单",
        owner: "阿蓝（海报）、小禾（文案）",
        start: day(-1),
        end: day(1),
        status: "in_progress",
        milestone: false,
        dependsOn: ["T1"],
        deliverable: "竖版海报和双面节目单印刷稿",
      },
      {
        id: "T3",
        task: "确认短片放映授权",
        owner: "木舟",
        start: day(-1),
        end: day(0),
        status: "blocked",
        milestone: false,
        dependsOn: ["T1"],
        deliverable: "还差一部短片的授权回执，今天向导演确认。",
      },
      {
        id: "T4",
        task: "发布预告并开放预约",
        owner: "阿蓝",
        start: day(1),
        end: day(2),
        status: "pending",
        milestone: false,
        dependsOn: ["T2", "T3"],
        deliverable: "附预约入口的预告和入场须知",
      },
      {
        id: "T5",
        task: "试放母带与校对字幕",
        owner: "木舟、小禾",
        start: day(2),
        end: day(3),
        status: "pending",
        milestone: false,
        dependsOn: ["T3"],
        deliverable: "逐片核对字幕、声音和画面比例",
      },
      {
        id: "T6",
        task: "小剧场首映",
        owner: "全员",
        start: day(4),
        end: day(4),
        status: "pending",
        milestone: true,
        dependsOn: ["T4", "T5"],
        deliverable: "18:30 检票，19:00 开场，映后主持主创交流。",
      },
    ],
  };
}
