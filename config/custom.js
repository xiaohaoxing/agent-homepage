// ============================================================
// 工作台增强（Homepage 原生加载 config/custom.js）
// ------------------------------------------------------------
// 1) 空间分页：可来自个人配置文件（右下角 ⚙），没配置时用默认 SPACES
//      切换走 URL 参数，Chrome 记历史，可以直接收藏某个空间
//        ?space=work  → 公司站点（默认）
//
// 2) 个人配置（每人一套）：右下角 ⚙ → 选一个本地 JSON，页面按它渲染；
//      编辑后写回同一个文件（File System Access API，仅 Chromium + localhost/HTTPS）
//
// 3) 自带搜索：标题 + 域名 + 路径 + hash 都能搜
//      ⌘K / Ctrl+K、或输入框外按 /、或直接按任意字母唤起
//
// 4) 多环境卡片：同一平台的多个环境收进一张卡，悬停展开下拉
//      配置在 services.yaml 的 extraUrls（默认导航）或个人配置的 extraUrls
//      环境权重默认 prod > qa > stage：参与搜索排序，也决定下拉顺序
//
// 5) 跳转：同标签页点击立即跳转（不再等待淡出动画）；新开标签不受影响
//
// 6) CDN 图标异步化：mdi / si 图标的 CSS mask 来自 cdn.jsdelivr.net，
//      先隐藏占位，等页面 load 完成后的空闲时间再挂载，避免拖慢加载/跳转
// ============================================================

(() => {
  // ─────────────────────────── 空间定义 ───────────────────────────
  // 默认空间；一旦用户打开了自己的配置文件，SPACES 会被配置里的标签替换
  const DEFAULT_SPACES = [{ id: "work", label: "Home", hint: "我的站点" }];
  let SPACES = DEFAULT_SPACES;

  const SPACE_KEY = "space";

  function activeSpace() {
    const wanted = new URLSearchParams(location.search).get(SPACE_KEY);
    const hit = SPACES.find((s) => s.id === wanted);
    return hit ? hit.id : SPACES[0]?.id || "work";
  }

  function spaceUrl(id) {
    const u = new URL(location.href);
    u.searchParams.set(SPACE_KEY, id);
    return u.toString();
  }

  function switchSpace(id) {
    if (id === activeSpace()) return;
    location.href = spaceUrl(id); // 整页跳转：Homepage 没有可复用的前端路由
  }

  // ─────────────────────────── 工具 ───────────────────────────
  const seg = (s) => String(s || "").toLowerCase();

  function keysFor(href) {
    const out = new Set();
    try {
      const u = new URL(href, location.origin);
      const host = u.hostname.toLowerCase();
      out.add(host);
      out.add(host.replace(/^www\./, ""));
      out.add(host.split(".")[0]);
      if (u.port) out.add(`${host}:${u.port}`);
      const segs = u.pathname.split("/").filter(Boolean);
      segs.forEach((s) => { if (s.length > 1) out.add(s.toLowerCase()); });
      if (segs.length >= 2) out.add(`${segs[0]}/${segs[1]}`.toLowerCase());
      const h = u.hash.replace(/^#\/?/, "");
      if (h) h.split("/").filter((x) => x.length > 1).forEach((s) => out.add(s.toLowerCase()));
    } catch {
      out.add(String(href).toLowerCase());
    }
    return [...out].filter(Boolean);
  }

  /** 从 Next.js 的 __NEXT_DATA__ 取服务数据（React 不把自定义字段写到 DOM 上）。 */
  function readServices() {
    try {
      const next = JSON.parse(document.getElementById("__NEXT_DATA__").textContent);
      const groups = next?.props?.pageProps?.fallback?.["/api/services"];
      return Array.isArray(groups) ? groups : null;
    } catch {
      return null;
    }
  }

  /** Homepage 的 settings（布局列数等） */
  function readSettings() {
    try {
      const next = JSON.parse(document.getElementById("__NEXT_DATA__").textContent);
      return next?.props?.pageProps?.initialSettings || null;
    } catch {
      return null;
    }
  }

  // ─────────────────────── 个人配置（按文件） ───────────────────────
  // 一份配置 = 多个标签（space），每个标签下多个分组，每个分组下多张卡片。
  // 配置文件由用户通过 File System Access API 选择，句柄存 IndexedDB。
  let NAV = null;              // 当前生效的个人配置
  let NAV_HANDLE = null;       // FileSystemFileHandle
  let NAV_NAME = "";           // 文件名
  let NAV_DIRTY = false;       // 有未写回文件的改动
  let NAV_SOURCE = "default";  // default | file | cache | memory
  let CONFIG_META = new Map(); // 当前 space：卡片名 -> 配置（aliases / extraUrls）

  /** 有个人配置时用我们自己的容器；否则仍用 Homepage 的服务端渲染 */
  function navRoot() {
    return document.getElementById("ws-groups") || document.getElementById("layout-groups") || document.getElementById("services");
  }

  /** Homepage 的默认分组容器：settings.yaml 有 layout 时是 #layout-groups，没有 layout 时是 #services */
  function defaultGroupRoots() {
    return [document.getElementById("layout-groups"), document.getElementById("services")].filter(Boolean);
  }

  // ─────────────────────────── 空间分页 ───────────────────────────
  function injectSpaceTabs(force = false) {
    const old = document.getElementById("ws-spaces");
    if (old && !force) return;
    old?.remove();

    const bar = document.createElement("nav");
    bar.id = "ws-spaces";
    bar.setAttribute("role", "tablist");

    SPACES.forEach((s) => {
      const a = document.createElement("a");
      a.href = spaceUrl(s.id);
      a.textContent = s.label;
      a.title = s.hint || s.label;
      a.setAttribute("role", "tab");
      if (s.id === activeSpace()) a.setAttribute("aria-selected", "true");
      a.className = s.id === activeSpace() ? "ws-space on" : "ws-space";
      a.addEventListener("click", (e) => {
        // 保留 Homepage 的"新标签页打开"习惯会被这里的整页跳转覆盖，所以显式处理
        e.preventDefault();
        switchSpace(s.id);
      });
      bar.appendChild(a);
    });

    // 状态栏（resources / datetime）放最顶部，空间 tab 紧跟在它下面
    const widgets = document.getElementById("information-widgets");
    const groups = document.getElementById("layout-groups") || document.getElementById("services");
    if (widgets?.parentNode) {
      widgets.parentNode.insertBefore(bar, widgets.nextSibling);
    } else if (groups?.parentNode) {
      groups.parentNode.insertBefore(bar, groups);
    } else {
      const anchor =
        document.querySelector("header") ||
        document.querySelector(".container") ||
        document.body;
      anchor.parentNode.insertBefore(bar, anchor);
    }
  }

  function injectSpaceStyles() {
    if (document.getElementById("ws-spaces-style")) return;
    const st = document.createElement("style");
    st.id = "ws-spaces-style";
    st.textContent = `
      #ws-spaces {
        display: flex; align-items: center; gap: 6px;
        max-width: 1600px; margin: 18px auto 0; padding: 0 16px;
        font: 13px/1.4 -apple-system, "PingFang SC", system-ui, sans-serif;
        position: relative; z-index: 20;
      }
      #ws-spaces .ws-space {
        padding: 7px 16px; border-radius: 8px; text-decoration: none;
        color: #94a3b8; border: 1px solid transparent;
        transition: color .15s ease, background .15s ease, border-color .15s ease;
      }
      #ws-spaces .ws-space:hover { color: #e2e8f0; background: rgba(148,163,184,.1); }
      #ws-spaces .ws-space.on {
        color: #f8fafc; background: rgba(59,130,246,.16);
        border-color: rgba(59,130,246,.5); font-weight: 600;
      }
      #ws-spaces .ws-space.on::after {
        content: ""; display: block; height: 2px; margin: 6px -4px -8px;
        border-radius: 2px; background: #3b82f6;
      }
    `;
    document.head.appendChild(st);
  }

  /** 去掉 widgets.yaml 里的 search 组件：我们已用自己的搜索面板接管，两个框会重复 */
  function removeNativeSearchWidget() {
    // 宽匹配：Homepage 的原生搜索组件一定带 provider 相关文案或 form 包裹
    document.querySelectorAll("form").forEach((form) => {
      const input = form.querySelector("input");
      if (!input) return;
      const ph = (input.placeholder || "").toLowerCase();
      if (!(ph.includes("搜") || ph.includes("search"))) return;
      // 额外保险：如果这个 form 里还有 select（切换搜索引擎），一定是原生组件
      const isNativeSearch = !!form.querySelector("select") || ph === "搜索…" || ph === "search";
      form.setAttribute("data-ws-native-search", "1");
      // 只隐藏表单内容，保留外层布局，避免整行塌陷
      form.style.display = "none";
      form.setAttribute("data-ws-hidden", "1");
      // 关键：已经隐藏的框不能在点击/聚焦时再唤起面板，否则会出现第二个浮层
      input.dataset.wsBound = "1";
      input.tabIndex = -1;
      input.setAttribute("aria-hidden", "true");
    });
  }

  // ─────────────────────────── 搜索 ───────────────────────────
  let INDEX = [];

  function rebuild() {
    INDEX = [];
    const root = navRoot();
    if (!root) return INDEX.length;
    root.querySelectorAll("li.service").forEach((li) => {
      const a = li.querySelector(".service-title a[href]") || li.querySelector("a[href]");
      const href = a && a.getAttribute("href");
      if (!href || href === "#") return;
      const box = li.querySelector(".service-name");
      const nameNode = box ? [...box.childNodes].find((n) => n.nodeType === 3) : null;
      const name = (li.dataset.name || (nameNode && nameNode.textContent) || "").trim();
      const descEl = box && box.querySelector(".service-description");
      const desc = (descEl ? descEl.textContent : "").trim();
      const group = (li.closest(".services-group")?.querySelector("h2")?.textContent || "").trim();
      const meta = serviceMeta(name);
      const envs = meta.extraUrls || [];
      const aliases = meta.aliases;

      if (envs.length >= 2) {
        // 多环境：每个环境一条独立候选，而不是把整张卡当成一条
        sortedEnvs(envs).forEach((env) => {
          const keys = [...keysFor(env.href), seg(env.label), seg(name), ...aliases.map(seg)];
          INDEX.push({
            name: env.label,          // 候选主标题显示环境
            parent: name,             // 平台名，用于副标题与打分
            desc,
            group,
            href: env.href,
            env: true,
            weight: envWeight(env),    // 环境权重：prod > qa > stage
            keys,
            // 环境条目也要带上卡片的别名（单字符打分用；多字符仍走上面的 keys）
            palias: aliases,
            hay: [name, env.label, desc, group, ...keys].map(seg).join(" "),
          });
        });
        return;
      }

      const keys = [...keysFor(href), ...aliases.map(seg)];
      INDEX.push({
        name, desc, group, href, keys, aliases,
        env: false,
        weight: 0,
        parent: null,
        hay: [name, desc, group, ...keys].map(seg).join(" "),
      });
    });
    return INDEX.length;
  }

  // 单字符查询：一个字母几乎能在每个 URL、描述里找到，继续用子串匹配只会得到噪声。
  // 所以单字符只认「词首」命中，并且只看名称 / 平台名 / 别名 / 域名首段 / 分组。
  const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
  const WORD_SPLIT = /[^0-9a-z\u3400-\u9fff\uf900-\ufaff]+/;
  const isCJK = (s) => CJK_RE.test(s);
  const words = (s) => seg(s).split(WORD_SPLIT).filter(Boolean);
  const startsWord = (text, q) => words(text).some((w) => w.startsWith(q));

  /** 域名第一段（docs / mail / vpn）。太长或含数字的（长 hash）不当关键词 */
  function hostLabel(href) {
    try {
      const label = new URL(href, location.origin).hostname.split(".")[0];
      return label.length <= 24 && !/\d/.test(label) ? label : "";
    } catch {
      return "";
    }
  }

  /**
   * 环境权重：参与搜索排序，prod > qa > stage。
   * 默认按环境名判定；extraUrls 条目也可显式写 weight（数字越大越靠前）。
   */
  const ENV_WEIGHT_RULES = [
    [/^(prod|prd|生产)/i, 3],
    [/^(qa|test|测试)/i, 2],
    [/^(stage|stg|预发|灰度)/i, 1],
  ];
  function envWeight(env) {
    if (typeof env?.weight === "number" && Number.isFinite(env.weight)) return env.weight;
    const label = String(env?.label || "");
    for (const [re, w] of ENV_WEIGHT_RULES) if (re.test(label)) return w;
    return 0;
  }
  const sortedEnvs = (envs) => [...envs].sort((a, b) => envWeight(b) - envWeight(a));

  /** 权重对搜索分的加成：每档 +300（prod 3 → QA 2 → stage 1） */
  const ENV_WEIGHT_BONUS = 300;

  /**
   * 单字符打分。中文没有空格，退一步允许汉字出现在词中（如「据」-> 数据库）；
   * 英文则要求词首，避免 "e" 命中 example、report 这类无意义的中间字母。
   */
  function scoreSingle(item, q) {
    const cjk = isCJK(q);
    const name = seg(item.name);
    const parent = seg(item.parent || "");
    const group = seg(item.group);
    const aliasList = item.aliases || item.palias || [];
    let s = 0;

    if (name === q) s += 1000;
    else if (startsWord(name, q)) s += 760 + (name.startsWith(q) ? 80 : 0);
    else if (cjk && name.includes(q)) s += 560;

    if (parent) {
      if (parent === q) s += 820;
      else if (parent.startsWith(q)) s += 560;
      // 平台名中间的词（如 my-app 的 app）不算强命中
      else if (startsWord(parent, q)) s += 320;
      else if (cjk && parent.includes(q)) s += 420;
    }

    if (aliasList.some((a) => startsWord(a, q) || (cjk && seg(a).includes(q)))) s += 620;

    // 域名首段：d / docs、g / github、m / mail 这类习惯叫法
    const host = hostLabel(item.href);
    if (host && host.startsWith(q)) s += 520;

    if (startsWord(group, q) || (cjk && group.includes(q))) s += 160;

    return s;
  }

  /** 同一平台的多个环境只留一条，单字符不让 QA/Stage/Prod 刷屏。权重高的优先（Prod > QA > Stage） */
  function collapsePlatforms(list) {
    const kept = new Map();
    for (const r of list) {
      const key = r.item.parent || r.item.name;
      const prev = kept.get(key);
      const rw = r.item.weight || 0;
      const pw = prev ? prev.item.weight || 0 : 0;
      if (!prev || rw > pw || (rw === pw && r.s > prev.s)) kept.set(key, r);
    }
    return [...kept.values()];
  }

  /**
   * 同一个平台有多个环境命中时，把没直接命中的环境也带出来。
   * 典型例子：`cfs` 只写在 SaaS 的 Stage/QA 域名里，Prod 的域名是 b2b；
   * 只按 URL 匹配就永远看不到 Prod 候选。
   */
  function expandEnvHits(hits, q) {
    const counts = new Map();
    for (const h of hits) {
      if (!h.item.parent) continue;
      const c = counts.get(h.item.parent) || { n: 0, best: 0 };
      c.n += 1;
      c.best = Math.max(c.best, h.s);
      counts.set(h.item.parent, c);
    }
    const included = new Set(hits.map((h) => h.item));
    for (const [parent, c] of counts) {
      if (c.n < 2) continue;
      for (const item of INDEX) {
        if (item.parent === parent && !included.has(item)) {
          // 补齐的兄弟环境用组内最高匹配分，让它能和已命中的环境公平比较
          hits.push({ item, q, s: c.best });
          included.add(item);
        }
      }
    }
    return hits;
  }

  function score(item, q) {
    const name = seg(item.name);
    const parent = seg(item.parent || "");
    let s = 0;
    if (name === q) s += 1000;
    else if (name.startsWith(q)) s += 600;
    else if (name.includes(q)) s += 400;
    // 多环境条目：平台名命中也要给分（否则只敲平台名找不到它的各环境）
    if (parent) {
      if (parent === q) s += 800;
      else if (parent.startsWith(q)) s += 520;
      else if (parent.includes(q)) s += 360;
    }
    if (seg(item.group).includes(q)) s += 120;
    for (const k of item.keys) {
      if (k === q) s += 500;
      else if (k.startsWith(q)) s += 300;
      else if (k.includes(q)) s += 200;
    }
    for (const a of item.aliases || []) {
      if (a === q) s += 700;
      else if (a.startsWith(q)) s += 480;
      else if (a.includes(q)) s += 320;
    }
    // 名称首字母缩写命中（如 "es" -> Elasticsearch、"gj" -> 故障机）
    const initials = seg(item.name).split(/[\s\-·]+/).map((w) => w[0] || "").join("");
    if (initials && initials === q) s += 450;
    if (seg(item.desc).includes(q)) s += 80;
    if (!s && item.hay.includes(q)) s += 10;
    return s;
  }

  // ───────────── 单框搜索：顶部输入框 + 下方结果面板 ─────────────
  let results = [];
  let active = 0;
  let kbarEl = null;      // 自建搜索层（遮罩 + 居中输入框）
  let searchBox = null;   // 自建搜索输入框
  let dropEl = null;      // 输入框下方的结果面板
  let listEl = null;      // dropEl 内部的结果容器

  function searchCss() {
    if (document.getElementById("ws-search-style")) return;
    const st = document.createElement("style");
    st.id = "ws-search-style";
    st.textContent = `
      input[data-ws-search] { cursor: text !important; }

      /* 自建搜索层：遮罩 + 居中输入框（不再复用 Homepage 原生搜索弹层） */
      #ws-kbar {
        position: fixed; inset: 0; z-index: 10000; display: none;
        background: rgba(2, 6, 23, .55);
      }
      #ws-kbar.on { display: block; }
      #ws-kbar-panel {
        position: absolute; left: 50%; top: 10vh; transform: translateX(-50%);
        width: min(640px, 92vw);
      }
      #ws-kbar input {
        display: block; width: 100%; box-sizing: border-box; margin: 0;
        padding: 17px 20px; border-radius: 10px;
        border: 1px solid rgba(148,163,184,.4);
        background: #1a2437; color: #f8fafc; caret-color: #60a5fa;
        font: 18px/1.45 -apple-system, "PingFang SC", system-ui, sans-serif;
        outline: none; box-shadow: 0 18px 44px rgba(2,6,23,.85);
      }
      #ws-kbar input::placeholder { color: #64748b; }

      #ws-drop {
        position: fixed; z-index: 10001;
        max-height: 60vh; overflow: auto;
        background: #1a2437; border: 1px solid rgba(148,163,184,.35);
        border-radius: 10px; box-shadow: 0 18px 44px rgba(2,6,23,.85);
        padding: 6px; display: none;
        font: 13px/1.45 -apple-system, "PingFang SC", system-ui, sans-serif;
      }
      #ws-drop.on { display: block; }
      #ws-drop .ws-row {
        display: flex; align-items: center; gap: 10px;
        padding: 9px 11px; border-radius: 7px; cursor: pointer; color: #cbd5e1;
      }
      #ws-drop .ws-row[data-active="1"] { background: #334155; color: #f8fafc; }
      #ws-drop .nm { font-weight: 600; white-space: nowrap; }
      #ws-drop .gp {
        font-size: 11px; color: #7c8ba1; border: 1px solid #334155;
        border-radius: 4px; padding: 1px 6px; white-space: nowrap;
      }
      #ws-drop .hr {
        margin-left: auto; font-size: 11.5px; color: #64748b;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 45%;
      }
      #ws-drop .hit { color: #fbbf24; }
      #ws-drop .empty { padding: 14px; text-align: center; color: #64748b; }

      /* 固定在最底部的「Google 搜索」兜底项：和站点结果用分隔线隔开 */
      #ws-drop .ws-row.ws-google {
        margin-top: 5px; padding-top: 11px;
        border-top: 1px solid #334155; border-radius: 0 0 7px 7px;
      }
      #ws-drop .ws-row.ws-google[data-active="1"] { border-radius: 7px; }
      #ws-drop .ws-row.ws-google .gicon {
        flex: none; width: 18px; height: 18px; border-radius: 5px;
        display: flex; align-items: center; justify-content: center;
        font: 700 11px/1 -apple-system, "PingFang SC", system-ui, sans-serif;
        color: #8ab4f8; background: rgba(138,180,248,.16);
        border: 1px solid rgba(138,180,248,.35);
      }
      #ws-drop .ws-row.ws-google .gp {
        color: #8ab4f8; border-color: rgba(138,180,248,.35);
      }

    `;
    document.head.appendChild(st);
  }

  function positionDrop() {
    if (!searchBox || !dropEl) return;
    const r = searchBox.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, 420), window.innerWidth - 24);
    dropEl.style.left = `${Math.round(Math.min(r.left, window.innerWidth - width - 12))}px`;
    dropEl.style.width = `${Math.round(width)}px`;
    dropEl.style.top = `${Math.round(r.bottom + 6)}px`;
  }

  /** 把命中的片段包成高亮元素 */
  function mark(text, q) {
    const src = String(text ?? "");
    if (!q) return document.createTextNode(src);
    const i = seg(src).indexOf(q);
    const frag = document.createDocumentFragment();
    if (i < 0) {
      frag.appendChild(document.createTextNode(src));
      return frag;
    }
    frag.appendChild(document.createTextNode(src.slice(0, i)));
    const b = document.createElement("span");
    b.className = "hit";
    b.textContent = src.slice(i, i + q.length);
    frag.appendChild(b);
    frag.appendChild(document.createTextNode(src.slice(i + q.length)));
    return frag;
  }

  function render() {
    if (!dropEl) return;
    if (!listEl || !dropEl.contains(listEl)) {
      // 结果容器丢了（例如被外部重新挂载），重建
      listEl = document.createElement("div");
      listEl.className = "ws-list";
      dropEl.innerHTML = "";
      dropEl.appendChild(listEl);
    }
    listEl.innerHTML = "";
    const v = searchBox?.value.trim() || "";
    // Google 是固定兜底项，不算站点命中：站点为空时仍先显示提示，再显示它
    if (!results.some((r) => !r.item.google)) {
      const d = document.createElement("div");
      d.className = "empty";
      d.textContent = !v
        ? "输入标题、域名或路径开始搜索"
        : [...v].length === 1
          ? `没有以「${v}」开头的站点，多输入几个字符试试`
          : "没有匹配的站点";
      listEl.appendChild(d);
    }
    results.forEach((r, i) => {
      const row = document.createElement("div");
      row.className = r.item.google ? "ws-row ws-google" : "ws-row";
      row.dataset.active = i === active ? "1" : "0";
      row.dataset.idx = String(i);

      if (r.item.google) {
        const ic = document.createElement("span");
        ic.className = "gicon";
        ic.textContent = "G";
        row.appendChild(ic);
      }

      const nm = document.createElement("span");
      nm.className = "nm";
      nm.appendChild(mark(r.item.name, r.q));

      const gp = document.createElement("span");
      gp.className = "gp";
      gp.textContent = r.item.parent ? `${r.item.parent} · ${r.item.name}` : r.item.group;

      const hr = document.createElement("span");
      hr.className = "hr";
      // Google 行显示搜索词本身，比一长串 %E4%B8... 编码后的 URL 更好读
      hr.textContent = r.item.google
        ? r.item.query
        : r.item.href.replace(/^https?:\/\//, "").replace(/\/$/, "");

      row.append(nm, gp, hr);
      // 关键：把该行绑定的结果对象直接带上。
      // 之前用 i 索引，而 mouseenter 会触发 render() 重建列表，
      // 导致 mousedown 时 index 已失效，永远打开第一条。
      row.addEventListener("mousedown", (e) => {
        // 右键留给浏览器菜单；左键直接跳转，中键/Cmd/Ctrl/Shift 新开标签
        if (e.button !== 0 && e.button !== 1) return;
        e.preventDefault();
        openItem(r.item, e.button === 1 || e.metaKey || e.ctrlKey || e.shiftKey);
      });
      row.addEventListener("mouseenter", () => {
        // 只更新高亮，不整体重渲染，避免节点被替换
        setActive(i, false);
      });
      listEl.appendChild(row);
    });
    dropEl.classList.add("on");
    positionDrop();
    paintActive();
  }

  /**
   * 只改高亮，不重建列表。
   * 方向键以前走 render()，整列表被重建成新节点后，鼠标恰好停在列表上会
   * 对新节点再触发一次 mouseenter，把 active 抢回鼠标所在行——表现为
   * 「按 ↓ 选了 Prod，回车却打开第一行（QA/测试）」。原地改 class 就没这问题。
   */
  function setActive(i, scroll = true) {
    if (!listEl) return;
    const last = Math.max(0, results.length - 1);
    active = Math.min(Math.max(Number.isFinite(i) ? Math.round(i) : 0, 0), last);
    paintActive(scroll);
  }

  function paintActive(scroll = true) {
    if (!listEl) return;
    listEl.querySelectorAll(".ws-row").forEach((el) => {
      el.dataset.active = Number(el.dataset.idx) === active ? "1" : "0";
    });
    if (scroll) {
      listEl.querySelector(`.ws-row[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }

  function search(q) {
    q = seg(q).trim();
    if (!q) return [];
    const single = [...q].length === 1;
    const hits = INDEX
      .map((item) => ({ item, q, s: single ? scoreSingle(item, q) : score(item, q) }))
      .filter((x) => x.s > 0);

    const rank = (h) => h.s + (h.item.weight || 0) * ENV_WEIGHT_BONUS;

    if (single) {
      // 单字符是「快速跳转」：按平台收拢、最多 10 条。
      // 同一平台里按权重选代表 → Prod，再按加权分排序
      return collapsePlatforms(hits)
        .sort((a, b) => rank(b) - rank(a))
        .slice(0, 10);
    }

    expandEnvHits(hits, q);
    return hits
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, 30);
  }

  // ── 固定兜底项：Google 搜索（结果列表最底部，任何关键词都能用它搜网页） ──
  const GOOGLE_SEARCH = "https://www.google.com/search?q=";

  function googleResult(q) {
    const query = String(q ?? "").trim();
    if (!query) return null;
    return {
      item: {
        name: "Google 搜索",
        group: "网页搜索",
        href: GOOGLE_SEARCH + encodeURIComponent(query),
        query,
        google: true,
      },
      q: "",
    };
  }

  /** 站点结果后面拼上 Google；没有关键词时不拼 */
  function withGoogle(list, q) {
    const g = googleResult(q);
    return g ? [...list, g] : list;
  }

  /**
   * 默认在当前标签页直接跳转；只有 Cmd/Ctrl/Shift 点击或中键才新开标签。
   * 新标签用真实 <a>，避免 window.open 被浏览器/扩展改写。
   */
  function openTarget(href, forceNew) {
    if (!isHttp(href)) return;
    if (!forceNew) {
      location.assign(href);
      return;
    }
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /** 用结果对象本身打开，不依赖数组下标 */
  function openItem(item, forceNew) {
    if (!item || !item.href) return;
    if (!forceNew) {
      // 当前页跳转：不再等待淡出动画，立即开始导航
      openTarget(item.href, false);
      return;
    }
    closeSearch();
    openTarget(item.href, true);
  }

  /** 键盘回车：取当前高亮项 */
  function openActive(forceNew) {
    // 以界面上真正高亮的行为准：鼠标停留/方向键都只改高亮，不再可能出现
    // 「看见 Prod 高亮、打开 QA」的错位
    const hl = listEl?.querySelector('.ws-row[data-active="1"]');
    const idx = hl && hl.dataset.idx != null ? Number(hl.dataset.idx) : active;
    const item =
      (Number.isInteger(idx) ? results[idx]?.item : null) ||
      results[active]?.item ||
      results[0]?.item;
    openItem(item, forceNew);
  }

  // 卡片图标/标题、多环境下拉：默认当前页立即跳转；带修饰键就交给浏览器新开标签
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target?.closest?.("a[href]");
    if (!a) return;
    if (a.target === "_blank" || a.hasAttribute("download")) return;
    if (!a.closest("li.service") && !a.closest(".ws-dropdown")) return;
    const href = a.getAttribute("href");
    if (!href || href === "#" || href.startsWith("#") || !isHttp(href)) return;
    e.preventDefault();
    openTarget(href, false);
  }, true);

  function closeDrop() {
    dropEl?.classList.remove("on");
    results = [];
    active = 0;
  }

  /** 关闭整个搜索层：隐藏输入框和结果，清空关键词 */
  function closeSearch() {
    closeDrop();
    kbarEl?.classList.remove("on");
    if (searchBox) {
      searchBox.value = "";
      searchBox.blur();
    }
  }

  /** 自建搜索层是否已经打开 */
  function searchVisible() {
    return !!kbarEl && kbarEl.isConnected && kbarEl.classList.contains("on");
  }

  function searchPlaceholder() {
    return `在 ${SPACES.find((s) => s.id === activeSpace())?.label || ""} 里搜索：标题 / 域名 / 路径`;
  }

  /**
   * 自建搜索层：一层遮罩 + 居中的输入框。
   * 不再复用 Homepage 弹层里的 input —— 输入框、热键、结果面板都归我们自己，
   * Homepage 升级只影响卡片 DOM（索引来源），不会再影响搜索交互。
   */
  function ensureSearchDom() {
    if (kbarEl && searchBox && document.body.contains(kbarEl)) return;
    searchCss();

    if (!dropEl || !document.body.contains(dropEl)) {
      dropEl = document.createElement("div");
      dropEl.id = "ws-drop";
      listEl = document.createElement("div");
      listEl.className = "ws-list";
      dropEl.appendChild(listEl);
      document.body.appendChild(dropEl);
      window.addEventListener("resize", () => {
        if (dropEl.classList.contains("on")) positionDrop();
      });
    }

    kbarEl = document.createElement("div");
    kbarEl.id = "ws-kbar";
    const panel = document.createElement("div");
    panel.id = "ws-kbar-panel";

    const input = document.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("autocorrect", "off");
    input.setAttribute("aria-label", "搜索站点");
    input.dataset.wsSearch = "1";
    input.placeholder = searchPlaceholder();
    panel.appendChild(input);
    kbarEl.appendChild(panel);
    document.body.appendChild(kbarEl);
    searchBox = input;

    // 点遮罩（或面板空白）关闭
    kbarEl.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (e.target === input) return;
      e.preventDefault();
      closeSearch();
    });

    input.addEventListener("input", () => syncResults());

    input.addEventListener("keydown", (e) => {
      // Enter / ↑ / ↓ 在 document 捕获阶段处理；这里兜底 Escape
      if (e.key === "Escape" || e.keyCode === 27) {
        e.preventDefault();
        closeSearch();
      }
    });
  }

  /** 根据搜索框当前内容刷新结果 */
  function syncResults() {
    const q = searchBox ? searchBox.value.trim() : "";
    results = withGoogle(search(q), q);
    active = 0;
    if (q) render();
    else closeDrop();
  }

  /** 打开自建搜索层；initial 是初始关键词（按任意键打开时带上） */
  function openSearch(initial = "") {
    ensureSearchDom();
    if (!INDEX.length) rebuild();
    kbarEl.classList.add("on");
    searchBox.placeholder = searchPlaceholder();
    searchBox.value = initial;
    searchBox.focus();
    try {
      searchBox.setSelectionRange(initial.length, initial.length);
    } catch {}
    syncResults();
  }

  /** ⌘K / `/`：没开就打开，开着就把焦点放回输入框并全选 */
  function focusSearch() {
    if (!searchBox || !searchVisible()) {
      openSearch("");
      return;
    }
    searchBox.focus();
    searchBox.select();
  }

  /**
   * 面板打开、焦点在搜索框时，Enter / ↑ / ↓ 由我们独占。
   * 自建搜索框已不在 Homepage 的 React 树里；这里仍在 document 捕获阶段
   * 拦一道，Homepage 以后新增的任何键盘监听也拿不到这几个键。
   * 返回 true 表示已处理。
   */
  function handlePanelKey(e) {
    if (!dropEl?.classList.contains("on")) return false;
    if (!searchBox || document.activeElement !== searchBox) return false;
    // 输入法组合期间的 Enter 是「确认候选词」，不能当成打开结果
    if (e.isComposing || e.keyCode === 229) return false;

    const k = e.key || "";
    const enter = k === "Enter" || k === "NumpadEnter" || e.keyCode === 13;
    const isDown = k === "ArrowDown" || e.keyCode === 40;
    const isUp = k === "ArrowUp" || e.keyCode === 38;
    if (!enter && !isDown && !isUp) return false;

    e.preventDefault();
    e.stopPropagation();
    if (isDown) setActive(active + 1);
    else if (isUp) setActive(active - 1);
    else {
      if (!results.length) {
        results = withGoogle(search(searchBox.value), searchBox.value);
        active = 0;
        render();
      }
      openActive(e.metaKey || e.ctrlKey || e.shiftKey);
    }
    return true;
  }

  function handleSearchEscape(e) {
    if (!searchVisible()) return false;
    if (!(e.key === "Escape" || e.keyCode === 27)) return false;
    e.preventDefault();
    closeSearch();
    return true;
  }

  // 全局快捷键 + 面板按键，统一在 document 捕获阶段处理。
  // 除了自己接管，也把事件挡住，Homepage 原生搜索热键（监听 document 冒泡）
  // 永远看不到这些按键。
  document.addEventListener("keydown", (e) => {
    if (document.getElementById("ws-cfg-modal")?.classList.contains("on")) return;

    if (handlePanelKey(e) || handleSearchEscape(e)) {
      e.stopImmediatePropagation();
      return;
    }

    const target = e.target instanceof Element ? e.target : document.activeElement;
    const k = e.key || "";
    const modK = (e.metaKey || e.ctrlKey) && k.toLowerCase() === "k";

    if (modK) {
      e.preventDefault();
      e.stopImmediatePropagation();
      focusSearch();
      return;
    }

    if (searchVisible() && k === "Tab") {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }

    // 正在输入框里打字：不抢
    if (target?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;

    if (k === "/") {
      e.preventDefault();
      e.stopImmediatePropagation();
      focusSearch();
      return;
    }

    if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
    if ([...k].length !== 1) return;

    // 按钮/链接上的按键留给它们自己（空格/回车激活按钮等）
    if (target?.closest?.("button, a, [role='button'], summary")) return;

    // 普通页面区域按任意可打印字符唤起；空格只唤起不带查询（和以前一致）
    e.preventDefault();
    e.stopImmediatePropagation();
    openSearch(k.trim() ? k : "");
  }, true);

  // ─────────────────────── 多环境卡片下拉 ───────────────────────
  const CARET =
    '<svg class="ws-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M6 9l6 6 6-6"/></svg>';

  function injectMultiEnvStyles() {
    if (document.getElementById("ws-multienv-style")) return;
    const st = document.createElement("style");
    st.id = "ws-multienv-style";
    st.textContent = `
      h2.service-group-name, .service-group-name { cursor: default !important; }

      li.service.ws-multi .service-title-text { display: flex; align-items: center; gap: 6px; cursor: default; }
      li.service.ws-multi .ws-caret { opacity: .55; flex: none; transition: transform .15s ease; }
      li.service.ws-multi:hover .ws-caret { transform: rotate(180deg); opacity: 1; }

      /* 悬停展开的「环境选择面板」：比卡片更宽，整片可点 */
      .ws-dropdown {
        position: fixed; z-index: 9999;
        display: none; flex-direction: column; gap: 8px; padding: 12px;
        background: #182136; border: 1px solid rgba(148,163,184,.42);
        border-radius: 12px; box-shadow: 0 18px 44px rgba(2,6,23,.85);
        font: 13px/1.4 -apple-system, "PingFang SC", system-ui, sans-serif;
      }
      .ws-dropdown.ws-visible { display: flex; }
      .ws-dd-head {
        font-size: 11.5px; color: #7c8ba1; letter-spacing: .04em;
        text-transform: uppercase; padding: 0 2px 2px;
      }
      .ws-dd-grid { display: grid; gap: 6px; grid-template-columns: 1fr; }
      .ws-dd-grid[data-cols="2"] { grid-template-columns: 1fr 1fr; }
      .ws-dd-grid[data-cols="3"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }

      .ws-dd-grid a {
        --env: #64748b;
        display: flex; flex-direction: column; align-items: flex-start; gap: 6px;
        padding: 10px 12px; border-radius: 9px; text-decoration: none;
        background: rgba(255,255,255,.045);
        border: 1px solid rgba(148,163,184,.22);
        color: #cbd5e1;
        transition: background .12s ease, border-color .12s ease, transform .12s ease;
      }
      .ws-dd-grid a:hover, .ws-dd-grid a:focus-visible {
        background: rgba(255,255,255,.11);
        border-color: var(--env);
        color: #f8fafc; outline: none;
      }
      .ws-dd-badge {
        display: inline-flex; align-items: center; justify-content: center;
        min-width: 34px; height: 20px; padding: 0 7px; border-radius: 5px;
        background: color-mix(in srgb, var(--env) 22%, transparent);
        color: var(--env); font-size: 10.5px; font-weight: 700; letter-spacing: .03em;
      }
      .ws-dd-name { font-size: 14px; font-weight: 600; color: #e2e8f0; }
      .ws-dd-url {
        font-size: 11px; color: #64748b; max-width: 100%; overflow: hidden;
        text-overflow: ellipsis; white-space: nowrap;
      }
      .ws-dd-grid a:hover .ws-dd-url { color: #94a3b8; }
    `;
    document.head.appendChild(st);
  }

  /** 一个环境项的图标：用首字母或短标签，配合环境色 */
  function envBadge(label) {
    const map = [
      [/^(prod|生产)/i, "PRD", "#10b981"],
      [/^(stage|预发|stg)/i, "STG", "#3b82f6"],
      [/^(qa|test|测试)/i, "QA", "#f59e0b"],
      [/^(dev|开发)/i, "DEV", "#a78bfa"],
    ];
    for (const [re, text, color] of map) {
      if (re.test(label)) return { text, color };
    }
    return { text: String(label).replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3).toUpperCase() || "—", color: "#64748b" };
  }

  function buildDropdown(service, envs) {
    const dd = document.createElement("div");
    dd.className = "ws-dropdown";
    dd.dataset.for = service.dataset.name;
    dd.setAttribute("role", "menu");
    dd.setAttribute("aria-label", `${service.dataset.name} 环境选择`);

    const head = document.createElement("div");
    head.className = "ws-dd-head";
    head.textContent = service.dataset.name;
    dd.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "ws-dd-grid";
    envs.forEach((env) => {
      const a = document.createElement("a");
      a.href = env.href;
      a.target = "_self";
      a.rel = "noreferrer";
      a.setAttribute("role", "menuitem");
      a.style.setProperty("--env", envBadge(env.label).color);

      const badge = document.createElement("span");
      badge.className = "ws-dd-badge";
      badge.textContent = envBadge(env.label).text;

      const name = document.createElement("span");
      name.className = "ws-dd-name";
      name.textContent = env.label;

      const url = document.createElement("span");
      url.className = "ws-dd-url";
      url.textContent = env.href.replace(/^https?:\/\//, "").replace(/\/$/, "");

      a.append(badge, name, url);
      grid.appendChild(a);
    });
    dd.appendChild(grid);
    return dd;
  }

  /** 取某张卡片的配置（extraUrls / aliases）；有个人配置时以配置为准 */
  function serviceMeta(serviceName) {
    if (NAV) {
      const svc = CONFIG_META.get(serviceName);
      if (!svc) return { extraUrls: null, aliases: [] };
      return {
        extraUrls: Array.isArray(svc.extraUrls) ? svc.extraUrls : null,
        aliases: Array.isArray(svc.aliases) ? svc.aliases : [],
      };
    }
    const groups = readServices();
    if (!groups) return { extraUrls: null, aliases: [] };
    for (const g of groups) {
      for (const svc of g.services || []) {
        if (svc.name !== serviceName) continue;
        const aliases = Array.isArray(svc.aliases)
          ? svc.aliases
          : typeof svc.aliases === "string"
            ? svc.aliases.split(",")
            : [];
        return {
          extraUrls: Array.isArray(svc.extraUrls) ? svc.extraUrls : null,
          aliases: aliases.map((a) => String(a).trim()).filter(Boolean),
        };
      }
    }
    return { extraUrls: null, aliases: [] };
  }

  function readExtraUrls(serviceName) {
    return serviceMeta(serviceName).extraUrls;
  }

  function injectMultiEnv() {
    injectMultiEnvStyles();
    const root = navRoot();
    if (!root) return;
    root.querySelectorAll("li.service").forEach((li) => {
      if (li.dataset.wsMulti === "1") return;
      if (!li.querySelector(".service-title a[href]")) return;
      const envs = readExtraUrls(li.dataset.name);
      if (!Array.isArray(envs) || envs.length < 2) return;
      const ordered = sortedEnvs(envs);

      li.dataset.wsMulti = "1";
      li.classList.add("ws-multi");
      const titleBox = li.querySelector(".service-title-text");
      if (titleBox && !titleBox.querySelector(".ws-caret")) {
        titleBox.insertAdjacentHTML("beforeend", CARET);
        titleBox.title = ordered.map((e) => e.label).join(" / ");
      }
      // 下拉挂到 body：卡片与 label 的 overflow-clip 会裁掉 fixed 子元素
      document.body.appendChild(buildDropdown(li, ordered));
    });
  }

  let openTimer = null;
  function hideAllDropdowns(except) {
    document.querySelectorAll(".ws-dropdown.ws-visible").forEach((d) => {
      if (d !== except) d.classList.remove("ws-visible");
    });
  }

  document.addEventListener("mouseover", (e) => {
    const dd = e.target?.closest?.(".ws-dropdown");
    if (dd) {
      clearTimeout(openTimer);
      dd.classList.add("ws-visible");
      return;
    }
    const li = e.target?.closest?.("li.service.ws-multi");
    hideAllDropdowns();
    if (!li) return;
    const target = document.querySelector(`.ws-dropdown[data-for="${CSS.escape(li.dataset.name)}"]`);
    if (!target) return;
    const r = (li.querySelector(".service-card") || li).getBoundingClientRect();
    const cols = target.querySelectorAll(".ws-dd-grid a").length === 2 ? 2 : 1;
    target.querySelector(".ws-dd-grid").dataset.cols = String(cols);
    // 面板比卡片更宽：2 列时至少 420，1 列时至少 260
    const width = Math.max(cols === 2 ? 420 : 260, Math.round(r.width * 1.9));
    const left = Math.min(Math.round(r.left), Math.max(8, window.innerWidth - width - 12));
    target.style.left = `${Math.max(8, left)}px`;
    target.style.width = `${width}px`;
    target.style.top = `${Math.round(r.bottom + 6)}px`;
    target.classList.add("ws-visible");
    clearTimeout(openTimer);
  }, true);

  document.addEventListener("mouseout", (e) => {
    const from = e.target?.closest?.("li.service.ws-multi");
    if (!from) return;
    const rt = e.relatedTarget;
    const dd = document.querySelector(`.ws-dropdown[data-for="${CSS.escape(from.dataset.name)}"]`);
    const stillOnCard = rt && from.contains(rt);
    const stillOnDropdown = rt && dd && dd.contains(rt);
    if (!stillOnCard && !stillOnDropdown) {
      openTimer = setTimeout(() => dd?.classList.remove("ws-visible"), 90);
    }
  }, true);

  document.addEventListener("scroll", () => hideAllDropdowns(), { passive: true, capture: true });

  // ══════════════════════════════════════════════════════════════
  // 个人配置：选一个本地 JSON 文件，页面按它渲染，改完写回同一个文件
  // ══════════════════════════════════════════════════════════════
  const NAV_IDB = "ws-nav-config";
  const NAV_STORE = "kv";
  const NAV_TYPES = [{ description: "导航配置 (JSON)", accept: { "application/json": [".json"] } }];
  let navDbPromise = null;

  const byId = (id) => document.getElementById(id);
  const mk = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const isHttp = (u) => {
    try {
      const x = new URL(u, location.href);
      return x.protocol === "http:" || x.protocol === "https:";
    } catch {
      return false;
    }
  };

  // ─────────────────────────── IndexedDB ───────────────────────────
  function withTimeout(promise, ms = 3000) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("IndexedDB 超时")), ms)),
    ]);
  }

  function navDb() {
    if (!navDbPromise) {
      navDbPromise = withTimeout(new Promise((resolve, reject) => {
        const req = indexedDB.open(NAV_IDB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(NAV_STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }));
    }
    return navDbPromise;
  }

  async function idbGet(key) {
    try {
      const db = await navDb();
      return await withTimeout(new Promise((resolve, reject) => {
        const req = db.transaction(NAV_STORE, "readonly").objectStore(NAV_STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }));
    } catch {
      return undefined;
    }
  }

  async function idbSet(key, value) {
    try {
      const db = await navDb();
      await withTimeout(new Promise((resolve, reject) => {
        const tx = db.transaction(NAV_STORE, "readwrite");
        tx.objectStore(NAV_STORE).put(value, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      }));
    } catch {}
  }

  async function idbDel(key) {
    try {
      const db = await navDb();
      await withTimeout(new Promise((resolve, reject) => {
        const tx = db.transaction(NAV_STORE, "readwrite");
        tx.objectStore(NAV_STORE).delete(key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      }));
    } catch {}
  }

  // ─────────────────────────── 校验 / 序列化 ───────────────────────────
  function normAliases(v) {
    const arr = Array.isArray(v) ? v : String(v || "").split(/[,，]/);
    return [...new Set(arr.map((s) => String(s).trim()).filter(Boolean))];
  }

  function normHref(v, where) {
    const s = String(v || "").trim();
    if (!isHttp(s)) throw new Error(`${where}：链接不是 http(s) 地址${s ? `：${s}` : ""}`);
    return s;
  }

  function normWeight(v, where) {
    if (v === undefined || v === null || String(v).trim() === "") return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`${where}：权重必须是数字（${v}）`);
    return n;
  }

  function normService(raw, where) {
    const name = String(raw?.name || "").trim();
    if (!name) throw new Error(`${where}：缺少卡片名称`);
    const out = { name, href: normHref(raw?.href, `${where}（${name}）`) };
    const icon = String(raw?.icon || "").trim();
    const description = String(raw?.description || "").trim();
    const aliases = normAliases(raw?.aliases);
    if (icon) out.icon = icon;
    if (description) out.description = description;
    if (aliases.length) out.aliases = aliases;
    if (Array.isArray(raw?.extraUrls) && raw.extraUrls.length) {
      out.extraUrls = raw.extraUrls.map((e, i) => {
        const env = {
          label: String(e?.label || "").trim() || `环境 ${i + 1}`,
          href: normHref(e?.href, `${where}（${name}）第 ${i + 1} 个环境`),
        };
        const w = normWeight(e?.weight, `${where}（${name}）第 ${i + 1} 个环境`);
        if (w !== undefined) env.weight = w;
        return env;
      });
    }
    return out;
  }

  /** 把任意输入整理成合法配置；有问题直接抛错（带位置） */
  function normalizeNav(raw) {
    if (!raw || typeof raw !== "object") throw new Error("配置文件不是 JSON 对象");
    if (!Array.isArray(raw.spaces) || !raw.spaces.length) throw new Error("配置里没有 spaces（至少一个标签）");
    const seenIds = new Set();
    const spaces = raw.spaces.map((s, i) => {
      const id = String(s?.id || "").trim();
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id)) {
        throw new Error(`第 ${i + 1} 个标签 id 不合法：${id || "(空)"}（只允许字母、数字、-、_）`);
      }
      if (seenIds.has(id)) throw new Error(`标签 id 重复：${id}`);
      seenIds.add(id);
      const label = String(s?.label || id).trim() || id;
      const seenGroups = new Set();
      const seenNames = new Set();
      const groups = (Array.isArray(s?.groups) ? s.groups : []).map((g, j) => {
        const gname = String(g?.name || "").trim();
        if (!gname) throw new Error(`标签「${label}」第 ${j + 1} 个分组缺少名称`);
        if (seenGroups.has(gname)) throw new Error(`标签「${label}」里分组重名：${gname}`);
        seenGroups.add(gname);
        const services = (Array.isArray(g?.services) ? g.services : []).map((svc, k) => {
          const out = normService(svc, `分组「${gname}」第 ${k + 1} 张卡片`);
          if (seenNames.has(out.name)) {
            throw new Error(`标签「${label}」里卡片重名：${out.name}（同一标签内卡片名需唯一）`);
          }
          seenNames.add(out.name);
          return out;
        });
        return { name: gname, services };
      });
      return { id, label, hint: String(s?.hint || "").trim(), groups };
    });
    return { version: 1, spaces };
  }

  const serializeNav = (nav) => `${JSON.stringify(nav, null, 2)}\n`;

  function parseNavText(text) {
    let raw;
    try {
      raw = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "").trim());
    } catch (e) {
      throw new Error(`JSON 解析失败：${e.message}`);
    }
    return normalizeNav(raw);
  }

  // ─────────────────────────── 文件读写 ───────────────────────────
  async function requireWrite(handle) {
    if (!handle?.queryPermission) return true;
    let p = await handle.queryPermission({ mode: "readwrite" });
    if (p === "granted") return true;
    p = await handle.requestPermission({ mode: "readwrite" });
    return p === "granted";
  }

  async function readHandle(handle) {
    const file = await handle.getFile();
    return { nav: parseNavText(await file.text()), file };
  }

  async function writeHandle(handle, nav) {
    if (!(await requireWrite(handle))) throw new Error("没有写入权限");
    const w = await handle.createWritable();
    await w.write(serializeNav(nav));
    await w.close();
  }

  async function openConfigFile() {
    if (!window.showOpenFilePicker) {
      toast("当前浏览器不能直接读写文件：请用 Chrome/Edge，并通过 localhost 或 HTTPS 打开");
      return;
    }
    if (NAV_DIRTY && !confirm("当前配置有未保存的修改，继续打开会丢弃，确定？")) return;
    try {
      const [handle] = await window.showOpenFilePicker({ multiple: false, types: NAV_TYPES });
      if (!handle) return;
      const { nav, file } = await readHandle(handle);
      NAV_HANDLE = handle;
      await idbSet("handle", handle);
      await idbSet("model", nav);
      applyNav(nav, { source: "file", name: file.name });
      toast(`已打开 ${file.name}`);
      hideConfigMenu();
    } catch (e) {
      if (e?.name !== "AbortError") toast(`打开失败：${e?.message || e}`);
    }
  }

  async function pickAndWrite(nav) {
    if (!window.showSaveFilePicker) {
      toast("当前浏览器不能写文件：请用 Chrome/Edge，并通过 localhost 或 HTTPS 打开");
      return false;
    }
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: NAV_NAME || "nav.json", types: NAV_TYPES });
      if (!handle) return false;
      await writeHandle(handle, nav);
      NAV_HANDLE = handle;
      NAV_NAME = handle.name;
      NAV_SOURCE = "file";
      NAV_DIRTY = false;
      await idbSet("handle", handle);
      await idbSet("model", nav);
      updateConfigChrome();
      toast(`已保存到 ${handle.name}`);
      return true;
    } catch (e) {
      if (e?.name !== "AbortError") toast(`保存失败：${e?.message || e}`);
      return false;
    }
  }

  async function saveConfig() {
    if (!NAV) return;
    if (!NAV_HANDLE) {
      await pickAndWrite(NAV);
      return;
    }
    try {
      await writeHandle(NAV_HANDLE, NAV);
      NAV_SOURCE = "file";
      NAV_DIRTY = false;
      await idbSet("model", NAV);
      updateConfigChrome();
      toast(`已保存到 ${NAV_NAME || NAV_HANDLE.name}`);
    } catch (e) {
      toast(`保存失败：${e?.message || e}`);
    }
  }

  async function saveConfigAs() {
    if (!NAV) return;
    await pickAndWrite(NAV);
  }

  function exportNav(nav, name) {
    const blob = new Blob([serializeNav(nav)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name || NAV_NAME || "nav.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ─────────────────────────── 从当前页面生成配置 ───────────────────────────
  function buildFromPage() {
    if (NAV) return clone(NAV);
    const groups = [];
    navRoot()?.querySelectorAll(".services-group").forEach((g) => {
      const gname = (g.querySelector("h2")?.textContent || "未命名分组").trim();
      const services = [];
      g.querySelectorAll("li.service").forEach((li) => {
        const name = (li.dataset.name || "").trim();
        const a = li.querySelector(".service-title a[href]") || li.querySelector("a[href]");
        const href = a?.getAttribute("href");
        if (!name || !href || href === "#") return;
        const icon = li.querySelector(".service-icon")?.getAttribute("aria-label") || "";
        const description = (li.querySelector(".service-description")?.textContent || "").trim();
        const meta = serviceMeta(name);
        const svc = { name, href, icon, description, aliases: meta.aliases };
        if (meta.extraUrls?.length) svc.extraUrls = meta.extraUrls;
        services.push(svc);
      });
      if (services.length) groups.push({ name: gname, services });
    });
    const label = SPACES.find((s) => s.id === activeSpace())?.label || "Home";
    return normalizeNav({
      version: 1,
      spaces: [{ id: activeSpace(), label, hint: "", groups }],
    });
  }

  // ─────────────────────────── 渲染配置 ───────────────────────────
  const GROUP_CARET =
    '<svg class="ws-group-caret ml-auto text-theme-800 dark:text-theme-300 text-xl" width="1em" height="1em" viewBox="0 0 24 24" fill="currentColor"><path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z"></path></svg>';

  function groupColumns(name) {
    const n = Number(readSettings()?.layout?.[name]?.columns);
    return Number.isFinite(n) && n > 0 ? Math.min(12, n) : 5;
  }

  function iconSpec(icon) {
    const s = String(icon || "").trim();
    const m = s.match(/^(si|mdi)-([a-z0-9-]+?)(?:-#([0-9a-f]{3,8}))?$/i);
    if (m) {
      const base =
        m[1].toLowerCase() === "si"
          ? "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons"
          : "https://cdn.jsdelivr.net/npm/@mdi/svg@latest/svg";
      return { mask: `${base}/${m[2].toLowerCase()}.svg`, color: m[3] ? `#${m[3]}` : "#94a3b8" };
    }
    if (/^https?:\/\//i.test(s)) return { img: s };
    return null;
  }

  function navIcon(icon, name, href) {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_self";
    a.rel = "noreferrer";
    a.className = "shrink-0 flex items-center justify-center w-12 service-icon z-10";
    a.setAttribute("aria-label", icon || name);
    const box = document.createElement("div");
    box.style.cssText = "width:32px;height:32px;max-width:100%;max-height:100%;";
    const spec = iconSpec(icon);
    if (spec?.mask) {
      box.style.background = spec.color;
      box.style.mask = `url("${spec.mask}") center center / contain no-repeat`;
      box.style.webkitMask = `url("${spec.mask}") center center / contain no-repeat`;
    } else if (spec?.img) {
      const img = mk("img");
      img.src = spec.img;
      img.alt = "";
      img.style.cssText = "width:100%;height:100%;object-fit:contain;";
      box.appendChild(img);
    } else {
      box.style.cssText +=
        "display:flex;align-items:center;justify-content:center;border-radius:7px;" +
        "background:rgba(148,163,184,.18);color:#cbd5e1;font-size:15px;font-weight:600;";
      box.textContent = String(name || "?").trim().slice(0, 1) || "?";
    }
    a.appendChild(box);
    return a;
  }

  function navCard(svc) {
    const li = document.createElement("li");
    li.className = "service";
    li.dataset.name = svc.name;

    const card = mk("div", "shadow-md shadow-theme-900/10 dark:shadow-theme-900/20 transition-all mb-2 p-1 rounded-md font-medium text-theme-700 dark:text-theme-200 dark:hover:text-theme-300 bg-theme-100/20 hover:bg-theme-300/20 dark:bg-white/5 dark:hover:bg-white/10 relative overflow-clip service-card");
    const title = mk("div", "flex select-none z-0 service-title");

    title.appendChild(navIcon(svc.icon, svc.name, svc.href));

    const text = document.createElement("a");
    text.href = svc.href;
    text.target = "_self";
    text.rel = "noreferrer";
    text.className = "flex-1 flex items-center justify-between rounded-r-md service-title-text";
    if (svc.extraUrls?.length >= 2) text.title = sortedEnvs(svc.extraUrls).map((e) => e.label).join(" / ");

    const nameBox = mk("div", "flex-1 px-2 py-2 text-sm text-left z-10 service-name");
    nameBox.appendChild(document.createTextNode(svc.name));
    if (svc.description) {
      nameBox.appendChild(mk("p", "text-theme-500 dark:text-theme-300 text-xs font-light service-description", svc.description));
    }
    text.appendChild(nameBox);

    const tags = mk("div", "absolute top-0 right-0 flex flex-row justify-end gap-0 z-10 service-tags");
    title.append(text, tags);
    card.appendChild(title);
    li.appendChild(card);
    return li;
  }

  function navGroup(group) {
    const wrap = mk("div", "services-group flex-1 basis-full p-1 pb-0");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "flex w-full select-none items-center group";
    btn.setAttribute("aria-expanded", "true");
    const h2 = mk("h2", "flex text-theme-800 dark:text-theme-300 text-xl font-medium service-group-name", group.name);
    btn.appendChild(h2);
    btn.insertAdjacentHTML("beforeend", GROUP_CARET);

    const panel = mk("div", "transition-all overflow-hidden duration-300 ease-out ws-group-panel");
    const ul = mk("ul", "grid grid-cols-1 md:grid-cols-2 gap-x-2 mt-3 services-list ws-grid");
    ul.style.setProperty("--cols", String(groupColumns(group.name)));
    group.services.forEach((svc) => ul.appendChild(navCard(svc)));
    panel.appendChild(ul);

    btn.addEventListener("click", () => {
      const open = panel.hidden;
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      wrap.classList.toggle("ws-collapsed", !open);
    });

    wrap.append(btn, panel);
    return wrap;
  }

  function renderNavGroups() {
    const roots = defaultGroupRoots();
    const host = roots[0] || null;
    let box = byId("ws-groups");
    if (!NAV) {
      box?.remove();
      roots.forEach((r) => { r.style.display = ""; });
      document.querySelectorAll(".ws-dropdown").forEach((d) => d.remove());
      return;
    }
    roots.forEach((r) => { r.style.display = "none"; });
    if (!box) {
      box = mk("div", "flex flex-wrap m-4 sm:m-8 sm:mt-4 items-start mb-2");
      box.id = "ws-groups";
      if (host?.parentNode) host.parentNode.insertBefore(box, host.nextSibling);
      else document.querySelector(".container")?.appendChild(box);
    }
    box.innerHTML = "";
    document.querySelectorAll(".ws-dropdown").forEach((d) => d.remove());

    const space = NAV.spaces.find((s) => s.id === activeSpace()) || NAV.spaces[0];
    CONFIG_META = new Map();
    space.groups.forEach((g) => g.services.forEach((svc) => CONFIG_META.set(svc.name, svc)));
    space.groups.forEach((g) => box.appendChild(navGroup(g)));
    injectMultiEnv();
  }

  function refreshSearchPlaceholder() {
    const label = SPACES.find((s) => s.id === activeSpace())?.label || "";
    document.querySelectorAll("input[data-ws-search]").forEach((i) => {
      i.placeholder = `在 ${label} 里搜索：标题 / 域名 / 路径`;
    });
  }

  function applyNav(nav, { source = "file", name = "", dirty = false } = {}) {
    NAV = nav;
    NAV_SOURCE = source;
    NAV_NAME = name || (NAV_HANDLE?.name || "");
    NAV_DIRTY = !!dirty;
    SPACES = nav.spaces.map((s) => ({ id: s.id, label: s.label, hint: s.hint || "" }));
    injectSpaceTabs(true);
    renderNavGroups();
    rebuild();
    refreshSearchPlaceholder();
    updateConfigChrome();
  }

  function clearNav() {
    NAV = null;
    NAV_SOURCE = "default";
    NAV_NAME = "";
    NAV_DIRTY = false;
    CONFIG_META = new Map();
    SPACES = DEFAULT_SPACES;
    injectSpaceTabs(true);
    // 默认导航的卡片之前被我们清过多环境标记，这里重建一遍
    const defaultCards = defaultGroupRoots().flatMap((root) => [...root.querySelectorAll("li.service")]);
    defaultCards.forEach((li) => {
      delete li.dataset.wsMulti;
      li.classList.remove("ws-multi");
      li.querySelectorAll(".ws-caret").forEach((n) => n.remove());
    });
    document.querySelectorAll(".ws-dropdown").forEach((d) => d.remove());
    renderNavGroups();
    injectMultiEnv();
    rebuild();
    refreshSearchPlaceholder();
    updateConfigChrome();
  }

  // ─────────────────────────── 启动恢复 / 权限 ───────────────────────────
  async function bootConfig() {
    const [cached, handle] = await Promise.all([idbGet("model"), idbGet("handle")]);
    if (cached) {
      try {
        applyNav(normalizeNav(cached), { source: "cache", name: handle?.name || "" });
      } catch {}
    }
    if (!handle) return;
    NAV_HANDLE = handle;
    NAV_NAME = handle.name || NAV_NAME;
    try {
      const perm = await handle.queryPermission({ mode: "readwrite" });
      if (perm === "granted") {
        const { nav, file } = await readHandle(handle);
        applyNav(nav, { source: "file", name: file.name });
        await idbSet("model", nav);
      } else if (perm === "prompt") {
        showResumeBar(handle);
      } else {
        showResumeBar(handle);
      }
    } catch {
      toast(`配置文件 ${handle.name} 不可用，可重新打开或另存为`);
    }
  }

  function showResumeBar(handle) {
    if (byId("ws-cfg-resume")) return;
    const bar = mk("div");
    bar.id = "ws-cfg-resume";
    bar.append(mk("span", null, `上次的配置 ${handle.name} 需要授权`));
    const btn = mk("button", null, "恢复访问");
    btn.type = "button";
    btn.addEventListener("click", async () => {
      try {
        const perm = await handle.requestPermission({ mode: "readwrite" });
        if (perm !== "granted") return;
        const { nav, file } = await readHandle(handle);
        applyNav(nav, { source: "file", name: file.name });
        await idbSet("model", nav);
        bar.remove();
        toast(`已恢复 ${file.name}`);
      } catch (e) {
        toast(`读取失败：${e?.message || e}`);
      }
    });
    bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  // ─────────────────────────── 齿轮菜单 ───────────────────────────
  function updateConfigChrome() {
    const btn = byId("ws-cfg-btn");
    if (!btn) return;
    btn.classList.toggle("has-config", !!NAV);
    btn.classList.toggle("dirty", !!NAV_DIRTY);
    btn.title = NAV ? `配置：${NAV_NAME || (NAV_SOURCE === "cache" ? "缓存的配置" : "内存中的配置")}` : "配置导航（默认）";
  }

  function hideConfigMenu() {
    byId("ws-cfg-menu")?.remove();
  }

  function injectConfigButton() {
    if (byId("ws-cfg-btn")) return;
    installConfigStyles();
    const btn = mk("button");
    btn.id = "ws-cfg-btn";
    btn.type = "button";
    btn.title = "配置导航";
    btn.textContent = "⚙";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleConfigMenu();
    });
    document.body.appendChild(btn);
    document.addEventListener("mousedown", (e) => {
      if (!e.target.closest?.("#ws-cfg-btn, #ws-cfg-menu")) hideConfigMenu();
    }, true);
    updateConfigChrome();
  }

  function toggleConfigMenu() {
    if (byId("ws-cfg-menu")) {
      hideConfigMenu();
      return;
    }
    const menu = mk("div");
    menu.id = "ws-cfg-menu";
    menu.appendChild(mk("div", "ws-menu-note", NAV
      ? (NAV_NAME || (NAV_SOURCE === "cache" ? "缓存的配置（未连文件）" : "内存中的配置（未保存）"))
      : "默认导航（未绑定文件）"));
    const add = (label, fn, disabled) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ws-menu-item";
      b.textContent = label;
      b.disabled = !!disabled;
      b.addEventListener("click", async (e) => {
        e.stopPropagation();
        hideConfigMenu();
        await fn();
      });
      menu.appendChild(b);
    };
    if (NAV) {
      add("编辑配置…", () => openEditor());
      add("保存到文件", () => saveConfig(), !NAV_HANDLE);
      add("另存为…", () => saveConfigAs());
      add("导出 JSON", () => exportNav(NAV));
      add("打开其他配置文件…", () => openConfigFile());
      add("恢复默认导航", () => resetToDefault());
    } else {
      add("打开配置文件…", () => openConfigFile());
      add("从当前导航生成配置…", () => openEditor(buildFromPage()));
      add("导出当前导航", () => exportNav(buildFromPage()));
    }
    document.body.appendChild(menu);
    const r = byId("ws-cfg-btn").getBoundingClientRect();
    menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
    menu.style.bottom = `${window.innerHeight - r.top + 8}px`;
  }

  async function resetToDefault() {
    if (!confirm("恢复默认导航？个人配置文件不会被删除，但页面不再自动加载。")) return;
    closeEditor(true);
    await idbDel("handle");
    await idbDel("model");
    NAV_HANDLE = null;
    NAV_NAME = "";
    byId("ws-cfg-resume")?.remove();
    clearNav();
    toast("已恢复默认导航");
  }

  // ─────────────────────────── 编辑器 ───────────────────────────
  let EDIT = null; // { draft, space, group, card, dirty }

  function ensureEditIndices() {
    const nav = EDIT.draft;
    EDIT.space = Math.max(0, Math.min(EDIT.space, nav.spaces.length - 1));
    const sp = nav.spaces[EDIT.space];
    EDIT.group = Math.max(0, Math.min(EDIT.group, sp.groups.length - 1));
    const g = sp.groups[EDIT.group];
    if (!g || EDIT.card >= g.services.length) EDIT.card = -1;
  }

  function openEditor(seed) {
    closeSearch();
    hideConfigMenu();
    const draft = seed ? clone(seed) : NAV ? clone(NAV) : buildFromPage();
    EDIT = { draft, space: 0, group: 0, card: -1, dirty: false };
    if (!byId("ws-cfg-modal")) buildEditorDom();
    ensureEditIndices();
    renderEditor();
    byId("ws-cfg-modal").classList.add("on");
  }

  function closeEditor(skipConfirm) {
    if (!EDIT) return;
    if (!skipConfirm && EDIT.dirty && !confirm("还有未保存的修改，确定关闭？")) return;
    EDIT = null;
    byId("ws-cfg-modal")?.classList.remove("on");
  }

  function buildEditorDom() {
    const m = mk("div");
    m.id = "ws-cfg-modal";
    m.className = "ws-modal";
    m.innerHTML = `
      <div class="ws-modal-box" role="dialog" aria-modal="true" aria-label="导航配置">
        <header class="ws-modal-head">
          <div class="ws-modal-title">导航配置 <span id="ws-cfg-file"></span><span id="ws-cfg-dirty"></span></div>
          <div class="ws-modal-actions">
            <button type="button" id="ws-cfg-saveas">另存为</button>
            <button type="button" id="ws-cfg-save" class="primary">保存</button>
            <button type="button" id="ws-cfg-close" class="icon" aria-label="关闭">✕</button>
          </div>
        </header>
        <div class="ws-modal-body">
          <section class="ws-cfg-col">
            <div class="ws-col-head"><span>标签</span><button type="button" data-add="space" title="新建标签">＋</button></div>
            <ul id="ws-cfg-spaces" class="ws-cfg-list"></ul>
          </section>
          <section class="ws-cfg-col">
            <div class="ws-col-head"><span>分组</span><button type="button" data-add="group" title="新建分组">＋</button></div>
            <ul id="ws-cfg-groups" class="ws-cfg-list"></ul>
          </section>
          <section class="ws-cfg-col ws-cfg-main">
            <div class="ws-col-head"><span>卡片</span><button type="button" data-add="card" title="新建卡片">＋</button></div>
            <ul id="ws-cfg-cards" class="ws-cfg-list"></ul>
            <form id="ws-cfg-form" class="ws-cfg-form" autocomplete="off">
              <div class="ws-form-grid">
                <label>名称<input name="name" required></label>
                <label>链接<input name="href" required placeholder="https://..."></label>
                <label>图标<input name="icon" placeholder="mdi-xxx-#10b981 / si-xxx / https://..."></label>
                <label>描述<input name="description"></label>
              </div>
              <label>别名<input name="aliases" placeholder="用逗号分隔，如 github, docs, 文档"></label>
              <label>多环境（每行一个：名称 | 链接 | 权重，可省略）<textarea name="envs" rows="3" placeholder="Stage | https://... | 1"></textarea></label>
              <div class="ws-form-err" id="ws-cfg-err"></div>
              <div class="ws-form-actions">
                <button type="submit" class="primary">保存卡片</button>
                <button type="button" id="ws-cfg-cancel">取消</button>
              </div>
            </form>
          </section>
        </div>
        <footer class="ws-modal-foot">「保存卡片」只改草稿；右上角「保存」才写回你选择的 JSON 文件。</footer>
      </div>`;
    document.body.appendChild(m);

    m.addEventListener("mousedown", (e) => {
      if (e.target === m) closeEditor();
    });
    byId("ws-cfg-close").addEventListener("click", () => closeEditor());
    byId("ws-cfg-save").addEventListener("click", editorSave);
    byId("ws-cfg-saveas").addEventListener("click", editorSaveAs);
    byId("ws-cfg-cancel").addEventListener("click", () => {
      EDIT.card = -1;
      renderEditor();
    });
    m.querySelectorAll("[data-add]").forEach((b) => {
      b.addEventListener("click", () => addEntity(b.dataset.add));
    });
    byId("ws-cfg-form").addEventListener("submit", submitCard);
  }

  function opBtn(label, title, fn) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ws-op";
    b.textContent = label;
    b.title = title;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      fn();
    });
    return b;
  }

  function moveIn(arr, i, d) {
    const j = i + d;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }

  function mutateDraft(fn) {
    if (!EDIT) return;
    const snap = JSON.stringify(EDIT.draft);
    try {
      fn();
      EDIT.draft = normalizeNav(EDIT.draft);
      EDIT.dirty = true;
    } catch (e) {
      EDIT.draft = JSON.parse(snap);
      toast(e.message);
    }
    ensureEditIndices();
    renderEditor();
  }

  function addEntity(kind) {
    if (!EDIT) return;
    if (kind === "space") {
      const label = prompt("标签名称", "新标签");
      if (!label || !label.trim()) return;
      mutateDraft(() => {
        let base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "space";
        let id = base;
        let n = 2;
        while (EDIT.draft.spaces.some((s) => s.id === id)) id = `${base}-${n++}`;
        EDIT.draft.spaces.push({ id, label: label.trim(), hint: "", groups: [] });
        EDIT.space = EDIT.draft.spaces.length - 1;
        EDIT.group = 0;
        EDIT.card = -1;
      });
    } else if (kind === "group") {
      const name = prompt("分组名称", "新分组");
      if (!name || !name.trim()) return;
      mutateDraft(() => {
        const sp = EDIT.draft.spaces[EDIT.space];
        sp.groups.push({ name: name.trim(), services: [] });
        EDIT.group = sp.groups.length - 1;
        EDIT.card = -1;
      });
    } else if (kind === "card") {
      EDIT.card = -1;
      renderEditor();
      setTimeout(() => byId("ws-cfg-form")?.elements.namedItem("name")?.focus(), 0);
    }
  }

  function renameEntity(kind, i) {
    if (!EDIT) return;
    const sp = EDIT.draft.spaces[EDIT.space];
    let cur = "";
    if (kind === "space") cur = EDIT.draft.spaces[i].label;
    if (kind === "group") cur = sp.groups[i].name;
    const next = prompt(kind === "space" ? "标签名称" : "分组名称", cur);
    if (!next || !next.trim() || next.trim() === cur) return;
    mutateDraft(() => {
      if (kind === "space") EDIT.draft.spaces[i].label = next.trim();
      else sp.groups[i].name = next.trim();
    });
  }

  function deleteEntity(kind, i) {
    if (!EDIT) return;
    const sp = EDIT.draft.spaces[EDIT.space];
    if (kind === "space" && EDIT.draft.spaces.length <= 1) {
      toast("至少保留一个标签");
      return;
    }
    if (!confirm("确定删除？")) return;
    mutateDraft(() => {
      if (kind === "space") {
        EDIT.draft.spaces.splice(i, 1);
        EDIT.space = Math.max(0, Math.min(EDIT.space, EDIT.draft.spaces.length - 1));
        EDIT.group = 0;
        EDIT.card = -1;
      } else if (kind === "group") {
        sp.groups.splice(i, 1);
        EDIT.group = Math.max(0, Math.min(EDIT.group, sp.groups.length - 1));
        EDIT.card = -1;
      } else {
        sp.groups[EDIT.group].services.splice(i, 1);
        EDIT.card = -1;
      }
    });
  }

  function moveEntity(kind, i, d) {
    if (!EDIT) return;
    const sp = EDIT.draft.spaces[EDIT.space];
    mutateDraft(() => {
      if (kind === "space") {
        moveIn(EDIT.draft.spaces, i, d);
        EDIT.space = i + d;
      } else if (kind === "group") {
        moveIn(sp.groups, i, d);
        EDIT.group = i + d;
      } else {
        moveIn(sp.groups[EDIT.group].services, i, d);
      }
    });
  }

  function selectSpace(i) {
    EDIT.space = i;
    EDIT.group = 0;
    EDIT.card = -1;
    renderEditor();
  }

  function selectGroup(i) {
    EDIT.group = i;
    EDIT.card = -1;
    renderEditor();
  }

  function selectCard(i) {
    EDIT.card = i;
    renderEditor();
  }

  function renderEditor() {
    if (!EDIT) return;
    ensureEditIndices();
    const nav = EDIT.draft;
    const space = nav.spaces[EDIT.space];
    const group = space.groups[EDIT.group];

    const spacesUl = byId("ws-cfg-spaces");
    spacesUl.innerHTML = "";
    nav.spaces.forEach((s, i) => {
      const li = mk("li", `ws-cfg-item${i === EDIT.space ? " on" : ""}`);
      li.title = s.id;
      li.appendChild(mk("span", "ws-cfg-name", s.label));
      const ops = mk("span", "ws-cfg-ops");
      ops.append(
        opBtn("↑", "上移", () => moveEntity("space", i, -1)),
        opBtn("↓", "下移", () => moveEntity("space", i, 1)),
        opBtn("✎", "改名", () => renameEntity("space", i)),
        opBtn("✕", "删除", () => deleteEntity("space", i)),
      );
      li.appendChild(ops);
      li.addEventListener("click", () => selectSpace(i));
      spacesUl.appendChild(li);
    });

    const groupsUl = byId("ws-cfg-groups");
    groupsUl.innerHTML = "";
    space.groups.forEach((g, i) => {
      const li = mk("li", `ws-cfg-item${i === EDIT.group ? " on" : ""}`);
      li.appendChild(mk("span", "ws-cfg-name", g.name));
      li.appendChild(mk("span", "ws-cfg-sub", `${g.services.length}`));
      const ops = mk("span", "ws-cfg-ops");
      ops.append(
        opBtn("↑", "上移", () => moveEntity("group", i, -1)),
        opBtn("↓", "下移", () => moveEntity("group", i, 1)),
        opBtn("✎", "改名", () => renameEntity("group", i)),
        opBtn("✕", "删除", () => deleteEntity("group", i)),
      );
      li.appendChild(ops);
      li.addEventListener("click", () => selectGroup(i));
      groupsUl.appendChild(li);
    });

    const cardsUl = byId("ws-cfg-cards");
    cardsUl.innerHTML = "";
    if (group) {
      group.services.forEach((svc, i) => {
        const li = mk("li", `ws-cfg-item${i === EDIT.card ? " on" : ""}`);
        li.appendChild(mk("span", "ws-cfg-name", svc.name));
        li.appendChild(mk("span", "ws-cfg-sub", svc.href.replace(/^https?:\/\//, "")));
        const ops = mk("span", "ws-cfg-ops");
        ops.append(
          opBtn("↑", "上移", () => moveEntity("card", i, -1)),
          opBtn("↓", "下移", () => moveEntity("card", i, 1)),
          opBtn("✎", "编辑", () => selectCard(i)),
          opBtn("✕", "删除", () => deleteEntity("card", i)),
        );
        li.appendChild(ops);
        li.addEventListener("click", () => selectCard(i));
        cardsUl.appendChild(li);
      });
    }

    const f = byId("ws-cfg-form");
    const svc = group && EDIT.card >= 0 ? group.services[EDIT.card] : null;
    const val = (n) => f.elements.namedItem(n) || null;
    val("name").value = svc?.name || "";
    val("href").value = svc?.href || "";
    val("icon").value = svc?.icon || "";
    val("description").value = svc?.description || "";
    val("aliases").value = (svc?.aliases || []).join(", ");
    val("envs").value = (svc?.extraUrls || [])
      .map((e) => `${e.label} | ${e.href}${e.weight != null ? ` | ${e.weight}` : ""}`)
      .join("\n");
    byId("ws-cfg-err").textContent = "";
    byId("ws-cfg-file").textContent = NAV_NAME ? `· ${NAV_NAME}` : "· 未绑定文件（保存时选择）";
    byId("ws-cfg-dirty").textContent = EDIT.dirty ? "● 未保存" : "";
  }

  function parseEnvs(text) {
    return String(text || "")
      .split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, i) => {
        const at = line.indexOf("|");
        if (at < 0) return { label: `环境 ${i + 1}`, href: line };
        const label = line.slice(0, at).trim() || `环境 ${i + 1}`;
        const rest = line.slice(at + 1);
        const bar = rest.lastIndexOf("|");
        let href = rest.trim();
        let weight;
        if (bar >= 0) {
          const tail = rest.slice(bar + 1).trim();
          if (tail !== "" && Number.isFinite(Number(tail))) {
            weight = Number(tail);
            href = rest.slice(0, bar).trim();
          }
        }
        return weight === undefined ? { label, href } : { label, href, weight };
      });
  }

  function submitCard(e) {
    e.preventDefault();
    if (!EDIT) return;
    const f = e.currentTarget;
    const get = (n) => f.elements.namedItem(n)?.value?.trim() || "";
    const svc = {
      name: get("name"),
      href: get("href"),
      icon: get("icon"),
      description: get("description"),
      aliases: get("aliases"),
      extraUrls: parseEnvs(f.elements.namedItem("envs")?.value || ""),
    };
    if (!svc.extraUrls.length) delete svc.extraUrls;
    const group = EDIT.draft.spaces[EDIT.space].groups[EDIT.group];
    if (!group) {
      byId("ws-cfg-err").textContent = "先新建一个分组";
      return;
    }
    const snap = JSON.stringify(EDIT.draft);
    if (EDIT.card >= 0) group.services[EDIT.card] = svc;
    else {
      group.services.push(svc);
      EDIT.card = group.services.length - 1;
    }
    try {
      EDIT.draft = normalizeNav(EDIT.draft);
    } catch (err) {
      EDIT.draft = JSON.parse(snap);
      byId("ws-cfg-err").textContent = err.message;
      return;
    }
    EDIT.dirty = true;
    renderEditor();
    toast("卡片已加入草稿，点右上角「保存」写回文件");
  }

  async function editorSave() {
    if (!EDIT) return;
    let nav;
    try {
      nav = normalizeNav(EDIT.draft);
    } catch (e) {
      toast(`配置有问题：${e.message}`);
      return;
    }
    if (!NAV_HANDLE) {
      if (await pickAndWrite(nav)) {
        NAV = nav;
        applyNav(nav, { source: "file", name: NAV_NAME });
        closeEditor(true);
      }
      return;
    }
    try {
      await writeHandle(NAV_HANDLE, nav);
      NAV = nav;
      NAV_NAME = NAV_NAME || NAV_HANDLE.name;
      applyNav(nav, { source: "file", name: NAV_NAME });
      await idbSet("model", nav);
      toast(`已保存到 ${NAV_NAME}`);
      closeEditor(true);
    } catch (e) {
      // 写失败时页面保持原样，草稿还在编辑器里
      toast(`写文件失败：${e?.message || e}（草稿还在，可重试或「另存为」）`);
    }
  }

  async function editorSaveAs() {
    if (!EDIT) return;
    let nav;
    try {
      nav = normalizeNav(EDIT.draft);
    } catch (e) {
      toast(`配置有问题：${e.message}`);
      return;
    }
    if (await pickAndWrite(nav)) {
      NAV = nav;
      applyNav(nav, { source: "file", name: NAV_NAME });
      closeEditor(true);
    }
  }

  document.addEventListener("keydown", (e) => {
    if (!EDIT) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeEditor();
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (NAV_DIRTY || EDIT?.dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  function toast(message, ms = 3600) {
    installConfigStyles();
    let t = byId("ws-toast");
    if (!t) {
      t = mk("div");
      t.id = "ws-toast";
      document.body.appendChild(t);
    }
    t.textContent = message;
    t.classList.add("on");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.remove("on"), ms);
  }

  function installConfigStyles() {
    if (byId("ws-cfg-style")) return;
    const st = document.createElement("style");
    st.id = "ws-cfg-style";
    st.textContent = `
      #ws-cfg-btn {
        position: fixed; right: 14px; bottom: 14px; z-index: 9990;
        width: 34px; height: 34px; border-radius: 9px; cursor: pointer;
        border: 1px solid rgba(148,163,184,.35); background: rgba(26,36,55,.9);
        color: #cbd5e1; font-size: 17px; line-height: 1; opacity: .55;
        transition: opacity .15s ease, background .15s ease;
      }
      #ws-cfg-btn:hover { opacity: 1; background: #334155; }
      #ws-cfg-btn.has-config { color: #93c5fd; border-color: rgba(59,130,246,.5); }
      #ws-cfg-btn.dirty::after {
        content: ""; position: absolute; top: 4px; right: 4px;
        width: 6px; height: 6px; border-radius: 50%; background: #fbbf24;
      }
      #ws-cfg-menu {
        position: fixed; z-index: 9991; min-width: 200px; padding: 6px;
        background: #182136; border: 1px solid rgba(148,163,184,.4);
        border-radius: 10px; box-shadow: 0 18px 44px rgba(2,6,23,.85);
        font: 13px/1.45 -apple-system, "PingFang SC", system-ui, sans-serif;
      }
      .ws-menu-note {
        padding: 6px 9px 8px; color: #7c8ba1; font-size: 11px;
        border-bottom: 1px solid rgba(148,163,184,.18); margin-bottom: 4px;
        max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .ws-menu-item {
        display: block; width: 100%; text-align: left; padding: 7px 9px;
        border: 0; border-radius: 6px; background: none; color: #cbd5e1;
        cursor: pointer; font: inherit;
      }
      .ws-menu-item:hover:not(:disabled) { background: #334155; color: #f8fafc; }
      .ws-menu-item:disabled { color: #64748b; cursor: default; }
      #ws-cfg-resume {
        position: fixed; left: 14px; bottom: 14px; z-index: 9990;
        display: flex; align-items: center; gap: 8px; padding: 8px 10px;
        background: #182136; border: 1px solid rgba(251,191,36,.5);
        border-radius: 9px; color: #e2e8f0;
        font: 12px/1.4 -apple-system, "PingFang SC", system-ui, sans-serif;
      }
      #ws-cfg-resume button {
        padding: 4px 9px; border-radius: 6px; cursor: pointer; font: inherit;
        border: 1px solid rgba(251,191,36,.55); background: rgba(251,191,36,.14); color: #fde68a;
      }
      #ws-toast {
        position: fixed; left: 50%; bottom: 22px; z-index: 10002;
        transform: translateX(-50%) translateY(8px);
        max-width: min(680px, 92vw); padding: 9px 14px; border-radius: 8px;
        background: #1a2437; border: 1px solid rgba(148,163,184,.4); color: #e2e8f0;
        font: 13px/1.45 -apple-system, "PingFang SC", system-ui, sans-serif;
        opacity: 0; pointer-events: none; transition: opacity .18s ease, transform .18s ease;
      }
      #ws-toast.on { opacity: 1; transform: translateX(-50%) translateY(0); }

      @media (min-width: 1024px) {
        .ws-grid { grid-template-columns: repeat(var(--cols, 5), minmax(0, 1fr)); }
      }
      .ws-group-panel[hidden] { display: none; }
      .ws-group-caret { opacity: 0; transition: opacity .15s ease, transform .15s ease; }
      .services-group:hover .ws-group-caret { opacity: 1; }
      .services-group.ws-collapsed .ws-group-caret { transform: rotate(-90deg); }

      .ws-modal {
        position: fixed; inset: 0; z-index: 10001; display: none;
        align-items: center; justify-content: center; background: rgba(2,6,23,.62);
      }
      .ws-modal.on { display: flex; }
      .ws-modal-box {
        width: min(1060px, 94vw); height: min(78vh, 720px);
        display: flex; flex-direction: column; overflow: hidden;
        background: #111a2b; border: 1px solid rgba(148,163,184,.35);
        border-radius: 12px; box-shadow: 0 24px 60px rgba(2,6,23,.9);
        color: #cbd5e1; font: 13px/1.45 -apple-system, "PingFang SC", system-ui, sans-serif;
      }
      .ws-modal-head {
        display: flex; align-items: center; gap: 10px; padding: 12px 14px;
        border-bottom: 1px solid rgba(148,163,184,.18);
      }
      .ws-modal-title { font-weight: 600; color: #f8fafc; }
      #ws-cfg-file { color: #7c8ba1; font-weight: 400; font-size: 12px; }
      #ws-cfg-dirty { color: #fbbf24; font-size: 12px; margin-left: 6px; }
      .ws-modal-actions { margin-left: auto; display: flex; gap: 8px; }
      .ws-modal-actions button, .ws-form-actions button {
        padding: 6px 12px; border-radius: 7px; cursor: pointer; font: inherit;
        border: 1px solid rgba(148,163,184,.3); background: rgba(255,255,255,.05); color: #cbd5e1;
      }
      .ws-modal-actions button:hover, .ws-form-actions button:hover { background: rgba(255,255,255,.1); }
      .ws-modal-actions .icon { padding: 6px 9px; }
      button.primary { background: rgba(59,130,246,.22); border-color: rgba(59,130,246,.55); color: #dbeafe; }
      .ws-modal-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 210px 210px 1fr; }
      .ws-cfg-col { min-width: 0; display: flex; flex-direction: column; border-right: 1px solid rgba(148,163,184,.14); }
      .ws-cfg-col:last-child { border-right: 0; }
      .ws-col-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 9px 12px; color: #7c8ba1; font-size: 11.5px;
        letter-spacing: .06em; text-transform: uppercase;
      }
      .ws-col-head button {
        width: 22px; height: 22px; border-radius: 5px; cursor: pointer; line-height: 1;
        border: 1px solid rgba(148,163,184,.3); background: none; color: #cbd5e1;
      }
      .ws-cfg-list { list-style: none; margin: 0; padding: 0 8px 8px; overflow: auto; flex: 1; min-height: 0; }
      .ws-cfg-item {
        display: flex; align-items: center; gap: 6px; padding: 6px 8px;
        border-radius: 6px; cursor: pointer; color: #cbd5e1;
      }
      .ws-cfg-item:hover { background: rgba(148,163,184,.1); }
      .ws-cfg-item.on { background: rgba(59,130,246,.18); color: #f8fafc; }
      .ws-cfg-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ws-cfg-sub { color: #64748b; font-size: 11px; margin-left: auto; max-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ws-cfg-ops { margin-left: auto; display: none; gap: 2px; flex: none; }
      .ws-cfg-item:hover .ws-cfg-ops, .ws-cfg-item.on .ws-cfg-ops { display: flex; }
      .ws-cfg-ops .ws-op {
        width: 20px; height: 20px; padding: 0; border: 0; border-radius: 4px;
        background: rgba(255,255,255,.06); color: #cbd5e1; cursor: pointer; font-size: 11px; line-height: 1;
      }
      .ws-cfg-ops .ws-op:hover { background: rgba(255,255,255,.16); }
      .ws-cfg-main .ws-cfg-list { max-height: 38%; }
      .ws-cfg-form { border-top: 1px solid rgba(148,163,184,.18); padding: 10px 12px 12px; overflow: auto; }
      .ws-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .ws-cfg-form label { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; color: #94a3b8; margin-bottom: 8px; }
      .ws-cfg-form input, .ws-cfg-form textarea {
        width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 6px;
        border: 1px solid rgba(148,163,184,.3); background: #0b1220; color: #e2e8f0;
        font: 12.5px/1.4 -apple-system, "PingFang SC", system-ui, sans-serif;
      }
      .ws-cfg-form input:focus, .ws-cfg-form textarea:focus { outline: none; border-color: #3b82f6; }
      .ws-form-actions { display: flex; gap: 8px; }
      .ws-form-err { color: #fca5a5; min-height: 16px; font-size: 12px; margin: 2px 0 6px; }
      .ws-modal-foot { padding: 8px 14px; border-top: 1px solid rgba(148,163,184,.18); color: #64748b; font-size: 11.5px; }
      @media (max-width: 860px) {
        .ws-modal-body { grid-template-columns: 1fr; overflow: auto; }
        .ws-cfg-col { border-right: 0; border-bottom: 1px solid rgba(148,163,184,.14); max-height: 40vh; }
      }
    `;
    document.head.appendChild(st);
  }

  // ─────────────────────────── CDN 图标异步加载 ───────────────────────────
  // Homepage 的 mdi-*/si-* 图标（以及本文件 navIcon 生成的卡片）都是
  // inline style 里的 CSS mask，指向 cdn.jsdelivr.net。这里先把 mask 摘掉留占位，
  // 等 window load 之后浏览器空闲时再挂回来；后续动态渲染出的图标同样处理。
  const CDN_ICON_RE = /cdn\.jsdelivr\.net/i;
  const ICON_PLACEHOLDER =
    "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const deferredMaskEls = new Map(); // el -> { background, mask, webkitMask }
  const deferredImgs = new Map(); // img -> { src, srcset }
  let cdnIconObserver = null;
  let iconRestorePending = false;

  function stashMask(el) {
    if (!el || el.nodeType !== 1 || el.dataset.wsCdnStashed === "1") return;
    const styleAttr = el.getAttribute("style") || "";
    if (!CDN_ICON_RE.test(styleAttr)) return;
    const st = el.style;
    const mask = st.getPropertyValue("mask");
    const webkitMask = st.getPropertyValue("-webkit-mask");
    if (!mask && !webkitMask) return;
    el.dataset.wsCdnStashed = "1";
    deferredMaskEls.set(el, {
      background: st.getPropertyValue("background"),
      mask,
      webkitMask,
    });
    // 摘掉 mask 后不要露出一块纯色方块，等图标回来再显示
    st.setProperty("mask", "none");
    st.setProperty("-webkit-mask", "none");
    st.setProperty("background", "transparent");
    scheduleIconRestore();
  }

  function stashImg(img) {
    if (!img || img.nodeType !== 1 || img.dataset.wsCdnStashed === "1") return;
    const src = img.getAttribute("src") || "";
    if (!CDN_ICON_RE.test(src)) return;
    img.dataset.wsCdnStashed = "1";
    deferredImgs.set(img, { src, srcset: img.getAttribute("srcset") || "" });
    img.setAttribute("src", ICON_PLACEHOLDER);
    img.removeAttribute("srcset");
    img.setAttribute("decoding", "async");
    img.setAttribute("loading", "lazy");
    img.setAttribute("fetchpriority", "low");
    scheduleIconRestore();
  }

  function stashCdnIcon(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.tagName === "IMG") stashImg(el);
    else stashMask(el);
    if (!el.childElementCount) return;
    el.querySelectorAll('[style*="jsdelivr"], img[src*="jsdelivr"]').forEach((n) => {
      if (n.tagName === "IMG") stashImg(n);
      else stashMask(n);
    });
  }

  function restoreCdnIcons() {
    iconRestorePending = false;
    for (const [el, saved] of deferredMaskEls) {
      deferredMaskEls.delete(el);
      if (!el.isConnected) continue;
      if (saved.background) el.style.setProperty("background", saved.background);
      if (saved.mask) el.style.setProperty("mask", saved.mask);
      if (saved.webkitMask) el.style.setProperty("-webkit-mask", saved.webkitMask);
    }
    for (const [img, saved] of deferredImgs) {
      deferredImgs.delete(img);
      if (!img.isConnected) continue;
      if (saved.srcset) img.setAttribute("srcset", saved.srcset);
      img.setAttribute("src", saved.src);
    }
  }

  function scheduleIconRestore() {
    if (iconRestorePending) return;
    iconRestorePending = true;
    const go = () => {
      if (!iconRestorePending) return;
      const idle = () => {
        if (iconRestorePending) restoreCdnIcons();
      };
      if ("requestIdleCallback" in window) {
        window.requestIdleCallback(idle, { timeout: 1500 });
      } else {
        setTimeout(idle, 150);
      }
    };
    if (document.readyState === "complete") {
      // load 已经发生：让出当前任务，再等浏览器空闲
      setTimeout(go, 0);
    } else {
      window.addEventListener("load", go, { once: true });
      // 兜底：极端情况下错过 load 事件也还能恢复
      window.addEventListener("pageshow", go, { once: true });
    }
  }

  function installAsyncCdnIcons() {
    if (cdnIconObserver) return;
    stashCdnIcon(document.body);
    cdnIconObserver = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === "attributes") {
          if (m.attributeName === "style") stashCdnIcon(m.target);
        } else {
          for (const n of m.addedNodes) stashCdnIcon(n);
        }
      }
    });
    cdnIconObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    });
  }

  // ─────────────────────────── 启动 ───────────────────────────
  const tick = () => {
    removeNativeSearchWidget();
    // React 偶尔会重新挂载分组容器；个人配置生效时保持默认分组隐藏
    if (NAV) {
      defaultGroupRoots().forEach((host) => {
        if (host.style.display !== "none") host.style.display = "none";
      });
    }
    injectMultiEnv();
  };

  const start = () => {
    injectSpaceStyles();
    installConfigStyles();
    installAsyncCdnIcons();
    injectSpaceTabs();
    ensureSearchDom();
    rebuild();
    tick();
    injectConfigButton();
    new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
    [400, 1200, 3000].forEach((t) => setTimeout(() => { rebuild(); tick(); }, t));
    // 控制台调试入口
    window.__wsHome = {
      get spaces() { return SPACES; },
      get activeSpace() { return activeSpace(); },
      search: focusSearch,
      count: () => INDEX.length,
      debug: () => ({ results: results.map((x) => x.item.name), active, dropOpen: !!dropEl?.classList.contains("on") }),
      config: {
        get: () => NAV,
        apply: (obj) => {
          const nav = normalizeNav(obj);
          applyNav(nav, { source: "memory" });
          return nav;
        },
        build: buildFromPage,
        open: openConfigFile,
        save: saveConfig,
        saveAs: saveConfigAs,
        editor: (seed) => openEditor(seed),
        clear: clearNav,
        validate: (obj) => normalizeNav(obj),
        export: (obj) => exportNav(normalizeNav(obj || NAV || buildFromPage())),
        cache: (obj) => idbSet("model", obj),
        readCache: () => idbGet("model"),
      },
    };
    bootConfig();
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
