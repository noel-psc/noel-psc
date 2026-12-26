# noel-psc · 个人网站与效率工具台

`noel-psc.cn` 是 Noel 的个人主页、项目目录与免登录协作工具台，提供团队抽签、约时间和项目进度，采用 **Go 1.27 单二进制内嵌 React 19 纯静态 SPA + SQLite WAL + SSE 实时同步** 的模块化单体架构。

首页展示公开项目和常用工具。`/tools` 收录所有工具，`/workspace` 仅展示站长自己创建或主动收纳的项目。访客无需注册。抽签、约时间默认凭链接参与，线上甘特图默认需要项目口令。共享电脑上请退出项目、锁定工作台并清理本地排期草稿。

## 私人工作台

不配置 `WORKSPACE_PASSPHRASE_HASH` 时，工作台关闭，公开工具仍可用。站长口令为单行 12–128 个字符，首尾不能有空白。运行 `just build` 后，在 Bash 中用隐藏输入生成校验值，避免将明文写入命令历史：

```bash
read -rs -p '站长口令：' pass; printf '\n'
WORKSPACE_PASSPHRASE_HASH=$(printf '%s' "$pass" | ./bin/noel-psc hash-workspace-passphrase)
unset pass
export WORKSPACE_PASSPHRASE_HASH
just preview
```

容器部署时，将生成的校验值填入私有 `.env` 的 `WORKSPACE_PASSPHRASE_HASH='…'`，保留单引号，避免其中的 `$` 被展开。修改口令时重新生成校验值并重启服务，原站长会话失效。站长解锁在当前设备上有效 12 小时，其他设备需分别解锁。

- 创建：解锁后创建的项目进入工作台，默认仅自己可见。访客需自行备份管理链接。项目口令只授予单个项目的成员权限，每次解锁有效 24 小时。成员链接和口令请分开发送。
- 收纳：在已解锁的浏览器打开旧管理链接，选择「分享与管理 → 收纳到工作台」。确认后原管理链接和成员会话失效，所有权转入工作台。没有管理凭证不能收纳他人项目。
- 授权：站长可以为共享项目签发独立管理链接。链接持有者能编辑或归档该项目，但不能管理访问范围。改为「仅自己」会清除独立管理授权。归档后仍可限制访问，业务数据不可再修改。
- 升级：先备份 SQLite 数据库及对应版本。旧抽签、约时间和看板保留原访问规则，不自动归入工作台。旧版无法表示私有抽签和约时间；需要回退时停服并同时恢复旧版程序与迁移前备份，勿直接降级。

## 核心文档

- 领域术语表：[GLOSSARY.md](GLOSSARY.md)
- 产品需求文档：[docs/PRD.md](docs/PRD.md)
- 架构决策记录：[0001 模块化单体与前沿栈](docs/adr/0001-modular-monolith-and-stack.md)、[0002 免登录 Capability URL](docs/adr/0002-capability-url-authless-tools.md)、[0003 SSE 实时联机同步](docs/adr/0003-sse-realtime-room-sync.md)、[0004 私有甘特图](docs/adr/0004-private-gantt.md)、[0005 工作台与按项目授权](docs/adr/0005-owner-workspace.md)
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
