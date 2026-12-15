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
    name: "camp-gallery · 创想空间",
    category: "线上服务",
    summary:
      "面向研学活动的多期作品征集与导览平台。Go 单二进制内嵌静态资源与 SQLite WAL，支持大文件分片上传、流式带宽控制与私有 OSS 异地备份。",
    stack: ["Go 1.27", "SQLite", "Chunked Upload", "OSS"],
    url: "https://camp.noel-psc.cn",
    urlLabel: "访问线上站点",
  },
  {
    id: "project-lyra",
    name: "project-lyra · 程园小二",
    category: "校园产品",
    summary:
      "高校学生权益服务小程序与后台工作台。严格实践 OpenAPI 契约先行、sqlc/goose 类型安全数据层、Playwright 端到端回归与 Caddy 网关限额。",
    stack: ["OpenAPI", "Go", "React", "SQLite", "Caddy"],
    url: "https://github.com/SUES-Student-Union/project-lyra",
    urlLabel: "查看仓库",
  },
  {
    id: "aliyun-cert-renewer",
    name: "aliyun-cert-renewer",
    category: "云原生自动化",
    summary:
      "部署于阿里云函数计算的 ACME DNS-01 证书自动续期与多目标绑定工具，严格隔离凭据与生产角色权限，配套每日公网 TLS 信任链巡检。",
    stack: ["Go", "Aliyun FC", "ACME DNS-01", "CAS / OSS"],
    url: "https://github.com/noel-psc/aliyun-cert-renewer",
    urlLabel: "查看仓库",
  },
  {
    id: "msi-ec-fan",
    name: "msi-ec & msi-fan",
    category: "Linux 内核 / 硬件",
    summary:
      "Linux 内核嵌入式控制器（EC）DKMS 驱动维护与双通道风扇温控调度守护进程，负责精确固件匹配、sysfs 输入校验与温控曲线持久化。",
    stack: ["Linux Kernel", "C", "DKMS", "Sysfs", "Go"],
    url: "https://github.com/noel-psc/msi-ec",
    urlLabel: "查看仓库",
  },
  {
    id: "nuonuo",
    name: "nuonuo · 诺诺机器人",
    category: "校园自动化",
    summary:
      "基于 NoneBot2 与 NapCat 的 QQ 校园实用机器人，内置电费与校园卡余额查询插件，通过 GitHub Actions 构建多架构容器并同步阿里云 ACR。",
    stack: ["Python", "NoneBot2", "SQLite", "Docker"],
    url: "https://github.com/noel-psc/nuonuo",
    urlLabel: "查看仓库",
  },
  {
    id: "pdf417-scanner",
    name: "pdf417-scanner",
    category: "效率实验",
    summary:
      "浏览器调用摄像头实时解码 PDF417 条码的小工具，基于 zxing-cpp 返回的四角定位坐标绘制动态识别框，解码完整后自动锁定防止重复触发。",
    stack: ["Python", "zxing-cpp", "WebRTC Camera"],
    url: "https://github.com/noel-psc?tab=repositories",
    urlLabel: "更多实验",
  },
];
