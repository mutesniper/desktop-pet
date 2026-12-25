"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const netNode = require("net");
const { spawn, execFile } = require("child_process");
const { app, net } = require("electron");

const MODEL_CATALOG = [
  {
    id: "qwen2.5-1.5b",
    name: "Qwen2.5 1.5B",
    desc: "极速轻量 · ~1.0GB",
    sizeGB: 1.04,
    repo: "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
    files: ["qwen2.5-1.5b-instruct-q4_k_m.gguf"]
  },
  {
    id: "qwen2.5-3b",
    name: "Qwen2.5 3B",
    desc: "轻薄本推荐 · ~2.0GB",
    sizeGB: 1.96,
    repo: "Qwen/Qwen2.5-3B-Instruct-GGUF",
    files: ["qwen2.5-3b-instruct-q4_k_m.gguf"]
  },
  {
    id: "qwen2.5-7b",
    name: "Qwen2.5 7B",
    desc: "独显推荐 · ~4.4GB",
    sizeGB: 4.36,
    repo: "Qwen/Qwen2.5-7B-Instruct-GGUF",
    files: [
      "qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf",
      "qwen2.5-7b-instruct-q4_k_m-00002-of-00002.gguf"
    ]
  }
];

const IDLE_STOP_MS = 120000; // 2 分钟无对话自动关闭释放显存/内存

class LlamaManager {
  constructor() {
    this.serverProc = null;
    this.serverPort = null;
    this.runningModelId = null;
    this.startingPromise = null;
    this.idleTimer = null;

    this.downloadingModelId = null;
    this.downloadAbort = null;
    this.cachedHardware = null;
  }

  getModelsDir() {
    return path.join(app.getPath("userData"), "models");
  }

  getModelDir(modelId) {
    return path.join(this.getModelsDir(), modelId);
  }

  getBinaryPath() {
    const binName = process.platform === "win32" ? "llama-server.exe" : "llama-server";
    if (app.isPackaged) {
      return path.join(process.resourcesPath, "llama-server", binName);
    }
    return path.join(__dirname, "..", "vendor", "llama-server", binName);
  }

  findModel(modelId) {
    return MODEL_CATALOG.find((m) => m.id === modelId) || null;
  }

  isModelDownloaded(modelId) {
    const model = this.findModel(modelId);
    if (!model) return false;
    const dir = this.getModelDir(model.id);
    return model.files.every((file) => {
      const fullPath = path.join(dir, file);
      return fs.existsSync(fullPath) && fs.statSync(fullPath).size > 1024 * 1024;
    });
  }

  getModelDiskMB(modelId) {
    const model = this.findModel(modelId);
    if (!model) return 0;
    const dir = this.getModelDir(model.id);
    let bytes = 0;
    for (const file of model.files) {
      const fullPath = path.join(dir, file);
      if (fs.existsSync(fullPath)) {
        try {
          bytes += fs.statSync(fullPath).size;
        } catch (_) {}
      }
    }
    return Math.round(bytes / 1048576);
  }

  execFileAsync(cmd, args, timeoutMs = 2500) {
    return new Promise((resolve) => {
      execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
        if (err) resolve("");
        else resolve(String(stdout || "").trim());
      });
    });
  }

  async detectHardware() {
    if (this.cachedHardware) return this.cachedHardware;

    const ramGB = Math.max(1, Math.round(os.totalmem() / 1073741824));
    let gpuName = "";
    let vramGB = 0;

    // 1) 优先用 nvidia-smi 精确读独显名与显存
    const nvOut = await this.execFileAsync("nvidia-smi", [
      "--query-gpu=name,memory.total",
      "--format=csv,noheader,nounits"
    ]);
    if (nvOut) {
      const firstLine = nvOut.split(/\r?\n/)[0] || "";
      const parts = firstLine.split(",");
      if (parts.length >= 2) {
        gpuName = parts[0].trim();
        const mb = parseFloat(parts[1].trim());
        if (Number.isFinite(mb) && mb > 0) {
          vramGB = Math.round((mb / 1024) * 10) / 10;
        }
      }
    }

    // 2) 回退平台专属显卡检测（Windows PowerShell / macOS Metal & Intel）
    if (!gpuName && process.platform === "win32") {
      const psOut = await this.execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          "Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,AdapterRAM | ConvertTo-Json -Compress"
        ],
        4000
      );
      if (psOut) {
        try {
          const info = JSON.parse(psOut);
          if (info && info.Name) gpuName = String(info.Name).trim();
          if (info && Number(info.AdapterRAM) > 0) {
            vramGB = Math.round((Number(info.AdapterRAM) / 1073741824) * 10) / 10;
          }
        } catch (_) {}
      }
    } else if (!gpuName && process.platform === "darwin") {
      const brand = await this.execFileAsync("sysctl", ["-n", "machdep.cpu.brand_string"], 2500);
      if (process.arch === "arm64" || /Apple/i.test(brand)) {
        gpuName = brand || "Apple Silicon (Metal)";
        vramGB = Math.round(ramGB * 0.7 * 10) / 10;
      } else {
        const spOut = await this.execFileAsync("system_profiler", ["SPDisplaysDataType"], 4500);
        const m = spOut.match(/Chipset Model:\s*(.+)/i);
        gpuName = m && m[1] ? m[1].trim() : (brand || "Mac GPU");
      }
    }

    let recommendedModelId = "qwen2.5-1.5b";
    if (vramGB >= 6 && ramGB >= 14) {
      recommendedModelId = "qwen2.5-7b";
    } else if (ramGB >= 10) {
      recommendedModelId = "qwen2.5-3b";
    }

    this.cachedHardware = {
      ramGB,
      gpuName: gpuName || "核显 / 未知显卡",
      vramGB,
      recommendedModelId
    };
    return this.cachedHardware;
  }

  async probeOllama(baseUrl = "http://localhost:11434") {
    const clean = String(baseUrl || "http://localhost:11434").trim().replace(/\/+$/, "");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 700);
    try {
      const res = await net.fetch(`${clean}/api/tags`, {
        method: "GET",
        signal: controller.signal
      });
      return Boolean(res && res.ok);
    } catch (_) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async getStatus(ollamaUrl = "http://localhost:11434") {
    const [hardware, ollamaRunning] = await Promise.all([
      this.detectHardware(),
      this.probeOllama(ollamaUrl)
    ]);
    return {
      hardware,
      binaryExists: fs.existsSync(this.getBinaryPath()),
      modelsDir: this.getModelsDir(),
      ollamaRunning,
      runningModelId: this.serverProc ? this.runningModelId : null,
      downloadingModelId: this.downloadingModelId,
      models: MODEL_CATALOG.map((m) => ({
        id: m.id,
        name: m.name,
        desc: m.desc,
        sizeGB: m.sizeGB,
        downloaded: this.isModelDownloaded(m.id),
        diskMB: this.getModelDiskMB(m.id),
        recommended: m.id === hardware.recommendedModelId
      }))
    };
  }

  async downloadModel(modelId, onProgress) {
    const model = this.findModel(modelId);
    if (!model) return { ok: false, error: "未知模型 ID" };
    if (this.downloadingModelId) {
      return { ok: false, error: "已有模型正在下载中，请等待或先取消" };
    }
    if (this.isModelDownloaded(model.id)) {
      return { ok: true, alreadyDownloaded: true };
    }

    const modelDir = this.getModelDir(model.id);
    fs.mkdirSync(modelDir, { recursive: true });

    const controller = new AbortController();
    this.downloadingModelId = model.id;
    this.downloadAbort = controller;

    const shardCount = model.files.length;
    const estTotalBytes = model.sizeGB * 1073741824;
    let completedBytes = 0;

    try {
      for (let i = 0; i < shardCount; i++) {
        const fileName = model.files[i];
        const finalPath = path.join(modelDir, fileName);
        if (fs.existsSync(finalPath) && fs.statSync(finalPath).size > 1024 * 1024) {
          completedBytes += fs.statSync(finalPath).size;
          continue;
        }

        const partPath = `${finalPath}.part`;
        if (fs.existsSync(partPath)) {
          try {
            fs.unlinkSync(partPath);
          } catch (_) {}
        }

        const url = `https://modelscope.cn/models/${model.repo}/resolve/master/${fileName}`;
        const res = await net.fetch(url, {
          method: "GET",
          signal: controller.signal,
          headers: { "User-Agent": "NeonDesktopPet/0.3" }
        });
        if (!res.ok || !res.body) {
          throw new Error(`下载失败（HTTP ${res.status}）`);
        }

        const contentLen = parseInt(res.headers.get("content-length") || "0", 10);
        const totalExpected = contentLen > 0 ? Math.max(estTotalBytes, completedBytes + contentLen) : estTotalBytes;

        const outStream = fs.createWriteStream(partPath);
        const reader = res.body.getReader();
        let shardBytes = 0;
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
            shardBytes += chunk.length;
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
              const currentTotal = completedBytes + shardBytes;
              const percent = Math.min(99, Math.round((currentTotal / totalExpected) * 100));
              if (onProgress) {
                onProgress({
                  modelId: model.id,
                  state: "downloading",
                  percent,
                  downloadedMB: Math.round(currentTotal / 1048576),
                  totalMB: Math.round(totalExpected / 1048576),
                  speedMBs: lastSpeedMBs,
                  shardIndex: i + 1,
                  shardCount
                });
              }
            }
          }
        } finally {
          await new Promise((resolve) => outStream.end(resolve));
        }

        if (fs.existsSync(partPath)) {
          fs.renameSync(partPath, finalPath);
        }
        completedBytes += shardBytes;
      }

      if (onProgress) {
        onProgress({
          modelId: model.id,
          state: "done",
          percent: 100,
          downloadedMB: Math.round(completedBytes / 1048576),
          totalMB: Math.round(completedBytes / 1048576),
          speedMBs: 0,
          shardIndex: shardCount,
          shardCount
        });
      }
      return { ok: true };
    } catch (err) {
      this.cleanupParts(modelDir);
      if (err && err.name === "AbortError") {
        if (onProgress) onProgress({ modelId: model.id, state: "cancelled", percent: 0 });
        return { ok: false, cancelled: true, error: "已取消下载" };
      }
      const message = err && err.message ? err.message : "下载异常";
      if (onProgress) onProgress({ modelId: model.id, state: "error", percent: 0, error: message });
      return { ok: false, error: message };
    } finally {
      this.downloadingModelId = null;
      this.downloadAbort = null;
    }
  }

  cleanupParts(dir) {
    if (!fs.existsSync(dir)) return;
    try {
      for (const f of fs.readdirSync(dir)) {
        if (f.endsWith(".part")) {
          fs.unlinkSync(path.join(dir, f));
        }
      }
    } catch (_) {}
  }

  cancelDownload() {
    if (this.downloadAbort) {
      this.downloadAbort.abort();
      return { ok: true };
    }
    return { ok: false };
  }

  deleteModel(modelId) {
    const model = this.findModel(modelId);
    if (!model) return { ok: false, error: "未知模型" };
    if (this.downloadingModelId === modelId) {
      this.cancelDownload();
    }
    if (this.runningModelId === modelId) {
      this.stopServer();
    }
    const dir = this.getModelDir(model.id);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    return { ok: true };
  }

  getFreePort() {
    return new Promise((resolve, reject) => {
      const srv = netNode.createServer();
      srv.listen(0, "127.0.0.1", () => {
        const addr = srv.address();
        const port = addr && addr.port;
        srv.close(() => resolve(port));
      });
      srv.on("error", reject);
    });
  }

  touchActivity() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (!this.serverProc) return;
    this.idleTimer = setTimeout(() => {
      this.stopServer();
    }, IDLE_STOP_MS);
  }

  async waitForHealth(port, proc, timeoutMs = 75000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (!proc || proc.exitCode !== null) {
        return false;
      }
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 1200);
        const res = await net.fetch(`http://127.0.0.1:${port}/health`, { signal: controller.signal });
        clearTimeout(t);
        if (res.ok) return true;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 400));
    }
    return false;
  }

  async ensureServer(modelId) {
    const model = this.findModel(modelId);
    if (!model) return { ok: false, error: "未知模型" };

    const binary = this.getBinaryPath();
    if (!fs.existsSync(binary)) {
      return { ok: false, error: `未找到内置 ${path.basename(binary)} 组件` };
    }
    if (process.platform !== "win32") {
      try {
        fs.chmodSync(binary, 0o755);
      } catch (_) {}
    }

    if (!this.isModelDownloaded(model.id)) {
      return { ok: false, needDownload: true, modelId: model.id, error: "模型尚未下载" };
    }

    if (this.serverProc && this.serverProc.exitCode === null && this.runningModelId === model.id && this.serverPort) {
      this.touchActivity();
      return { ok: true, endpoint: `http://127.0.0.1:${this.serverPort}`, modelId: model.id };
    }

    if (this.startingPromise) {
      return await this.startingPromise;
    }

    this.startingPromise = (async () => {
      this.stopServer();
      const port = await this.getFreePort();
      const firstShard = path.join(this.getModelDir(model.id), model.files[0]);

      const args = [
        "-m", firstShard,
        "--host", "127.0.0.1",
        "--port", String(port),
        "-c", "4096",
        "-ngl", "99"
      ];

      let stderrTail = "";
      const proc = spawn(binary, args, {
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"]
      });
      if (proc.stderr) {
        proc.stderr.on("data", (chunk) => {
          stderrTail = (stderrTail + chunk.toString("utf8")).slice(-500);
        });
      }
      proc.on("exit", () => {
        if (this.serverProc === proc) {
          this.serverProc = null;
          this.serverPort = null;
          this.runningModelId = null;
        }
      });

      this.serverProc = proc;
      this.serverPort = port;
      this.runningModelId = model.id;

      const ready = await this.waitForHealth(port, proc, 75000);
      if (!ready) {
        this.stopServer();
        return {
          ok: false,
          error: `内置引擎启动超时或退出${stderrTail ? "：" + stderrTail.trim().slice(-140) : ""}`
        };
      }

      this.touchActivity();
      return { ok: true, endpoint: `http://127.0.0.1:${port}`, modelId: model.id };
    })();

    try {
      return await this.startingPromise;
    } finally {
      this.startingPromise = null;
    }
  }

  stopServer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const proc = this.serverProc;
    this.serverProc = null;
    this.serverPort = null;
    this.runningModelId = null;
    if (proc && proc.exitCode === null) {
      try {
        proc.kill();
      } catch (_) {}
    }
    return { ok: true };
  }
}

module.exports = { LlamaManager, MODEL_CATALOG };
