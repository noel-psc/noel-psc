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

# 验收当前工作区：隔离数据、受影响模块回归、浏览器断言和截图
accept:
  @python3 -B ops/deploy accept

# 本地预演指定提交的发布包；可选基线用于核对升级限制
deploy-check sha base="":
  @python3 -B ops/deploy check -- {{quote(sha)}} {{quote(base)}}

# 发布远端 main 最新版本，或指定一个主线提交号（生产操作）
[positional-arguments]
deploy *sha:
  @python3 -B ops/deploy publish -- "$@"

# 只读核对最近任务、运行版本、双域入口和远端 main
status:
  @python3 -B ops/deploy status

# 用隔离库验证部署保护和失败回退，无需 Workbench
test-deploy:
  @python3 -B -m unittest discover -s ops/deploy -p 'test_*.py'
  @cd ops/deploy/ingress && go test -mod=readonly ./...

# 编译真实单二进制并运行 Playwright 端到端测试（含多浏览器实时联机）
test-e2e: build
  cd web && pnpm run test:e2e

# 本地启动后端开发服务
dev-server:
  cd server && go run ./cmd/noel-psc

# 本地启动前端 Vite 热更新服务
dev-web:
  cd web && pnpm run dev

# 启动本机私人工作台，首次设置口令；更换口令用 just workspace reset
workspace mode="start":
  #!/usr/bin/env bash
  set +x
  set -euo pipefail
  mode={{quote(mode)}}
  case "$mode" in start|reset) ;; *) echo '用法：just workspace [reset]' >&2; exit 1 ;; esac
  port=${WORKSPACE_PORT:-18142}
  if (: >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "端口 $port 已占用。请先在原终端按 Ctrl+C 停止旧服务。" >&2
    exit 1
  fi
  if [[ ! -x ./bin/noel-psc ]]; then just build; fi
  umask 077
  export DATA_DIR="$PWD/data" LISTEN_ADDR="127.0.0.1:$port"
  file="$DATA_DIR/.workspace-passphrase-hash"
  if [[ ! -f $file || $mode == reset ]]; then
    [[ -t 0 ]] || { echo '请在交互式终端中设置口令。' >&2; exit 1; }
    unset first second
    while true; do
      IFS= read -rs -p '设置站长口令（12–128 个字符，输入不显示）：' first
      printf '\n'
      if ! verifier=$(printf '%s' "$first" | ./bin/noel-psc hash-workspace-passphrase); then continue; fi
      IFS= read -rs -p '再次输入口令：' second
      printf '\n'
      if [[ $first == "$second" ]]; then break; fi
      echo '两次输入不一致，请重新设置。' >&2
    done
    unset first second
    mkdir -p "$DATA_DIR"
    tmp=$(mktemp "$file.XXXXXXXX")
    trap 'rm -f -- "$tmp"' EXIT
    printf '%s\n' "$verifier" > "$tmp"
    mv -T -- "$tmp" "$file"
  fi
  WORKSPACE_PASSPHRASE_HASH=$(<"$file")
  [[ -n $WORKSPACE_PASSPHRASE_HASH ]] || { echo '本机口令校验值为空，请运行 just workspace reset。' >&2; exit 1; }
  export WORKSPACE_PASSPHRASE_HASH
  echo "工作台：http://$LISTEN_ADDR/workspace（按 Ctrl+C 停止）"
  exec ./bin/noel-psc

# 编译并以单二进制模式本地预览（http://127.0.0.1:8080）
preview: build
  LISTEN_ADDR=127.0.0.1:8080 DATA_DIR="${DATA_DIR:-/tmp/noel-psc-preview}" ./bin/noel-psc
