#!/usr/bin/env bash
# 构建「免安装」运行时包：Homepage 预构建产物 + Node 运行时（给 scripts/bootstrap.py 下载/解压）。
#
# 默认从源码构建 Homepage（需要联网、git、pnpm、Node）；也可以直接指定已经构建好的
# Homepage 目录（HOMEPAGE_APP_DIR 或 --app-dir），跳过构建。
#
# 环境变量 / 参数：
#   HOMEPAGE_VERSION   默认 v2.8.0
#   HOMEPAGE_APP_DIR   已构建的 Homepage 目录（含 server.js / .next / node_modules）
#   HOMEPAGE_NODE_BIN  要打进包里的 Node 可执行文件（默认 PATH 里的 node）
#   HOMEPAGE_RUNTIME_OUT 输出目录（默认 <仓库>/dist）
#   HOMEPAGE_REPO_URL  Homepage 源码仓库（默认官方 GitHub）
#
# 产出：
#   <out>/homepage-runtime-<version>-<platform>-<arch>.tar.gz
#   <out>/homepage-runtime-<version>-<platform>-<arch>.tar.gz.sha256
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${HOMEPAGE_VERSION:-v2.8.0}"
APP_SRC="${HOMEPAGE_APP_DIR:-}"
NODE_BIN="${HOMEPAGE_NODE_BIN:-$(command -v node || true)}"
OUT_DIR="${HOMEPAGE_RUNTIME_OUT:-$ROOT/dist}"
REPO_URL="${HOMEPAGE_REPO_URL:-https://github.com/gethomepage/homepage.git}"

while [ $# -gt 0 ]; do
  case "$1" in
    --app-dir) APP_SRC="$2"; shift 2 ;;
    --node) NODE_BIN="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    --out) OUT_DIR="$2"; shift 2 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done

command -v python3 >/dev/null 2>&1 || { echo "需要 python3" >&2; exit 2; }
[ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ] || { echo "找不到可执行的 Node：${NODE_BIN:-<空>}（用 HOMEPAGE_NODE_BIN 指定）" >&2; exit 2; }

NODE_VERSION="$("$NODE_BIN" --version)"
NODE_PLATFORM="$("$NODE_BIN" -p 'process.platform + "-" + (process.arch === "x64" ? "x64" : process.arch)')"
PLATFORM_ID="$NODE_PLATFORM"
if [ "$PLATFORM_ID" != "$(uname -s | tr '[:upper:]' '[:lower:]')-$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')" ]; then
  echo "注意：Node 是 $PLATFORM_ID，构建机是 $(uname -s)/$(uname -m)；运行时包按 Node 的平台命名。" >&2
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/hp-runtime-build.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

if [ -z "$APP_SRC" ]; then
  command -v git >/dev/null 2>&1 || { echo "需要 git" >&2; exit 2; }
  command -v pnpm >/dev/null 2>&1 || { echo "需要 pnpm" >&2; exit 2; }
  echo "从源码构建 Homepage $VERSION ..." >&2
  git clone --depth 1 --branch "$VERSION" "$REPO_URL" "$WORK/src"
  ( cd "$WORK/src" && pnpm install --frozen-lockfile && pnpm build ) >&2

  mkdir -p "$WORK/app"
  cp -R "$WORK/src/.next/standalone/." "$WORK/app/"
  mkdir -p "$WORK/app/.next"
  cp -R "$WORK/src/.next/static" "$WORK/app/.next/static"
  cp -R "$WORK/src/public" "$WORK/app/public"
  if [ -f "$WORK/src/next-i18next.config.js" ]; then
    cp "$WORK/src/next-i18next.config.js" "$WORK/app/"
  fi
  APP_SRC="$WORK/app"
else
  APP_SRC="$(cd "$APP_SRC" && pwd)"
  echo "使用已构建的 Homepage 目录：$APP_SRC" >&2
fi

[ -f "$APP_SRC/server.js" ] || { echo "Homepage 目录里没有 server.js：$APP_SRC" >&2; exit 2; }
[ -d "$APP_SRC/.next" ] || { echo "Homepage 目录里没有 .next：$APP_SRC" >&2; exit 2; }

STAGE_ROOT="$WORK/stage"
STAGE="$STAGE_ROOT/homepage-runtime"
mkdir -p "$STAGE/node/bin"
cp -R "$APP_SRC" "$STAGE/app"
# 运行时包不携带用户配置/日志
rm -rf "$STAGE/app/config" "$STAGE/app/logs" "$STAGE/app/.gstack"
cp "$NODE_BIN" "$STAGE/node/bin/node"
chmod +x "$STAGE/node/bin/node"
# 附带 Node 的许可证（如果 Node 发行目录里有）
NODE_DIR="$(cd "$(dirname "$NODE_BIN")" && pwd)"
for lic in "$NODE_DIR/LICENSE" "$NODE_DIR/../LICENSE"; do
  if [ -f "$lic" ]; then cp "$lic" "$STAGE/node/LICENSE"; break; fi
done

mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
ARCHIVE_NAME="homepage-runtime-${VERSION}-${PLATFORM_ID}.tar.gz"
ARCHIVE="$OUT_DIR/$ARCHIVE_NAME"

python3 - "$STAGE" "$VERSION" "$PLATFORM_ID" "$NODE_VERSION" <<'PY'
import json, sys, datetime
from pathlib import Path
stage, version, platform_id, node_version = sys.argv[1:5]
manifest = {
    "format": 1,
    "homepage_version": version,
    "platform": platform_id,
    "node_version": node_version,
    "built_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
(Path(stage) / "manifest.json").write_text(
    json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)
PY

echo "打包 $ARCHIVE_NAME ..." >&2
COPYFILE_DISABLE=1 tar -czf "$ARCHIVE" -C "$STAGE_ROOT" homepage-runtime
python3 - "$ARCHIVE" > "$ARCHIVE.sha256" <<'PY'
import hashlib, sys
from pathlib import Path
p = Path(sys.argv[1])
h = hashlib.sha256()
with p.open("rb") as f:
    for chunk in iter(lambda: f.read(1024 * 1024), b""):
        h.update(chunk)
print(f"{h.hexdigest()}  {p.name}")
PY

echo "已生成：$ARCHIVE"
echo "校验：$(cat "$ARCHIVE.sha256")"
