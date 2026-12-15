export interface ShowcaseProject {
  id: string;
  name: string;
  summary: string;
  stack: string[];
  url: string;
  urlLabel: string;
}

export const SHOWCASE_PROJECTS: ShowcaseProject[] = [
  {
    id: "project-lyra",
    name: "程园小二",
    summary: "校学生会反馈小程序和后台，把群里的同学诉求收进工单流。",
    stack: ["Go", "React", "SQLite"],
    url: "https://github.com/SUES-Student-Union/project-lyra",
    urlLabel: "GitHub",
  },
  {
    id: "aliyun-cert-renewer",
    name: "aliyun-cert-renewer",
    summary: "阿里云函数计算自动续期 SSL 证书，定时跑 DNS-01 并巡检到期。",
    stack: ["Go", "Aliyun FC", "ACME"],
    url: "https://github.com/noel-psc/aliyun-cert-renewer",
    urlLabel: "GitHub",
  },
  {
    id: "msi-ec-fan",
    name: "msi-ec & msi-fan",
    summary: "微星笔记本 Linux 驱动维护与双风扇温控程序。",
    stack: ["Linux", "C", "Go"],
    url: "https://github.com/noel-psc/msi-ec",
    urlLabel: "GitHub",
  },
  {
    id: "nuonuo",
    name: "诺诺",
    summary: "群里自用的 QQ 机器人，查宿舍电费和校园卡余额。",
    stack: ["Python", "NoneBot2", "Docker"],
    url: "https://github.com/noel-psc/nuonuo",
    urlLabel: "GitHub",
  },
];
