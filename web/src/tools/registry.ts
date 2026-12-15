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
    tagline: "免登录联机抽签，发群里大家一起报名、同步看开奖；也能本地直接抽。",
    highlights: ["实时联机", "点名 / 分组 / 排序", "SHA-256 指纹"],
  },
  {
    id: "schedule",
    name: "约时间",
    path: "/tools/schedule",
    tagline: "按 15/30/60 分钟拖出有空的时间，多人联机实时汇总，敲定后下 .ics 日历。",
    highlights: ["实时同步", "15 分钟精细格", ".ics 导出"],
  },
];
