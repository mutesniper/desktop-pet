"use strict";

const path = require("path");
const os = require("os");
const zlib = require("zlib");
const { execFile } = require("child_process");
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  screen,
  ipcMain,
  globalShortcut,
  net,
  clipboard,
  shell
} = require("electron");
const { LlamaManager } = require("./llamaManager");
const { AppUpdater } = require("./updater");

const IS_MAC = process.platform === "darwin";
const IS_WIN = process.platform === "win32";
const MOD_LABEL = IS_MAC ? "Option" : "Alt";

// 启动期内存优化：限制 V8 老生代堆上限并禁用多余 HTTP 磁盘缓存
app.commandLine.appendSwitch("js-flags", "--max-old-space-size=128");
app.commandLine.appendSwitch("disable-http-cache");

let mainWindow = null;
let tray = null;
let statsTimer = null;
const llamaManager = new LlamaManager();
const appUpdater = new AppUpdater();
let startupUpdateChecked = false;
let lastCpuTimes = null;
let lastIgnoreState = null;
let lastSentStats = { cpu: -1, mem: -1 };

const trayState = {
  visible: true,
  followMouse: false,
  theme: "cyan",
  panelVisible: false,
  alwaysOnTop: true,
  autoLaunch: false,
  dockPosition: "bottom-right",
  lang: "zh"
};

const TRAY_I18N = {
  zh: {
    tooltip: "Neon Bot 桌面小宠物",
    hide: (m) => `隐藏挂件 (${m}+Shift+H)`,
    show: (m) => `显示挂件 (${m}+Shift+H)`,
    openAI: (m) => `打开 AI 对话 (${m}+Shift+A)`,
    clipAsk: (m) => `📋 剪贴板快捷问答 (${m}+Shift+Q)`,
    follow: "追随鼠标",
    dock: "停靠位置",
    dockLabels: { "top-left": "左上角", "top-right": "右上角", "bottom-left": "左下角", "bottom-right": "右下角" },
    theme: "配色芯片",
    themeLabels: { cyan: "霓虹青", violet: "赛博紫", gold: "黑金", pink: "樱花粉" },
    panel: "显示控制面板",
    top: "始终置顶",
    autoLaunch: "开机自动启动",
    reset: "重置位置",
    cleanup: "🧹 一键清理内存",
    checkUpdate: "🔄 检查更新",
    langMenu: "语言 / Language",
    quit: "退出 Neon Bot"
  },
  en: {
    tooltip: "Neon Bot Desktop Pet",
    hide: (m) => `Hide Pet (${m}+Shift+H)`,
    show: (m) => `Show Pet (${m}+Shift+H)`,
    openAI: (m) => `Open AI Chat (${m}+Shift+A)`,
    clipAsk: (m) => `📋 Clipboard Quick Ask (${m}+Shift+Q)`,
    follow: "Follow Mouse",
    dock: "Dock Position",
    dockLabels: { "top-left": "Top Left", "top-right": "Top Right", "bottom-left": "Bottom Left", "bottom-right": "Bottom Right" },
    theme: "Color Theme",
    themeLabels: { cyan: "Neon Cyan", violet: "Cyber Violet", gold: "Obsidian Gold", pink: "Sakura Pink" },
    panel: "Show Control Panel",
    top: "Always on Top",
    autoLaunch: "Launch at Login",
    reset: "Reset Position",
    cleanup: "🧹 Clean RAM",
    checkUpdate: "🔄 Check for Updates",
    langMenu: "Language / 语言",
    quit: "Quit Neon Bot"
  }
};

const DOCK_IDS = ["top-left", "top-right", "bottom-left", "bottom-right"];
const THEME_IDS = ["cyan", "violet", "gold", "pink"];

function getTrayText() {
  return TRAY_I18N[trayState.lang === "en" ? "en" : "zh"];
}

/* ============================================================================
 * 1. 程序化生成 16x16 托盘小机器人 PNG 图标（零外部图标文件依赖）
 * ============================================================================ */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createRobotTrayIcon() {
  const w = 16;
  const h = 16;
  const raw = Buffer.alloc((w * 4 + 1) * h);

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const offset = y * (w * 4 + 1) + 1 + x * 4;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
    raw[offset + 3] = a;
  };

  for (let y = 0; y < h; y++) {
    // filter byte = 0
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      // 深灰圆角机器人头部轮廓
      const inHead =
        y >= 3 &&
        y <= 12 &&
        x >= 2 &&
        x <= 13 &&
        !((y === 3 || y === 12) && (x === 2 || x === 13));
      if (inHead) {
        setPixel(x, y, 42, 52, 68, 255);
      }
      // 金属边框微亮
      const isTopRim = y === 3 && x >= 3 && x <= 12;
      if (isTopRim) {
        setPixel(x, y, 92, 108, 130, 255);
      }
      // 黑色面罩
      if (y >= 5 && y <= 10 && x >= 3 && x <= 12) {
        setPixel(x, y, 9, 16, 26, 255);
      }
      // 发光青色眼睛
      if ((y === 7 || y === 8) && (x === 5 || x === 6 || x === 9 || x === 10)) {
        setPixel(x, y, 0, 240, 255, 255);
      }
      // 顶部发光晶体
      if ((y === 1 || y === 2) && (x === 7 || x === 8)) {
        setPixel(x, y, 0, 240, 255, y === 1 ? 230 : 255);
      }
      // 底部微弱悬浮光环
      if (y === 14 && x >= 5 && x <= 10) {
        setPixel(x, y, 0, 229, 255, x >= 6 && x <= 9 ? 235 : 140);
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const pngBuffer = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0))
  ]);

  return nativeImage.createFromBuffer(pngBuffer);
}

/* ============================================================================
 * 2. 真实 Windows CPU / 内存占用采集
 * ============================================================================ */
function readCpuTotals() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function sampleSystemStats() {
  const current = readCpuTotals();
  let cpuPct = 0;
  if (lastCpuTimes) {
    const idleDelta = current.idle - lastCpuTimes.idle;
    const totalDelta = current.total - lastCpuTimes.total;
    if (totalDelta > 0) {
      cpuPct = Math.round((1 - idleDelta / totalDelta) * 100);
    }
  }
  lastCpuTimes = current;

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0;

  return {
    cpu: Math.max(0, Math.min(100, cpuPct)),
    mem: Math.max(0, Math.min(100, memPct))
  };
}

function stopSystemTelemetry() {
  if (statsTimer) {
    clearInterval(statsTimer);
    statsTimer = null;
  }
}

function startSystemTelemetry() {
  stopSystemTelemetry();
  lastCpuTimes = readCpuTotals();
  lastSentStats = { cpu: -1, mem: -1 };
  statsTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    const stats = sampleSystemStats();
    if (stats.cpu === lastSentStats.cpu && stats.mem === lastSentStats.mem) return;
    lastSentStats = { cpu: stats.cpu, mem: stats.mem };
    mainWindow.webContents.send("pet:system-stats", stats);
  }, 3000);
}

/* ============================================================================
 * 3. 多层联网检索路由（网页直读 / GitHub API / 可选 Tavily / 维基+Bing）
 * ============================================================================ */
function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, num) => String.fromCharCode(parseInt(num, 10)));
}

function stripTags(html) {
  return decodeHtmlEntities(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(text, maxLen = 180) {
  const s = String(text || "").trim();
  return s.length > maxLen ? `${s.slice(0, maxLen)}...` : s;
}

function parseBingHtml(html) {
  const results = [];
  const blockRegex = /<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = blockRegex.exec(html)) !== null && results.length < 8) {
    const block = match[1];
    const linkMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const url = decodeHtmlEntities(linkMatch[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    const title = stripTags(linkMatch[2]);

    let snippet = "";
    const pMatch =
      block.match(/<div[^>]*class="[^"]*\bb_caption\b[^"]*"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<p[^>]*class="[^"]*\bb_lineclamp\w*[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    if (pMatch) {
      snippet = truncateText(stripTags(pMatch[1]));
    }
    if (title) {
      results.push({ title, url, snippet });
    }
  }
  return results;
}

function filterGenericBingResults(results, query) {
  const genericUrlRe = /^https?:\/\/(www\.)?github\.com\/?(login|signup|explore|about)?\/?$/i;
  const genericTitleRe = /^(Sign in to GitHub|GitHub\s*[·\-\u00b7]\s*Change is constant|GitHub中文社区|GitHub Help|GitHub Japan)/i;
  const askingHome = /^(什么是|介绍)\s*github\s*$/i.test(query.trim());
  if (askingHome) return results.slice(0, 5);
  return results.filter((r) => !genericUrlRe.test(r.url) && !genericTitleRe.test(r.title)).slice(0, 5);
}

function cleanGeneralQuery(query) {
  return String(query || "")
    .replace(/[？?！!，,。；;]/g, " ")
    .replace(/(请问|帮我|查一下|搜一下|搜索|告诉我|是什么|有哪些|怎么样|如何|一下|的)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractGithubUsername(query) {
  const stopWords = new Set([
    "user", "users", "repo", "repos", "repository", "repositories",
    "search", "com", "api", "top", "hot", "open", "source", "star", "stars",
    "project", "projects", "profile", "account", "trending", "help", "login", "www"
  ]);
  const patterns = [
    /github\.com\/([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)/i,
    /(?:github|gh)(?:用户|作者|账号|博主|开发者|主页)[\s@：:]*([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)/i,
    /(?:github|gh)\s*(?:user|account|owner|上|里)?[\s@：:]+([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)/i,
    /([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)\s*(?:的|在)\s*(?:github|gh)/i
  ];
  for (const re of patterns) {
    const m = query.match(re);
    if (m && m[1] && !stopWords.has(m[1].toLowerCase())) {
      return m[1];
    }
  }
  return null;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = Object.assign(
      {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
      },
      options.headers || {}
    );
    const res = await net.fetch(url, {
      method: options.method || "GET",
      signal: controller.signal,
      headers,
      body: options.body
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return options.json ? await res.json() : await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function searchGithub(query) {
  const ghHeaders = {
    "User-Agent": "Neon-Desktop-Pet",
    Accept: "application/vnd.github+json"
  };

  const username = extractGithubUsername(query);
  if (username) {
    try {
      const [profile, repos] = await Promise.all([
        fetchWithTimeout(`https://api.github.com/users/${encodeURIComponent(username)}`, { headers: ghHeaders, json: true }),
        fetchWithTimeout(`https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=100&sort=updated`, { headers: ghHeaders, json: true })
      ]);
      const results = [];
      if (profile && profile.login) {
        results.push({
          title: `GitHub 用户：${profile.login}${profile.name ? ` (${profile.name})` : ""}`,
          url: profile.html_url,
          snippet: truncateText(
            `公开仓库 ${profile.public_repos} 个，Followers ${profile.followers}。${profile.bio ? "简介：" + profile.bio : ""}`,
            220
          )
        });
      }
      if (Array.isArray(repos) && repos.length > 0) {
        const sorted = [...repos].sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0));
        for (const r of sorted.slice(0, 8)) {
          const lang = r.language ? ` · ${r.language}` : "";
          const forkTag = r.fork ? " [Fork]" : "";
          const updated = r.pushed_at ? ` · 更新于 ${String(r.pushed_at).slice(0, 10)}` : "";
          results.push({
            title: `${r.full_name} (★${r.stargazers_count || 0}${lang}${forkTag})`,
            url: r.html_url,
            snippet: truncateText(`${r.description || "无简介"}${updated}`, 180)
          });
        }
      }
      if (results.length > 0) {
        return { ok: true, engine: "GitHub API", results };
      }
    } catch (err) {
      // 用户不存在(404)或网络问题时回退到仓库搜索
      if (!err || err.status !== 404) {
        return { ok: false, engine: "GitHub API", results: [], error: err && err.message ? err.message : "GitHub API 请求失败" };
      }
    }
  }

  // 未识别到用户名或 404，改用 GitHub 仓库关键词搜索
  const kw = cleanGeneralQuery(query.replace(/github|仓库|repo(sitory|sitories)?/gi, " "));
  if (kw) {
    try {
      const data = await fetchWithTimeout(
        `https://api.github.com/search/repositories?q=${encodeURIComponent(kw)}&sort=stars&per_page=5`,
        { headers: ghHeaders, json: true }
      );
      if (data && Array.isArray(data.items) && data.items.length > 0) {
        const results = data.items.slice(0, 5).map((r) => ({
          title: `${r.full_name} (★${r.stargazers_count || 0}${r.language ? " · " + r.language : ""})`,
          url: r.html_url,
          snippet: truncateText(r.description || "无简介", 180)
        }));
        return { ok: true, engine: "GitHub API", results };
      }
    } catch (_) {}
  }

  return null;
}

async function searchTavily(query, apiKey) {
  const data = await fetchWithTimeout(
    "https://api.tavily.com/search",
    {
      method: "POST",
      json: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: 5,
        search_depth: "basic"
      })
    },
    10000
  );
  if (data && Array.isArray(data.results) && data.results.length > 0) {
    return {
      ok: true,
      engine: "Tavily",
      results: data.results.slice(0, 5).map((r) => ({
        title: String(r.title || r.url || "搜索结果").trim(),
        url: String(r.url || ""),
        snippet: truncateText(String(r.content || "").replace(/\s+/g, " "), 240)
      }))
    };
  }
  return null;
}

async function searchWikipedia(query) {
  const kw = cleanGeneralQuery(query);
  if (!kw) return [];
  try {
    const data = await fetchWithTimeout(
      `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(kw)}&format=json&srlimit=4`,
      { headers: { "User-Agent": "NeonDesktopPet/0.2" }, json: true }
    );
    const items = (data && data.query && data.query.search) || [];
    return items.map((it) => ({
      title: String(it.title || ""),
      url: `https://zh.wikipedia.org/wiki/${encodeURIComponent(String(it.title || ""))}`,
      snippet: truncateText(stripTags(it.snippet || ""), 200)
    }));
  } catch (_) {
    return [];
  }
}

async function performWebSearch(rawQuery, options = {}) {
  const query = String(rawQuery || "").trim();
  if (!query) return { ok: false, engine: "", results: [], error: "搜索关键词为空" };

  // 1) 直读显式 URL
  const urlMatch = query.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch && !/(bing\.com|duckduckgo\.com|google\.com)\/search/i.test(urlMatch[0])) {
    const targetUrl = urlMatch[0].replace(/[),.;!?，。；！？]+$/, "");
    try {
      const html = await fetchWithTimeout(targetUrl);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch ? stripTags(titleMatch[1]) : targetUrl;
      const snippet = truncateText(stripTags(html), 900);
      if (snippet) {
        return { ok: true, engine: "网页直读", results: [{ title, url: targetUrl, snippet }] };
      }
    } catch (err) {
      // 网页直读失败继续走后续检索
    }
  }

  // 2) GitHub 专属零 Key 官方 REST API
  if (/github|仓库|\brepo(s|sitory|sitories)?\b/i.test(query)) {
    const ghRes = await searchGithub(query);
    if (ghRes && ghRes.ok && ghRes.results.length > 0) {
      return ghRes;
    }
  }

  // 3) 若用户配置了 Tavily API Key，优先走高质量通用 AI 搜索
  const tavilyKey = options && typeof options.tavilyKey === "string" ? options.tavilyKey.trim() : "";
  if (tavilyKey) {
    try {
      const tvRes = await searchTavily(query, tavilyKey);
      if (tvRes) return tvRes;
    } catch (err) {
      return {
        ok: false,
        engine: "Tavily",
        results: [],
        error: `Tavily 请求失败（${err && err.message ? err.message : "未知错误"}）`
      };
    }
  }

  // 4) 免费免 Key 通用兜底：Wikipedia 中文 API + 过滤后的 Bing
  const [wikiResults, bingRaw] = await Promise.all([
    searchWikipedia(query),
    (async () => {
      try {
        const cleaned = cleanGeneralQuery(query) || query;
        const html = await fetchWithTimeout(`https://cn.bing.com/search?q=${encodeURIComponent(cleaned)}&count=8`);
        return filterGenericBingResults(parseBingHtml(html), cleaned);
      } catch (_) {
        return [];
      }
    })()
  ]);

  if (wikiResults.length > 0 && bingRaw.length > 0) {
    return {
      ok: true,
      engine: "Wikipedia+Bing",
      results: [...wikiResults.slice(0, 3), ...bingRaw.slice(0, 2)]
    };
  }
  if (wikiResults.length > 0) {
    return { ok: true, engine: "Wikipedia", results: wikiResults };
  }
  if (bingRaw.length > 0) {
    return { ok: true, engine: "Bing", results: bingRaw };
  }

  return {
    ok: false,
    engine: "",
    results: [],
    error: "免费免 Key 通用网页搜索受限，可在「机甲」页填入免费 Tavily Key 获得完整实时搜索"
  };
}

/* ============================================================================
 * 4. 窗口管理、鼠标穿透、开机自启、托盘菜单与全局快捷键
 * ============================================================================ */
function getLoginItemConfig() {
  if (IS_MAC) return {};
  const execPath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  if (app.isPackaged) {
    return { path: execPath, args: [] };
  }
  return { path: process.execPath, args: [path.resolve(__dirname, "..")] };
}

function getAutoLaunchEnabled() {
  if (!IS_WIN && !IS_MAC) return false;
  try {
    const settings = IS_MAC ? app.getLoginItemSettings() : app.getLoginItemSettings(getLoginItemConfig());
    return Boolean(settings && settings.openAtLogin);
  } catch (_) {
    return false;
  }
}

function setAutoLaunchEnabled(enabled) {
  if (!IS_WIN && !IS_MAC) return false;
  try {
    if (IS_MAC) {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    } else {
      app.setLoginItemSettings({
        openAtLogin: Boolean(enabled),
        ...getLoginItemConfig()
      });
    }
  } catch (_) {}
  trayState.autoLaunch = getAutoLaunchEnabled();
  rebuildTrayMenu();
  sendTrayAction("sync-auto-launch", trayState.autoLaunch);
  return trayState.autoLaunch;
}

function sendTrayAction(type, payload = null) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("pet:tray-action", { type, payload });
}

function sendVisibilityState(visible) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("pet:visibility", { visible: Boolean(visible) });
}

function setClickThrough(ignore) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const flag = Boolean(ignore);
  if (lastIgnoreState === flag) return;
  lastIgnoreState = flag;
  if (flag) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    mainWindow.setIgnoreMouseEvents(false);
  }
}

function toggleWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
    trayState.visible = false;
    stopSystemTelemetry();
    sendVisibilityState(false);
  } else {
    mainWindow.show();
    if (trayState.alwaysOnTop) {
      mainWindow.setAlwaysOnTop(true, "screen-saver");
    }
    trayState.visible = true;
    startSystemTelemetry();
    sendVisibilityState(true);
    const stats = sampleSystemStats();
    lastSentStats = { cpu: stats.cpu, mem: stats.mem };
    mainWindow.webContents.send("pet:system-stats", stats);
  }
  rebuildTrayMenu();
}

function openAIChatFromSystem() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) {
    mainWindow.show();
    trayState.visible = true;
    startSystemTelemetry();
    sendVisibilityState(true);
  }
  if (trayState.alwaysOnTop) {
    mainWindow.setAlwaysOnTop(true, "screen-saver");
  }
  setClickThrough(false);
  if (IS_MAC) app.focus({ steal: true });
  mainWindow.focus();
  sendTrayAction("open-ai");
  rebuildTrayMenu();
}

function openClipboardAskFromSystem() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const text = clipboard.readText() || "";
  if (!mainWindow.isVisible()) {
    mainWindow.show();
    trayState.visible = true;
    startSystemTelemetry();
    sendVisibilityState(true);
  }
  if (trayState.alwaysOnTop) {
    mainWindow.setAlwaysOnTop(true, "screen-saver");
  }
  setClickThrough(false);
  if (IS_MAC) app.focus({ steal: true });
  mainWindow.focus();
  sendTrayAction("clipboard-ask", { text });
  rebuildTrayMenu();
}

function rebuildTrayMenu() {
  if (!tray) return;
  const L = getTrayText();
  tray.setToolTip(L.tooltip);
  const ensureVisible = () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
      trayState.visible = true;
      startSystemTelemetry();
      sendVisibilityState(true);
    }
  };
  const menu = Menu.buildFromTemplate([
    {
      label: trayState.visible ? L.hide(MOD_LABEL) : L.show(MOD_LABEL),
      click: toggleWindowVisibility
    },
    {
      label: L.openAI(MOD_LABEL),
      click: openAIChatFromSystem
    },
    {
      label: L.clipAsk(MOD_LABEL),
      click: openClipboardAskFromSystem
    },
    { type: "separator" },
    {
      label: L.follow,
      type: "checkbox",
      checked: trayState.followMouse,
      click: (item) => {
        trayState.followMouse = item.checked;
        sendTrayAction("toggle-follow", item.checked);
      }
    },
    {
      label: L.dock,
      submenu: DOCK_IDS.map((id) => ({
        label: L.dockLabels[id],
        type: "radio",
        checked: trayState.dockPosition === id,
        click: () => {
          trayState.dockPosition = id;
          ensureVisible();
          sendTrayAction("set-dock", id);
        }
      }))
    },
    {
      label: L.theme,
      submenu: THEME_IDS.map((id) => ({
        label: L.themeLabels[id],
        type: "radio",
        checked: trayState.theme === id,
        click: () => {
          trayState.theme = id;
          sendTrayAction("set-theme", id);
        }
      }))
    },
    {
      label: L.panel,
      type: "checkbox",
      checked: trayState.panelVisible,
      click: (item) => {
        trayState.panelVisible = item.checked;
        sendTrayAction("set-panel-visible", item.checked);
      }
    },
    {
      label: L.top,
      type: "checkbox",
      checked: trayState.alwaysOnTop,
      click: (item) => {
        trayState.alwaysOnTop = item.checked;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(item.checked, item.checked ? "screen-saver" : "normal");
        }
      }
    },
    {
      label: L.autoLaunch,
      type: "checkbox",
      checked: trayState.autoLaunch,
      click: (item) => {
        setAutoLaunchEnabled(item.checked);
      }
    },
    {
      label: L.langMenu,
      submenu: [
        {
          label: "简体中文",
          type: "radio",
          checked: trayState.lang !== "en",
          click: () => {
            trayState.lang = "zh";
            rebuildTrayMenu();
            sendTrayAction("set-lang", "zh");
          }
        },
        {
          label: "English",
          type: "radio",
          checked: trayState.lang === "en",
          click: () => {
            trayState.lang = "en";
            rebuildTrayMenu();
            sendTrayAction("set-lang", "en");
          }
        }
      ]
    },
    {
      label: L.reset,
      click: () => {
        ensureVisible();
        sendTrayAction("reset-position");
      }
    },
    {
      label: L.cleanup,
      click: () => {
        ensureVisible();
        sendTrayAction("cleanup-memory");
      }
    },
    {
      label: L.checkUpdate,
      click: () => {
        ensureVisible();
        sendTrayAction("check-update");
      }
    },
    { type: "separator" },
    {
      label: L.quit,
      click: () => {
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function fitWindowToWorkArea() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  mainWindow.setBounds({ x, y, width, height });
}

function createWindow() {
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  const winOptions = {
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    hasShadow: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    focusable: true,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false
    }
  };
  if (IS_WIN) {
    winOptions.backgroundMaterial = "none";
  }
  if (IS_MAC) {
    winOptions.hiddenInMissionControl = true;
  }

  mainWindow = new BrowserWindow(winOptions);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.setAlwaysOnTop(true, "screen-saver");
  if (IS_MAC) {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  setClickThrough(true);
  mainWindow.loadFile(path.join(__dirname, "..", "index.html"));

  mainWindow.webContents.on("did-finish-load", () => {
    lastIgnoreState = null;
    setClickThrough(true);
    const initialStats = sampleSystemStats();
    lastSentStats = { cpu: initialStats.cpu, mem: initialStats.mem };
    mainWindow.webContents.send("pet:system-stats", initialStats);

    if (!startupUpdateChecked) {
      startupUpdateChecked = true;
      setTimeout(async () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const res = await appUpdater.checkForUpdates();
        if (res && res.ok && res.hasUpdate && mainWindow && !mainWindow.isDestroyed()) {
          sendTrayAction("update-available", res);
        }
      }, 6000);
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function createTray() {
  const icon = createRobotTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip("Neon Bot 桌面小宠物");
  if (!IS_MAC) {
    tray.on("click", () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (!mainWindow.isVisible()) {
        mainWindow.show();
        trayState.visible = true;
        startSystemTelemetry();
        sendVisibilityState(true);
        if (trayState.alwaysOnTop) mainWindow.setAlwaysOnTop(true, "screen-saver");
        rebuildTrayMenu();
      } else {
        sendTrayAction("toggle-panel");
      }
    });
  }
  rebuildTrayMenu();
}

function registerShortcuts() {
  globalShortcut.register("Alt+Shift+H", toggleWindowVisibility);
  globalShortcut.register("Alt+Shift+A", openAIChatFromSystem);
  globalShortcut.register("Alt+Shift+Q", openClipboardAskFromSystem);
}

/* ============================================================================
 * 5. IPC 注册与生命周期
 * ============================================================================ */
ipcMain.on("pet:set-ignore-mouse", (_event, ignore) => {
  setClickThrough(ignore);
});

ipcMain.on("pet:sync-tray", (_event, state) => {
  if (!state || typeof state !== "object") return;
  if (typeof state.followMouse === "boolean") trayState.followMouse = state.followMouse;
  if (typeof state.theme === "string") trayState.theme = state.theme;
  if (typeof state.panelVisible === "boolean") trayState.panelVisible = state.panelVisible;
  if (typeof state.dockPosition === "string") trayState.dockPosition = state.dockPosition;
  if (state.lang === "zh" || state.lang === "en") trayState.lang = state.lang;
  rebuildTrayMenu();
});

ipcMain.handle("pet:get-auto-launch", () => ({
  ok: true,
  enabled: getAutoLaunchEnabled(),
  supported: process.platform === "win32" || process.platform === "darwin"
}));

ipcMain.handle("pet:set-auto-launch", (_event, enabled) => ({
  ok: true,
  enabled: setAutoLaunchEnabled(enabled)
}));

ipcMain.handle("pet:read-clipboard", () => clipboard.readText() || "");

ipcMain.handle("pet:write-clipboard", (_event, text) => {
  clipboard.writeText(String(text || ""));
  return true;
});

ipcMain.handle("pet:open-external", (_event, url) => {
  const target = String(url || "");
  if (/^https?:\/\//i.test(target)) {
    shell.openExternal(target);
    return true;
  }
  return false;
});

ipcMain.handle("pet:web-search", async (_event, payload) => {
  if (typeof payload === "string") {
    return await performWebSearch(payload);
  }
  const query = payload && typeof payload.query === "string" ? payload.query : "";
  const options = payload && payload.options && typeof payload.options === "object" ? payload.options : {};
  return await performWebSearch(query, options);
});

// 内置离线 llama.cpp 引擎 IPC
ipcMain.handle("pet:builtin-status", async (_event, ollamaUrl) => {
  return await llamaManager.getStatus(ollamaUrl);
});

ipcMain.handle("pet:builtin-download", async (_event, modelId) => {
  return await llamaManager.downloadModel(modelId, (progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("pet:builtin-progress", progress);
    }
  });
});

ipcMain.handle("pet:builtin-cancel", () => {
  return llamaManager.cancelDownload();
});

ipcMain.handle("pet:builtin-delete", (_event, modelId) => {
  return llamaManager.deleteModel(modelId);
});

ipcMain.handle("pet:builtin-ensure", async (_event, modelId) => {
  return await llamaManager.ensureServer(modelId);
});

ipcMain.handle("pet:builtin-stop", () => {
  return llamaManager.stopServer();
});

// 安全应用内更新检查与下载（不自替换，防杀软误报）
ipcMain.handle("pet:get-app-version", () => app.getVersion());

ipcMain.handle("pet:update-check", async () => {
  return await appUpdater.checkForUpdates();
});

ipcMain.handle("pet:update-download", async (_event, asset) => {
  return await appUpdater.downloadUpdate(asset, (progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("pet:update-progress", progress);
    }
  });
});

ipcMain.handle("pet:update-cancel", () => {
  return appUpdater.cancelDownload();
});

ipcMain.handle("pet:update-reveal", () => {
  return appUpdater.revealLastDownload();
});

/* ============================================================================
 * 5.5 安全一键清理内存（卸载空闲 AI 模型 + 清缓存 + 整理进程工作集）
 * ============================================================================ */
function trimWorkingSets() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      resolve(false);
      return;
    }
    const psScript = [
      'Add-Type -TypeDefinition @"',
      "using System;",
      "using System.Runtime.InteropServices;",
      "public static class MemTrim {",
      '  [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr hProcess);',
      "}",
      '"@',
      "Get-Process | ForEach-Object { try { if ($_.Handle) { [void][MemTrim]::EmptyWorkingSet($_.Handle) } } catch {} }"
    ].join("\n");
    execFile(
      "powershell.exe",
      ["-NoProfile", "-Command", psScript],
      { timeout: 6000, windowsHide: true },
      () => resolve(true)
    );
  });
}

async function unloadOllamaModels(ollamaUrl) {
  const unloaded = [];
  const clean = String(ollamaUrl || "http://localhost:11434").trim().replace(/\/+$/, "");
  try {
    const c1 = new AbortController();
    const t1 = setTimeout(() => c1.abort(), 800);
    const res = await net.fetch(`${clean}/api/ps`, { signal: c1.signal });
    clearTimeout(t1);
    if (!res.ok) return unloaded;
    const data = await res.json();
    const models = Array.isArray(data && data.models) ? data.models : [];
    for (const m of models) {
      const name = m && (m.name || m.model);
      if (!name) continue;
      try {
        const c2 = new AbortController();
        const t2 = setTimeout(() => c2.abort(), 2000);
        await net.fetch(`${clean}/api/generate`, {
          method: "POST",
          signal: c2.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: name, keep_alive: 0 })
        });
        clearTimeout(t2);
        unloaded.push(name);
      } catch (_) {}
    }
  } catch (_) {}
  return unloaded;
}

async function cleanupSystemMemory(ollamaUrl) {
  const beforeFreeMB = Math.round(os.freemem() / 1048576);
  const beforePct = sampleSystemStats().mem;
  const unloadedModels = [];

  // 1) 卸载当前常驻的内置引擎或 Ollama 模型
  if (llamaManager.serverProc && llamaManager.runningModelId) {
    unloadedModels.push(`内置 ${llamaManager.runningModelId}`);
    llamaManager.stopServer();
  }
  const ollamaUnloaded = await unloadOllamaModels(ollamaUrl);
  unloadedModels.push(...ollamaUnloaded);

  // 2) 清理 Electron 自身缓存
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      await mainWindow.webContents.session.clearCache();
    } catch (_) {}
  }

  // 3) 调用 Windows EmptyWorkingSet 整理当前用户进程工作集（不杀任何进程、无需管理员）
  await trimWorkingSets();
  await new Promise((r) => setTimeout(r, 250));

  const afterFreeMB = Math.round(os.freemem() / 1048576);
  const afterStats = sampleSystemStats();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("pet:system-stats", afterStats);
  }

  return {
    ok: true,
    beforePct,
    afterPct: afterStats.mem,
    freedMB: Math.max(0, afterFreeMB - beforeFreeMB),
    unloadedModels
  };
}

ipcMain.handle("pet:cleanup-memory", async (_event, ollamaUrl) => {
  return await cleanupSystemMemory(ollamaUrl);
});

// 单实例锁：避免重复双击启动多个透明挂件
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) {
        mainWindow.show();
        trayState.visible = true;
      }
      mainWindow.focus();
      rebuildTrayMenu();
    }
  });

  app.whenReady().then(() => {
    if (IS_MAC && app.dock) app.dock.hide();
    Menu.setApplicationMenu(null);
    trayState.lang = /^zh/i.test(app.getLocale()) ? "zh" : "en";
    trayState.autoLaunch = getAutoLaunchEnabled();
    createWindow();
    createTray();
    registerShortcuts();
    startSystemTelemetry();

    screen.on("display-metrics-changed", fitWindowToWorkArea);
    screen.on("display-added", fitWindowToWorkArea);
    screen.on("display-removed", fitWindowToWorkArea);
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    llamaManager.cancelDownload();
    llamaManager.stopServer();
    appUpdater.cancelDownload();
    stopSystemTelemetry();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
