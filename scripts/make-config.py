#!/usr/bin/env python3
"""把用户勾选/分组后的站点写成 Homepage 的 config/services.yaml。

输入（JSON）两种形式都支持：

1) 简单列表（未分组时自动放进「常用站点」）：
[
  {"name": "GitHub", "href": "https://github.com/", "group": "开发", "title": "GitHub"}
]

2) 带分组：
{"groups": [
  {"name": "开发", "services": [
    {"name": "GitHub", "href": "https://github.com/", "description": "GitHub",
     "icon": "mdi-web", "aliases": ["github"]}
  ]}
]}

站点可带 host 而不带 href，此时默认 https://host/（IPv4/带端口的内网地址默认 http://）。
这个脚本不联网、不读浏览器数据；只在本地写配置文件。
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

DEFAULT_ICON = "mdi-web-#64748b"
DEFAULT_GROUP = "常用站点"
IP_RE = re.compile(r"^(?:\d{1,3}\.){3}\d{1,3}$")


def die(msg: str) -> None:
    print(msg, file=sys.stderr)
    raise SystemExit(2)


def q(value: str) -> str:
    return json.dumps(str(value), ensure_ascii=False)


def parse_groups(data) -> list[dict]:
    if isinstance(data, dict) and isinstance(data.get("groups"), list):
        raw_groups = data["groups"]
    elif isinstance(data, list):
        # 按第一个出现的 group 顺序聚合，保持输入顺序
        grouped: dict[str, list] = {}
        for item in data:
            if not isinstance(item, dict):
                continue
            gname = str(item.get("group") or item.get("category") or DEFAULT_GROUP).strip() or DEFAULT_GROUP
            grouped.setdefault(gname, []).append(item)
        raw_groups = [{"name": k, "services": v} for k, v in grouped.items()]
    else:
        die("输入 JSON 需要是站点数组，或 {\"groups\": [...]}")

    out = []
    for g in raw_groups:
        if not isinstance(g, dict):
            continue
        gname = str(g.get("name") or "").strip()
        if not gname:
            die("分组缺少 name")
        services = g.get("services")
        if not isinstance(services, list) or not services:
            continue
        out.append({"name": gname, "services": services})
    if not out:
        die("没有任何站点/分组")
    return out


def build_service(raw: dict, where: str) -> dict:
    if not isinstance(raw, dict):
        die(f"{where}：站点必须是对象")

    host = str(raw.get("host") or "").strip().lower()
    href = str(raw.get("href") or raw.get("url") or "").strip()
    if not href:
        origin = str(raw.get("origin") or "").strip()
        if origin:
            href = origin
        elif host:
            scheme = "http" if (IP_RE.match(host) or ":" in host) else "https"
            href = f"{scheme}://{host}/"
    if not href:
        die(f"{where}：缺少 href（或 origin/host）")
    parts = urlsplit(href)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        die(f"{where}：href 不是有效的 http(s) 地址：{href}")

    title = str(raw.get("title") or "").strip()
    name = str(raw.get("name") or "").strip()
    if not name:
        name = title if title and len(title) <= 60 else (parts.hostname or href)
    if not name:
        die(f"{where}：缺少 name")

    description = raw.get("description")
    if description is None:
        description = title if title and title != name else ""
    description = str(description).strip()

    icon = str(raw.get("icon") or DEFAULT_ICON).strip() or DEFAULT_ICON

    aliases_raw = raw.get("aliases") or []
    if isinstance(aliases_raw, str):
        aliases_raw = re.split(r"[,，]", aliases_raw)
    aliases = []
    for a in aliases_raw if isinstance(aliases_raw, list) else []:
        s = str(a).strip()
        if s and s not in aliases:
            aliases.append(s)
    if not aliases and host:
        label = host.split(".")[0]
        if label and label != name.lower():
            aliases = [label]

    return {
        "name": name,
        "href": href,
        "icon": icon,
        "description": description,
        "aliases": aliases,
        "host": (parts.hostname or "").lower(),
    }


def render_yaml(groups: list[dict]) -> str:
    lines = [
        "# Homepage 服务卡片（由 scripts/make-config.py 生成；可直接编辑，保存后刷新页面生效）",
        "# 文档: https://gethomepage.dev/configs/services/",
        "",
    ]
    for g in groups:
        lines.append(f"- {q(g['name'])}:")
        for svc in g["services"]:
            lines.append(f"    - {q(svc['name'])}:")
            lines.append(f"        icon: {q(svc['icon'])}")
            if svc["description"]:
                lines.append(f"        description: {q(svc['description'])}")
            lines.append(f"        href: {q(svc['href'])}")
            if svc["aliases"]:
                lines.append(
                    "        aliases: " + json.dumps(svc["aliases"], ensure_ascii=False)
                )
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="生成 Homepage 的 config/services.yaml")
    ap.add_argument("--input", required=True, help="输入 JSON 文件路径；- 表示从标准输入读取")
    ap.add_argument("--out", default="", help="输出文件，默认 config/services.yaml")
    ap.add_argument(
        "--force",
        action="store_true",
        help="输出文件已存在时覆盖（会先自动备份为 *.bak-时间戳）",
    )
    args = ap.parse_args(argv)

    root = Path(__file__).resolve().parent.parent
    out = Path(args.out) if args.out else root / "config" / "services.yaml"

    if args.input == "-":
        raw_text = sys.stdin.read()
    else:
        try:
            raw_text = Path(args.input).read_text(encoding="utf-8")
        except OSError as e:
            die(f"读取输入失败：{e}")
    try:
        data = json.loads(raw_text)
    except json.JSONDecodeError as e:
        die(f"输入 JSON 解析失败：{e}")

    raw_groups = parse_groups(data)

    groups = []
    seen_hosts: dict[str, str] = {}
    for g in raw_groups:
        group = {"name": g["name"], "services": []}
        seen_names = set()
        for i, raw in enumerate(g["services"], 1):
            svc = build_service(raw, f"分组「{g['name']}」第 {i} 个站点")
            key = svc["host"] or svc["href"]
            if key in seen_hosts:
                die(f"站点重复：{svc['href']}（已在分组「{seen_hosts[key]}」中出现）")
            seen_hosts[key] = g["name"]
            if svc["name"] in seen_names:
                die(f"分组「{g['name']}」里站点重名：{svc['name']}")
            seen_names.add(svc["name"])
            group["services"].append(svc)
        groups.append(group)

    yaml_text = render_yaml(groups)

    if out.exists() and not args.force:
        die(
            f"{out} 已存在。确认覆盖请加 --force（会先备份原文件）；"
            "如不想覆盖，可用 --out 指定其他路径。"
        )
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        backup = out.with_name(out.name + ".bak-" + time.strftime("%Y%m%d-%H%M%S"))
        shutil.copy2(out, backup)
        print(f"已备份原文件：{backup}")
    out.write_text(yaml_text, encoding="utf-8")

    n = sum(len(g["services"]) for g in groups)
    print(f"已写入 {out}：{len(groups)} 个分组，{n} 个站点")
    return 0


if __name__ == "__main__":
    sys.exit(main())
