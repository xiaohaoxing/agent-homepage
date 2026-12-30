#!/usr/bin/env bash
# 不用 Docker：把 Homepage 本体按固定 tag 拉下来并构建到本仓库的 .homepage-app/
# 首次需要联网（git clone + pnpm install）和几分钟构建时间；之后会跳过。
#
# 环境变量：
#   HOMEPAGE_APP_DIR  默认 <仓库>/.homepage-app
#   HOMEPAGE_VERSION  默认 v2.8.0（升级时改这里）
#   HOMEPAGE_REPO_URL 默认 https://github.com/gethomepage/homepage.git
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${HOMEPAGE_APP_DIR:-$ROOT/.homepage-app}"
VERSION="${HOMEPAGE_VERSION:-v2.8.0}"
REPO_URL="${HOMEPAGE_REPO_URL:-https://github.com/gethomepage/homepage.git}"

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "缺少 $1。请先安装 $2（本脚本不会自动安装系统软件）。" >&2
    exit 2
  }
}

need git "git"
need node "Node.js 22+（建议 24）"
need pnpm "pnpm（corepack enable 或 npm i -g pnpm）"

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Node $(node -v) 太旧：需要 Node 22+（建议 24）。升级后重试。" >&2
  exit 2
fi

if [ ! -d "$APP_DIR/.git" ]; then
  if [ -e "$APP_DIR" ] && [ -n "$(ls -A "$APP_DIR" 2>/dev/null)" ]; then
    echo "$APP_DIR 已存在但不是 git 仓库；请删除它，或用 HOMEPAGE_APP_DIR 指定别的路径。" >&2
    exit 2
  fi
  echo "拉取 Homepage $VERSION → $APP_DIR"
  git clone --depth 1 --branch "$VERSION" "$REPO_URL" "$APP_DIR"
else
  CURRENT="$(git -C "$APP_DIR" describe --tags --exact-match 2>/dev/null || true)"
  if [ "$CURRENT" != "$VERSION" ]; then
    echo "切换 Homepage 版本：${CURRENT:-未知} → $VERSION"
    git -C "$APP_DIR" fetch --depth 1 --force origin "refs/tags/$VERSION:refs/tags/$VERSION"
    git -C "$APP_DIR" checkout -f "$VERSION"
  fi
fi

REV="$(git -C "$APP_DIR" rev-parse HEAD)"
STAMP="$APP_DIR/.ws-build-rev"
if [ -f "$APP_DIR/.next/BUILD_ID" ] && [ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$REV" ]; then
  echo "Homepage $VERSION 已构建（$REV），跳过 install/build。"
else
  echo "安装依赖并构建 Homepage $VERSION（首次需几分钟）..."
  (
    cd "$APP_DIR"
    pnpm install --frozen-lockfile
    pnpm build
  )
  printf '%s\n' "$REV" > "$STAMP"
  echo "构建完成（$REV）。"
fi

echo "下一步：bash scripts/run-local.sh"
