export type GanttTaskStatus = "pending" | "in_progress" | "done" | "blocked";

export interface GanttTask {
  id: string;
  task: string;
  owner: string;
  start: string;
  end: string;
  status: GanttTaskStatus;
  milestone: boolean;
  dependsOn: string[];
  deliverable: string;
}

export interface GanttBoardData {
  title: string;
  note: string;
  tasks: GanttTask[];
}

export interface TimelineDay {
  dateKey: string;
  monthLabel: string;
  dayNum: number;
  weekdayLabel: string;
  isWeekend: boolean;
  isToday: boolean;
  isMonthStart: boolean;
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
export const MAX_TASK_ID_LEN = 24;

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
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];
const MS_PER_DAY = 86_400_000;

export function getNextStatus(status: GanttTaskStatus): GanttTaskStatus {
  switch (status) {
    case "pending":
      return "in_progress";
    case "in_progress":
      return "done";
    case "done":
      return "pending";
    case "blocked":
      return "in_progress";
  }
}

export function isValidDateKey(value: string): boolean {
  const match = DATE_KEY_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function dateKeyToUtcMs(dateKey: string): number {
  const match = DATE_KEY_RE.exec(dateKey);
  if (!match) return NaN;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function utcMsToDateKey(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function diffDays(start: string, end: string): number {
  return Math.round((dateKeyToUtcMs(end) - dateKeyToUtcMs(start)) / MS_PER_DAY);
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  return utcMsToDateKey(dateKeyToUtcMs(dateKey) + deltaDays * MS_PER_DAY);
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

export function validateBoardData(board: GanttBoardData): string | null {
  const title = board.title.trim();
  if (!title) return "看板标题不能为空";
  if (title.length > MAX_TITLE_LEN) {
    return `看板标题不能超过 ${MAX_TITLE_LEN} 字`;
  }
  if (board.note.length > MAX_NOTE_LEN) {
    return `看板备注不能超过 ${MAX_NOTE_LEN} 字`;
  }
  if (board.tasks.length > MAX_GANTT_TASKS) {
    return `单个看板最多支持 ${MAX_GANTT_TASKS} 条任务`;
  }

  const seenIds = new Set<string>();
  let minStart: string | null = null;
  let maxEnd: string | null = null;

  for (let i = 0; i < board.tasks.length; i += 1) {
    const item = board.tasks[i];
    const label = item.id.trim() || `第 ${i + 1} 条任务`;
    const id = item.id.trim();

    if (!id) return `第 ${i + 1} 条任务缺少 id`;
    if (id.length > MAX_TASK_ID_LEN) {
      return `任务 id「${id}」超过 ${MAX_TASK_ID_LEN} 个字符`;
    }
    if (seenIds.has(id)) return `存在重复的任务 id：${id}`;
    seenIds.add(id);

    const taskName = item.task.trim();
    if (!taskName) return `${label} 标题不能为空`;
    if (taskName.length > MAX_TITLE_LEN) {
      return `${label} 标题不能超过 ${MAX_TITLE_LEN} 字`;
    }
    if (item.owner.length > MAX_OWNER_LEN) {
      return `${label} 负责人不能超过 ${MAX_OWNER_LEN} 字`;
    }
    if (item.deliverable.length > MAX_DELIVERABLE_LEN) {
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

  const adj = new Map<string, string[]>();
  for (const item of board.tasks) {
    const id = item.id.trim();
    const deps: string[] = [];
    for (const depRaw of item.dependsOn) {
      const dep = depRaw.trim();
      if (!dep) continue;
      if (dep === id) return `任务 ${id} 不能依赖自身`;
      if (!seenIds.has(dep)) return `任务 ${id} 引用了不存在的前置依赖：${dep}`;
      if (!deps.includes(dep)) deps.push(dep);
    }
    adj.set(id, deps);
  }

  // Kahn's algorithm to detect dependency cycles.
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const id of seenIds) {
    inDegree.set(id, 0);
    dependents.set(id, []);
  }
  for (const [id, deps] of adj.entries()) {
    inDegree.set(id, deps.length);
    for (const dep of deps) {
      dependents.get(dep)?.push(id);
    }
  }
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visited += 1;
    for (const next of dependents.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  if (visited !== seenIds.size) {
    return "任务依赖存在循环，请检查 dependsOn 配置";
  }

  return null;
}

export type ParseBoardResult =
  | { ok: true; data: GanttBoardData }
  | { ok: false; error: string };

export function parseBoardJson(raw: string): ParseBoardResult {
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
      dependsOn = [...new Set(row.dependsOn.map((d) => d.trim()).filter(Boolean))];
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

  const data: GanttBoardData = {
    title: obj.title.trim(),
    note: typeof obj.note === "string" ? obj.note.trim() : "",
    tasks,
  };

  const validationError = validateBoardData(data);
  if (validationError) {
    return { ok: false, error: validationError };
  }
  return { ok: true, data };
}

export type MergeBoardResult =
  | { ok: true; data: GanttBoardData; added: number; updated: number }
  | { ok: false; error: string };

export function mergeBoardTasks(
  current: GanttBoardData,
  incoming: GanttBoardData,
): MergeBoardResult {
  const nextTasks = current.tasks.map((t) => ({ ...t, dependsOn: [...t.dependsOn] }));
  const indexById = new Map<string, number>();
  nextTasks.forEach((t, idx) => indexById.set(t.id, idx));

  let added = 0;
  let updated = 0;
  for (const item of incoming.tasks) {
    const existingIdx = indexById.get(item.id);
    if (existingIdx !== undefined) {
      nextTasks[existingIdx] = { ...item, dependsOn: [...item.dependsOn] };
      updated += 1;
    } else {
      indexById.set(item.id, nextTasks.length);
      nextTasks.push({ ...item, dependsOn: [...item.dependsOn] });
      added += 1;
    }
  }

  const merged: GanttBoardData = {
    title: incoming.title.trim() || current.title,
    note: incoming.note || current.note,
    tasks: nextTasks,
  };

  const validationError = validateBoardData(merged);
  if (validationError) {
    return { ok: false, error: validationError };
  }

  return { ok: true, data: merged, added, updated };
}

export function extractOwnerNames(ownerText: string): string[] {
  const cleaned = ownerText.trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/[、,，/;；]+/)
    .map((part) => part.replace(/\([^)]*\)|（[^）]*）/g, "").trim())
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

export function matchesOwnerFilter(
  task: GanttTask,
  selectedOwner: string,
  includeAllTeam: boolean,
): boolean {
  if (!selectedOwner) return true;
  const names = extractOwnerNames(task.owner);
  if (names.includes(selectedOwner)) return true;
  if (selectedOwner !== "全员" && includeAllTeam && names.includes("全员")) {
    return true;
  }
  return false;
}

export function computeTimelineRange(
  tasks: GanttTask[],
  todayKey: string = getTodayDateKey(),
): TimelineRange {
  let startDate = todayKey;
  let endDate = shiftDateKey(todayKey, 6);

  if (tasks.length > 0) {
    startDate = tasks[0].start;
    endDate = tasks[0].end;
    for (let i = 1; i < tasks.length; i += 1) {
      if (tasks[i].start < startDate) startDate = tasks[i].start;
      if (tasks[i].end > endDate) endDate = tasks[i].end;
    }
  }

  const totalDays = diffDays(startDate, endDate) + 1;
  const days: TimelineDay[] = [];
  let todayIndex = -1;

  for (let i = 0; i < totalDays; i += 1) {
    const dateKey = shiftDateKey(startDate, i);
    const dt = new Date(dateKeyToUtcMs(dateKey));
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
      isMonthStart: i === 0 || dayNum === 1,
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
      if (n > maxNum) maxNum = n;
    }
  }
  const existing = new Set(tasks.map((t) => t.id.trim()));
  let candidateNum = maxNum + 1;
  while (existing.has(`T${candidateNum}`)) {
    candidateNum += 1;
  }
  return `T${candidateNum}`;
}

export function formatProgressBroadcast(
  board: GanttBoardData,
  groupBy: "status" | "owner",
): string {
  const total = board.tasks.length;
  const doneCount = board.tasks.filter((t) => t.status === "done").length;
  const lines: string[] = [
    `【${board.title}】进度同步（已完成 ${doneCount}/${total}）`,
  ];
  if (board.note) {
    lines.push(`备注：${board.note}`);
  }
  lines.push("");

  if (groupBy === "status") {
    const displayOrder: GanttTaskStatus[] = [
      "blocked",
      "in_progress",
      "pending",
      "done",
    ];
    for (const status of displayOrder) {
      const group = board.tasks.filter((t) => t.status === status);
      if (group.length === 0) continue;
      lines.push(`## ${STATUS_LABEL[status]}（${group.length}）`);
      for (const t of group) {
        const mark = t.milestone ? " ✦里程碑" : "";
        const ownerPart = t.owner ? ` | ${t.owner}` : "";
        lines.push(
          `- [${t.id}] ${t.task}（${formatShortDate(t.start)}–${formatShortDate(t.end)}${ownerPart}）${mark}`,
        );
      }
      lines.push("");
    }
  } else {
    const owners = collectBoardOwners(board.tasks);
    const hasUnassigned = board.tasks.some((t) => extractOwnerNames(t.owner).length === 0);
    for (const owner of owners) {
      const group = board.tasks.filter((t) => extractOwnerNames(t.owner).includes(owner));
      if (group.length === 0) continue;
      lines.push(`## ${owner}（${group.length}）`);
      for (const t of group) {
        const mark = t.milestone ? " ✦里程碑" : "";
        lines.push(
          `- [${t.id}][${STATUS_LABEL[t.status]}] ${t.task}（${formatShortDate(t.start)}–${formatShortDate(t.end)}）${mark}`,
        );
      }
      lines.push("");
    }
    if (hasUnassigned) {
      const group = board.tasks.filter((t) => extractOwnerNames(t.owner).length === 0);
      lines.push(`## 未分配（${group.length}）`);
      for (const t of group) {
        lines.push(
          `- [${t.id}][${STATUS_LABEL[t.status]}] ${t.task}（${formatShortDate(t.start)}–${formatShortDate(t.end)}）`,
        );
      }
      lines.push("");
    }
  }

  return lines.join("\n").trim();
}

export function createDemoBoard(anchorDateKey: string = getTodayDateKey()): GanttBoardData {
  const day = (offset: number) => shiftDateKey(anchorDateKey, offset);
  return {
    title: "春季产品迭代排期（示例）",
    note: "当前为浏览器本地示例数据；点击「导入 JSON」可覆盖或合并自己的排期。",
    tasks: [
      {
        id: "T1",
        task: "需求边界确认与分工同步",
        owner: "成员A",
        start: day(-2),
        end: day(-1),
        status: "done",
        milestone: false,
        dependsOn: [],
        deliverable: "范围清单与排期基线",
      },
      {
        id: "T2",
        task: "调研提纲与问卷初稿评审",
        owner: "成员B、成员C",
        start: day(-1),
        end: day(1),
        status: "in_progress",
        milestone: true,
        dependsOn: ["T1"],
        deliverable: "精简版调研问卷定稿",
      },
      {
        id: "T3",
        task: "核心模块接口联调与部署准备",
        owner: "成员A（主改）、成员D（运维）",
        start: day(0),
        end: day(2),
        status: "in_progress",
        milestone: false,
        dependsOn: ["T1"],
        deliverable: "测试环境可访问版本",
      },
      {
        id: "T4",
        task: "外部物料授权与版权素材核对",
        owner: "成员C",
        start: day(1),
        end: day(2),
        status: "blocked",
        milestone: false,
        dependsOn: ["T1"],
        deliverable: "授权确认记录（待回复）",
      },
      {
        id: "T5",
        task: "样本回收与基础数据清洗",
        owner: "全员",
        start: day(2),
        end: day(4),
        status: "pending",
        milestone: false,
        dependsOn: ["T2"],
        deliverable: "原始回收数据与清洗表",
      },
      {
        id: "T6",
        task: "演示文稿合稿与数据图表嵌入",
        owner: "成员B、成员A",
        start: day(4),
        end: day(6),
        status: "pending",
        milestone: false,
        dependsOn: ["T3", "T5"],
        deliverable: "演示文稿与讲稿初版",
      },
      {
        id: "T7",
        task: "模拟演练、计时彩排与终版封板",
        owner: "全员",
        start: day(7),
        end: day(7),
        status: "pending",
        milestone: true,
        dependsOn: ["T4", "T6"],
        deliverable: "最终演练版材料包",
      },
    ],
  };
}
