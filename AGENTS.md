# AGENTS.md — 用本地 Agent 初始化 Homepage

这个仓库是一套 Homepage 配置（含自建搜索、多环境下拉、个人配置编辑器）。本文件给本地 AI Agent 读：
用**用户自己的浏览器历史**生成 `config/services.yaml`，然后在本机启动，让用户打开 page 确认。

**本流程不用 Docker，也不需要用户安装 Node.js / pnpm / git**：Node 由 bootstrap 下载的运行时自带；
用户机器只需要 Python 3。

## 硬性规则（先读）

- **没有用户明确同意，不得读取浏览器历史。** 文件在 `scripts/history-top.py`；`--list` 只列位置，
  不带 `--consented` 不会读取访问记录。
- **只读、只本地。** 只通过 `scripts/history-top.py` 读历史：它把历史库复制到临时目录后查询并删除，
  不联网、不写仓库、只输出站点 origin（`scheme://host[:port]`，不含路径/查询/片段）、标题、访问次数。
  不要自己写 SQL 去读原始 URL/路径，也不要读取密码、Cookie、表单或网页内容。
- **隐私必须如实说明。** 本项目本身不收集、不上传、不保存这些数据；但统计结果会显示在当前对话里，
  由你（用户正在使用的 Agent）处理——如果用户用的是云端模型，这部分内容会按所用 Agent/模型服务的
  隐私政策处理。不要承诺"绝对不会上传"。
- **不要改系统设置。** Safari 历史库读不到（通常是缺"完全磁盘访问权限"）时只提示用户；
  不要自动改权限。不要动浏览器数据文件。
- **不要覆盖已有配置而不问。** 如果 `config/services.yaml` 已有用户之前配置的站点，
  展示会覆盖、脚本会自动备份，得到确认后再加 `--force`。
- **不要用 Docker 路径**（本流程不依赖 Docker，也不需要安装任何客户端）。

## 步骤 0：检查环境

```bash
python3 --version
```

用户机器上**只需要 Python 3**（Node 由 `bootstrap.py` 下载的运行时自带，不需要 Docker/Node/pnpm）。
若没有 python3，告诉用户需要安装（macOS 可按提示装 Xcode Command Line Tools），不要静默安装系统软件。
macOS 是第一版支持平台（Chrome / Edge / Arc / Brave / Chromium / Vivaldi / Firefox / Safari）。

## 步骤 1：征求同意（必须由用户明确回复）

1. 先运行 `python3 scripts/history-top.py --list`，把发现的浏览器/配置告诉用户（这一步不读访问记录）。
2. 把下面的话发给用户，等明确同意：

> 我可以在本机读取你的这些浏览器历史并统计最近 90 天的高频站点：<列出发现的浏览器/配置>。
> 读取是**只读**的：脚本把历史库复制到临时目录查询后删除，不联网、不写仓库；
> 只输出站点地址（scheme://host[:port]，不含路径和查询）、页面标题和访问次数；
> 不会读取密码、Cookie、表单或网页内容。
> 统计结果会显示在当前对话里，由你正在使用的 Agent 处理；如果你用的是云端模型，
> 这部分摘要会按对应 Agent/模型服务的隐私政策处理。本项目本身不收集、不上传、不保存这些数据。
> 是否同意？

用户同意后再继续。用户拒绝就转"手动输入站点"：请用户直接给站点地址（或按编号列表手动提供），
后续步骤相同，不要运行读取历史的命令。

## 步骤 2：读取并列出候选

```bash
python3 scripts/history-top.py --consented --days 90 --top 40 --json
```

（用户同意时指定了浏览器的话，用 `--only chrome,arc` 收窄；默认统计所有发现的历史库。）

拿到的 JSON 每项是：`{"origin": "...", "host": "...", "title": "...", "visits": N}`。

**把结果原样整理成编号列表**展示给用户，例如：

```
1. https://github.com — GitHub (123)
2. https://jira.example.com — Jira (87)
```

说明这是最近 90 天、访问次数；不要编造站点、不要展示未选中的访客细节。
让用户回复编号勾选；用户也可以补充手动站点或排除某些项。**只保留用户勾选的站点进入下一步**。

## 步骤 3：分组并生成 config/services.yaml

1. 根据站点用途给用户一个简短的分组草稿（如：工作 / 开发 / 协作 / 文档 / 设计 / 运维 / 学习 / 娱乐 / 其他）。
   可以在对话里先给草稿，不必为分组再单独等一轮确认；但覆盖已有 `config/services.yaml` 前要确认。
2. 为每个站点起一个短名称（`name`），`href` 用站点 origin（例如 `https://github.com/`，原样保留 scheme/端口）。
   内网/IP 地址的历史 origin 如果是 `http://`，继续用 `http://`；不要擅自改成 https。
   `icon` 可以先用默认，之后用户要调整再改；`description` 可选。
3. 把分组写成临时 JSON（放系统临时目录，不要提交进仓库），格式示例：

```json
{
  "groups": [
    {
      "name": "开发",
      "services": [
        {"name": "GitHub", "href": "https://github.com/", "title": "GitHub", "aliases": ["github"]},
        {"name": "Jira", "href": "https://jira.example.com/", "title": "Jira", "aliases": ["jira"]}
      ]
    }
  ]
}
```

4. 运行脚本（已在仓库根目录时）：

```bash
python3 scripts/make-config.py --input /tmp/selections.json --force
```

脚本会写 `config/services.yaml`；`--force` 时若已有文件会先备份成 `services.yaml.bak-时间戳`。
没有 `--force` 且文件已存在时脚本会拒绝覆盖——先问用户。

> `scripts/make-config.py` 只写 `config/services.yaml`，不碰其他配置；想直接手写 YAML 也可以，
> 但要保持 Homepage 的 services 结构并确认 `HOMEPAGE_CONFIG_DIR` 指向本仓库的 `config/`。

## 步骤 4：启动并让用户确认

```bash
python3 scripts/bootstrap.py --json
```

它会（幂等，可反复运行）：

- 下载并校验 `runtime-release.json` 里配置的预构建运行时（Homepage + 内置 Node）到
  `~/Library/Application Support/HomepageRuntime/`，解压并切到 `current`；
- 安装/刷新用户级 launchd 服务 `~/Library/LaunchAgents/com.homepage.runtime.plist`
  （登录后自动启动，不需要装客户端 App），并启动；
- 等待 `/api/healthcheck` 通过；默认用 3003，被占用会自动换空闲端口，**以 JSON 输出的 `url` 为准**；
- 输出运行时版本、配置目录、日志路径、服务状态。

拿到 `url` 后让用户打开它（不要假定一定是 3003，把输出里的实际 URL 给用户）。然后提示用户：

- 任意字母/数字键、`⌘K`/`Ctrl+K`、或在空白处按 `/` 可以打开搜索
- `↑↓` 选择、`Enter` 打开；`Esc` 关闭
- 多环境站点悬停在卡片上可直接选环境
- 右下角 `⚙` 可以编辑个人配置
- 如果页面还是旧内容，刷新一次

常用命令：

```bash
python3 scripts/bootstrap.py status      # 服务/运行时/健康检查状态
python3 scripts/bootstrap.py stop        # 暂时停止（登录后仍会自启）
python3 scripts/bootstrap.py uninstall   # 移除登录自启服务（运行时和配置保留）
```

如果 `bootstrap.py` 提示"运行时包尚未发布"（`runtime-release.json` 的 url 为空）：
告诉用户需要先发布运行时；本地开发/离线验证才用
`python3 scripts/bootstrap.py --runtime-file <dist/...tar.gz>`，或 `bash scripts/setup-local.sh` + `bash scripts/run-local.sh`
（源码构建兜底，需 Node/pnpm，只在用户同意时使用，不要改用 Docker）。

用户说"这不是我要的 / 改一下"时，直接改 `config/services.yaml`（重新跑 `make-config.py` 也可以），
页面刷新即生效，搜索索引会自动重建；继续对话迭代。
`config/settings.yaml`（标题、主题、布局、`quicklaunch`）改动后需要重启：重新运行
`python3 scripts/bootstrap.py` 即可（会重启 launchd 服务）。

## 故障排查

- **读不到历史 / Safari 报权限错误**：Safari 通常需要在 系统设置 → 隐私与安全性 →
  完全磁盘访问权限 里给终端/Agent 授权；不授权就跳过 Safari，或请用户手动给站点。
- **`history-top.py` 输出为空**：可能 90 天窗口内无记录；请用户在对话里手动给站点（不要擅自扩大读取范围）。
- **bootstrap 下载运行时很慢/失败**：确认网络能访问 `runtime-release.json` 里的地址后重试即可，命令是幂等的；
  失败不会破坏已安装的运行时/配置。
- **健康检查超时**：脚本已停止服务避免反复重启；查看输出给出的日志路径
  （`~/Library/Logs/homepage-runtime/{out,err}.log`），把关键错误告诉用户，不要自动改系统设置。
- **缺少 pnpm（仅源码兜底路径需要）**：`corepack enable` 或 `npm i -g pnpm`（先征得用户同意再执行）。
- **首次 `setup-local.sh` 很慢 / 构建失败（仅开发兜底）**：把关键错误发给用户，不要自动删除 `.homepage-app` 或升级版本。
- **想以后升级 Homepage**：维护者更新 `runtime-release.json` 的版本/url/sha256 后重新 `bootstrap.py`；
  （仅开发兜底）改 `scripts/setup-local.sh` 的 `HOMEPAGE_VERSION`，重新 `setup-local.sh`，再确认页面和搜索正常。
