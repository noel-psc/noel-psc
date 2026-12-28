import { CalendarClock, ChartGantt, ClipboardList, Dices, type LucideIcon } from "lucide-react";
import type { WorkspaceItem } from "../lib/api";

export interface ToolModuleMeta {
  id: WorkspaceItem["tool"];
  ownerOnly?: boolean;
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
    tagline: "随机点名、分组或决定出场顺序",
  },
  {
    id: "schedule",
    icon: CalendarClock,
    name: "约时间",
    path: "/tools/schedule",
    tagline: "找一个大家都有空的时间",
  },
  {
    id: "gantt",
    icon: ChartGantt,
    name: "项目进度",
    path: "/tools/gantt",
    tagline: "用甘特图安排分工、跟踪进度",
  },
  {
    id: "survey",
    icon: ClipboardList,
    name: "问卷",
    path: "/tools/survey",
    tagline: "设计问卷、发放并核对反馈",
    ownerOnly: true,
  },
];
