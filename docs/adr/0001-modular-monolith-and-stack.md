# 0001 · 模块化单体架构与前沿技术栈选型

我们决定将 `noel-psc` 构建为一个**模块化单体应用**：前端采用纯静态 **React 19（含 React Compiler）+ TypeScript + Tailwind CSS v4 + Vite（Rolldown 引擎）+ Oxlint**，打包后通过 `//go:embed` 嵌入单一 **Go 1.27** 二进制文件；持久化采用 **SQLite WAL**（`modernc.org/sqlite` + `goose` 迁移 + `sqlc` 类型安全查询），以单个非 root、只读根文件系统的 `FROM scratch` 容器运行在现有 ECS `127.0.0.1:18082`，由共享 Caddy（`/opt/caddy`）统一终止 TLS 并反代 `noel-psc.cn`。代码内部按工具边界拆分为高内聚模块（后端 `internal/draw`、`internal/schedule`，前端 `web/src/tools/draw`、`web/src/tools/schedule`），通过显式工具注册表接入主站。

## Considered Options

- **每个小工具拆分为独立容器**：对当前 2 核 1.6 GiB 可用内存的 ECS 过于碎片化，会成倍增加镜像仓库、Compose 编排、SQLite 备份、Caddy 路由与跨工具导航维护成本。
- **前后端拆分为独立容器（Nginx + Go）或引入 Next.js SSR**：个人工具台以交互式 SPA 为主、无 SSR/SEO 强诉求；引入独立 Nginx 或 Node SSR 运行时会平白消耗额外内存并带来跨容器版本同步与代理复杂度。
- **使用 PostgreSQL 替代 SQLite**：对于低并发、短生命周期的轻量工具台属于过度设计；`modernc.org/sqlite` 在 WAL 模式下可保持 `CGO_ENABLED=0` 零外部运行时依赖与极速备份恢复体验。

## Consequences

- **单容器低耗运行**：全站空载常驻内存可控制在几十 MiB 量级，直接复用 `camp-gallery` 已验证的 ACR 发布与回滚工作流。
- **工具扩展边界清晰**：新增常规 Web 工具只需增加一个独立 Go 子包、数据库迁移、OpenAPI 路由组与前端 feature 目录；若未来出现依赖 Python、C++ 原生库或重型媒体的异构工具（如 `pdf417-scanner`），则单独拆出容器挂到共享 Caddy 下，并从主站工具台链接入口。
