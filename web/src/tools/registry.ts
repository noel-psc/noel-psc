export interface ToolModuleMeta {
  id: "draw" | "schedule" | "gantt";
  name: string;
  path: string;
  tagline: string;
}

export const TOOL_REGISTRY: ToolModuleMeta[] = [
  {
    id: "draw",
    name: "团队抽签",
    path: "/tools/draw",
    tagline: "联机抽签 / 随机分组",
  },
  {
    id: "schedule",
    name: "约时间",
    path: "/tools/schedule",
    tagline: "多人空闲统计与 .ics 导出",
  },
  {
    id: "gantt",
    name: "项目进度",
    path: "/tools/gantt",
    tagline: "排期甘特图 / JSON 导入与播报",
  },
];
