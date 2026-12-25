# Neon Bot — 桌面赛博小宠物 & 本地 AI 助手

**简体中文** | [English](README.en.md)

![Neon Bot 演示](assets/demo.gif)

一只悬浮在桌面（**Windows / macOS**）上的霓虹机甲小机器人：纯代码 Canvas 2D 程序化绘制，零外部前端依赖，基于 Electron 透明置顶覆盖层（动态鼠标穿透），内置轻效率工具、系统状态联动、一键内存清理，并支持 **本机 Ollama / 内置离线 `llama.cpp` 双引擎 AI 对话** 与 **智能联网检索**。

## 核心特性

- **程序化机甲形象与物理手感**
  - 深灰钛金圆壳、战术耳翼、悬浮全息头环、后掠悬浮翼、双层反旋喷射光环、黑曜石 HUD 像素 LED 面罩。
  - 8 状态有限状态机：`idle`、`walk`、`follow`、`happy`、`drag`、`fall`、`dizzy`、`sleep`（15 秒无交互自动打盹，点击惊醒）。
  - 弹簧阻尼压扁拉伸（Squash & Stretch）、高速残影与尾焰火花、严格区分点击（`< 5px`）与拖拽（`≥ 5px`）、甩出撞墙反弹眩晕。
  - 内置 **4 套配色芯片**（霓虹青 / 赛博紫 / 黑金 / 樱花粉）与 **3 档大小**（小 / 中 / 大），状态记忆于 `localStorage`。
- **轻效率与桌面工具**
  - **定时健康提醒**：喝水 / 护眼 / 久坐轮换（30 / 45 / 60 分钟），点击机器人或面板即可打卡。
  - **极简今日待办**：支持增删改与清空已完成，每完成一项触发比心庆祝动画。
  - **零依赖机甲电子音效**：原生 Web Audio API 实时合成，支持一键静音。
  - **系统状态实时联动**：桌面端每 2 秒采集真实 Windows CPU / 内存占用，配合 Battery API 读取电量；高负载发红冒汗提醒、低电量琥珀闪灯。
  - **安全一键清理内存**：卸载当前常驻 AI 模型（内置 `llama-server` / Ollama `/api/ps`）+ 清理 Electron 缓存 + 调用 Windows `EmptyWorkingSet` 整理工作集（不杀进程、无需管理员）。
  - **4 角落停靠与开机自启**：支持左上 / 右上 / 左下 / 右下四角一键停靠（顶部自动翻转气泡与弹窗、右上角自动避让控制面板），托盘与「机甲」页支持开机自动启动（Windows 便携版 `.exe` 与 macOS 原生 Login Items 均已适配）。
  - **中 / 英双语自动适配**：首次启动自动跟随系统语言（非中文系统自动英文），「机甲」页与系统托盘支持一键切换 **中文 / English**（控制面板、气泡台词、健康提醒、系统提示、AI 人设、智能联网关键词与托盘菜单全部同步切换）。
  - **macOS 跨平台适配**：隐藏 Dock 图标（`LSUIElement` / `app.dock.hide()`）、在所有桌面空间与全屏应用上方悬浮、菜单栏常驻、不出现在调度中心，快捷键自动映射为 `Option + Shift + H / A / Q`，内置引擎支持 Apple Silicon 统一内存（Metal）与 Intel Mac 识别。
  - **低占用自适应节能引擎**：V8 堆上限约束 + 禁用多余磁盘缓存 + 隐藏窗口彻底暂停渲染与系统采样 + DPR 限制 1.5 + 脏矩形局部清屏 + 批量 LED 像素渲染 + 分状态自适应限帧（活跃 45fps / 闲逛 30fps / 待机 24fps / 打盹 12fps）。
  - **安全应用内检查更新**：启动时静默检查 GitHub Releases 最新版（直连失败自动切换国内加速镜像兜底），托盘菜单与「机甲」页支持手动检查并带进度条下载新版到原程序同目录（自动打开文件夹高亮定位，不写自替换脚本、避免杀毒软件误报）。
- **双引擎 AI 助手 + 三档智能联网**
  - **Markdown 渲染与实用交互**：轻量零依赖 Markdown 渲染（代码块、行内代码、粗斜体、列表、安全外链），代码块支持 **一键复制**；生成中显示独立 **■ 停止** 按钮。
  - **剪贴板快捷问答**：复制任意文本或报错后按 `Alt + Shift + Q`（或点弹窗 `📋`）即可一键翻译 / 解释 / 排错 / 总结。
  - **智能默认路由**：本机检测到 Ollama 正在运行时自动使用 Ollama（内置引擎零常驻开销）；无 Ollama 环境下自动切换内置离线 `llama.cpp`（Vulkan 加速）。
  - **内置离线引擎（免装 Ollama、免 API Key）**：自动检测内存与显卡（`nvidia-smi` / `Win32_VideoController`）推荐 `Qwen2.5 1.5B / 3B / 7B`，首次使用时从国内源 ModelScope 一键下载（保存在 `%APPDATA%\neon-desktop-pet\models\`），聊天空闲 **2 分钟自动退出释放显存**。
  - **三档联网开关**：`🌐 智能`（默认，闲聊/写代码/翻译润色直接本地思考，含 URL / GitHub / 时效词或明确搜索指令时才联网）/ `🌐 强制` / `🌐 离线`。
  - **多层检索路由**：显式网页直读 → GitHub 免 Key REST API → 可选 Tavily API Key → Wikipedia 中文 API + 过滤后 Bing 兜底，回复下方附可展开来源列表。

## 快速开始

### 1. 直接使用（Windows 便携版 / macOS Apple Silicon）
从本仓库 **Releases** 页面下载对应平台安装包：
- **Windows**：下载 `NeonBot-0.4.0-Portable.exe`，双击即可悬浮使用（未签名个人 `.exe` 首次弹出 SmartScreen 提示时点「更多信息 → 仍要运行」）。
- **macOS（Apple Silicon）**：下载 `NeonBot-0.4.0-arm64.dmg`（或按下方命令本地构建）；首次打开如遇 Gatekeeper 提示「已损坏 / 无法验证开发者」，执行 `xattr -cr /Applications/NeonBot.app` 即可放行。

### 2. 纯网页版体验
直接双击根目录下的 `index.html`（无透明桌面壳、系统级 CPU/内存与免跨域联网搜索，其余互动/换肤/待办/提醒/本机 Ollama 对话均可体验）。

## 交互与快捷键

| 操作 | 效果 |
| --- | --- |
| 单击机器人 | 摸头开心蹦跳 / 惊醒 / 健康提醒打卡 |
| 双击机器人 | 唤出 / 收起 AI 对话浮窗 |
| 按住拖拽（≥ 5px） | 拎起晃动；快速甩出松手触发撞墙反弹与眩晕 |
| 右键机器人 | 展开 / 收起右上角控制面板（动作 / 待办 / 提醒 / 机甲） |
| `Alt + Shift + H`（macOS：`Option + Shift + H`） | 全局显示 / 隐藏挂件 |
| `Alt + Shift + A`（macOS：`Option + Shift + A`） | 全局唤出 AI 对话 |
| `Alt + Shift + Q`（macOS：`Option + Shift + Q`） | 剪贴板快捷问答（翻译 / 解释 / 排错 / 总结） |
| `Esc` / 点击空白 | 收起 AI 对话浮窗 |
| 右键系统托盘图标 | 显隐、AI 对话、剪贴板问答、追随鼠标、停靠位置、换肤、面板显隐、置顶、开机自启、重置位置、一键清理内存、退出 |

## 本地开发与打包

环境要求：Node.js（推荐 v20+）。

```bash
# 1. 安装依赖（Electron 38.8.6 + electron-builder）
npm install

# 2. 准备内置离线引擎二进制（仅开发内置模式或打包时需要）
#    - Windows：从 ggml-org/llama.cpp Releases 下载 win-vulkan-x64 zip，
#      将 llama-server.exe 与全部 *.dll 解压放入 vendor/llama-server/
#    - macOS：下载 macos-arm64/x64 压缩包，将 llama-server 与 dylib 放入 vendor/llama-server/

# 3. 启动桌面挂件开发调试（Windows 也可双击 start-pet.bat）
npm start

# 4. 生成跨平台图标（icon.ico + icon.png）并按平台打包
npm run build:win     # 输出 dist/NeonBot-0.4.0-Portable.exe（Windows 上运行）
npm run build:mac     # 输出 dist/NeonBot-0.4.0-<arch>.dmg/.zip（macOS 上运行）
npm run build:linux   # 输出 dist/NeonBot-0.4.0.AppImage（Linux 上运行）
```

> 若仅在本机配合 Ollama 使用：先设置用户级环境变量 `OLLAMA_ORIGINS=*`（允许本地页面请求 `http://localhost:11434`）并推荐 `OLLAMA_KEEP_ALIVE=2m`（2 分钟自动释放显存），重启 Ollama 后即可自动连接。

## 目录结构

```text
Desktop-pet/
├─ .github/
│  └─ workflows/release.yml # GitHub Actions 双端自动构建发布（Windows .exe + macOS .dmg）
├─ index.html              # 单文件渲染层、物理、FSM、UI、AI 对话前端（零外部依赖）
├─ electron/
│  ├─ main.js              # Electron 透明置顶窗口、鼠标穿透、托盘、快捷键、系统监控、联网搜索与内存清理
│  ├─ preload.js           # contextBridge 安全桥接 API
│  ├─ updater.js           # 安全应用内检查更新与下载定位（GitHub Releases API）
│  └─ llamaManager.js      # 内置 llama.cpp 硬件检测、ModelScope 下载与按需启停管理
├─ scripts/
│  └─ gen-icon.js          # 纯 Node 生成 build/icon.ico
├─ build/
│  ├─ icon.ico             # Windows 应用图标 (256×256)
│  └─ icon.png             # macOS / Linux 应用图标 (512×512)
├─ assets/
│  ├─ demo.gif             # 1:1 256 色演示动图（中文版）
│  └─ demo-en.gif          # 1:1 256 色演示动图（英文版）
├─ start-pet.bat           # Windows 双击无黑框开发启动脚本
├─ package.json
├─ README.md               # 中文说明文档
└─ README.en.md            # 英文说明文档
```
