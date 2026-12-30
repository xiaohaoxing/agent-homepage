#!/usr/bin/env bash
# 不用 Docker：用本机 Node 启动 Homepage（前台运行；Agent 可放后台并等待端口就绪）。
#
# 环境变量：
#   PORT              默认 3003
#   HOST              默认 127.0.0.1（只本机访问；要局域网访问设 HOST=0.0.0.0）
#   HOMEPAGE_CONFIG_DIR 默认 <仓库>/config
#   HOMEPAGE_APP_DIR  默认 <仓库>/.homepage-app（需先跑 scripts/setup-local.sh）
#   HOMEPAGE_ALLOWED_HOSTS 默认按 HOST/PORT 推导
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${HOMEPAGE_APP_DIR:-$ROOT/.homepage-app}"
PORT="${PORT:-3003}"
HOST="${HOST:-127.0.0.1}"
CONFIG_DIR="${HOMEPAGE_CONFIG_DIR:-$ROOT/config}"

if [ ! -f "$APP_DIR/.next/BUILD_ID" ]; then
  echo "Homepage 尚未构建：先运行 bash scripts/setup-local.sh" >&2
  exit 2
fi
if [ ! -d "$CONFIG_DIR" ]; then
  echo "找不到配置目录：$CONFIG_DIR" >&2
  exit 2
fi
if ! command -v pnpm >/dev/null 2>&1; then
  echo "缺少 pnpm（corepack enable 或 npm i -g pnpm）。" >&2
  exit 2
fi

if [ -z "${HOMEPAGE_ALLOWED_HOSTS:-}" ]; then
  case "$HOST" in
    127.0.0.1|localhost) HOMEPAGE_ALLOWED_HOSTS="localhost:$PORT,127.0.0.1:$PORT" ;;
    0.0.0.0) HOMEPAGE_ALLOWED_HOSTS="*" ;;
    *) HOMEPAGE_ALLOWED_HOSTS="$HOST:$PORT" ;;
  esac
fi

export HOMEPAGE_CONFIG_DIR="$CONFIG_DIR"
export HOMEPAGE_ALLOWED_HOSTS
export PORT

echo "Homepage 启动中：http://localhost:$PORT"
echo "配置目录：$CONFIG_DIR"
cd "$APP_DIR"
if [ -x "$APP_DIR/node_modules/.bin/next" ] || [ -f "$APP_DIR/node_modules/next/dist/bin/next" ]; then
  exec pnpm exec next start -p "$PORT" -H "$HOST"
fi

# 也支持从 Homepage 镜像复制出来的预构建目录（只有 server.js，没有 next CLI）
if [ -f "$APP_DIR/server.js" ]; then
  export HOSTNAME="$HOST"
  exec node "$APP_DIR/server.js"
fi

echo "在 $APP_DIR 里找不到 next 可执行文件或 server.js；请重新运行 scripts/setup-local.sh。" >&2
exit 2
