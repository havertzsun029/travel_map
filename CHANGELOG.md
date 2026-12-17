# 更新日志（CHANGELOG）

本文件记录 RouteMap Studio 在上游版本与云端多用户协作分支（`feat/multi-user-projects`）中的重要版本与里程碑变更。

---

## `v2.2.0-cloud.2`（2026-12-17，当前分支 `feat/multi-user-projects`）

### 变更摘要
- **按项目持久存储底图瓦片**：新增 `server/tiles.mjs` 与 `/api/tiles/*` 代理端点，在数据库中建立 `project_tiles` 关联表；项目保存时自动将覆盖范围的底图瓦片持久化至 `${ROUTEMAP_DATA}/tile-cache`，删除项目或范围收缩时自动执行孤立瓦片垃圾回收（Orphan GC）。
- **纯内存浏览缓存与连接优化**：未保存的临时地图浏览仅走纯内存 LRU 缓存（不写盘）；服务端底图拉取支持 HTTP Keep-Alive 复用与失败重试。
- **云端状态栏底图缓存指示与手动补缓存**：在云端状态栏展示当前项目底图瓦片缓存进度，并提供手动补缓存按钮以触发离线瓦片补全。
- **修复地图不必要整图重刷**：修复切换「参考地名」或调整无关滑块时触发底图整图重载的问题，提升交互流畅度。
- **离线模拟集成测试**：支持通过 `OPENFREEMAP_ORIGIN` 环境变量对接本地 mock 上游服务，新增底图代理、项目绑定持久化与孤立瓦片回收集成测试（`server/collaboration.test.mjs`）。

### 验证状态
- 本地已通过 `npm run build`（`tsc -b && vite build`）与 `npm test`（`node --test server/*.test.mjs`，2/2 用例通过）；云端待发布。

---

## `v2.2.0-cloud.1`（2026-12-17，分支 `feat/multi-user-projects`，已部署 `v220-20261217`）

### 变更摘要
- **多用户云端协作适配上游 `v2.2.0`**：完成账号与会话认证、个人云端行程管理、共享路段与实体级乐观并发合并（`server/graph.mjs`），以及 WebSocket `/live` 实时协作同步。
- **同步 `v2.2.0` 核心特性**：补齐 `transitPreference` 偏好持久化、共享 `order` 排序同步以及单日/行程 20 天上限校验。
- **反代与生产部署适配**：服务端新增 `trust proxy`（`loopback`）配置，适配 Nginx 反向代理与单进程生产部署。

### 验证状态
- 已完成本地构建、单元测试并部署至生产环境（发布 Tag：`v220-20261217`）。

---

## `v2.2.0`（上游 `Octdafu0802/travel_map` `3010cb1`）

### 变更摘要
- 支持公交/轨交候选方案手动挑选。
- 新增按天自动排序与列表拖拽重排。
- 行程天数上限调整为 20 天。
- 支持空白画布启动与顶栏交互精简。

### 验证状态
- 上游已正式发布（commit `3010cb1`）。

---

## `v2.1.0`（上游 `Octdafu0802/travel_map` `120bb77`）

### 变更摘要
- 发布 RouteMap Studio v2 单机版。
- 完成 macOS 与 Windows 平台 Electron 桌面端打包。

### 验证状态
- 上游已正式发布（commit `120bb77`）。
