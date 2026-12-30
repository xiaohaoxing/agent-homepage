# Agent Homepage

把浏览器里最常访问的网站，交给本地 AI Agent 变成你自己的浏览器主页。

不用 Docker、不用手动装 Node/pnpm、没有客户端 App：把下面这段 Prompt 发给能执行 shell 的本地编码 Agent。它会申请读取本机浏览记录的**只读**权限，列出高频站点让你勾选，生成配置，下载预构建运行时并用用户级 launchd 服务启动；重启电脑后也会自动可用。

## 给 Agent 的 Prompt（复制这段）

```text
帮我把 Homepage 配置项目克隆到本地并完成初始化：
- 仓库地址：https://github.com/xiaohaoxing/agent-homepage.git
- 目标目录：~/homepage

请先读仓库根目录的 AGENTS.md 并严格按它的步骤执行：
1. 读取浏览器历史前先列出现有浏览器，并向我明确申请同意；说明只读、本地、会出现在当前对话里的内容。
2. 统计最近 90 天的高频站点，列出来让我勾选编号；只用我勾选的站点。
3. 自动分组生成 config/services.yaml。
4. 按 AGENTS.md 用 scripts/bootstrap.py 下载并校验预构建运行时、安装用户级 launchd 登录自启并启动，把实际访问地址给我打开确认；之后继续对话修改并刷新生效。
```

初始化完成后，打开 Agent 给出的地址（默认 `http://localhost:3003`，被占用会自动换空闲端口）就能看到自己的主页。

## 需要什么

- macOS（第一版支持）
- 一个能执行 shell、读写文件的本地编码 Agent
- Python 3（macOS 若没有，按提示安装 Xcode Command Line Tools）
- **不需要 Docker / Node / pnpm**：运行时由 `scripts/bootstrap.py` 下载，内含 Node

## 隐私

读取和统计由本机 `scripts/history-top.py` 完成，只读：先把历史库（连同 `-wal`/`-shm`）复制到临时目录再查询，结束后删除；不联网、不写仓库。它只输出站点 origin（`scheme://host[:port]`，不含路径/查询/片段）、页面标题和访问次数；不读密码、Cookie、表单或网页内容。不带 `--consented` 时不会读取访问记录，`--list` 只列浏览器历史库位置。

统计结果只显示在你与当前 Agent 的对话里，由你使用的 Agent/模型服务按其隐私政策处理；本项目不收集、不上传、不保存你的浏览记录。Safari 历史通常需要在系统设置里给终端/Agent 授予「完全磁盘访问权限」。

## 页面里有什么

- **自建搜索**：任意字母/数字键、`⌘K`/`Ctrl+K`、`/` 唤起；按标题、域名、路径、hash、别名搜索；`↑↓` 选择、`Enter` 打开、`Esc` 关闭；搜不到站点时底部固定有 Google 兜底
- **多环境卡片**：同一平台的多个环境收进一张卡，悬停弹出下拉；每个环境在搜索里也是独立结果，按 `weight` 排序（默认 Prod > QA > Stage），`extraUrls` 可覆盖权重
- **个人配置**：右下角 `⚙` 可以打开/编辑/保存本地 `nav-*.json`，增删标签、分组、卡片、别名和多环境（File System Access API，需要 Chromium 内核浏览器 + localhost/HTTPS）
- **卡片跳转**：默认当前标签页打开，带 Cmd/Ctrl 点击或中键新开标签；带淡出/淡入过渡，系统开启减少动态效果时自动关闭

## 配置与文件

| 文件 | 作用 |
|---|---|
| `config/services.yaml` | 站点分组、卡片、链接、别名、多环境 `extraUrls`（Agent 初始化时生成；仓库里带一份示例） |
| `config/settings.yaml` | 标题、主题、语言、布局、`target`、`quicklaunch.disabled` |
| `config/widgets.yaml` | 顶部 resources / datetime 组件 |
| `config/custom.js` | 自建搜索、多环境下拉、个人配置编辑器、跳转过渡 |
| `scripts/history-top.py` | 本机浏览历史聚合（只读） |
| `scripts/make-config.py` | 由勾选站点生成 `config/services.yaml` |
| `scripts/bootstrap.py` | Agent 入口：下载校验运行时、安装 launchd 服务、健康检查 |
| `scripts/build-runtime.sh` | 维护者打包运行时（Homepage + 内置 Node） |
| `runtime-release.json` | 运行时包下载地址与 sha256 |
| `AGENTS.md` | Agent 初始化执行手册 |

### 运行时与自启动

- `python3 scripts/bootstrap.py`：按 `runtime-release.json` 下载并校验预构建运行时（当前固定 Homepage v2.8.0 + 内置 Node），解压到 `~/Library/Application Support/HomepageRuntime/`，安装用户级 launchd 服务 `~/Library/LaunchAgents/com.homepage.runtime.plist`（登录后自动启动），等待 `/api/healthcheck` 通过后输出实际访问地址（默认 3003，被占用自动换端口）
- 用户不需要安装 Docker / Node / pnpm，不会出现客户端 App 或终端窗口；配置仍在仓库的 `config/`
- 生命周期：`python3 scripts/bootstrap.py status|stop|uninstall`
- 日志：`~/Library/Logs/homepage-runtime/{out,err}.log`
- 修改 `config/services.yaml` 后刷新页面即可；`config/settings.yaml` 修改后重新运行 `python3 scripts/bootstrap.py`
- 新标签页跳转可用配套扩展 [newtab-target](https://github.com/xiaohaoxing/newtab-target)（可选）

### 维护者：发布运行时

```bash
bash scripts/build-runtime.sh
```

产物在 `dist/`。`.github/workflows/runtime.yml` 会在推送 `runtime-v*` tag 时构建并挂到 GitHub Release；把 `url` 与 `sha256` 填进 `runtime-release.json` 即可。也可以手动上传 `dist/homepage-runtime-*.tar.gz` 和 `.sha256`，然后填 `runtime-release.json`。

GitHub 托管的 macOS arm64 runner 有时排队较久：在 Actions 里手动触发 workflow 时可把 `runner` 选为 `self-hosted`（需要自己注册 arm64 macOS runner），默认仍用 `macos-15`。

本地开发/离线安装：

```bash
python3 scripts/bootstrap.py --runtime-file dist/homepage-runtime-v2.8.0-darwin-arm64.tar.gz
# 没有预构建运行时可用源码兜底（需要 Node 22+、pnpm、git）：
bash scripts/setup-local.sh && bash scripts/run-local.sh
```

## License

本仓库的配置与脚本采用 MIT License，见 [LICENSE](LICENSE)。
基础来自 [gethomepage/homepage](https://github.com/gethomepage/homepage)（Apache-2.0），本项目只分发其预构建运行时并通过配置/脚本扩展。
