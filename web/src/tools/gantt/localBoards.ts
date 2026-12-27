import type { UpdateGanttBoardRequest } from "../../lib/api";
import { parseBoardValue, validateBoardData, type GanttBoardData } from "./engine";

const PREFIX = "noel_psc:gantt:local:";
const ID = /^[A-Za-z0-9_-]+$/;
const CONFLICT = "这份本机草稿已在其他标签页更新。请保留你的修改，关闭后重新编辑。";
const UNSUPPORTED_WRITE = "当前浏览器无法安全写入本机草稿，请在新版浏览器中通过 HTTPS 打开本站。";
export const LOCAL_READ_ERROR = "无法读取本机草稿，请检查浏览器是否允许本站存储数据。";

export interface LocalEntry {
  id: string;
  title: string;
  total: number;
  completed: number;
  archived: boolean;
  damaged: boolean;
  updatedAt: number;
}

type Draft = {
  raw: string;
  data: GanttBoardData;
  revision: number;
  archived: boolean;
  updatedAt: number;
} | { raw: string; data: null; revision: null };

type Change = UpdateGanttBoardRequest | { remove: true; revision: number | null };

export function isLocalBoardKey(key: string): boolean {
  return key.startsWith(PREFIX) && ID.test(key.slice(PREFIX.length));
}

export function decodeLocalBoard(id: string, raw: string): Draft {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { raw, data: null, revision: null };
  }
  const parsed = parseBoardValue(value);
  if (!parsed.ok) return { raw, data: null, revision: null };

  const { revision, archived, updatedAt } = value as Record<string, unknown>;
  if (id === "v1" && revision === undefined && archived === undefined && updatedAt === undefined) {
    // The original key is already a unique board. Opening it must never copy or rewrite it.
    return { raw, data: parsed.data, revision: 1, archived: false, updatedAt: 0 };
  }
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 || typeof archived !== "boolean" ||
      typeof updatedAt !== "number" || !Number.isSafeInteger(updatedAt) || updatedAt < 0) {
    return { raw, data: null, revision: null };
  }
  return { raw, data: parsed.data, revision, archived, updatedAt };
}

export function listLocalBoards(): LocalEntry[] {
  const entries: LocalEntry[] = [];
  try {
    const storage = localStorage;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !isLocalBoardKey(key)) continue;
      const raw = storage.getItem(key);
      if (raw === null) continue;
      const id = key.slice(PREFIX.length);
      const draft = decodeLocalBoard(id, raw);
      if (!draft.data) {
        entries.push({
          id, title: `损坏的本机草稿（${id.slice(0, 8)}）`, total: 0, completed: 0,
          archived: false, damaged: true, updatedAt: 0,
        });
        continue;
      }
      const { title, tasks } = draft.data;
      let completed = 0;
      for (const task of tasks) if (task.status === "done") completed++;
      entries.push({
        id, title, total: tasks.length, completed, archived: draft.archived,
        damaged: false, updatedAt: draft.updatedAt,
      });
    }
  } catch {
    throw new Error(LOCAL_READ_ERROR);
  }
  return entries.sort((a, b) => b.updatedAt - a.updatedAt);
}

// null means the project is absent. Even an empty string is a recoverable record.
export function readLocalBoard(id: string): string | null | undefined {
  if (!ID.test(id)) return null;
  try {
    return localStorage.getItem(PREFIX + id);
  } catch {
    return undefined;
  }
}

export function watchLocalBoard(id: string, refresh: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key === PREFIX + id) refresh();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", refresh);
  window.addEventListener("focus", refresh);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", refresh);
    window.removeEventListener("focus", refresh);
  };
}

function encode(data: GanttBoardData, revision: number, archived: boolean): string {
  const error = validateBoardData(data);
  if (error) throw new Error(error);
  return JSON.stringify({ ...data, revision, archived, updatedAt: Date.now() });
}

function write(id: string, next: string | null) {
  try {
    if (next === null) localStorage.removeItem(PREFIX + id);
    else localStorage.setItem(PREFIX + id, next);
  } catch (error) {
    if (error instanceof DOMException && error.name === "QuotaExceededError") {
      throw new Error("本机存储空间不足。请先导出备份，腾出空间后再保存。");
    }
    throw new Error(`无法${next === null ? "删除" : "保存"}本机草稿，请检查浏览器的存储权限。`);
  }
}

export function createLocalBoard(data: GanttBoardData): string {
  if (typeof crypto.randomUUID !== "function") throw new Error(UNSUPPORTED_WRITE);
  const id = crypto.randomUUID();
  const current = readLocalBoard(id);
  if (current === undefined) throw new Error(LOCAL_READ_ERROR);
  if (current !== null) throw new Error("本机草稿编号重复，请重新创建。");
  write(id, encode(data, 1, false));
  return id;
}

export function applyLocalChange(draft: Draft, change: Change): string | null {
  if (change.revision !== draft.revision) throw new Error(CONFLICT);
  if ("remove" in change) return null;
  if (!draft.data) throw new Error("草稿已损坏，请先下载原始内容。");
  if (draft.archived) throw new Error("这份本机草稿已归档，无法再修改排期。");
  if (change.archived) return encode(draft.data, draft.revision + 1, true);
  if (!change.data) throw new Error("缺少要保存的排期。");
  return encode(change.data, draft.revision + 1, false);
}

export async function changeLocalBoard(id: string, draft: Draft, change: Change): Promise<void> {
  const next = applyLocalChange(draft, change);
  try {
    if (!navigator.locks) throw new Error(UNSUPPORTED_WRITE);
    await navigator.locks.request(PREFIX + id, () => {
      // Compare the exact snapshot under the same lock for edits, archives and deletions.
      // This also protects damaged records and old drafts without an on-disk revision.
      const current = readLocalBoard(id);
      if (current === undefined) throw new Error(LOCAL_READ_ERROR);
      if (current === null) throw new Error("这份本机草稿已被删除。");
      if (current !== draft.raw) throw new Error(CONFLICT);
      write(id, next);
    });
  } catch (error) {
    if (error instanceof DOMException) throw new Error("无法修改本机草稿，请检查浏览器的存储权限后重试。");
    throw error;
  }
}
