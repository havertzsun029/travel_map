# RouteMap Studio 云端工作台交接

2026-12-19 已推送 `feat/multi-user-projects` 并部署 `v2.7.0-cloud.1`，服务器版本为 `v270-cloud1-20261219`。产品提交 `bb00e72`，浏览器回归提交 `7c73726`。浏览器标签保留上游版本号。接手时先核对工作树、远端分支和服务的 `REVISION`。

## 日程

- 打开云端完整项目，选择编辑器左栏「日程」。从目的地详情也可进入。点「添加活动」可排具体日期和时间，清空日期则归入未定日期。活动可与本级地图节点关联，允许同一天多次停留。选中地图节点可以筛选活动。点活动的定位按钮会让地图飞到关联地点。
- 从愿望预填只带入名称，不复制私人备注、不删除愿望。保存后活动和笔记对本项目成员可见。所有者和编辑者可修改，查看者可定位。日程按项目分别管理，子项目内容不会自动写到父级，旧单独共享路段和单机工程无此功能。
- 活动单独计入所有者配额，每项目最多 200 条，标题最多 100 字符，笔记最多 2000 字符。时间以当地钟表值保存，不做时区换算。起止时间限同一天，结束必须晚于开始。项目日期仅作提示。勾选完成不改变个人足迹和地图版本。
- 选中地点已删除时仍保留活动。界面显示地点已移除，可手动重新关联或解除。删除整个项目会级联清理所属活动。活动独立于地图 JSON、导出图片与撤销记录，地图 JSON 无法备份日程。
- `/api/projects/:id/visits` 支持 GET 列表与 POST 创建。`/api/projects/:id/visits/:visitId` 支持 POST 更新和 DELETE 删除，两者都需提交活动 revision。同一记录并发冲突返回 409，编辑框保留输入供重载或另存。WebSocket 只发刷新信号。
- 实现入口为 `server/database.mjs`、`server/main.mjs`、`src/components/VisitPlanner.tsx` 与 `visit-planner.css`。编辑器通过 Workspace、App、LeftSidebar 传递权限、项目日期和地图选择。小屏两侧面板互斥，定位后可从顶栏恢复日程。沿用原有紧凑界面和主题变量。

## 工作台结构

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

- 在腾讯云隔离目录内从 `route-map-studio/` 运行 `npm run build` 和 `npm test`，17 项测试全部通过，包括 `server/visits.test.mjs` 的迁移、权限、跨项目隔离、冲突、并发及空间配额。
- Linux Node 24 下额外提供 `playwright-core` 与 `@sparticuz/chromium` 后执行 `node qa/workspace.mjs`，四组通过。详见 [运行说明](../route-map-studio/qa/README.md)。测试只使用临时账号、动态端口和独立数据库。
- 已用 v2.6 测试数据验证升级。Edge 和真实底图验证私人愿望预填、同地多次、定位、草稿冲突、降级与撤权、地点移除后的保留与解绑、390 px 窄屏。既有协作和导出回归也通过。未用生产账号写入数据，未做真机、Electron 或外接 PostgreSQL 验收。
- 线上已核对进程版本、静态资源、登录页、封面、瓦片元数据和未登录日程读写均被拒绝。切换前停服备份至 `/var/backups/routemap/v270-cloud1-20261219/db` 并逐文件校验。需要回切时优先切回 `v260-cloud1-20261219`，旧应用不会展示日程，不要覆盖发布之后的用户数据。

## 下一轮建议

1. 先明确照片和附件的可见范围、原图与缩略图的空间计费、删除及备份策略。优先支持项目内活动附件，私人照片需要独立授权。当前仅有文字笔记。
2. 为愿望地点增加坐标选择和实际地图落点。当前只预填名称，地点仍需手动选择。
3. 评估日程独立导出、跨日与时区需求。项目活动内容仅在用户明确选择后才应加入导出文件。
4. 继续遵循 AGENTS.md，以 DSH 工作树隔离开发，主控复核后按功能推送和部署。测试不得使用生产数据目录。
