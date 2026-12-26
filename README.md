# noel-psc · 个人网站与效率工具台

`noel-psc.cn` 是 Noel 的个人主页、项目目录与免登录协作工具台，提供团队抽签、约时间和项目进度，采用 **Go 1.27 单二进制内嵌 React 19 纯静态 SPA + SQLite WAL + SSE 实时同步** 的模块化单体架构。

在 `/tools/gantt` 编辑本地排期。创建线上看板后，将成员链接和查看口令分开发送，单独备份管理链接。管理链接持有者可以修改整板，丢失后无法通过账号找回。共用电脑时请退出线上看板，并清除本地草稿。详见[看板访问决策](docs/adr/0004-private-gantt.md)。

## 核心文档

- 领域术语表：[GLOSSARY.md](GLOSSARY.md)
- 产品需求文档：[docs/PRD.md](docs/PRD.md)
- 架构决策记录：[0001 模块化单体与前沿栈](docs/adr/0001-modular-monolith-and-stack.md)、[0002 免登录 Capability URL](docs/adr/0002-capability-url-authless-tools.md)、[0003 SSE 实时联机同步](docs/adr/0003-sse-realtime-room-sync.md)
- OpenAPI 契约：[api/openapi.yaml](api/openapi.yaml)
- 视觉与交互规范：[docs/DESIGN.md](docs/DESIGN.md)

## 本地开发与验证

需本机安装 Go 1.27、Node 24、`pnpm` 与 [`just`](https://just.systems/)：

```bash
# 1. 安装前端依赖（首次）
cd web && pnpm install && cd ..

# 2. 查看全部命令
just --list

# 3. 运行全套静态检查、单测与前端构建
just check

# 4. 编译 Go 单二进制并运行 Playwright 端到端测试（含多浏览器实时联机）
just test-e2e

# 5. 本地单二进制一键预览（http://127.0.0.1:8080）
just preview
```

## 容器化部署（ECS + 共享 Caddy）

生产镜像使用多阶段构建（`FROM scratch`、非 root `1000:1000`、只读根文件系统），默认仅绑定 `127.0.0.1:18082`：

```bash
cp .env.example .env
docker compose up -d --build
curl -fsS http://127.0.0.1:18082/healthz
```

在现有 ECS 上由 `/opt/caddy` 统一终止 TLS 并反代 `noel-psc.cn -> 127.0.0.1:18082`，不在本栈另起第二个 Caddy。
