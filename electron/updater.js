"use strict";

const fs = require("fs");
const path = require("path");
const { app, net, shell } = require("electron");

const LATEST_RELEASE_API = "https://api.github.com/repos/mutesniper/desktop-pet/releases/latest";
const RELEASES_PAGE_URL = "https://github.com/mutesniper/desktop-pet/releases";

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

  async checkForUpdates() {
    const currentVersion = app.getVersion();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await net.fetch(LATEST_RELEASE_API, {
        method: "GET",
        signal: controller.signal,
        headers: {
          "User-Agent": "Neon-Desktop-Pet",
          Accept: "application/vnd.github+json"
        }
      });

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

      if (res.status === 403 || res.status === 429) {
        return {
          ok: false,
          error: "GitHub 接口请求受限，请稍后重试或直接打开 Releases 页面",
          htmlUrl: RELEASES_PAGE_URL
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          error: `检查更新失败（HTTP ${res.status}）`,
          htmlUrl: RELEASES_PAGE_URL
        };
      }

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
        releaseName: String((data && data.name) || rawTag || `v${latestVersion}`),
        releaseNotes,
        htmlUrl: String((data && data.html_url) || RELEASES_PAGE_URL),
        publishedAt: String((data && data.published_at) || ""),
        asset
      };
    } catch (err) {
      const msg =
        err && err.name === "AbortError"
          ? "检查更新超时，请检查网络连接"
          : `无法连接 GitHub（${err && err.message ? err.message : "网络异常"}）`;
      return {
        ok: false,
        error: msg,
        htmlUrl: RELEASES_PAGE_URL
      };
    } finally {
      clearTimeout(timer);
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

    if (fs.existsSync(partPath)) {
      try {
        fs.unlinkSync(partPath);
      } catch (_) {}
    }

    const controller = new AbortController();
    this.downloading = true;
    this.downloadAbort = controller;

    try {
      const res = await net.fetch(String(asset.url), {
        method: "GET",
        signal: controller.signal,
        headers: {
          "User-Agent": "Neon-Desktop-Pet",
          Accept: "application/octet-stream"
        }
      });
      if (!res.ok || !res.body) {
        throw new Error(`下载失败（HTTP ${res.status}）`);
      }

      const contentLen = parseInt(res.headers.get("content-length") || "0", 10);
      const totalBytes = contentLen > 0 ? contentLen : Number(asset.size) || 0;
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
                fileName: actualName
              });
            }
          }
        }
      } finally {
        await new Promise((resolve) => outStream.end(resolve));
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
        filePath: finalPath
      };
      if (onProgress) onProgress(donePayload);
      return { ok: true, filePath: finalPath, fileName: actualName };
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
  sanitizeDownloadFilename,
  avoidSelfOverwrite
};
