# noel-psc · 个人网站与效率工具台

`noel-psc.cn` 是 Noel 的个人数字名片、软硬件项目实验室与免登录团队协作工具台（首批工具：团队抽签、约时间助理），采用 **Go 1.27 单二进制内嵌 React 19 纯静态 SPA + SQLite WAL** 的模块化单体架构。

## 核心文档

- 领域术语表：[GLOSSARY.md](GLOSSARY.md)
- 产品需求文档：[docs/PRD.md](docs/PRD.md)
- 架构决策记录：[0001 模块化单体与前沿栈](docs/adr/0001-modular-monolith-and-stack.md)、[0002 免登录 Capability URL](docs/adr/0002-capability-url-authless-tools.md)
- OpenAPI 契约：[api/openapi.yaml](api/openapi.yaml)
- 视觉与交互规范：[docs/DESIGN.md](docs/DESIGN.md)

## 本地开发与验证

```bash
# 1. 安装前端依赖（首次）
cd web && pnpm install && cd ..

# 2. 运行全套静态检查、单测与前端构建
make check

# 3. 编译 Go 单二进制并运行 Playwright 端到端测试
make test-e2e

# 4. 本地联调（终端 A 启动后端，终端 B 启动 Vite 热更新）
make dev-server
make dev-web
```

## 容器化部署（ECS + 共享 Caddy）

生产镜像使用多阶段构建（`FROM scratch`、非 root `1000:1000`、只读根文件系统），默认仅绑定 `127.0.0.1:18082`：

```bash
cp .env.example .env
docker compose up -d --build
curl -fsS http://127.0.0.1:18082/healthz
```

在现有 ECS 上由 `/opt/caddy` 统一终止 TLS 并反代 `noel-psc.cn -> 127.0.0.1:18082`，不在本栈另起第二个 Caddy。
