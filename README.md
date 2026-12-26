# noel-psc · 个人网站与效率工具台

`noel-psc.cn` 是 Noel 的个人网站。首页是小记，`/works` 展示作品，`/tools` 收录团队抽签、约时间和项目进度。工作台 `/workspace` 供站长写作和管理自己的项目。Go 单二进制内嵌 React 前端，数据保存在 SQLite 中。

## 小记

读者打开首页即可阅读最新一篇，长文点「继续阅读」，旧文按发表时间倒序排列。标题和无题小记的日期都能打开单篇链接。没有公开稿时首页不展示示例或草稿。

解锁工作台后，选择「我的小记 → 写小记」。标题可空，正文按纯文本排版，空行分段。保存草稿后可以换设备继续写。预览不会公开文字，只有确认发布后，访客才能读到这篇小记。

- **修订**：保存草稿不改变公开内容。确认更新公开稿后，原链接和发表日期不变。
- **撤回**：首页和单篇链接不再提供该文，草稿仍在工作台。再次发布会恢复原链接。撤回不能收回别人已取得的副本。
- **保存**：草稿和公开稿都在当前 `DATA_DIR` 的 SQLite 数据库中，不随协作项目过期。切换设备前请保存；未保存的文字不会写入浏览器存储。

## 私人工作台

在项目根目录运行：

```bash
just workspace
```

首次启动时输入两次站长口令（12–128 个字符，首尾不能有空白），终端不显示输入。打开 [本机工作台](http://127.0.0.1:18142/workspace)，用刚设置的口令解锁。按 `Ctrl+C` 停止服务。以后用同一条命令启动即可。需要换口令时，先停止旧服务，再运行 `just workspace reset`。

本机工作台使用项目根目录的 `data/`，只将校验值存入 `data/.workspace-passphrase-hash`，不要分享该文件。它和 `just preview` 默认的临时预览库相互独立。修改代码后运行 `just build` 更新本机程序。

### 单独运行或部署

单独运行二进制文件时，如未配置 `WORKSPACE_PASSPHRASE_HASH`，工作台关闭，公开工具仍可用。运行 `just build` 后，可用 Bash 生成校验值：

```bash
read -rs -p '站长口令：' pass; printf '\n'
WORKSPACE_PASSPHRASE_HASH=$(printf '%s' "$pass" | ./bin/noel-psc hash-workspace-passphrase)
unset pass
export WORKSPACE_PASSPHRASE_HASH
```

容器部署时，将生成的校验值填入私有 `.env` 的 `WORKSPACE_PASSPHRASE_HASH='…'`，保留单引号，避免其中的 `$` 被展开。修改口令时重新生成校验值并重启服务，原站长会话失效。站长解锁在当前设备上有效 12 小时，其他设备需分别解锁。

访客无需注册。抽签、约时间默认凭链接参与，线上甘特图默认需要项目口令。共享电脑上请退出项目、锁定工作台并清理本地排期草稿。

- 创建：解锁后创建的协作项目进入工作台，默认仅自己可见。访客需自行备份管理链接。项目口令只授予单个项目的成员权限，每次解锁有效 24 小时。成员链接和口令请分开发送。
- 收纳：在已解锁的浏览器打开旧管理链接，选择「分享与管理 → 收纳到工作台」。确认后原管理链接和成员会话失效，所有权转入工作台。没有管理凭证不能收纳他人项目。
- 授权：站长可以为共享项目签发独立管理链接。链接持有者能编辑或归档该项目，但不能管理访问范围。改为「仅自己」会清除独立管理授权。归档后仍可限制访问，业务数据不可再修改。
- 升级：先备份 SQLite 数据库及对应版本。旧抽签、约时间和看板保留原访问规则，不自动归入工作台。旧版无法表示私有抽签和约时间；需要回退时停服并同时恢复旧版程序与迁移前备份，勿直接降级。

## 核心文档

- 领域术语表：[GLOSSARY.md](GLOSSARY.md)
- 产品需求文档：[docs/PRD.md](docs/PRD.md)
- 架构决策记录：[0001 模块化单体与前沿栈](docs/adr/0001-modular-monolith-and-stack.md)、[0002 免登录 Capability URL](docs/adr/0002-capability-url-authless-tools.md)、[0003 SSE 实时联机同步](docs/adr/0003-sse-realtime-room-sync.md)、[0004 私有甘特图](docs/adr/0004-private-gantt.md)、[0005 工作台与按项目授权](docs/adr/0005-owner-workspace.md)、[0006 小记发布](docs/adr/0006-journal-publication.md)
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

# 5. 本地单二进制预览（http://127.0.0.1:8080，默认使用临时预览库）
just preview

# 6. 用本机的持久化数据和口令启动私人工作台
just workspace
```

## 容器化部署（ECS + 共享 Caddy）

生产镜像使用多阶段构建（`FROM scratch`、非 root `1000:1000`、只读根文件系统），默认仅绑定 `127.0.0.1:18082`：

```bash
cp .env.example .env
docker compose up -d --build
curl -fsS http://127.0.0.1:18082/healthz
```

在现有 ECS 上由 `/opt/caddy` 统一终止 TLS 并反代 `noel-psc.cn -> 127.0.0.1:18082`，不在本栈另起第二个 Caddy。
