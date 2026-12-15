export interface ToolModuleMeta {
  id: "draw" | "schedule";
  name: string;
  path: string;
  tagline: string;
  highlights: string[];
}

export const TOOL_REGISTRY: ToolModuleMeta[] = [
  {
    id: "draw",
    name: "团队抽签",
    path: "/tools/draw",
    tagline: "本地离线即抽，或生成免登录可核验抽签室。",
    highlights: ["点名 / 均匀分组 / 排序", "不放回连抽", "SHA-256 指纹"],
  },
  {
    id: "schedule",
    name: "约时间助理",
    path: "/tools/schedule",
    tagline: "15/30/60 分钟精细网格拖拽，自动算最优交集。",
    highlights: ["空闲与可协调画笔", "Top 3 黄金时段", "一键导出 .ics"],
  },
];
