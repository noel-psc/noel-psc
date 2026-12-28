import { CalendarClock, ChartGantt, Dices, type LucideIcon } from "lucide-react";
import type { ToolId } from "../lib/api";

export interface ToolModuleMeta {
  id: ToolId;
  icon: LucideIcon;
  name: string;
  path: string;
  tagline: string;
  highlights: [string, string];
}

export const TOOL_REGISTRY: ToolModuleMeta[] = [
  {
    id: "draw",
    icon: Dices,
    name: "团队抽签",
    path: "/tools/draw",
    tagline: "随机点名、分组或排序，支持在线报名。",
    highlights: ["离线极速", "实时开奖"],
  },
  {
    id: "schedule",
    icon: CalendarClock,
    name: "约时间",
    path: "/tools/schedule",
    tagline: "找出共同空闲时段，敲定后导出日历。",
    highlights: ["热力矩阵", "导出 .ics"],
  },
  {
    id: "gantt",
    icon: ChartGantt,
    name: "项目进度",
    path: "/tools/gantt",
    tagline: "用甘特图管理多个项目的排期与进度。",
    highlights: ["多板排期", "JSON 同步"],
  },
];
