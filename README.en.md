# Neon Bot — Cyber Desktop Pet & Local AI Assistant

[简体中文](README.md) | **English**

![Neon Bot Demo](assets/demo-en.gif)

A floating neon mecha robot for your desktop (**Windows & macOS**): procedurally rendered in pure Canvas 2D with zero external frontend dependencies, running inside a transparent always-on-top Electron overlay with dynamic click-through. It bundles lightweight productivity tools, live system monitoring, one-click RAM cleanup, **dual-engine AI chat (local Ollama / built-in offline `llama.cpp`)**, and **smart web search**.

## Features

- **Procedural Mecha Pet & Tactile Physics**
  - Titanium shell, tactical ear fins, rotating holographic halo, swept hover wings, dual counter-rotating thruster rings, and an obsidian HUD pixel LED visor.
  - 8-state finite state machine: `idle`, `walk`, `follow`, `happy`, `drag`, `fall`, `dizzy`, `sleep` (auto-naps after 15s idle; click to wake).
  - Spring-damped squash & stretch, motion afterimages and exhaust sparks, strict click (`< 5px`) vs drag (`≥ 5px`) detection, and wall-bounce dizzy throw physics.
  - **4 color themes** (Neon Cyan / Cyber Violet / Obsidian Gold / Sakura Pink) and **3 sizes** (S / M / L), saved in `localStorage`.
- **Cross-Platform Desktop Experience (Windows & macOS)**
  - **4-corner docking**: snap to top-left, top-right, bottom-left, or bottom-right (speech bubbles & AI popup flip downward near the top edge; the control panel shifts left when docked top-right).
  - **Native bilingual UI (Chinese / English)**: automatically detects your OS locale on first launch and switches all UI panels, bubbles, reminders, tray/menu-bar items, smart-search triggers, and default AI persona between English and Chinese from the **Mecha** tab or tray menu.
  - **macOS native polish**: hidden from Dock (`LSUIElement` / `app.dock.hide()`), hidden from Mission Control, visible across all Spaces and fullscreen apps, menu-bar tray icon, `Option + Shift` shortcuts, native Login Items auto-launch, and Apple Silicon unified memory detection for Metal.
  - **Windows native polish**: frameless DWM-clean transparent overlay (Electron 38+), portable `.exe` auto-launch support (`PORTABLE_EXECUTABLE_FILE`), and safe `EmptyWorkingSet` RAM cleanup.
  - **Low CPU/RAM adaptive engine**: V8 heap cap (`--max-old-space-size=128`), disabled HTTP disk cache, spellcheck off, rendering & telemetry paused while hidden, DPR capped at `1.5`, dirty-rect `clearRect`, batched pixel LED drawing, and state-adaptive FPS throttling (`45fps` active / `30fps` walk / `24fps` idle / `12fps` sleep).
  - **Safe in-app update check**: silently checks GitHub Releases on startup (with automatic fallback to China-friendly GitHub mirrors when direct access fails) and offers manual check + progress download to the same folder (or Downloads), opening your file manager to highlight the new binary with zero self-replacement scripts (avoids AV false positives).
- **Dual-Engine AI Assistant & Smart Web Search**
  - **Lightweight Markdown & copy**: zero-dependency safe Markdown rendering (fenced code blocks with language tags, inline code, bold/italic/strikethrough, lists, quotes, and safe `https?://` links), **one-click code copy**, and a standalone **■ Stop** button during streaming.
  - **Clipboard Quick Ask**: copy any snippet or error log and press `Alt + Shift + Q` (Windows) / `Option + Shift + Q` (macOS) or click `📋` to translate, explain, debug, or summarize in one click.
  - **Smart engine routing**: automatically prefers running local Ollama (zero built-in overhead); otherwise switches to the built-in offline `llama.cpp` engine (Vulkan on Windows, Metal on macOS).
  - **Built-in offline engine (no Ollama or API key required)**: detects RAM & GPU (`nvidia-smi` / PowerShell on Windows, Apple Silicon unified memory / `system_profiler` on macOS) to recommend `Qwen2.5 1.5B / 3B / 7B`, downloads once via ModelScope, and auto-unloads after **2 minutes idle**.
  - **3-mode web search**: `🌐 Smart` (default — normal chat/coding/translation stays local; triggers search only on URLs, GitHub queries, explicit search verbs, or time-sensitive keywords) / `🌐 Force` / `🌐 Offline`, routed through direct URL fetch → GitHub REST API → optional Tavily Key → Wikipedia + filtered Bing fallback with collapsible source citations.
- **Productivity & System Linkage**
  - **Health reminders**: rotating water / eye-rest / stretch alerts (30 / 45 / 60 min) with one-click check-in.
  - **Mini TODO list**: add, toggle, delete, clear completed; finishing a task triggers a heart-eyes celebration.
  - **Zero-dependency SFX**: synthesized Web Audio mecha tones with one-click mute.
  - **Live system stats**: real CPU/RAM polling every 3s (deduped) + Battery API reactions (overheat red/sweat, low-battery amber blink).
  - **One-click RAM cleanup**: unloads idle AI models (built-in / Ollama `/api/ps`), clears Electron cache, and trims user-space working sets on Windows without killing apps or requiring admin rights.

## Quick Start

### 1. Windows Portable
Download `NeonBot-0.4.0-Portable.exe` from **Releases** and double-click to float it on your desktop — no Node.js or Ollama required.

> Note: On first run, Windows SmartScreen may warn for an unsigned personal `.exe`. Click **More info → Run anyway**.

### 2. macOS (Apple Silicon)
Download `NeonBot-0.4.0-arm64.dmg` from **Releases** (built automatically via GitHub Actions), or build natively on your Mac in 2 minutes:

```bash
git clone https://github.com/mutesniper/desktop-pet.git
cd desktop-pet
npm install
npm run start       # run directly
# or build a DMG/ZIP app bundle:
npm run build:mac   # outputs dist/NeonBot-0.4.0-<arch>.dmg
```

> Note: For unsigned macOS builds, if Gatekeeper reports the app is "damaged" or from an unidentified developer, run `xattr -cr /Applications/NeonBot.app` once to allow launching. For built-in offline inference on macOS, download the macOS Metal release binary from `ggml-org/llama.cpp` Releases and place `llama-server` (and companion dylibs) into `vendor/llama-server/`. If you use Ollama locally, it works out of the box.

### 3. Standalone Web Preview
Double-click `index.html` in any modern browser to try interactions, themes, TODOs, reminders, and local Ollama chat (desktop overlay, OS telemetry, clipboard global hotkey, and CORS-free web search require Electron).

## Controls & Shortcuts

| Action / Shortcut | Description |
| --- | --- |
| Click robot | Pet / wake up / check in active reminder |
| Double-click robot | Toggle AI chat popup |
| Drag (`≥ 5px`) | Pick up & sway; fast throw triggers bounce & dizzy |
| Right-click robot | Toggle control panel (Actions / TODO / Reminders / Mecha) |
| `Alt + Shift + H` / `Option + Shift + H` | Show / hide widget globally |
| `Alt + Shift + A` / `Option + Shift + A` | Open AI chat globally |
| `Alt + Shift + Q` / `Option + Shift + Q` | Clipboard quick ask (translate / explain / debug / summarize) |
| `Esc` / click blank area | Close AI chat popup |
| Tray / menu-bar icon | Visibility, AI chat, clipboard ask, follow mouse, docking, theme, panel, always-on-top, auto-launch, reset, RAM cleanup, quit |

## Local Development & Cross-Platform Packaging

Requirements: Node.js v20+.

```bash
# 1. Install dependencies (Electron 38.8.6 + electron-builder)
npm install

# 2. (Optional) Bundle built-in llama-server for offline mode
#    - Windows: place llama-server.exe + *.dll (win-vulkan-x64) in vendor/llama-server/
#    - macOS:   place llama-server + dylibs (macos-arm64/x64) in vendor/llama-server/

# 3. Run desktop overlay in dev mode
npm start

# 4. Generate icons (build/icon.ico + build/icon.png) & package
npm run build:win     # dist/NeonBot-0.4.0-Portable.exe (run on Windows)
npm run build:mac     # dist/NeonBot-0.4.0-<arch>.dmg/.zip (run on macOS)
npm run build:linux   # dist/NeonBot-0.4.0.AppImage (run on Linux)
```

> Using local Ollama? Set `OLLAMA_ORIGINS=*` (allows local requests to `http://localhost:11434`) and optionally `OLLAMA_KEEP_ALIVE=2m` (frees VRAM after 2 min idle), then restart Ollama.

## Project Structure

```text
Desktop-pet/
├─ .github/
│  └─ workflows/release.yml # GitHub Actions CI for Windows (.exe) & macOS (.dmg/.zip) releases
├─ index.html              # Single-file renderer, physics, FSM, UI, Markdown & AI chat (zero external deps)
├─ assets/
│  ├─ demo.gif             # 1:1 256-color demo animation (Chinese)
│  └─ demo-en.gif          # 1:1 256-color demo animation (English)
├─ electron/
│  ├─ main.js              # Cross-platform overlay window, click-through, tray/menu-bar, hotkeys, search & cleanup
│  ├─ preload.js           # contextBridge IPC API (exposes platform flag)
│  ├─ updater.js           # Safe in-app GitHub Releases updater (download & reveal in folder)
│  └─ llamaManager.js      # Cross-platform llama.cpp binary lookup, GPU/Metal detection, ModelScope downloader
├─ scripts/
│  └─ gen-icon.js          # Pure-Node procedural build/icon.ico (256px) & build/icon.png (512px)
├─ build/
│  ├─ icon.ico             # Windows app icon
│  └─ icon.png             # macOS / Linux app icon (512×512)
├─ start-pet.bat           # Windows double-click dev launcher
├─ package.json
├─ README.md               # Chinese docs
└─ README.en.md            # English docs
```
