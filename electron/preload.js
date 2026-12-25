"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ElectronPetBridge", {
  isDesktop: true,
  platform: process.platform,
  setIgnoreMouseEvents: (ignore) => {
    ipcRenderer.send("pet:set-ignore-mouse", Boolean(ignore));
  },
  webSearch: (query, options) => {
    return ipcRenderer.invoke("pet:web-search", {
      query: String(query || ""),
      options: options || {}
    });
  },
  syncTrayState: (state) => {
    ipcRenderer.send("pet:sync-tray", state || {});
  },
  onSystemStats: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("pet:system-stats", (_event, stats) => callback(stats));
  },
  onTrayAction: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("pet:tray-action", (_event, action) => callback(action));
  },

  // 内置离线 llama.cpp 引擎控制（默认仅在无 Ollama 时启用，零常驻开销）
  getBuiltinStatus: (ollamaUrl) => {
    return ipcRenderer.invoke("pet:builtin-status", String(ollamaUrl || "http://localhost:11434"));
  },
  downloadBuiltinModel: (modelId) => {
    return ipcRenderer.invoke("pet:builtin-download", String(modelId || ""));
  },
  cancelBuiltinDownload: () => {
    return ipcRenderer.invoke("pet:builtin-cancel");
  },
  deleteBuiltinModel: (modelId) => {
    return ipcRenderer.invoke("pet:builtin-delete", String(modelId || ""));
  },
  ensureBuiltinReady: (modelId) => {
    return ipcRenderer.invoke("pet:builtin-ensure", String(modelId || ""));
  },
  stopBuiltinServer: () => {
    return ipcRenderer.invoke("pet:builtin-stop");
  },
  cleanupMemory: (ollamaUrl) => {
    return ipcRenderer.invoke("pet:cleanup-memory", String(ollamaUrl || "http://localhost:11434"));
  },
  onBuiltinProgress: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("pet:builtin-progress", (_event, progress) => callback(progress));
  },
  getAutoLaunch: () => ipcRenderer.invoke("pet:get-auto-launch"),
  setAutoLaunch: (enabled) => ipcRenderer.invoke("pet:set-auto-launch", Boolean(enabled)),
  readClipboard: () => ipcRenderer.invoke("pet:read-clipboard"),
  writeClipboard: (text) => ipcRenderer.invoke("pet:write-clipboard", String(text || "")),
  openExternal: (url) => ipcRenderer.invoke("pet:open-external", String(url || "")),
  onVisibilityChange: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("pet:visibility", (_event, payload) => callback(payload));
  },
  getAppVersion: () => ipcRenderer.invoke("pet:get-app-version"),
  checkUpdate: () => ipcRenderer.invoke("pet:update-check"),
  downloadUpdate: (asset) => ipcRenderer.invoke("pet:update-download", asset || null),
  cancelUpdateDownload: () => ipcRenderer.invoke("pet:update-cancel"),
  revealUpdateFile: () => ipcRenderer.invoke("pet:update-reveal"),
  onUpdateProgress: (callback) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("pet:update-progress", (_event, progress) => callback(progress));
  }
});
