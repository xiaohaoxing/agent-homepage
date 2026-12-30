#!/usr/bin/env python3
"""统计本机 macOS 浏览器的高频网站（只读、本地、无网络）。

- 只读：先把历史库（连同 -wal/-shm）复制到临时目录再查询，不改浏览器原文件。
- 本地：不联网、不写仓库；临时目录随进程结束删除。
- 最小化输出：只输出站点 origin（scheme://host[:port]，不含路径/查询/片段）、
  页面标题、访问次数。
- 必须先征得用户明确同意，再带 --consented 运行才会读取访问记录；
  --list 只列出发现的历史库位置，不读取任何访问记录。

用法：
  python3 scripts/history-top.py --list
  python3 scripts/history-top.py --consented --days 90 --top 40 --json
"""
from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

# macOS 上 Chromium 系浏览器的用户数据目录（相对 ~/Library/Application Support）
CHROMIUM_BROWSERS = {
    "chrome": "Google/Chrome",
    "edge": "Microsoft Edge",
    "arc": "Arc/User Data",
    "brave": "BraveSoftware/Brave-Browser",
    "chromium": "Chromium",
    "vivaldi": "Vivaldi",
}

# 浏览器历史里常见的搜索引擎站点：默认过滤掉（搜索关键词的标题也没有做首页卡片的价值）
SEARCH_HOSTS = {
    "google.com", "google.com.hk", "google.co.jp", "google.co.uk", "google.ca",
    "google.com.au", "google.de", "google.fr", "google.com.tw", "google.com.sg",
    "bing.com", "cn.bing.com", "baidu.com", "duckduckgo.com", "yandex.com",
    "yandex.ru", "ya.ru", "sogou.com", "so.com", "ecosia.org", "startpage.com",
    "qwant.com", "search.brave.com",
}

WARNED: set[str] = set()


def warn(msg: str) -> None:
    if msg not in WARNED:
        WARNED.add(msg)
        print(f"[warn] {msg}", file=sys.stderr)


def discover_profiles() -> list[dict]:
    """只查文件位置，不打开数据库。"""
    if sys.platform != "darwin":
        warn("第一版只支持 macOS；当前系统不是 macOS。")
        return []

    profiles: list[dict] = []
    support = Path.home() / "Library" / "Application Support"

    for browser, rel in CHROMIUM_BROWSERS.items():
        base = support / rel
        if not base.is_dir():
            continue
        try:
            entries = sorted(p for p in base.iterdir() if p.is_dir())
        except OSError as e:
            warn(f"{browser} 目录读取失败：{e}")
            continue
        for prof in entries:
            db = prof / "History"
            if db.is_file():
                profiles.append(
                    {"browser": browser, "profile": prof.name, "path": db, "kind": "chromium"}
                )

    ff_base = support / "Firefox" / "Profiles"
    if ff_base.is_dir():
        try:
            entries = sorted(p for p in ff_base.iterdir() if p.is_dir())
        except OSError:
            entries = []
        for prof in entries:
            db = prof / "places.sqlite"
            if db.is_file():
                profiles.append(
                    {"browser": "firefox", "profile": prof.name, "path": db, "kind": "firefox"}
                )

    safari = Path.home() / "Library" / "Safari" / "History.db"
    if safari.is_file():
        profiles.append({"browser": "safari", "profile": "default", "path": safari, "kind": "safari"})

    return profiles


def _copy_db(src: Path, td: str) -> Path:
    dst = Path(td) / src.name
    shutil.copy2(src, dst)
    for suffix in ("-wal", "-shm"):
        side = Path(str(src) + suffix)
        if side.is_file():
            try:
                shutil.copy2(side, str(dst) + suffix)
            except OSError:
                pass
    return dst


def _chromium_rows(conn: sqlite3.Connection, days: int) -> list[tuple]:
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if "urls" not in tables:
        return []
    ucols = {r[1] for r in conn.execute("PRAGMA table_info(urls)")}
    hidden = " AND u.hidden = 0" if "hidden" in ucols else ""
    # Chrome 时间戳：自 1601-01-01 起的微秒
    since = int((time.time() - days * 86400 + 11644473600) * 1_000_000)
    if "visits" in tables:
        sql = (
            "SELECT u.url, COALESCE(u.title, ''), COUNT(*) AS c "
            "FROM visits v JOIN urls u ON u.id = v.url "
            "WHERE v.visit_time >= ?" + hidden + " GROUP BY u.id"
        )
        return conn.execute(sql, (since,)).fetchall()
    if "visit_count" in ucols and "last_visit_time" in ucols:
        sql = "SELECT url, COALESCE(title, ''), visit_count FROM urls WHERE last_visit_time >= ?"
        return conn.execute(sql, (since,)).fetchall()
    return []


def _firefox_rows(conn: sqlite3.Connection, days: int) -> list[tuple]:
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not {"moz_places", "moz_historyvisits"} <= tables:
        return []
    # Firefox visit_date：Unix 微秒
    since = int((time.time() - days * 86400) * 1_000_000)
    return conn.execute(
        "SELECT p.url, COALESCE(p.title, ''), COUNT(*) "
        "FROM moz_historyvisits v JOIN moz_places p ON p.id = v.place_id "
        "WHERE v.visit_date >= ? GROUP BY p.id",
        (since,),
    ).fetchall()


def _safari_rows(conn: sqlite3.Connection, days: int) -> list[tuple]:
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not {"history_items", "history_visits"} <= tables:
        return []
    icols = {r[1] for r in conn.execute("PRAGMA table_info(history_items)")}
    vcols = {r[1] for r in conn.execute("PRAGMA table_info(history_visits)")}
    if "url" not in icols:
        return []
    title_expr = "v.title" if "title" in vcols else ("i.title" if "title" in icols else "''")
    join = "v.history_item" if "history_item" in vcols else None
    if not join or "visit_time" not in vcols:
        return []
    # Safari/Core Data 时间：自 2001-01-01 起的秒
    since = time.time() - 978307200 - days * 86400
    return conn.execute(
        f"SELECT i.url, COALESCE({title_expr}, ''), COUNT(*) "
        f"FROM history_visits v JOIN history_items i ON i.id = {join} "
        "WHERE v.visit_time >= ? GROUP BY i.id",
        (since,),
    ).fetchall()


def read_rows(entry: dict, days: int) -> list[tuple]:
    path: Path = entry["path"]
    try:
        with tempfile.TemporaryDirectory(prefix="history-top-") as td:
            db = _copy_db(path, td)
            conn = sqlite3.connect(str(db))
            try:
                if entry["kind"] == "chromium":
                    return _chromium_rows(conn, days)
                if entry["kind"] == "firefox":
                    return _firefox_rows(conn, days)
                if entry["kind"] == "safari":
                    return _safari_rows(conn, days)
                return []
            finally:
                conn.close()
    except (sqlite3.Error, OSError) as e:
        if entry["browser"] == "safari":
            warn(
                "Safari 历史库读取失败（通常需要在 系统设置 → 隐私与安全性 → 完全磁盘访问权限 里"
                f"给终端/Agent 授权后重试；本脚本不会改系统设置）：{e}"
            )
        else:
            warn(f"{entry['browser']}/{entry['profile']} 历史库读取失败：{e}")
        return []


def normalize_origin(url: str) -> tuple[str, str] | None:
    """返回 (origin, host)；origin 只保留 scheme + host[:port]，不含路径/查询/片段。"""
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    if parts.scheme not in ("http", "https"):
        return None
    host = (parts.hostname or "").lower().rstrip(".")
    if not host:
        return None
    if host.startswith("www."):
        host = host[4:]
    if host in ("localhost", "127.0.0.1", "::1"):
        return None
    try:
        port = parts.port
    except ValueError:
        return None
    default_port = 443 if parts.scheme == "https" else 80
    netloc = host if port is None or port == default_port else f"{host}:{port}"
    return f"{parts.scheme}://{netloc}", host


def normalize_title(title: str) -> str:
    t = " ".join(str(title or "").split())
    return t[:120]


def aggregate(profiles: list[dict], days: int, include_search: bool) -> list[dict]:
    sites: dict[str, dict] = {}
    for entry in profiles:
        rows = read_rows(entry, days)
        for url, title, count in rows:
            parsed = normalize_origin(url)
            if not parsed:
                continue
            origin, host = parsed
            if not include_search and host in SEARCH_HOSTS:
                continue
            try:
                n = int(count or 0)
            except (TypeError, ValueError):
                n = 0
            if n <= 0:
                continue
            rec = sites.get(origin)
            if rec is None:
                rec = {"origin": origin, "host": host, "visits": 0, "titles": Counter()}
                sites[origin] = rec
            rec["visits"] += n
            t = normalize_title(title)
            if t:
                rec["titles"][t] += n

    out = []
    for rec in sites.values():
        titles = rec["titles"]
        title = titles.most_common(1)[0][0] if titles else ""
        out.append(
            {"origin": rec["origin"], "host": rec["host"], "title": title, "visits": rec["visits"]}
        )
    out.sort(key=lambda r: (-r["visits"], r["host"]))
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="统计本机 macOS 浏览器高频网站（只读、本地）")
    ap.add_argument("--list", action="store_true", help="只列出发现的历史库位置，不读取访问记录")
    ap.add_argument(
        "--consented",
        action="store_true",
        help="用户已明确同意读取浏览历史；没有这个参数不会读取访问记录",
    )
    ap.add_argument("--days", type=int, default=90, help="只看最近 N 天（默认 90）")
    ap.add_argument("--top", type=int, default=40, help="最多输出 N 个站点（默认 40）")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    ap.add_argument(
        "--only",
        default="",
        help="只读指定浏览器，逗号分隔：chrome,edge,arc,brave,chromium,vivaldi,firefox,safari",
    )
    ap.add_argument(
        "--include-search-engines",
        action="store_true",
        help="不默认过滤搜索引擎站点",
    )
    args = ap.parse_args(argv)

    if args.days < 1 or args.top < 1:
        print("--days 和 --top 必须大于 0", file=sys.stderr)
        return 2

    only = {x.strip().lower() for x in args.only.split(",") if x.strip()}
    profiles = discover_profiles()
    if only:
        profiles = [p for p in profiles if p["browser"] in only]

    if args.list:
        if args.json:
            print(
                json.dumps(
                    [
                        {"browser": p["browser"], "profile": p["profile"], "path": str(p["path"])}
                        for p in profiles
                    ],
                    ensure_ascii=False,
                    indent=2,
                )
            )
        else:
            if not profiles:
                print("没有发现可读的浏览器历史库。", file=sys.stderr)
            for p in profiles:
                print(f"{p['browser']}\t{p['profile']}\t{p['path']}")
        print("（只列出历史库位置，未读取访问记录）", file=sys.stderr)
        return 0

    if not args.consented:
        print(
            "读取浏览历史前需要用户明确同意。获得同意后再加 --consented 运行；"
            "只想查看会发现哪些浏览器历史库可以用 --list。",
            file=sys.stderr,
        )
        return 2

    if not profiles:
        print("没有发现可读的浏览器历史库。", file=sys.stderr)
        return 1

    rows = aggregate(profiles, args.days, args.include_search_engines)
    rows = rows[: args.top]
    print(
        f"统计窗口：最近 {args.days} 天；读取 {len(profiles)} 个浏览器配置；"
        f"输出 {len(rows)} 个站点（仅 origin/标题/访问次数，不含路径与查询）",
        file=sys.stderr,
    )

    if args.json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
    else:
        if not rows:
            print("（没有符合条件的历史记录）")
        for i, r in enumerate(rows, 1):
            title = f" — {r['title']}" if r["title"] else ""
            print(f"{i:>2}. {r['origin']}{title} ({r['visits']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
