export interface ToolModuleMeta {
  id: "draw" | "schedule";
  name: string;
  path: string;
  tagline: string;
}

export const TOOL_REGISTRY: ToolModuleMeta[] = [
  {
    id: "draw",
    name: "团队抽签",
    path: "/tools/draw",
    tagline: "免登录联机抽签，也能本地直接抽。",
  },
  {
    id: "schedule",
    name: "约时间",
    path: "/tools/schedule",
    tagline: "拖拽标出空闲时间，多人实时汇总并导出 .ics。",
  },
];
