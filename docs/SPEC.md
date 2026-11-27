# Telescopefish - 跨平台额度查询 App 技术规范 (SPEC)

## 1. 项目概览
- **目标**：个人自用的跨平台额度查询工具（桌面端 + Android），支持通过自建远程服务器统一查询各平台（如反重力等）的剩余额度。
- **架构**：Monorepo
  - `server/`：Node.js + TypeScript 轻量后端服务（部署于云服务器）
  - `app/`：Tauri 2 + React + TypeScript 跨平台客户端（macOS / Windows / Linux / Android）

## 2. 鉴权设计（自用模式）
- **客户端 -> 服务端**：HTTP Header 携带 `Authorization: Bearer <SERVER_ACCESS_TOKEN>`。
- **服务端 -> 目标平台**：目标平台的 Cookie / API Key / Token 存储在服务端环境变量（`.env`）中，客户端不接触目标平台凭证。
- **客户端本地存储**：仅保存用户的 `serverUrl` 和 `serverAccessToken`（使用本地安全存储或 Tauri Store）。

## 3. 统一 API 契约（`server/` 提供，`app/` 消费）

### 3.1 健康检查
- `GET /api/health`
- 响应：`200 OK`
```json
{
  "ok": true,
  "timestamp": "2026-11-28T00:00:00.000Z"
}
```

### 3.2 查询所有平台额度
- `GET /api/quotas`
- Header：`Authorization: Bearer <SERVER_ACCESS_TOKEN>`
- Query（可选）：`?refresh=true`（跳过服务端缓存，强制刷新）
- 响应：`200 OK`
```json
{
  "updatedAt": "2026-11-28T00:00:00.000Z",
  "cached": false,
  "items": [
    {
      "id": "antigravity",
      "name": "反重力 (Antigravity)",
      "status": "ok",
      "used": 320,
      "total": 1000,
      "remaining": 680,
      "unit": "credits",
      "resetAt": "2026-12-01T00:00:00.000Z",
      "error": null
    }
  ]
}
```
- 错误响应：`401 Unauthorized`（Token 无效或缺失）
```json
{
  "error": "UNAUTHORIZED",
  "message": "Invalid or missing access token"
}
```
