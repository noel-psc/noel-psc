import type { NoteState } from "../lib/api";

export const NOTE_STATES: Record<NoteState, string> = {
  draft: "草稿", published: "已发布", revised: "有未发布修改",
};
