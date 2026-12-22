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
  - `server/tiles.mjs`：按项目绑定的底图瓦片代理与缓存模块，暴露 `/api/tiles/*`（`/api/tiles/planet`、`/api/tiles/pbf/:z/:x/:y.pbf`、`/api/tiles/fonts/:fontstack/:range.pbf`）。
    - **未保存浏览**：仅使用纯内存 LRU 缓存（RAM-only），不写磁盘，避免无意义磁盘膨胀。
    - **项目保存自动持久化**：项目保存时按节点与路线覆盖范围计算瓦片集合并自动持久化至 `${ROUTEMAP_DATA}/tile-cache`（默认 `~/.routemap-studio-pg/tile-cache`），同时在数据库 `project_tiles` 表维护 `doc_id` 与 `tile_key` 的关联关系。
    - **删除自动回收（Orphan GC）**：删除项目或更新覆盖范围后，自动清理不再被任何项目引用的孤立磁盘瓦片。
    - **离线模拟测试**：支持通过环境变量 `OPENFREEMAP_ORIGIN` 覆写上游 OpenFreeMap 源地址，用于本地 mock 服务与离线集成测试。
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

## 6. Git 版本管理与版本说明规范

Codex 与 Antigravity (AGY) 在完成开发与发布里程碑时必须严格遵守以下版本管理规范：

1. **分支同步与上游隔离**：
   - `main` 分支始终保持与 `upstream/main` 同步，不在 `main` 上直接提交本地改动。
   - `upstream` 保持 `no_push` 锁定，任何情况下禁止直接向 `upstream` 推送。
2. **语义化提交与关注点分离**：
   - 每完成一个功能特性、缺陷修复、性能优化或部署里程碑，必须干净地提交到 `origin` 的特性分支，提交信息使用语义化前缀：`feat:`、`fix:`、`perf:`、`docs:`、`chore:`。
   - 当有助于后续向上游（`upstream`）发起 PR 时，应将产品代码提交（如 `route-map-studio/`）与工作区规范/文档提交（如 `AGENTS.md`、`CHANGELOG.md`）拆分为独立提交。
3. **强制更新 `CHANGELOG.md`**：
   - 每当发布新版本、完成重大功能特性或进行服务器发布时，必须同步更新根目录 `CHANGELOG.md`。
   - 每条记录需明确包含：**版本号/发布 Tag**、**日期**、**变更摘要**以及**验证状态**（如构建、单测或线上部署验证情况）。

---

## 7. 部署与环境卫生

- 生产服务器以单进程模式运行 `node server/main.mjs`，前置 Nginx 反向代理（服务端配置 `trust proxy` = `loopback`）。
- 测试用的临时数据目录必须与生产环境持久化的 `ROUTEMAP_DATA` 目录严格隔离，不得混用。

---

## 8. AGY 接手「个人工具小站」主页（2026-12-22 交接）

### 网址与范围

| 地址 | 交接时状态 | 主页任务 |
| --- | --- | --- |
| [hzsun.top](https://hzsun.top/) | 已解析，尚无主页 | 建设公开、免登录的「个人工具小站」，作为个人项目入口 |
| [www.hzsun.top](https://www.hzsun.top/) | 已解析，尚未配置跳转 | HTTP 和 HTTPS 均永久跳转至根域名 HTTPS，保留路径与查询参数 |
| [map.hzsun.top](https://map.hzsun.top/) | RouteMap Studio 已上线 | 主页提供「旅行地图」入口，直接链接正式地址，仅标明「登录使用」 |

- 主页应让访客直接看到站名、用途和可用工具。旅行地图支持规划行程、编辑路线和多人协作。不要展示真实行程、用户信息或邀请链接。
- 博客、科研项目、音乐工具等仅是讨论过的扩展方向，尚未上线。不要为它们创建解析或放置失效入口。视觉风格、个人署名和技术选型尚未指定。
- 建议用独立目录维护静态主页，由 Nginx 直接提供服务。地图仍使用自己的登录页和工作台，仅管理员控制台显示「邀请添加用户」。服务端仅允许管理员生成添加用户链接，每条链接限用一次、7 天有效。生产环境始终关闭自由注册。
- 公开主页、普通登录页、访客提示和错误信息均不得展示邀请注册文案、申请入口或注册链接。仅持专用链接的用户可进入账号创建流程。已有用户之间的项目邀请与行程协作照常保留，不授予新增账号权限。

### 备案与材料

- **已完成 ICP 备案**。网站名称为「个人工具小站」，主域名为 `hzsun.top`，通过日期为 2026-12-22。首页底部居中展示可点击的 [陕ICP备2026039227号-1](https://beian.miit.gov.cn/)，保留末尾的 `-1`。公开访问即可看到。地图登录页已有实现，见 [CoverShowcase.tsx](route-map-studio/src/components/CoverShowcase.tsx)。
- **公安联网备案待站主继续办理**。已绑定数据码，尚未确认审核通过。主页上线并验证后，主域名填 `hzsun.top`，网站访问地址可填 `https://hzsun.top/`。地图于 2026-12-22 开通，按开通后 30 日内提交安排，不因新增主页重新起算。由站主核对信息并提交，AGY 负责网页展示。
- 审核通过前不要虚构公安编号或展示空备案链接。通过后由站主从[全国互联网安全管理服务平台](https://beian.mps.gov.cn/)取得公安备案号、图标和官方 HTML 链接，按平台要求在 30 日内补到主页和地图首页底部，与 ICP 链接并列。
- **材料去哪里取**。在[腾讯云域名注册](https://console.cloud.tencent.com/domain)找到 `hzsun.top` → 更多 → 下载域名证书。注册邮件记录有效期为 2026-12-17 至 2027-12-17，以最新域名证书为准。上传域名所有权证书图片，截图要求 PNG/JPG/JPEG、不超过 5 MB。域名注册商按证书填写，勿用 HTTPS 证书替代。
- **接入信息**。腾讯云计算（北京）有限责任公司，北京市市辖区海淀区，接入方式按腾讯云指引选择「租赁虚拟空间」，服务电话 `4009100100`。实际 IP 见下表。联系方式、域名实名和接入信息需保持真实有效，变更时及时更新。
- 同一主体、同一腾讯云接入下，已备案主域名的子域名一般无需重复申请 ICP。公安备案按实际网站及属地要求办理，独立站点或更换接入商时重新核对。不要把一次备案视为对未来所有业务的许可。
- **仅存公开信息**。公安数据码从[我的备案](https://console.cloud.tencent.com/beian/manage)查看。身份证件、手机号、数据码、域名证书原件、含个人信息的截图、账号凭据、邀请令牌及私钥均不得放进仓库或主页公开目录。

### 部署边界与验收

| 项目 | 交接时已核对的信息 |
| --- | --- |
| [DNSPod 解析](https://console.cloud.tencent.com/cns) | `@`、`www`、`map` 均为默认线路 A 记录，指向 `62.234.74.205`，TTL 600 秒 |
| [腾讯云轻量服务器](https://console.cloud.tencent.com/lighthouse/instance) | 北京，Ubuntu 24.04，TCP 80/443 已放行。沿用已核验的 SSH 连接，不需要新增公网端口 |
| 地图服务 | `routemap-studio.service`，`v2.12.0-cloud.1`，Nginx 代理到 `127.0.0.1:5180`，保留 `/live` WebSocket 和 `/api/`。详见 [CHANGELOG](CHANGELOG.md) |
| HTTPS | 地图已有独立证书和 Certbot 续期定时器。保留 `/etc/nginx/sites-available/map`、默认拒绝规则及地图验证目录 `/var/www/map-acme` |

1. 部署前核实当前 DNS、Nginx 和证书状态。为主页单独配置站点和静态目录，申请同时覆盖 `hzsun.top`、`www.hzsun.top` 的证书并配置自动续期。不要覆盖地图证书、应用发布目录或数据库。
2. 保留旧配置和版本以便回滚。先执行 `sudo nginx -t`，通过后再执行 `sudo systemctl reload nginx`。仅部署静态主页无需停地图服务。
3. 验收桌面和手机布局、首页 HTTPS 200、HTTP 跳转、www 跳转、证书域名、备案链接及旅行地图入口。复查地图登录页可达、无邀请注册返回 403、匿名访问项目返回 401、`/live` 可升级连接。按第 3、4、6 节记录验证与发布结果。

**官方指引**：[ICP 子域名规则](https://cloud.tencent.com/document/api/243/19630) · [备案专项核查](https://cloud.tencent.com/document/product/243/76766) · [备案号悬挂](https://cloud.tencent.com/document/product/243/61412) · [域名证书下载](https://cloud.tencent.com/document/api/242/3647) · [公安备案数据码](https://cloud.tencent.com/document/product/243/120137) · [公安备案填写流程](https://cloud.tencent.com/document/api/243/19142) · [公安备案常见问题](https://cloud.tencent.com/document/product/243/19616)
