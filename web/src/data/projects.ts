export interface ShowcaseProject {
  name: string;
  category: string;
  summary: string;
  stack: string[];
  url?: string;
}

export const SHOWCASE_PROJECTS: ShowcaseProject[] = [
  {
    name: "程园小二",
    category: "校园反馈",
    summary: "同学在微信小程序里提交诉求，校学生会在后台跟进处理。",
    stack: ["Go", "Svelte 5", "TypeScript", "SQLite"],
  },
  {
    name: "aliyun-cert-renewer",
    category: "云函数运维",
    summary: "阿里云函数计算自动续期 SSL 证书，定时跑 DNS-01 并巡检到期。",
    stack: ["Go", "Aliyun FC", "ACME"],
    url: "https://github.com/noel-psc/aliyun-cert-renewer",
  },
  {
    name: "msi-ec & msi-fan",
    category: "Linux 驱动",
    summary: "微星笔记本 Linux 驱动维护与双风扇温控程序。",
    stack: ["Linux", "C", "Go"],
    url: "https://github.com/noel-psc/msi-ec",
  },
  {
    name: "诺诺",
    category: "群聊工具",
    summary: "群里自用的 QQ 机器人，查宿舍电费和校园卡余额。",
    stack: ["Python", "NoneBot2", "Docker"],
    url: "https://github.com/noel-psc/nuonuo",
  },
];
