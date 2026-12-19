# RouteMap Studio 云端工作台交接

2026-12-19 已将 `feat/multi-user-projects` 的产品提交 `221755c` 推送到 `origin` 并部署为 `v260-cloud1-20261219`。对应云端版本为 `v2.6.0-cloud.1`，浏览器标签仍显示上游版本。开始下一轮前先核对当前工作树、远端分支和线上 `REVISION`，不要从旧的 DSH 工作树继续。

## 本轮产品边界

- **我的世界**包含全球足迹、旅行时间轴、旅行统计、愿望地点。时间轴遵循本人填写的日期，未定日期单列。个人足迹只来源于自己主动确认的地点和路线。统计按来源和实体去重，同名城市可能分属多处记录。
- **旅行项目**保留我的项目入口。规划中、旅行中、已完成可分别筛选。项目卡片菜单可修改状态与日期。多级子项目按旅行分组，以树线和上级路径定位。共享权限沿包含关系继承，日程独立维护。
- **旅伴协作**保留好友、与我共享、旧共享路段与原编辑器的直接授权。工作台的项目邀请需要接受后才授予访问权，待处理数显示在协作栏。引用可移除且来源保留。前端过滤同树、重复和可见的成环来源，服务端基于完整关系再次检查。
- **地图创作**通过项目微缩图进入原编辑器的路线、样式、画幅和导出工具。沿用现有明暗主题、紧凑栏、图层缩进与 Lucide 图标。不要把工作台入口扩展成第二套编辑器。

## 接口

- `GET /api/projects` 完整项目 Summary 增加可选字段 `phase`、`startDate`、`endDate`。`phase` 取 `planning`、`traveling`、`completed` 或 `null`，日期为 `YYYY-MM-DD`。旧项目保持未设置，新建完整项目为 `planning`，字段按项目本级独立，子项目不继承。
- `POST /api/projects/:id/schedule` 仅 owner 可调用，请求体传 `{ phase, startDate, endDate }`，字段可为 `null`，返回 `{ ok: true }`，不改地图 revision。提供 endDate 时需同时提供 startDate。不自动确认足迹。
- `GET /api/wishes` 返回 `{ wishes }`，每项为 `{ id, name, note }`。`POST /api/wishes` 新建，`POST /api/wishes/:id` 修改，`DELETE /api/wishes/:id` 删除，成功均返回 `{ ok: true }`。name 长度 1..100，note 长度 0..500。
- `GET /api/invitations` 返回 `{ incoming, outgoing }`。Invitation 为 `{ id, projectId, title, from, to, role }`，from 与 to 为用户名，role 取 `viewer` 或 `editor`。`POST /api/invitations` 仅完整项目 owner 可发给注册用户，`POST /api/invitations/:id` 接收 action 为 `accept`、`decline` 或 `cancel`，成功均返回 `{ ok: true }`。邀请未接受前不授权，原成员直接管理保留。

## 前端约定

- `DashboardProps` 在原 props 上新增 `liveTick: number` 与 `onCreateTool(id, tool)`，tool 为 `route`、`style`、`hud` 或 `export`。
- `components/LibraryViews.tsx` 命名导出 `LibraryViews`，props 为 `{ view, library, liveTick, onRefresh, onOpenProject }`，view 取 `timeline`、`stats`、`wishes`、`invites` 或 `references`。由 Dashboard 主区域标题下调用，不重复页标题。
- 工具直达复用原有打开流程与未保存保护，只调整面板可见性，不改地图或样式，不自动导出，不写本地偏好。route 展开左侧行程栏，style、hud、export 打开对应右侧分组。hud 分组头旁提供“排版与底图”快捷入口。只读用户不打开右侧编辑面板。手动展开收起继续记忆本地偏好。

## 运行与验收记录

- 腾讯云隔离构建通过 `npm run build`、`npm test`，共 15 项通过。新增 `server/library.test.mjs` 可复跑迁移、日程、私人清单、邀请、权限和并发检查。愿望清单当前每账号最多 100 项，待处理邀请按发出、收到分别限制为 50 项。
- 测试库从 v2.5 启动后升级。浏览器验证覆盖三账号权限继承、邀请接受与实时撤权、移除与重新添加引用、旧版共享路段、未保存草稿、导入和 PNG/SVG 导出。进入四个创作工具未改变地图版本。人为延迟项目列表两秒，主动导航与刷新恢复均正常。检查了桌面明暗主题和 390 px 宽度的抽屉与邀请页。
- 生产服务已核验进程版本、首页、静态资源、封面与瓦片元数据。未登录读写项目日程、愿望、邀请受到保护。没有用生产账号新增测试数据。未验证 Electron 实机、大规模项目、外接 PostgreSQL 或所有移动端组合。
- 旧版 `v250-cloud1-20261219` 可回切。新表和日期字段为增量迁移。服务器停服备份位于 `/var/backups/routemap/v260-cloud1-20261219/db`，已逐文件核验。回滚优先切回旧应用，禁止以旧备份覆盖发布后的用户数据。
- 遵循仓库 AGENTS.md，继续使用 DSH 隔离工作树，主控验收后再合入。不要提交凭据、构建产物或测试库。后续版本部署和测试继续使用独立目录。

## 下一轮建议

1. 优先把上面的浏览器回归脚本整理成可复跑的仓库测试。重点覆盖登录时慢响应覆盖导航、邀请未接受前不可访问、撤销父授权后保留独立授权、引用移除保留源项目。
2. 再推进城市级行程规划。先定义项目、节点与每次停留的关联，用独立停留 ID 表达重复到访，再实现按天的活动清单。计划完成不可隐式创建足迹。
3. 愿望地点目前仅存名称和备注。若引入坐标或一键转入项目，须明确哪些私人资料会进入共享项目。照片、附件及其容量控制仍待设计。
4. 当前没有邀请过期策略与批量邀请，时间轴和统计没有分页。大量项目下先测量加载耗时，再决定是否引入分块接口。
