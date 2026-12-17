# AGENTS.md — Travel Map / RouteMap Studio 协作开发规范

本文件为 **Codex** 与 **Antigravity (AGY)** 共享的仓库级工作指南，适用于 `D:\ai_workspace\codex\travel_map`。

---

## 1. 项目概览

- **核心应用**：RouteMap Studio，位于 `route-map-studio/` 目录。
- **分支基线**：基于上游 `v2.2.0`（`Octdafu0802/travel_map`）并在此之上开发多人云端协作特性（当前主开发分支 `feat/multi-user-projects`）。
- **双模式入口**（`route-map-studio/src/main.tsx`）：
  - **独立 / 桌面模式**：默认渲染 `<App />`（浏览器单机版或 Electron 桌面端）。
  - **云端协作模式**：当 `server/main.mjs` 在 HTML 中注入 `data-cloud` 属性时，切换渲染 `<Workspace />`。

---

## 2. 关键架构与存储

- **前端**：React 18 + TypeScript + Vite 6 + MapLibre GL 4.7 + Tailwind CSS。
- **桌面端**：Electron 45。
- **云端后端**（`route-map-studio/server/`）：
  - `server/main.mjs`：HTTP + WebSocket 服务，默认监听 `127.0.0.1:${PORT:-5180}`。
  - `server/database.mjs`：数据持久化层，支持嵌入式 **PGlite**（由 `ROUTEMAP_DATA` 指定目录）或 **PostgreSQL**（由 `DATABASE_URL` 指定连接串）。
  - `server/graph.mjs`：实体级乐观时钟（entity-level optimistic clocks）与共享 `order` 排序同步逻辑。
  - **实时协作**：WebSocket 端点 `/live`，经 Nginx 反向代理时必须透传 `Host $http_host` 以及 `Upgrade` / `Connection` 请求头。

---

## 3. 常用命令

以下脚本均在 `route-map-studio/` 目录下执行：

- `npm run dev`：启动 Vite 前端开发服务器（默认端口 `5174`）。
- `npm run build`：执行 TypeScript 检查与生产构建（`tsc -b && vite build`）。
- `npm run start`：启动后端服务（`node server/main.mjs`）。
- `npm test`：运行服务端单元测试（`node --test server/*.test.mjs`）。

---

## 4. Codex + AGY 共享工作区规则

1. **禁止并发修改**：Codex 与 AGY 共享 `D:\ai_workspace\codex\travel_map` 工作目录，**严禁两个 Agent 同时对同一目录执行写入或编辑**，必须串行交替工作。
2. **并行开发隔离**：若后续确需并行开发，必须使用 `git worktree` 切出独立分支与独立目录，并分配不同的 `PORT` 与本地数据目录（如 `ROUTEMAP_DATA=.local-pg`）。
3. **收尾必检**：凡涉及前端或服务端代码改动，结束任务前必须在 `route-map-studio/` 中运行 `npm run build` 与 `npm test` 验证通过。

---

## 5. Git 与多远程仓库安全规范

- **`upstream` 推送锁定**：`upstream` 指向原始上游仓库（`Octdafu0802/travel_map`），必须保持 `push` 锁定为 `no_push`。**绝对禁止**直接向 `upstream` 推送。
- **`origin` 与分支策略**：`origin` 指向用户自己的 Fork/仓库。`main` 分支保持与 `upstream/main` 干净同步；新功能统一在特性分支开发（例如 `feat/multi-user-projects`）。
- **敏感与生成文件禁入库**：严禁提交任何服务端密钥、`.pem` 私钥、`node_modules/`、`dist/`、`.env` / `.env.local` 文件或本地 PGlite 数据目录（`.local-pg/`）。

---

## 6. 部署与环境卫生

- 生产服务器以单进程模式运行 `node server/main.mjs`，前置 Nginx 反向代理（服务端配置 `trust proxy` = `loopback`）。
- 测试用的临时数据目录必须与生产环境持久化的 `ROUTEMAP_DATA` 目录严格隔离，不得混用。
