#!/usr/bin/env python3
"""Homepage 免安装运行时 bootstrap（macOS 第一版）。

Agent 的入口：下载/校验/解压预构建运行时 → 安装用户级 launchd 服务（登录自启）→
等待健康检查 → 输出可访问地址。用户不需要安装 Docker / Node / pnpm，也不用开终端。

用法：
  python3 scripts/bootstrap.py                 # 安装/更新运行时、安装并启动 launchd 服务
  python3 scripts/bootstrap.py status          # 查看服务、运行时、健康状态
  python3 scripts/bootstrap.py stop            # 停止服务（保留登录自启 plist；start 用 install）
  python3 scripts/bootstrap.py uninstall       # 移除用户级 launchd 服务（保留运行时与配置）

本地开发/离线安装（发布资产还没配好时）：
  python3 scripts/bootstrap.py --runtime-file dist/homepage-runtime-v2.8.0-darwin-arm64.tar.gz \
      --sha256 <sha256>

环境变量覆盖：
  HOMEPAGE_RUNTIME_DIR     运行时根目录，默认 ~/Library/Application Support/HomepageRuntime
  HOMEPAGE_CONFIG_DIR      Homepage 配置目录，默认 <仓库>/config
  PORT                     固定端口；不设则从 3003 起找空闲端口
  HOMEPAGE_SERVICE_LABEL   launchd label，默认 com.homepage.runtime
  HOMEPAGE_VERSION         期望的 Homepage 版本，默认取 runtime-release.json 或 v2.8.0
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import plistlib
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_VERSION = "v2.8.0"
DEFAULT_LABEL = "com.homepage.runtime"
HEALTH_PATH = "/api/healthcheck"
ARCHIVE_PREFIX = "homepage-runtime-"


def log(msg: str) -> None:
    print(msg, file=sys.stderr)


def die(msg: str, code: int = 2) -> "None":
    print(msg, file=sys.stderr)
    raise SystemExit(code)


def platform_id() -> str:
    if sys.platform != "darwin":
        die("第一版 bootstrap 只支持 macOS（launchd）。")
    machine = os.uname().machine
    arch = {"arm64": "arm64", "x86_64": "x64", "aarch64": "arm64"}.get(machine, machine)
    return f"darwin-{arch}"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def read_release_file() -> dict:
    p = ROOT / "runtime-release.json"
    if not p.is_file():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        die(f"runtime-release.json 解析失败：{e}")
        return {}


def download(url: str, dest: Path) -> None:
    log(f"下载运行时：{url}")
    req = urllib.request.Request(url, headers={"User-Agent": "homepage-bootstrap/1"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp, dest.open("wb") as f:
            shutil.copyfileobj(resp, f, length=1024 * 1024)
    except (urllib.error.URLError, OSError, TimeoutError) as e:
        die(f"下载运行时失败：{e}")


def sha_from_sidecar(url: str) -> str | None:
    try:
        req = urllib.request.Request(url + ".sha256", headers={"User-Agent": "homepage-bootstrap/1"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            text = resp.read().decode("utf-8", "replace")
        m = re.search(r"\b[0-9a-fA-F]{64}\b", text)
        return m.group(0).lower() if m else None
    except Exception:
        return None


def read_manifest_from_archive(archive: Path) -> dict:
    try:
        with tarfile.open(archive, "r:gz") as tf:
            for m in tf.getmembers():
                if not m.isfile():
                    continue
                p = PurePosixPath(m.name)
                if p.name != "manifest.json" or len(p.parts) > 2:
                    continue
                f = tf.extractfile(m)
                if f is None:
                    continue
                return json.loads(f.read().decode("utf-8"))
    except (tarfile.TarError, OSError, json.JSONDecodeError) as e:
        die(f"读取运行时包 manifest 失败：{e}")
    die("运行时包里没有 manifest.json")
    return {}


def installed_ok(target: Path, expected_sha: str | None, version: str, platform: str) -> bool:
    try:
        manifest = json.loads((target / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    if manifest.get("homepage_version") != version or manifest.get("platform") != platform:
        return False
    if not (target / "app" / "server.js").is_file():
        return False
    if not (target / "node" / "bin" / "node").is_file():
        return False
    if expected_sha:
        try:
            marker = (target / ".archive-sha256").read_text(encoding="utf-8").strip()
        except OSError:
            return False
        if marker != expected_sha:
            return False
    return True


def extract_runtime(archive: Path, target: Path, sha: str, platform: str) -> dict:
    versions_dir = target.parent
    versions_dir.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix=".extract-", dir=str(versions_dir)))
    try:
        with tarfile.open(archive, "r:gz") as tf:
            for m in tf.getmembers():
                p = PurePosixPath(m.name)
                if m.name.startswith("/") or ".." in p.parts:
                    die(f"运行时包包含不安全路径：{m.name}")
            try:
                tf.extractall(tmp, filter="data")
            except TypeError:  # Python < 3.12
                tf.extractall(tmp)
        roots = [p for p in tmp.iterdir() if p.is_dir() and (p / "manifest.json").is_file()]
        if len(roots) != 1:
            roots = [tmp] if (tmp / "manifest.json").is_file() else roots
        if len(roots) != 1:
            die("运行时包结构不对：找不到唯一的含 manifest.json 的根目录")
        root = roots[0]
        manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
        if manifest.get("platform") != platform:
            die(
                f"运行时包平台不匹配：包是 {manifest.get('platform')}，本机需要 {platform}"
            )
        if not (root / "app" / "server.js").is_file():
            die("运行时包缺少 app/server.js")
        if not (root / "node" / "bin" / "node").is_file():
            die("运行时包缺少 node/bin/node")
        node_bin = root / "node" / "bin" / "node"
        node_bin.chmod(node_bin.stat().st_mode | 0o111)
        (root / ".archive-sha256").write_text(sha + "\n", encoding="utf-8")
        if target.exists():
            shutil.rmtree(target)
        shutil.move(str(root), str(target))
        return manifest
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


class Runtime:
    def __init__(self, root: Path, platform: str):
        self.root = root
        self.platform = platform
        self.versions = root / "versions"
        self.current = root / "current"

    def link_current(self, version_dir: Path) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        rel = Path("versions") / version_dir.name
        tmp = self.root / ".current.tmp"
        try:
            if tmp.is_symlink() or tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        os.symlink(str(rel), tmp)
        os.replace(tmp, self.current)

    def ensure(
        self,
        version: str,
        runtime_file: str,
        runtime_url: str,
        expected_sha: str,
    ) -> tuple[dict, str]:
        """返回 (manifest, 来源说明)。"""
        self.versions.mkdir(parents=True, exist_ok=True)
        release = read_release_file()

        if runtime_file:
            archive = Path(runtime_file).expanduser()
            if not archive.is_file():
                die(f"找不到运行时包：{archive}")
            actual = sha256_file(archive)
            if expected_sha and actual != expected_sha.lower():
                die(f"运行时包 sha256 不匹配：期望 {expected_sha}，实际 {actual}")
            manifest = read_manifest_from_archive(archive)
            if manifest.get("platform") != self.platform:
                die(f"运行时包平台不匹配：包是 {manifest.get('platform')}，本机需要 {self.platform}")
            version = manifest.get("homepage_version") or version
            target = self.versions / f"{version}-{self.platform}"
            if installed_ok(target, actual, version, self.platform):
                log(f"运行时已安装：{target.name}")
            else:
                log(f"解压运行时到 {target} ...")
                manifest = extract_runtime(archive, target, actual, self.platform)
                log("运行时解压完成")
            self.link_current(target)
            return manifest, f"file:{archive}"

        # 从 runtime-release.json 或 --runtime-url 获取
        asset = ((release.get("assets") or {}).get(self.platform) or {})
        url = runtime_url or asset.get("url") or ""
        if not url:
            die(
                f"运行时包尚未发布（runtime-release.json 里没有 {self.platform} 的 url）。\n"
                "本地开发/离线请用：\n"
                "  bash scripts/build-runtime.sh\n"
                "  python3 scripts/bootstrap.py --runtime-file dist/homepage-runtime-<版本>-<平台>.tar.gz\n"
                "发布后把 runtime-release.json 里对应平台的 url + sha256 填上即可。"
            )
        sha = (expected_sha or asset.get("sha256") or "").lower()
        if not sha:
            sha = sha_from_sidecar(url) or ""
        if not sha:
            die("下载运行时前必须提供 sha256（runtime-release.json 的 sha256，或 --sha256）。")

        target = self.versions / f"{version}-{self.platform}"
        if installed_ok(target, sha, version, self.platform):
            log(f"运行时已安装且校验一致：{target.name}")
            self.link_current(target)
            manifest = json.loads((target / "manifest.json").read_text(encoding="utf-8"))
            return manifest, f"url:{url}"

        tmpdir = Path(tempfile.mkdtemp(prefix=".download-", dir=str(Path(tempfile.gettempdir()))))
        try:
            archive = tmpdir / f"{ARCHIVE_PREFIX}{version}-{self.platform}.tar.gz"
            download(url, archive)
            actual = sha256_file(archive)
            if actual != sha:
                die(f"下载的运行时 sha256 不匹配：期望 {sha}，实际 {actual}")
            manifest = read_manifest_from_archive(archive)
            manifest_version = manifest.get("homepage_version") or version
            if manifest_version != version:
                die(f"运行时包版本不匹配：期望 {version}，包是 {manifest_version}")
            target = self.versions / f"{version}-{self.platform}"
            log(f"解压运行时到 {target} ...")
            manifest = extract_runtime(archive, target, sha, self.platform)
            self.link_current(target)
            return manifest, f"url:{url}"
        finally:
            shutil.rmtree(tmpdir, ignore_errors=True)


# ─────────────────────────── launchd 服务 ───────────────────────────

def uid() -> int:
    return os.getuid()


def launchctl(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["launchctl", *args], capture_output=True, text=True)


def service_loaded(label: str) -> bool:
    return launchctl("print", f"gui/{uid()}/{label}").returncode == 0


def bootout(label: str) -> None:
    if not service_loaded(label):
        return
    launchctl("bootout", f"gui/{uid()}/{label}")
    for _ in range(30):
        if not service_loaded(label):
            return
        time.sleep(0.1)


def port_free(port: int) -> bool:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def health_ok(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}{HEALTH_PATH}", timeout=1.5) as r:
            return r.status == 200
    except Exception:
        return False


def wait_health(port: int, timeout: float = 25.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if health_ok(port):
            return True
        time.sleep(0.4)
    return False


def plist_path(label: str) -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{label}.plist"


def read_plist(path: Path) -> dict:
    try:
        with path.open("rb") as f:
            return plistlib.load(f)
    except Exception:
        return {}


def plist_port(path: Path) -> int | None:
    env = (read_plist(path).get("EnvironmentVariables") or {})
    try:
        value = int(env.get("PORT"))
        return value if 1 <= value <= 65535 else None
    except (TypeError, ValueError):
        return None


def log_paths() -> tuple[Path, Path]:
    d = Path.home() / "Library" / "Logs" / "homepage-runtime"
    return d / "out.log", d / "err.log"


def install_service(
    label: str,
    runtime_root: Path,
    manifest: dict,
    config_dir: Path,
    explicit_port: int | None,
    *,
    quiet_log: bool = False,
) -> dict:
    app_dir = runtime_root / "current" / "app"
    node_bin = runtime_root / "current" / "node" / "bin" / "node"
    if not (app_dir / "server.js").is_file() or not node_bin.is_file():
        die(f"运行时没有安装好：{runtime_root}/current")

    plist = plist_path(label)
    old_port = plist_port(plist) if plist.is_file() else None
    if service_loaded(label):
        log(f"停止旧的 launchd 服务（{label}）...")
        bootout(label)

    port = None
    if explicit_port:
        if not port_free(explicit_port):
            die(f"端口 {explicit_port} 被占用。请换一个 PORT 或先停掉占用它的程序。")
        port = explicit_port
    elif old_port and port_free(old_port):
        port = old_port
    else:
        for candidate in range(3003, 3031):
            if port_free(candidate):
                port = candidate
                break
        if port is None:
            die("3003–3030 端口都被占用了，请用 PORT 指定一个空闲端口。")
        if old_port and old_port != port:
            log(f"原端口 {old_port} 被占用，改用 {port}。")

    out_log, err_log = log_paths()
    out_log.parent.mkdir(parents=True, exist_ok=True)
    plist.parent.mkdir(parents=True, exist_ok=True)

    env = {
        "NODE_ENV": "production",
        "PORT": str(port),
        "HOSTNAME": "127.0.0.1",
        "HOMEPAGE_CONFIG_DIR": str(config_dir),
        "HOMEPAGE_ALLOWED_HOSTS": f"localhost:{port},127.0.0.1:{port}",
        "HOME": str(Path.home()),
    }
    data = {
        "Label": label,
        "ProgramArguments": [str(node_bin), str(app_dir / "server.js")],
        "WorkingDirectory": str(app_dir),
        "EnvironmentVariables": env,
        "RunAtLoad": True,
        "KeepAlive": True,
        "ThrottleInterval": 5,
        "ProcessType": "Background",
        "StandardOutPath": str(out_log),
        "StandardErrorPath": str(err_log),
    }
    tmp_plist = plist.with_suffix(".plist.tmp")
    with tmp_plist.open("wb") as f:
        plistlib.dump(data, f, fmt=plistlib.FMT_XML)
    os.replace(tmp_plist, plist)

    # bootstrap 偶发受刚 bootout 的服务影响，重试几次
    last_err = ""
    for attempt in range(5):
        r = launchctl("bootstrap", f"gui/{uid()}", str(plist))
        if r.returncode == 0:
            break
        last_err = (r.stderr or r.stdout or "").strip()
        time.sleep(0.5)
    else:
        die(f"launchctl bootstrap 失败：{last_err}")
    launchctl("enable", f"gui/{uid()}/{label}")
    launchctl("kickstart", "-k", f"gui/{uid()}/{label}")

    if not quiet_log:
        log(f"等待 http://127.0.0.1:{port}{HEALTH_PATH} 就绪 ...")
    if not wait_health(port):
        tail = ""
        try:
            lines = err_log.read_text(encoding="utf-8", errors="replace").splitlines()[-15:]
            tail = "\n".join(lines)
        except OSError:
            pass
        bootout(label)
        die(
            f"服务启动后健康检查超时（已停止，避免反复重启）。\n"
            f"查看日志：{out_log}\n{err_log}\n{tail}"
        )

    return {
        "label": label,
        "plist": str(plist),
        "loaded": service_loaded(label),
        "port": port,
        "out_log": str(out_log),
        "err_log": str(err_log),
    }


def emit_human(summary: dict, action: str) -> None:
    if action == "status":
        print(f"运行时：Homepage {summary.get('version')}（{summary.get('platform')}）")
        print(f"配置目录：{summary.get('config_dir')}")
        print(f"launchd 服务：{summary.get('label')}（{'已加载' if summary.get('loaded') else '未加载'}）")
        print(f"健康检查：{'正常' if summary.get('healthy') else '不通'}")
        if summary.get("url"):
            print(f"URL：{summary['url']}")
        return
    if action == "stop":
        print(f"已停止 launchd 服务：{summary.get('label')}")
        return
    if action == "uninstall":
        print(f"已移除 launchd 服务：{summary.get('label')}（运行时与配置保留）")
        return
    print("Homepage 已就绪")
    print(f"URL：{summary['url']}")
    print(f"运行时：Homepage {summary.get('version')}（{summary.get('platform')}）")
    print(f"配置目录：{summary.get('config_dir')}")
    print(f"launchd 服务：{summary.get('label')}（登录后自动启动，当前{'已加载' if summary.get('loaded') else '未加载'}）")
    print(f"日志：{summary.get('out_log')}\n      {summary.get('err_log')}")
    print("修改 config/services.yaml 后刷新页面即可；settings.yaml 改动后重新运行本脚本。")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Homepage 免安装运行时 bootstrap（macOS / launchd）")
    ap.add_argument(
        "command",
        nargs="?",
        default="install",
        choices=["install", "status", "stop", "uninstall"],
        help="install（默认）/ status / stop / uninstall",
    )
    ap.add_argument("--version", default=os.environ.get("HOMEPAGE_VERSION", ""))
    ap.add_argument("--runtime-file", default="", help="本地运行时包（开发/离线）")
    ap.add_argument("--runtime-url", default="", help="直接指定运行时包 URL")
    ap.add_argument("--sha256", default=os.environ.get("HOMEPAGE_RUNTIME_SHA256", ""), help="运行时包 sha256")
    ap.add_argument("--runtime-dir", default=os.environ.get("HOMEPAGE_RUNTIME_DIR", ""))
    ap.add_argument("--config-dir", default=os.environ.get("HOMEPAGE_CONFIG_DIR", ""))
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "0") or 0))
    ap.add_argument("--label", default=os.environ.get("HOMEPAGE_SERVICE_LABEL", "") or DEFAULT_LABEL)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    platform = platform_id()
    runtime_root = (
        Path(args.runtime_dir).expanduser()
        if args.runtime_dir
        else Path.home() / "Library" / "Application Support" / "HomepageRuntime"
    )
    config_dir = (
        Path(args.config_dir).expanduser()
        if args.config_dir
        else Path(os.environ.get("HOMEPAGE_CONFIG_DIR") or (ROOT / "config"))
    ).resolve()
    label = args.label
    plist = plist_path(label)

    def build_status(healthy: bool, port: int | None, manifest: dict | None, loaded: bool) -> dict:
        return {
            "ok": healthy,
            "action": args.command,
            "url": f"http://localhost:{port}" if port else "",
            "port": port,
            "version": (manifest or {}).get("homepage_version"),
            "platform": platform,
            "runtime_dir": str(runtime_root),
            "config_dir": str(config_dir),
            "label": label,
            "plist": str(plist),
            "loaded": loaded,
            "healthy": healthy,
            "out_log": str(log_paths()[0]),
            "err_log": str(log_paths()[1]),
        }

    if args.command == "status":
        manifest = None
        cur = runtime_root / "current"
        try:
            manifest = json.loads((cur / "manifest.json").read_text(encoding="utf-8"))
        except Exception:
            pass
        loaded = service_loaded(label)
        port = plist_port(plist) if plist.is_file() else None
        healthy = bool(port and health_ok(port))
        summary = build_status(healthy, port, manifest, loaded)
        if args.json:
            print(json.dumps(summary, ensure_ascii=False, indent=2))
        else:
            emit_human(summary, "status")
        return 0 if healthy else 1

    if args.command in ("stop", "uninstall"):
        was_loaded = service_loaded(label)
        if was_loaded:
            bootout(label)
        if args.command == "uninstall" and plist.is_file():
            plist.unlink()
        summary = build_status(False, None, None, service_loaded(label))
        summary["ok"] = True
        if args.json:
            print(json.dumps(summary, ensure_ascii=False, indent=2))
        else:
            emit_human(summary, args.command)
        return 0

    # install
    if not config_dir.is_dir():
        die(f"找不到配置目录：{config_dir}（先在本仓库生成 config/，或用 --config-dir 指定）")

    release = read_release_file()
    version = args.version or str(release.get("version") or "") or DEFAULT_VERSION

    runtime = Runtime(runtime_root, platform)
    manifest, source = runtime.ensure(version, args.runtime_file, args.runtime_url, args.sha256)
    log(f"运行时来源：{source}")

    service = install_service(label, runtime_root, manifest, config_dir, args.port or None)
    healthy = health_ok(service["port"])
    port = service["port"]
    summary = build_status(healthy, port, manifest, service_loaded(label))
    summary.update(
        {
            "runtime_source": source,
            "out_log": service["out_log"],
            "err_log": service["err_log"],
        }
    )
    if args.json:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    else:
        emit_human(summary, "install")
    return 0 if healthy else 1


if __name__ == "__main__":
    sys.exit(main())
