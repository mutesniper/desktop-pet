"use strict";

const fs = require("fs");
const path = require("path");
const { app, net, shell } = require("electron");

const LATEST_RELEASE_API = "https://api.github.com/repos/mutesniper/desktop-pet/releases/latest";
const RELEASES_PAGE_URL = "https://github.com/mutesniper/desktop-pet/releases";
const JSDELIVR_PKG_URL = "https://cdn.jsdelivr.net/gh/mutesniper/desktop-pet@main/package.json";
const GITHUB_MIRROR_PREFIXES = [
  "https://ghfast.top/",
  "https://gh-proxy.com/",
  "https://ghproxy.net/",
  "https://github.akams.cn/"
];

function parseVersion(ver) {
  const clean = String(ver || "")
    .trim()
    .replace(/^[vV]/, "");
  const [corePart, prePart = ""] = clean.split("-", 2);
  const nums = corePart.split(".").map((n) => {
    const parsed = parseInt(n, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  });
  while (nums.length < 3) nums.push(0);
  return { nums, pre: prePart };
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i++) {
    const na = pa.nums[i] || 0;
    const nb = pb.nums[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  if (pa.pre === pb.pre) return 0;
  // Same core version: stable release > prerelease
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  return pa.pre.localeCompare(pb.pre, undefined, { numeric: true });
}

function pickAssetForPlatform(assets, platform = process.platform, arch = process.arch) {
  const list = Array.isArray(assets) ? assets : [];
  const normalize = (a) =>
    a && a.name && a.browser_download_url
      ? {
          name: path.basename(String(a.name)),
          url: String(a.browser_download_url),
          size: Number(a.size) || 0
        }
      : null;

  if (platform === "win32") {
    const portable = list.find((a) => a && /portable.*\.exe$/i.test(String(a.name || "")));
    if (portable) return normalize(portable);
    const anyExe = list.find((a) => a && /\.exe$/i.test(String(a.name || "")));
    return normalize(anyExe);
  }

  if (platform === "darwin") {
    const archRe = arch === "arm64" ? /(arm64|aarch64|apple)/i : /(x64|x86_64|intel)/i;
    const dmgMatch = list.find((a) => a && /\.dmg$/i.test(String(a.name || "")) && archRe.test(String(a.name || "")));
    if (dmgMatch) return normalize(dmgMatch);
    const anyDmg = list.find((a) => a && /\.dmg$/i.test(String(a.name || "")));
    if (anyDmg) return normalize(anyDmg);
    const anyZip = list.find((a) => a && /\.zip$/i.test(String(a.name || "")));
    return normalize(anyZip);
  }

  if (platform === "linux") {
    const appImage = list.find((a) => a && /\.AppImage$/i.test(String(a.name || "")));
    return normalize(appImage);
  }

  return null;
}

function buildExpectedAssetName(version, platform = process.platform, arch = process.arch) {
  const ver = String(version || "").trim().replace(/^[vV]/, "");
  if (platform === "win32") return `NeonBot-${ver}-Portable.exe`;
  if (platform === "darwin") return `NeonBot-${ver}-${arch}.dmg`;
  if (platform === "linux") return `NeonBot-${ver}.AppImage`;
  return `NeonBot-${ver}-Portable.exe`;
}

function buildDownloadCandidates(rawUrl) {
  const cleanUrl = String(rawUrl || "").trim();
  const candidates = [{ url: cleanUrl, viaMirror: false, label: "GitHub 直连" }];
  if (/^https:\/\/github\.com\//i.test(cleanUrl)) {
    for (const prefix of GITHUB_MIRROR_PREFIXES) {
      candidates.push({
        url: `${prefix}${cleanUrl}`,
        viaMirror: true,
        label: "国内镜像"
      });
    }
  }
  return candidates;
}

function sanitizeDownloadFilename(name, fallbackName = "NeonBot-Update") {
  const base = path.basename(String(name || "").trim()).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  if (!base || base === "." || base === "..") return fallbackName;
  return base;
}

function avoidSelfOverwrite(targetDir, fileName, runningPaths) {
  const initialPath = path.join(targetDir, fileName);
  const resolvedTarget = path.resolve(initialPath).toLowerCase();
  const matchesRunning = runningPaths.some((p) => p && path.resolve(p).toLowerCase() === resolvedTarget);
  if (!matchesRunning) return initialPath;

  const ext = path.extname(fileName);
  const stem = path.basename(fileName, ext);
  return path.join(targetDir, `${stem}-new${ext}`);
}

async function fetchHeadersWithTimeout(url, options = {}, timeoutMs = 10000, externalSignal = null) {
  const reqCtrl = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => reqCtrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) reqCtrl.abort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    reqCtrl.abort();
  }, timeoutMs);
  try {
    const res = await net.fetch(url, { ...options, signal: reqCtrl.signal });
    clearTimeout(timer);
    return {
      res,
      cleanup: () => {
        if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
      }
    };
  } catch (err) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
    if (timedOut) {
      const timeoutErr = new Error("连接超时");
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  }
}

class AppUpdater {
  constructor() {
    this.downloading = false;
    this.downloadAbort = null;
    this.lastDownloadedPath = null;
  }

  getDownloadDir() {
    if (process.platform === "win32" && process.env.PORTABLE_EXECUTABLE_DIR) {
      const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
      try {
        fs.accessSync(portableDir, fs.constants.W_OK);
        return portableDir;
      } catch (_) {}
    }
    return app.getPath("downloads");
  }

  async checkViaMirrorFallback(currentVersion) {
    // 1) 通过 jsDelivr CDN 读取主分支 package.json 版本号
    const { res, cleanup } = await fetchHeadersWithTimeout(
      JSDELIVR_PKG_URL,
      {
        method: "GET",
        headers: { "User-Agent": "Neon-Desktop-Pet", Accept: "application/json" }
      },
      6000
    );
    let pkg = null;
    try {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      pkg = await res.json();
    } finally {
      cleanup();
    }

    const latestVersion = String((pkg && pkg.version) || "")
      .trim()
      .replace(/^[vV]/, "");
    if (!latestVersion) {
      throw new Error("未获取到版本号");
    }

    if (compareVersions(latestVersion, currentVersion) <= 0) {
      return {
        ok: true,
        hasUpdate: false,
        currentVersion,
        latestVersion,
        viaMirror: true,
        htmlUrl: RELEASES_PAGE_URL
      };
    }

    // 2) 通过国内镜像发送 Range 字节探测确认对应 Release 附件已真实上传
    const expectedName = buildExpectedAssetName(latestVersion, process.platform, process.arch);
    const rawAssetUrl = `https://github.com/mutesniper/desktop-pet/releases/download/v${latestVersion}/${expectedName}`;
    const mirrorCandidates = buildDownloadCandidates(rawAssetUrl).filter((c) => c.viaMirror);

    for (const candidate of mirrorCandidates) {
      try {
        const probe = await fetchHeadersWithTimeout(
          candidate.url,
          {
            method: "GET",
            headers: {
              "User-Agent": "Neon-Desktop-Pet",
              Range: "bytes=0-0"
            }
          },
          6000
        );
        try {
          const pRes = probe.res;
          const contentType = String((pRes.headers && pRes.headers.get && pRes.headers.get("content-type")) || "");
          if ((pRes.status === 200 || pRes.status === 206) && !/text\/html/i.test(contentType)) {
            let totalSize = 0;
            const rangeHeader = String((pRes.headers && pRes.headers.get && pRes.headers.get("content-range")) || "");
            const rangeMatch = rangeHeader.match(/\/(\d+)\s*$/);
            if (rangeMatch) {
              totalSize = parseInt(rangeMatch[1], 10) || 0;
            } else if (pRes.status === 200) {
              totalSize = parseInt((pRes.headers && pRes.headers.get && pRes.headers.get("content-length")) || "0", 10) || 0;
            }
            if (pRes.body && typeof pRes.body.cancel === "function") {
              pRes.body.cancel().catch(() => {});
            }
            return {
              ok: true,
              currentVersion,
              latestVersion,
              hasUpdate: true,
              viaMirror: true,
              releaseName: `Neon Bot v${latestVersion}`,
              releaseNotes: "已通过国内镜像检测到新版本（完整更新日志可点击「发布页」查看）。",
              htmlUrl: `https://github.com/mutesniper/desktop-pet/releases/tag/v${latestVersion}`,
              publishedAt: "",
              asset: {
                name: expectedName,
                url: rawAssetUrl,
                size: totalSize
              }
            };
          }
          if (pRes.body && typeof pRes.body.cancel === "function") {
            pRes.body.cancel().catch(() => {});
          }
        } finally {
          probe.cleanup();
        }
      } catch (_) {}
    }

    // 仓库版本号已升但 Release 附件暂未探测到，不误报更新
    return {
      ok: true,
      hasUpdate: false,
      currentVersion,
      latestVersion,
      viaMirror: true,
      htmlUrl: RELEASES_PAGE_URL
    };
  }

  async checkForUpdates() {
    const currentVersion = app.getVersion();
    let directError = "";

    // 第一级：直连 GitHub Releases API（6s 超时）
    try {
      const { res, cleanup } = await fetchHeadersWithTimeout(
        LATEST_RELEASE_API,
        {
          method: "GET",
          headers: {
            "User-Agent": "Neon-Desktop-Pet",
            Accept: "application/vnd.github+json"
          }
        },
        6000
      );
      try {
        if (res.status === 404) {
          return {
            ok: true,
            hasUpdate: false,
            noReleaseYet: true,
            currentVersion,
            latestVersion: currentVersion,
            htmlUrl: RELEASES_PAGE_URL
          };
        }

        if (res.ok) {
          const data = await res.json();
          const rawTag = String((data && data.tag_name) || "").trim();
          const latestVersion = rawTag.replace(/^[vV]/, "") || currentVersion;
          const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;
          const rawNotes = String((data && data.body) || "").trim();
          const releaseNotes = rawNotes.length > 600 ? `${rawNotes.slice(0, 600)}...` : rawNotes;
          const asset = pickAssetForPlatform(data && data.assets, process.platform, process.arch);

          return {
            ok: true,
            currentVersion,
            latestVersion,
            hasUpdate,
            viaMirror: false,
            releaseName: String((data && data.name) || rawTag || `v${latestVersion}`),
            releaseNotes,
            htmlUrl: String((data && data.html_url) || RELEASES_PAGE_URL),
            publishedAt: String((data && data.published_at) || ""),
            asset
          };
        }

        directError =
          res.status === 403 || res.status === 429
            ? "GitHub 接口请求受限"
            : `GitHub 返回 HTTP ${res.status}`;
      } finally {
        cleanup();
      }
    } catch (err) {
      directError =
        err && err.isTimeout
          ? "连接 GitHub 超时"
          : `无法直连 GitHub（${err && err.message ? err.message : "网络异常"}）`;
    }

    // 第二级：直连失败 / 超时 / 限流时自动回退 jsDelivr + 国内镜像探测
    try {
      return await this.checkViaMirrorFallback(currentVersion);
    } catch (_) {
      return {
        ok: false,
        error: `${directError}，备用镜像也暂不可用，请稍后重试`,
        htmlUrl: RELEASES_PAGE_URL
      };
    }
  }

  async downloadUpdate(asset, onProgress) {
    if (this.downloading) {
      return { ok: false, error: "已有更新正在下载中，请等待或先取消" };
    }
    if (!asset || !asset.url || !/^https:\/\//i.test(String(asset.url))) {
      return { ok: false, error: "无效的更新下载链接" };
    }

    const targetDir = this.getDownloadDir();
    fs.mkdirSync(targetDir, { recursive: true });
    const safeName = sanitizeDownloadFilename(asset.name, "NeonBot-Update.exe");
    const runningPaths = [process.env.PORTABLE_EXECUTABLE_FILE || "", process.execPath || ""];
    const finalPath = avoidSelfOverwrite(targetDir, safeName, runningPaths);
    const actualName = path.basename(finalPath);
    const partPath = `${finalPath}.part`;

    const candidates = buildDownloadCandidates(asset.url);
    const expectedSize = Number(asset.size) || 0;
    const minAcceptableBytes = expectedSize > 0 ? Math.floor(expectedSize * 0.98) : 1024 * 1024;

    const controller = new AbortController();
    this.downloading = true;
    this.downloadAbort = controller;
    let lastError = "所有下载源均不可用";

    try {
      for (const candidate of candidates) {
        if (controller.signal.aborted) {
          throw Object.assign(new Error("cancelled"), { name: "AbortError" });
        }
        if (fs.existsSync(partPath)) {
          try {
            fs.unlinkSync(partPath);
          } catch (_) {}
        }

        let handle = null;
        try {
          handle = await fetchHeadersWithTimeout(
            candidate.url,
            {
              method: "GET",
              headers: {
                "User-Agent": "Neon-Desktop-Pet",
                Accept: "application/octet-stream"
              }
            },
            10000,
            controller.signal
          );
          const res = handle.res;
          if (!res.ok || !res.body) {
            throw new Error(`HTTP ${res.status}`);
          }

          // 防拦截页校验：镜像返回 HTML 报错页/登录页时立刻切换下一源
          const contentType = String((res.headers && res.headers.get && res.headers.get("content-type")) || "");
          if (/text\/html/i.test(contentType)) {
            if (res.body && typeof res.body.cancel === "function") {
              res.body.cancel().catch(() => {});
            }
            throw new Error("返回异常网页");
          }

          const contentLen = parseInt((res.headers && res.headers.get && res.headers.get("content-length")) || "0", 10);
          if (expectedSize > 0 && contentLen > 0 && contentLen < expectedSize * 0.9) {
            if (res.body && typeof res.body.cancel === "function") {
              res.body.cancel().catch(() => {});
            }
            throw new Error("文件体积不完整");
          }

          const totalBytes = contentLen > 0 ? contentLen : expectedSize;
          const outStream = fs.createWriteStream(partPath);
          const reader = res.body.getReader();

          let downloadedBytes = 0;
          let lastEmit = 0;
          let speedSampleBytes = 0;
          let speedSampleTime = Date.now();
          let lastSpeedMBs = 0;

          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (controller.signal.aborted) {
                throw Object.assign(new Error("cancelled"), { name: "AbortError" });
              }
              const chunk = Buffer.from(value);
              if (!outStream.write(chunk)) {
                await new Promise((resolve) => outStream.once("drain", resolve));
              }
              downloadedBytes += chunk.length;
              speedSampleBytes += chunk.length;

              const now = Date.now();
              if (now - lastEmit >= 200) {
                const dtSec = Math.max(0.1, (now - speedSampleTime) / 1000);
                if (dtSec >= 0.4) {
                  lastSpeedMBs = Math.round((speedSampleBytes / 1048576 / dtSec) * 10) / 10;
                  speedSampleBytes = 0;
                  speedSampleTime = now;
                }
                lastEmit = now;
                const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
                if (onProgress) {
                  onProgress({
                    state: "downloading",
                    percent,
                    downloadedMB: Math.round((downloadedBytes / 1048576) * 10) / 10,
                    totalMB: totalBytes > 0 ? Math.round((totalBytes / 1048576) * 10) / 10 : 0,
                    speedMBs: lastSpeedMBs,
                    fileName: actualName,
                    viaMirror: candidate.viaMirror,
                    sourceLabel: candidate.label
                  });
                }
              }
            }
          } finally {
            await new Promise((resolve) => outStream.end(resolve));
          }

          if (downloadedBytes < minAcceptableBytes) {
            throw new Error("下载文件不完整");
          }

          if (fs.existsSync(finalPath)) {
            try {
              fs.unlinkSync(finalPath);
            } catch (_) {}
          }
          fs.renameSync(partPath, finalPath);
          this.lastDownloadedPath = finalPath;

          try {
            shell.showItemInFolder(finalPath);
          } catch (_) {}

          const donePayload = {
            state: "done",
            percent: 100,
            downloadedMB: Math.round((downloadedBytes / 1048576) * 10) / 10,
            totalMB: Math.round((downloadedBytes / 1048576) * 10) / 10,
            speedMBs: 0,
            fileName: actualName,
            filePath: finalPath,
            viaMirror: candidate.viaMirror,
            sourceLabel: candidate.label
          };
          if (onProgress) onProgress(donePayload);
          return {
            ok: true,
            filePath: finalPath,
            fileName: actualName,
            viaMirror: candidate.viaMirror
          };
        } catch (err) {
          if (fs.existsSync(partPath)) {
            try {
              fs.unlinkSync(partPath);
            } catch (_) {}
          }
          if (controller.signal.aborted || (err && err.name === "AbortError")) {
            throw Object.assign(new Error("cancelled"), { name: "AbortError" });
          }
          lastError = `${candidate.label}失败（${err && err.message ? err.message : "网络异常"}）`;
        } finally {
          if (handle) handle.cleanup();
        }
      }

      if (onProgress) onProgress({ state: "error", percent: 0, error: lastError, fileName: actualName });
      return { ok: false, error: `${lastError}，请稍后重试或点发布页手动下载` };
    } catch (err) {
      if (fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch (_) {}
      }
      if (err && err.name === "AbortError") {
        if (onProgress) onProgress({ state: "cancelled", percent: 0, fileName: actualName });
        return { ok: false, cancelled: true, error: "已取消下载" };
      }
      const message = err && err.message ? err.message : "下载异常";
      if (onProgress) onProgress({ state: "error", percent: 0, error: message, fileName: actualName });
      return { ok: false, error: message };
    } finally {
      this.downloading = false;
      this.downloadAbort = null;
    }
  }

  cancelDownload() {
    if (this.downloadAbort) {
      this.downloadAbort.abort();
      return { ok: true };
    }
    return { ok: false };
  }

  revealLastDownload() {
    if (this.lastDownloadedPath && fs.existsSync(this.lastDownloadedPath)) {
      shell.showItemInFolder(this.lastDownloadedPath);
      return { ok: true, filePath: this.lastDownloadedPath };
    }
    return { ok: false, error: "未找到已下载的更新文件" };
  }
}

module.exports = {
  AppUpdater,
  compareVersions,
  pickAssetForPlatform,
  buildExpectedAssetName,
  buildDownloadCandidates,
  sanitizeDownloadFilename,
  avoidSelfOverwrite
};
