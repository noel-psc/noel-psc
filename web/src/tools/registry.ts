import { CalendarClock, ChartGantt, Dices, type LucideIcon } from "lucide-react";
import type { ToolId } from "../lib/api";

export interface ToolModuleMeta {
  id: ToolId;
  icon: LucideIcon;
  name: string;
  path: string;
  tagline: string;
}

export const TOOL_REGISTRY: ToolModuleMeta[] = [
  {
    id: "draw",
    icon: Dices,
    name: "团队抽签",
    path: "/tools/draw",
    tagline: "随机点名、分组或排序，支持在线报名。",
  },
  {
    id: "schedule",
    icon: CalendarClock,
    name: "约时间",
    path: "/tools/schedule",
    tagline: "找出共同空闲时段，敲定后导出日历。",
  },
  {
    id: "gantt",
    icon: ChartGantt,
    name: "项目进度",
    path: "/tools/gantt",
    tagline: "用甘特图安排任务，跟踪每个人的进度。",
  },
];
