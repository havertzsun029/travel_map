# RouteMap Studio 浏览器回归

脚本在 **Linux + Node 24** 环境测试，依赖外部提供的 `playwright-core` 与 `@sparticuz/chromium`（不随 `npm ci` 安装，需由运行环境的隔离 `node_modules` 提供），不读取生产账号、不访问公网。

在 `route-map-studio/` 下先构建前端，再执行：

```bash
npm run build
node qa/workspace.mjs
```

每次运行会：

- 启动本地动态端口 mock 瓦片服务（`/planet` 与空 `.pbf`）。
- 在独立临时目录下以 `DATABASE_URL=''`、`PORT=0`、`ROUTEMAP_DATA=<临时目录>`、`ROUTEMAP_SKIP_COVER_WARM=1`、`OPENFREEMAP_ORIGIN=<mock>` fork `server/main.mjs`。
- 仅注册随机隔离测试账号，通过 `sessionStorage['routemap.session']` 注入 token，不打印 token。
- 结束或失败后关闭浏览器与服务并清理临时数据。

## 可选 Windows 本地运行

默认行为保持 Linux 方式：从隔离的 `node_modules` 导入 `playwright-core`，并导入 `@sparticuz/chromium` 获取可执行路径。Windows 本地已安装 Edge 与 `playwright-core` 时，可通过两个绝对路径环境变量改用本机浏览器，不会执行任何 shell 命令，也不会导入 `@sparticuz/chromium`：

- `ROUTEMAP_QA_PLAYWRIGHT`：本机已安装 `playwright-core` 的 `index.mjs` 绝对路径（脚本会通过 `pathToFileURL` 动态导入），例如 `C:\qa-node_modules\node_modules\playwright-core\index.mjs`。
- `ROUTEMAP_QA_BROWSER`：本机 `msedge.exe` 的绝对路径，例如 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`。设置后直接由 Playwright 启动该浏览器并跳过 `@sparticuz/chromium`。

PowerShell 示例（在 `route-map-studio/` 下，先完成构建）：

```powershell
$env:ROUTEMAP_QA_PLAYWRIGHT = 'C:\qa-node_modules\node_modules\playwright-core\index.mjs'
$env:ROUTEMAP_QA_BROWSER = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
node qa/workspace.mjs
```

两个环境变量都未设置时与原有 Linux 运行方式完全一致。若设置路径不是绝对路径，脚本会直接报错。

覆盖检查：主导航为「我的项目」「与我共享」「我的世界」「旅伴」四个平铺选项；慢项目列表请求不覆盖已选栏目，且「旅行统计」中不显示项目卡片、搜索和排序；父邀请接受前不可访问、撤父后子级独立授权保留；移除引用后来源项目仍在；日程添加与同一地点两次活动、viewer 只读、完成活动/项目不进足迹。
