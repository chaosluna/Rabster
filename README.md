# Gemini额度助手 (Telescopefish)

基于 **Tauri 2 + React + Node.js (Hono)** 的个人跨平台 AI 额度查询工具，支持桌面端与 Android（含原生桌面小组件）。

## 功能特性

- **多账号隔离查询**：后端通过独立 `HOME` 目录并发调用 `agy -p /usage --output-format json`，互不干扰。
- **一屏聚合仪表盘**：按账号聚合展示 Gemini Models 与 Claude/GPT 的 `5h` 和 `Weekly` 剩余额度与重置时间。
- **定时保活预热**：服务端支持按 `Asia/Shanghai` 时区定时检测（默认 `9,14,19` 点），仅在 `5h` 窗口未激活时触发轻量预热。
- **1 分钟刷新冷却**：服务端强制 60 秒内存缓存，防止频繁刷新浪费资源。
- **Android 原生桌面小组件**：
  - 1x2 / 2x1 磨砂玻璃风格，同心双环进度条（外环 Weekly、内环 5h），中心显示账号标识（`L` / `Q`）。
  - 支持点击刷新、点击小组件主体打开 App、以及失败时自动复用上次缓存（可在 Settings 开关）。
- **Android 屏幕延时摄影（Screen Timelapse）**：
  - 基于系统无障碍服务（`AccessibilityService.takeScreenshot`）在亮屏时按秒级间隔静默截屏，支持自定义跨天分界时间、视频帧率（FPS）与每日自动合成 MP4 并导出相册。
  - 提供按日期分组的截图画廊、全屏手势预览、视频播放/分享/重新合成，以及电池优化白名单快捷引导（建议关闭电池优化以防止系统清理导致无障碍服务异常）。
- **应用内更新**：Settings 中支持一键检查 GitHub Releases 并下载安装新版 APK。

## 目录结构

```text
├── server/          # Node.js + TypeScript (Hono) 后端服务
├── app/             # Tauri 2 + React + TypeScript 跨平台客户端 & Android 原生小组件
├── docs/SPEC.md     # 统一接口契约与技术规范
└── .github/workflows/release-android.yml  # Tag 触发自动打包发布 Android APK
```

## 快速开始

### 1. 后端部署 (`server/`)

```bash
cd server
cp .env.example .env   # 配置 SERVER_ACCESS_TOKEN、AGY_BIN、AGY_ACCOUNTS_DIR、WARMUP_HOURS 等
npm install
npm run build
npm test
npm start
```

### 2. 客户端开发 (`app/`)

```bash
cd app
npm install
npm run dev            # 前端开发预览
npm run tauri dev      # 桌面端调试
npx tauri android dev  # Android 模拟器/真机调试
```

### 3. 自动发版 (GitHub Actions)

推送 `v*` 标签即可自动在云端构建、签名并发布 Android APK 到 GitHub Releases：

```bash
git tag v0.1.10
git push origin v0.1.10
```
