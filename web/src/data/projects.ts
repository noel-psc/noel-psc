export interface ShowcaseProject {
  id: string;
  name: string;
  category: string;
  summary: string;
  stack: string[];
  url: string;
  urlLabel: string;
}

export const SHOWCASE_PROJECTS: ShowcaseProject[] = [
  {
    id: "camp-gallery",
    name: "camp-gallery",
    category: "线上",
    summary:
      "给研学营做的作品站。学生扫码就能交照片、视频和文章，老师在后台按班打包导出。",
    stack: ["Go 1.27", "SQLite", "分片上传", "OSS"],
    url: "https://camp.noel-psc.cn",
    urlLabel: "访问站点",
  },
  {
    id: "project-lyra",
    name: "程园小二（project-lyra）",
    category: "校园",
    summary:
      "校学生会的服务小程序和后台，把原本散在群里的同学反馈收进线上工单流。",
    stack: ["OpenAPI", "Go", "React", "SQLite", "Caddy"],
    url: "https://github.com/SUES-Student-Union/project-lyra",
    urlLabel: "GitHub",
  },
  {
    id: "aliyun-cert-renewer",
    name: "aliyun-cert-renewer",
    category: "云函数",
    summary:
      "跑在阿里云函数计算上的证书续期工具，定时做 DNS-01 签发并每天巡检公网 TLS 到期。",
    stack: ["Go", "Aliyun FC", "ACME DNS-01"],
    url: "https://github.com/noel-psc/aliyun-cert-renewer",
    urlLabel: "GitHub",
  },
  {
    id: "msi-ec-fan",
    name: "msi-ec & msi-fan",
    category: "Linux",
    summary:
      "给微星笔记本在 Linux 下调双风扇的驱动维护和温控程序，解决原厂策略太吵的问题。",
    stack: ["Linux Kernel", "C", "DKMS", "Sysfs", "Go"],
    url: "https://github.com/noel-psc/msi-ec",
    urlLabel: "GitHub",
  },
  {
    id: "nuonuo",
    name: "诺诺（nuonuo）",
    category: "机器人",
    summary:
      "群里自用的 QQ 机器人，查宿舍电费和校园卡余额，带多架构容器打包。",
    stack: ["Python", "NoneBot2", "SQLite", "Docker"],
    url: "https://github.com/noel-psc/nuonuo",
    urlLabel: "GitHub",
  },
  {
    id: "pdf417-scanner",
    name: "pdf417-scanner",
    category: "小工具",
    summary:
      "打开网页用摄像头扫 PDF417 条码，基于 zxing-cpp 实时框选四角定位。",
    stack: ["Python", "zxing-cpp", "Camera"],
    url: "https://github.com/noel-psc?tab=repositories",
    urlLabel: "仓库列表",
  },
];
