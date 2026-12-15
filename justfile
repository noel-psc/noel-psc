set shell := ["bash", "-euo", "pipefail", "-c"]

# 列出所有可用命令
default:
  @just --list

# 重新生成 sqlc 与 OpenAPI TypeScript 类型
generate:
  cd server && go generate ./...
  cd web && pnpm run generate:api

# 运行全套静态检查、类型校验、单测与前端构建
check:
  cd web && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build
  cd server && go vet ./... && go test -race -count=1 ./...

# 编译单二进制（内嵌生产前端）
build:
  cd web && pnpm run build
  cd server && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../bin/noel-psc ./cmd/noel-psc

# 编译真实单二进制并运行 Playwright 端到端测试（含多浏览器实时联机）
test-e2e: build
  rm -rf /tmp/noel-psc-e2e-data && mkdir -p /tmp/noel-psc-e2e-data
  cp bin/noel-psc /tmp/noel-psc-e2e
  cd web && pnpm run test:e2e
  rm -rf /tmp/noel-psc-e2e /tmp/noel-psc-e2e-data

# 本地启动后端开发服务
dev-server:
  cd server && go run ./cmd/noel-psc

# 本地启动前端 Vite 热更新服务
dev-web:
  cd web && pnpm run dev

# 编译并以单二进制模式本地预览（http://127.0.0.1:8080）
preview: build
  DATA_DIR=/tmp/noel-psc-preview ./bin/noel-psc
