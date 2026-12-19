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

覆盖检查：慢项目列表请求不覆盖已选栏目；父邀请接受前不可访问、撤父后子级独立授权保留；移除引用后来源项目仍在；日程添加与同一地点两次活动、viewer 只读、完成活动/项目不进足迹。
