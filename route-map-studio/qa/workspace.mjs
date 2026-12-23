import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function waitUntil(check, label, timeout = 20000, interval = 120) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(`等待 ${label} 超时${lastError ? `：${lastError.message}` : ''}`);
}

function uniqueTitle(prefix) {
  return `${prefix} ${randomUUID().slice(0, 6)}`;
}

async function startMockTiles() {
  let origin = '';
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/planet') {
      const body = JSON.stringify({
        tilejson: '3.0.0',
        name: 'qa-local-mock',
        tiles: [`${origin}/tiles/{z}/{x}/{y}.pbf`],
        minzoom: 0,
        maxzoom: 14,
        vector_layers: ['transportation', 'water', 'waterway', 'boundary', 'place', 'poi'].map(id => ({ id, fields: {} })),
      });
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(body);
      return;
    }
    if (url.pathname.endsWith('.pbf')) {
      res.writeHead(200, { 'Content-Type': 'application/x-protobuf' });
      res.end();
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    async close() {
      server.close();
      server.closeAllConnections?.();
    },
  };
}

async function startServer(openfreemapOrigin, dataDir) {
  const child = fork(new URL('../server/main.mjs', import.meta.url), [], {
    env: {
      ...process.env,
      DATABASE_URL: '',
      PORT: '0',
      ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dataDir,
      ROUTEMAP_TILE_CACHE: join(dataDir, 'tile-cache'),
      ROUTEMAP_SKIP_COVER_WARM: '1',
      OPENFREEMAP_ORIGIN: openfreemapOrigin,
      ADMIN_USERNAMES: '',
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const port = await new Promise((resolve, reject) => {
    child.once('message', message => resolve(message));
    child.once('exit', (code, signal) => {
      reject(new Error(`服务在启动前退出 (${code ?? signal})`));
    });
  });
  const portNumber = Number(port);
  assert.ok(Number.isInteger(portNumber) && portNumber > 0, '服务未返回有效端口');
  return { child, origin: `http://127.0.0.1:${portNumber}` };
}

async function stopServer(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const exited = once(child, 'exit');
  const timer = setTimeout(() => {
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
  }, 8000);
  timer.unref?.();
  child.kill('SIGTERM');
  await exited;
  clearTimeout(timer);
}

async function request(origin, token, path, options = {}) {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(origin + '/api' + path, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let payload = {};
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text };
    }
  }
  if (options.expected !== undefined) {
    const allowed = Array.isArray(options.expected) ? options.expected : [options.expected];
    assert.ok(
      allowed.includes(response.status),
      `${method} ${path} 返回 ${response.status}，期望 ${allowed.join('/')}：${payload?.error ?? ''}`,
    );
  }
  return { status: response.status, body: payload };
}

async function registerAccount(origin, prefix) {
  const username = `${prefix}_${randomUUID().slice(0, 8)}`.toLowerCase().slice(0, 32);
  const password = randomUUID();
  const { body } = await request(origin, '', '/register', {
    method: 'POST',
    body: { username, password },
    expected: 200,
  });
  assert.equal(typeof body.token, 'string');
  assert.ok(body.token.length > 0);
  return { username, password, token: body.token };
}

const makeNode = (id, name, lng = 135, lat = 35) => ({
  id,
  lng,
  lat,
  name,
  tier: 'major',
  labelOffset: [1, 2],
  labelAnchor: 'start',
});

const makeEdge = (id, fromId, toId, lngA = 135, lngB = 136) => ({
  id,
  fromId,
  toId,
  mode: 'walking',
  viaPoints: [],
  rawCoords: [[lngA, 35], [lngB, 35]],
});

function projectData(title, prefix = 'p') {
  return {
    version: 2,
    title,
    nodes: [
      makeNode(`${prefix}-a`, `${title} 起点`, 135),
      makeNode(`${prefix}-b`, `${title} 终点`, 136),
    ],
    routes: [makeEdge(`${prefix}-r`, `${prefix}-a`, `${prefix}-b`, 135, 136)],
    viewport: { center: [135.5, 35], zoom: 8 },
    style: {
      themeId: 'gold',
      fontFamily: 'serif',
      hud: { subtitle: title },
      basemapProvider: 'openfreemap',
      mapboxToken: '',
    },
  };
}

async function createProject(origin, account, title, options = {}) {
  const data = options.data ?? projectData(title, options.prefix ?? 'p');
  const body = options.parentId ? { ...data, parentId: options.parentId } : data;
  const { body: created } = await request(origin, account.token, '/projects', {
    method: 'POST',
    body,
    expected: 200,
  });
  assert.equal(typeof created.id, 'string');
  return created.id;
}

async function openPage(browser, origin, account, options = {}) {
  const context = await browser.newContext({
    viewport: options.phone ? { width: 390, height: 710 } : { width: 1440, height: 900 },
    hasTouch: !!options.phone, isMobile: !!options.phone,
    locale: 'zh-CN',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('dialog', dialog => { void dialog.accept().catch(() => {}); });
  await page.addInitScript(token => {
    sessionStorage.setItem('routemap.session', token);
  }, account.token);
  const externalOrigins = [];
  const intercept = options.intercept;
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (url.origin !== origin) {
      externalOrigins.push(url.origin);
      return route.abort();
    }
    if (intercept && await intercept(route, req, url)) return;
    return route.continue();
  });
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  return { context, page, externalOrigins };
}

async function waitForDashboard(page) {
  await page.getByRole('navigation', { name: '个人工作台' }).waitFor({ state: 'visible' });
}

async function waitAccountLoaded(page, account) {
  await page.getByText(account.username, { exact: true }).first().waitFor({ state: 'visible' });
}

async function waitHeading(page, text) {
  return waitUntil(async () => {
    const headings = page.locator('h1');
    const count = await headings.count();
    for (let i = 0; i < count; i++) {
      const heading = headings.nth(i);
      if (!await heading.isVisible()) continue;
      const content = (await heading.textContent()) ?? '';
      if (content.includes(text)) return heading;
    }
    return null;
  }, `标题「${text}」`);
}

const PRIMARY_NAV_TARGETS = {
  我的项目: '我的项目',
  旅行项目: '我的项目',
  与我共享: '与我共享',
  我的世界: '我的世界',
  旅伴: '旅伴',
  旅伴协作: '旅伴',
};

async function selectNav(page, pageLabel, itemLabel) {
  const nav = page.getByRole('navigation', { name: '个人工作台' });
  const mappedLabel = PRIMARY_NAV_TARGETS[pageLabel] ?? pageLabel;
  const itemIsPrimary = itemLabel !== undefined && itemLabel === PRIMARY_NAV_TARGETS[itemLabel];
  const targetLabel = itemIsPrimary ? itemLabel : mappedLabel;
  const primary = nav.getByRole('button', { name: targetLabel, exact: true });
  await primary.waitFor({ state: 'visible' });
  await primary.click();
  if (itemLabel === undefined || itemIsPrimary || itemLabel === targetLabel) return;
  const local = await waitUntil(async () => {
    const buttons = page.getByRole('button');
    const count = await buttons.count();
    for (let i = 0; i < count; i++) {
      const candidate = buttons.nth(i);
      if (!await candidate.isVisible() || !await candidate.isEnabled()) continue;
      const matches = await candidate.evaluate((element, label) => {
        if (element.closest('nav')) return false;
        const aria = element.getAttribute('aria-label');
        const text = (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
        return aria === label || text === label;
      }, itemLabel);
      if (matches) return candidate;
    }
    return null;
  }, `内容区标签「${itemLabel}」`);
  await local.click();
}

async function assertNoVisible(locator, label) {
  const count = await locator.count();
  for (let i = 0; i < count; i++) {
    if (await locator.nth(i).isVisible()) {
      assert.fail(`「${label}」不应在旅行统计中可见`);
    }
  }
}

async function assertPrimaryNavChoices(page) {
  const nav = page.getByRole('navigation', { name: '个人工作台' });
  assert.equal(await nav.getByRole('button').count(), 4, '主导航应恰好有 4 个选项');
  for (const label of ['我的项目', '与我共享', '我的世界', '旅伴']) {
    assert.equal(
      await nav.getByRole('button', { name: label, exact: true }).count(),
      1,
      `主导航选项「${label}」应恰好出现一次`,
    );
  }
}

async function visibleButton(page, name, scope = page) {
  return waitUntil(async () => {
    const buttons = scope.getByRole('button', { name, exact: true });
    const count = await buttons.count();
    for (let i = 0; i < count; i++) {
      const button = buttons.nth(i);
      if (await button.isVisible()) return button;
    }
    return null;
  }, `按钮「${name}」`);
}

async function clickButton(page, name, scope = page) {
  const button = await waitUntil(async () => {
    const buttons = scope.getByRole('button', { name, exact: true });
    const count = await buttons.count();
    for (let i = 0; i < count; i++) {
      const candidate = buttons.nth(i);
      if (await candidate.isVisible() && await candidate.isEnabled()) return candidate;
    }
    return null;
  }, `可点击按钮「${name}」`);
  await button.click();
}

function fieldByLabel(page, label) {
  return page.getByLabel(label, { exact: true });
}

async function visibleField(page, label) {
  return waitUntil(async () => {
    const fields = fieldByLabel(page, label);
    const count = await fields.count();
    for (let i = 0; i < count; i++) {
      const field = fields.nth(i);
      if (await field.isVisible()) return field;
    }
    return null;
  }, `字段「${label}」`);
}

async function fillField(page, label, value) {
  const field = await visibleField(page, label);
  await field.fill(value);
}

async function selectMatching(field, value, text) {
  const options = await field.locator('option').evaluateAll(nodes => nodes.map(node => ({
    value: node.value,
    text: (node.textContent ?? '').trim(),
    disabled: node.disabled,
  })));
  const match = options.find(option => option.value === value)
    ?? options.find(option => !option.disabled && option.text.includes(text));
  assert.ok(
    match,
    `未找到选项 ${value} / ${text}，现有：${options.map(o => `${o.value}:${o.text}`).join(' | ')}`,
  );
  await field.selectOption(match.value);
}

async function openProjectEditor(page, title) {
  await clickButton(page, `打开编辑器 · ${title}`);
  await waitUntil(async () => {
    const tabs = page.getByRole('button', { name: /目的地/ });
    const count = await tabs.count();
    for (let i = 0; i < count; i++) {
      if (await tabs.nth(i).isVisible()) return true;
    }
    return false;
  }, '项目编辑器左侧栏');
}

async function openAddActivityForm(page) {
  const fields = fieldByLabel(page, '活动名称');
  const count = await fields.count();
  let visible = false;
  for (let i = 0; i < count; i++) {
    if (await fields.nth(i).isVisible()) visible = true;
  }
  if (!visible) await clickButton(page, '添加活动');
  await visibleField(page, '活动名称');
}

async function saveActivityForm(page) {
  const forms = page.locator('form').filter({
    has: page.getByLabel('活动名称', { exact: true }),
  });
  const count = await forms.count();
  for (let i = 0; i < count; i++) {
    const form = forms.nth(i);
    if (!await form.isVisible()) continue;
    const save = form.getByRole('button', { name: '保存', exact: true });
    const saveCount = await save.count();
    for (let j = 0; j < saveCount; j++) {
      const button = save.nth(j);
      if (await button.isVisible() && await button.isEnabled()) {
        await button.click();
        return;
      }
    }
  }
  await clickButton(page, '保存');
}

async function addVisitViaUi(page, visit) {
  await openAddActivityForm(page);
  await fillField(page, '活动名称', visit.title);
  const nodeSelect = await visibleField(page, '关联地点');
  await selectMatching(nodeSelect, visit.nodeId, visit.nodeName);
  await fillField(page, '日期', visit.date ?? '');
  await fillField(page, '开始时间', visit.startTime ?? '');
  await fillField(page, '结束时间', visit.endTime ?? '');
  await fillField(page, '笔记', visit.note ?? '');
  await saveActivityForm(page);
}

function assertVisitShape(visit) {
  assert.match(
    visit.id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    'Visit.id 应为服务端分配的 UUID',
  );
  assert.equal(typeof visit.revision, 'number');
  assert.ok(visit.revision >= 1);
  assert.ok(visit.nodeId === null || typeof visit.nodeId === 'string');
  assert.equal(typeof visit.title, 'string');
  assert.ok(visit.date === null || /^\d{4}-\d{2}-\d{2}$/.test(visit.date));
  assert.ok(visit.startTime === null || /^\d{2}:\d{2}$/.test(visit.startTime));
  assert.ok(visit.endTime === null || /^\d{2}:\d{2}$/.test(visit.endTime));
  assert.equal(typeof visit.note, 'string');
  assert.equal(typeof visit.done, 'boolean');
}

async function assertNoEnabledControl(page, name) {
  const buttons = page.getByRole('button', { name, exact: true });
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i);
    if (await button.isVisible() && await button.isEnabled()) {
      throw new Error(`只读用户不应看到可用按钮「${name}」`);
    }
  }
}

async function assertNotEditableField(page, label) {
  const fields = page.getByLabel(label, { exact: true });
  const count = await fields.count();
  for (let i = 0; i < count; i++) {
    const field = fields.nth(i);
    if (!await field.isVisible()) continue;
    let editable = false;
    try {
      editable = await field.isEditable();
    } catch {
      editable = await field.isEnabled();
    }
    if (editable) throw new Error(`只读用户不应能编辑字段「${label}」`);
  }
}

async function testSlowLoginNavigation({ browser, origin }) {
  const account = await registerAccount(origin, 'slow');
  const title = uniqueTitle('慢加载项目');
  await createProject(origin, account, title, { prefix: 'slow' });
  const gate = deferred();
  let seen = false;
  const { context, page } = await openPage(browser, origin, account, {
    intercept: async (route, req, url) => {
      if (url.pathname === '/api/projects' && req.method() === 'GET') {
        seen = true;
        await gate.promise;
      }
      return false;
    },
  });
  try {
    await waitForDashboard(page);
    await waitUntil(() => seen, '初始项目列表慢请求');
    await selectNav(page, '我的世界', '旅行统计');
    await waitHeading(page, '旅行统计');
    const response = page.waitForResponse(res =>
      new URL(res.url()).pathname === '/api/projects' && res.request().method() === 'GET');
    gate.resolve();
    await response;
    await page.getByText(account.username, { exact: true }).first().waitFor({ state: 'visible' });
    await waitUntil(async () => {
      const saved = await page.evaluate(username =>
        localStorage.getItem(`routemap.dashboard.view.v1:${username}`), account.username);
      return saved === 'stats';
    }, '栏目选择已保存');
    await sleep(350);
    const heading = (await page.locator('h1').first().textContent()) ?? '';
    assert.ok(heading.includes('旅行统计'), `慢响应的项目列表覆盖了栏目：${heading}`);
    await assertPrimaryNavChoices(page);
    await assertNoVisible(page.locator('article'), '项目卡片');
    await assertNoVisible(
      page.getByRole('button', { name: `打开编辑器 · ${title}`, exact: true }),
      '项目卡片入口',
    );
    await assertNoVisible(
      page.locator('input[type="search"], input[aria-label="搜索行程标题"]'),
      '搜索框',
    );
    await assertNoVisible(page.locator('select[aria-label="排序方式"]'), '排序方式');
  } finally {
    gate.resolve();
    await context.close();
  }
}

async function testInvitationsAndAuthorization({ browser, origin }) {
  const owner = await registerAccount(origin, 'inv_owner');
  const guest = await registerAccount(origin, 'inv_guest');
  const parentTitle = uniqueTitle('邀请父项目');
  const childTitle = uniqueTitle('邀请子项目');
  const parentId = await createProject(origin, owner, parentTitle, { prefix: 'ip' });
  const childId = await createProject(origin, owner, childTitle, { prefix: 'ic', parentId });
  const parentPath = `/projects/${parentId}`;
  const childPath = `/projects/${childId}`;
  const ownerPage = await openPage(browser, origin, owner);
  let guestPage;
  try {
    const op = ownerPage.page;
    await waitForDashboard(op);
    await waitAccountLoaded(op, owner);
    await selectNav(op, '旅伴', '项目邀请');
    await waitHeading(op, '项目邀请');
    const projectField = await visibleField(op, '完整项目');
    await projectField.selectOption(parentId);
    await fillField(op, '对方用户名', guest.username);
    const roleField = await visibleField(op, '角色');
    await roleField.selectOption('viewer');
    await clickButton(op, '发送邀请');
    await waitUntil(async () => {
      const { body } = await request(origin, owner.token, '/invitations', { expected: 200 });
      return body.outgoing.some(invite =>
        invite.projectId === parentId && invite.to === guest.username && invite.role === 'viewer');
    }, '项目邀请已创建');

    for (const path of [parentPath, childPath]) {
      const pendingRead = await request(origin, guest.token, path, { expected: [403, 404] });
      assert.ok([403, 404].includes(pendingRead.status));
    }
    const pendingList = await request(origin, guest.token, '/projects', { expected: 200 });
    assert.ok(pendingList.body.projects.every(project => project.id !== parentId && project.id !== childId));

    guestPage = await openPage(browser, origin, guest);
    const gp = guestPage.page;
    await waitForDashboard(gp);
    await waitAccountLoaded(gp, guest);
    await waitHeading(gp, '我的项目');
    assert.equal(
      await gp.getByRole('button', { name: `打开编辑器 · ${parentTitle}`, exact: true }).count(),
      0,
    );
    await selectNav(gp, '旅伴', '项目邀请');
    await waitHeading(gp, '项目邀请');
    await gp.getByText(parentTitle).first().waitFor({ state: 'visible' });
    const acceptRow = gp.locator('li').filter({ hasText: parentTitle }).filter({
      has: gp.getByRole('button', { name: '接受', exact: true }),
    }).first();
    await acceptRow.getByRole('button', { name: '接受', exact: true }).click();
    await waitUntil(async () => {
      const { body: invitations } = await request(origin, guest.token, '/invitations', { expected: 200 });
      if (invitations.incoming.length !== 0) return false;
      const doc = await request(origin, guest.token, parentPath, { expected: [200, 403, 404] });
      return doc.status === 200;
    }, '接受项目邀请');

    const acceptedParent = await request(origin, guest.token, parentPath, { expected: 200 });
    assert.equal(acceptedParent.body.role, 'viewer');
    const acceptedChild = await request(origin, guest.token, childPath, { expected: 200 });
    assert.equal(acceptedChild.body.role, 'viewer');
    assert.equal(acceptedChild.body.inheritedRole, 'viewer');

    await gp.reload({ waitUntil: 'domcontentloaded' });
    await waitForDashboard(gp);
    await waitAccountLoaded(gp, guest);
    await selectNav(gp, '与我共享');
    await waitHeading(gp, '与我共享');
    await visibleButton(gp, `打开编辑器 · ${parentTitle}`);
    const parentCard = gp.locator('article').filter({
      has: gp.getByRole('button', { name: `打开编辑器 · ${parentTitle}`, exact: true }),
    }).first();
    await parentCard.getByRole('button', { name: /子项目\s*1/ }).click();
    await parentCard.getByTitle(childTitle, { exact: true }).waitFor({ state: 'visible' });

    await request(origin, owner.token, `${childPath}/members`, {
      method: 'POST',
      body: { username: guest.username, role: 'editor' },
      expected: 200,
    });
    await request(origin, owner.token, `${parentPath}/members`, {
      method: 'POST',
      body: { username: guest.username, role: null },
      expected: 200,
    });
    const revokedParent = await request(origin, guest.token, parentPath, { expected: [403, 404] });
    assert.ok([403, 404].includes(revokedParent.status));
    const retainedChild = await request(origin, guest.token, childPath, { expected: 200 });
    assert.equal(retainedChild.body.role, 'editor');
    assert.equal(retainedChild.body.inheritedRole, null);
    const remainingList = await request(origin, guest.token, '/projects', { expected: 200 });
    assert.ok(remainingList.body.projects.some(project => project.id === childId));
    assert.ok(remainingList.body.projects.every(project => project.id !== parentId));

    await gp.reload({ waitUntil: 'domcontentloaded' });
    await waitForDashboard(gp);
    await waitAccountLoaded(gp, guest);
    await selectNav(gp, '与我共享');
    await waitHeading(gp, '与我共享');
    await visibleButton(gp, `打开编辑器 · ${childTitle}`);
    assert.equal(
      await gp.getByRole('button', { name: `打开编辑器 · ${parentTitle}`, exact: true }).count(),
      0,
    );
  } finally {
    await ownerPage.context.close();
    if (guestPage) await guestPage.context.close();
  }
}

async function testReferenceRemovalKeepsSource({ browser, origin }) {
  const owner = await registerAccount(origin, 'ref_owner');
  const sourceTitle = uniqueTitle('引用来源');
  const targetTitle = uniqueTitle('引用方');
  const sourceId = await createProject(origin, owner, sourceTitle, { prefix: 'rs' });
  const targetId = await createProject(origin, owner, targetTitle, { prefix: 'rt' });
  const { context, page } = await openPage(browser, origin, owner);
  try {
    await waitForDashboard(page);
    await waitAccountLoaded(page, owner);
    await selectNav(page, '旅伴', '项目引用');
    await waitHeading(page, '项目引用');
    const targetField = await visibleField(page, '引用方（你拥有的完整项目）');
    await targetField.selectOption(targetId);
    const sourceField = await visibleField(page, '来源项目（可见完整项目）');
    await selectMatching(sourceField, sourceId, sourceTitle);
    await clickButton(page, '添加引用');
    await waitUntil(async () => {
      const { body } = await request(origin, owner.token, `/projects/${targetId}`, { expected: 200 });
      return Array.isArray(body.referenceIds) && body.referenceIds.includes(sourceId);
    }, '添加项目引用');
    const sourceBefore = await request(origin, owner.token, `/projects/${sourceId}`, { expected: 200 });

    const removeLabel = `移除 ${targetTitle} 对 ${sourceTitle} 的引用`;
    await clickButton(page, removeLabel);
    const confirmLabel = `确认仅移除 ${targetTitle} 对 ${sourceTitle} 的引用`;
    await clickButton(page, confirmLabel);
    await waitUntil(async () => {
      const { body } = await request(origin, owner.token, `/projects/${targetId}`, { expected: 200 });
      return !(Array.isArray(body.referenceIds) && body.referenceIds.includes(sourceId));
    }, '移除项目引用');

    const sourceAfter = await request(origin, owner.token, `/projects/${sourceId}`, { expected: 200 });
    assert.equal(sourceAfter.body.data.title, sourceTitle);
    assert.equal(sourceAfter.body.revision, sourceBefore.body.revision);
    assert.deepEqual(sourceAfter.body.data, sourceBefore.body.data);
    const targetAfter = await request(origin, owner.token, `/projects/${targetId}`, { expected: 200 });
    assert.ok(!targetAfter.body.referenceIds.includes(sourceId));
    assert.ok((targetAfter.body.links ?? []).every(link => link.id !== sourceId));
    const all = await request(origin, owner.token, '/projects', { expected: 200 });
    assert.ok(all.body.projects.some(project => project.id === sourceId));
    await waitUntil(async () =>
      (await page.getByRole('button', { name: removeLabel, exact: true }).count()) === 0,
    '引用列表更新');
    await selectNav(page, '我的项目');
    await waitHeading(page, '我的项目');
    await visibleButton(page, `打开编辑器 · ${sourceTitle}`);
  } finally {
    await context.close();
  }
}

async function testVisitPlanner({ browser, origin }) {
  const owner = await registerAccount(origin, 'visit_owner');
  const viewer = await registerAccount(origin, 'visit_viewer');
  const outsider = await registerAccount(origin, 'visit_outsider');
  const title = uniqueTitle('日程项目');
  const nodeA = 'visit-node-kyoto';
  const nodeB = 'visit-node-osaka';
  const data = {
    ...projectData(title, 'visit'),
    nodes: [
      makeNode(nodeA, '京都站', 135.75, 35),
      makeNode(nodeB, '大阪城', 135.52, 34.69),
    ],
    routes: [makeEdge('visit-route-1', nodeA, nodeB, 135.75, 135.52)],
  };
  const projectId = await createProject(origin, owner, title, { data });
  const ownerPage = await openPage(browser, origin, owner);
  let viewerPage;
  try {
    const op = ownerPage.page;
    await waitForDashboard(op);
    await waitAccountLoaded(op, owner);
    await openProjectEditor(op, title);
    await clickButton(op, '日程');
    await visibleButton(op, '添加活动');
    const activity1 = '伏见稻荷晨间散步';
    const activity2 = '稻荷山午后远眺';
    await addVisitViaUi(op, {
      title: activity1,
      nodeId: nodeA,
      nodeName: '京都站',
      date: '2026-05-02',
      startTime: '09:00',
      endTime: '10:30',
      note: '清晨人少',
    });
    let visits = await waitUntil(async () => {
      const { body } = await request(origin, owner.token, `/projects/${projectId}/visits`, { expected: 200 });
      return body.visits.length === 1 ? body.visits : null;
    }, '第一条活动保存');
    const first = visits[0];
    assertVisitShape(first);
    assert.equal(first.revision, 1);
    assert.equal(first.title, activity1);
    assert.equal(first.nodeId, nodeA);
    assert.equal(first.date, '2026-05-02');
    assert.equal(first.startTime, '09:00');
    assert.equal(first.endTime, '10:30');
    assert.equal(first.note, '清晨人少');
    assert.equal(first.done, false);
    for (const action of ['定位', '编辑', '删除', '完成']) {
      await visibleButton(op, `${action} ${activity1}`);
    }

    await addVisitViaUi(op, {
      title: activity2,
      nodeId: nodeA,
      nodeName: '京都站',
      date: null,
      startTime: '14:00',
      endTime: null,
      note: '',
    });
    visits = await waitUntil(async () => {
      const { body } = await request(origin, owner.token, `/projects/${projectId}/visits`, { expected: 200 });
      return body.visits.length === 2 ? body.visits : null;
    }, '第二条同地点活动保存');
    visits.forEach(assertVisitShape);
    const second = visits.find(visit => visit.title === activity2);
    assert.ok(second);
    assert.notEqual(second.id, first.id);
    assert.equal(second.nodeId, nodeA);
    assert.equal(second.date, null);
    assert.equal(second.startTime, '14:00');
    assert.equal(second.endTime, null);
    assert.equal(second.note, '');
    assert.equal(second.done, false);
    assert.equal(visits.filter(visit => visit.nodeId === nodeA).length, 2);
    for (const action of ['定位', '编辑', '删除', '完成']) {
      await visibleButton(op, `${action} ${activity2}`);
    }

    await clickButton(op, `完成 ${activity1}`);
    await visibleButton(op, `撤销完成 ${activity1}`);
    const completed = await waitUntil(async () => {
      const { body } = await request(origin, owner.token, `/projects/${projectId}/visits`, { expected: 200 });
      const item = body.visits.find(visit => visit.id === first.id);
      return item?.done === true && item.revision > first.revision ? item : null;
    }, '活动完成状态');
    assert.equal(completed.done, true);
    const currentVisits = (await request(origin, owner.token, `/projects/${projectId}/visits`, { expected: 200 })).body.visits;
    assert.equal(currentVisits.find(visit => visit.id === second.id).done, false);
    const footprintsAfterDone = await request(origin, owner.token, '/footprints', { expected: 200 });
    assert.deepEqual(footprintsAfterDone.body.projects, []);
    await request(origin, owner.token, `/projects/${projectId}/schedule`, {
      method: 'POST',
      body: { phase: 'completed', startDate: '2026-05-01', endDate: '2026-05-03' },
      expected: 200,
    });
    const footprintsAfterPhase = await request(origin, owner.token, '/footprints', { expected: 200 });
    assert.deepEqual(footprintsAfterPhase.body.projects, []);

    await request(origin, owner.token, `/projects/${projectId}/members`, {
      method: 'POST',
      body: { username: viewer.username, role: 'viewer' },
      expected: 200,
    });
    const viewerRead = await request(origin, viewer.token, `/projects/${projectId}/visits`, { expected: 200 });
    assert.equal(viewerRead.body.visits.length, 2);
    const firstCurrent = viewerRead.body.visits.find(visit => visit.id === first.id);
    const viewerCreate = await request(origin, viewer.token, `/projects/${projectId}/visits`, {
      method: 'POST',
      body: {
        nodeId: nodeA,
        title: '越权新增',
        date: null,
        startTime: null,
        endTime: null,
        note: '',
        done: false,
      },
      expected: [403, 404],
    });
    assert.ok([403, 404].includes(viewerCreate.status));
    const viewerUpdate = await request(origin, viewer.token, `/projects/${projectId}/visits/${first.id}`, {
      method: 'POST',
      body: {
        nodeId: nodeA,
        title: '越权修改',
        date: null,
        startTime: null,
        endTime: null,
        note: '',
        done: false,
        revision: firstCurrent.revision,
      },
      expected: [403, 404],
    });
    assert.ok([403, 404].includes(viewerUpdate.status));
    const viewerDelete = await request(origin, viewer.token, `/projects/${projectId}/visits/${first.id}`, {
      method: 'DELETE',
      body: { revision: firstCurrent.revision },
      expected: [403, 404],
    });
    assert.ok([403, 404].includes(viewerDelete.status));
    const afterDenied = await request(origin, owner.token, `/projects/${projectId}/visits`, { expected: 200 });
    assert.equal(afterDenied.body.visits.length, 2);

    const outsiderRead = await request(origin, outsider.token, `/projects/${projectId}/visits`, {
      expected: [403, 404],
    });
    assert.ok([403, 404].includes(outsiderRead.status));
    const outsiderWrite = await request(origin, outsider.token, `/projects/${projectId}/visits`, {
      method: 'POST',
      body: {
        nodeId: null,
        title: '未授权',
        date: null,
        startTime: null,
        endTime: null,
        note: '',
        done: false,
      },
      expected: [403, 404],
    });
    assert.ok([403, 404].includes(outsiderWrite.status));

    viewerPage = await openPage(browser, origin, viewer);
    const vp = viewerPage.page;
    await waitForDashboard(vp);
    await waitAccountLoaded(vp, viewer);
    await selectNav(vp, '与我共享');
    await waitHeading(vp, '与我共享');
    await openProjectEditor(vp, title);
    await clickButton(vp, '日程');
    await vp.getByText(activity1).first().waitFor({ state: 'visible' });
    await vp.getByText(activity2).first().waitFor({ state: 'visible' });
    await assertNoEnabledControl(vp, '添加活动');
    await assertNoEnabledControl(vp, '保存');
    const locate1 = await visibleButton(vp, `定位 ${activity1}`);
    assert.equal(await locate1.isEnabled(), true, '只读用户应能使用定位按钮');
    const locate2 = await visibleButton(vp, `定位 ${activity2}`);
    assert.equal(await locate2.isEnabled(), true, '只读用户应能使用定位按钮');
    const viewerVisitsBefore = (await request(origin, viewer.token, `/projects/${projectId}/visits`, { expected: 200 })).body.visits;
    await locate1.click();
    await sleep(250);
    await vp.getByText(activity1).first().waitFor({ state: 'visible' });
    await vp.getByText(activity2).first().waitFor({ state: 'visible' });
    const viewerVisitsAfter = (await request(origin, viewer.token, `/projects/${projectId}/visits`, { expected: 200 })).body.visits;
    assert.equal(viewerVisitsAfter.length, viewerVisitsBefore.length);
    for (const before of viewerVisitsBefore) {
      const after = viewerVisitsAfter.find(visit => visit.id === before.id);
      assert.ok(after);
      assert.equal(after.revision, before.revision);
      assert.equal(after.done, before.done);
    }
    for (const action of ['编辑', '删除', '完成', '撤销完成']) {
      await assertNoEnabledControl(vp, `${action} ${activity1}`);
      await assertNoEnabledControl(vp, `${action} ${activity2}`);
    }
    for (const label of ['活动名称', '关联地点', '日期', '开始时间', '结束时间', '笔记']) {
      await assertNotEditableField(vp, label);
    }
  } finally {
    await ownerPage.context.close();
    if (viewerPage) await viewerPage.context.close();
  }
}

async function testSplitInspectorTransitCards({ browser, origin }) {
  const owner = await registerAccount(origin, 'split_owner');
  const title = uniqueTitle('分栏公交项目');
  const transitOptions = [
    {
      id: 'transit-option-1',
      summary: '初始线路',
      modes: ['HIGH_SPEED_TRAIN', 'BUS'],
      durationMin: 36,
      transfers: 0,
      distanceKm: 15.2,
      coords: [[135, 35], [136, 35]],
    },
    {
      id: 'transit-option-2',
      summary: '富山駅から庄川温泉郷へ向かう特急・路線バス乗り継ぎ案内（砺波駅経由）',
      modes: ['HIGH_SPEED_TRAIN', 'BUS'],
      durationMin: 58,
      transfers: 1,
      distanceKm: 18.6,
      coords: [[135, 35], [136, 35]],
    },
    {
      id: 'transit-option-3',
      summary: 'ContinuousLongEnglishTransitOptionSummaryWithoutAnySpacesToVerifyResponsiveWrappingAndOverflowContainmentInsideTheInspectorCard',
      modes: ['HIGH_SPEED_TRAIN', 'BUS'],
      durationMin: 72,
      transfers: 2,
      distanceKm: 22.4,
      coords: [[135, 35], [136, 35]],
    },
    {
      id: 'transit-option-4',
      summary: '富山站至庄川温泉乡高速巴士与铁道接驳方案（经砺波站前换乘）',
      modes: ['HIGH_SPEED_TRAIN', 'BUS'],
      durationMin: 89,
      transfers: 1,
      distanceKm: 26.8,
      coords: [[135, 35], [136, 35]],
    },
  ];
  const data = {
    ...projectData(title, 'split'),
    nodes: [
      makeNode('split-a', '富山', 135, 35),
      makeNode('split-b', '庄川', 136, 35),
    ],
    routes: [makeEdge('split-r', 'split-a', 'split-b', 135, 136)],
  };
  const projectId = await createProject(origin, owner, title, { data });
  let intercepted = false;
  const { context, page } = await openPage(browser, origin, owner, {
    intercept: async (route, req, url) => {
      if (req.method() !== 'GET' || url.pathname !== `/api/projects/${projectId}`) return false;
      const response = await route.fetch();
      const payload = await response.json();
      const targetRoute = payload?.data?.routes?.[0];
      assert.ok(targetRoute, '被拦截的项目详情缺少 data.routes[0]');
      targetRoute.mode = 'transit';
      targetRoute.transitSummary = '初始线路';
      targetRoute.transitOptions = transitOptions;
      intercepted = true;
      await route.fulfill({
        status: response.status(),
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
      });
      return true;
    },
  });
  try {
    await waitForDashboard(page);
    await waitAccountLoaded(page, owner);
    await openProjectEditor(page, title);
    const left = page.locator('#studio-itinerary');
    await left.waitFor({ state: 'visible' });
    const routeRowText = left.getByText(/富山\s*→\s*庄川/).first();
    await routeRowText.waitFor({ state: 'visible' });
    await routeRowText.click();
    await waitUntil(() => intercepted, '捕获并改写项目详情响应');

    const cards = page.locator('.ei-transit-card');
    await waitUntil(async () => {
      if (await cards.count() !== 4) return false;
      for (let i = 0; i < 4; i++) {
        if (!await cards.nth(i).isVisible()) return false;
      }
      return true;
    }, '右侧 4 个公交方案卡');
    assert.equal(await page.locator('#studio-itinerary .ei-transit-card').count(), 0,
      '公交方案卡不应出现在左侧导航');
    assert.equal(await cards.count(), 4, '右侧应恰好有 4 个公交方案卡');

    const metrics = await cards.evaluateAll(nodes => nodes.map((node, index) => {
      const rect = node.getBoundingClientRect();
      const descendants = Array.from(node.querySelectorAll('*'))
        .map(child => child.getBoundingClientRect())
        .filter(child => child.width > 0 && child.height > 0);
      const bounds = descendants.reduce((acc, child) => ({
        left: Math.min(acc.left, child.left),
        right: Math.max(acc.right, child.right),
        top: Math.min(acc.top, child.top),
        bottom: Math.max(acc.bottom, child.bottom),
      }), {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      });
      const host = node.closest('#studio-inspector, .rms-panel-scroll, aside');
      const hostRect = host ? host.getBoundingClientRect() : null;
      return {
        index,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
        clientHeight: node.clientHeight,
        scrollHeight: node.scrollHeight,
        contentLeft: bounds.left,
        contentRight: bounds.right,
        contentTop: bounds.top,
        contentBottom: bounds.bottom,
        hostLeft: hostRect ? hostRect.left : null,
        hostRight: hostRect ? hostRect.right : null,
        viewportWidth: window.innerWidth,
      };
    }));
    assert.equal(metrics.length, 4, '应测得 4 个公交方案卡尺寸');
    const tolerance = 1;
    for (const card of metrics) {
      const label = `第 ${card.index + 1} 个公交方案卡`;
      assert.ok(card.width > 0 && card.height > 0, `${label}应有自然宽高`);
      assert.ok(card.scrollWidth <= card.clientWidth + tolerance,
        `${label}横向溢出（${card.scrollWidth} > ${card.clientWidth}）`);
      assert.ok(card.scrollHeight <= card.clientHeight + tolerance,
        `${label}纵向溢出或高度被截断（${card.scrollHeight} > ${card.clientHeight}）`);
      assert.ok(card.contentLeft >= card.left - tolerance && card.contentRight <= card.right + tolerance,
        `${label}子内容超出卡片宽度`);
      assert.ok(card.contentTop >= card.top - tolerance && card.contentBottom <= card.bottom + tolerance,
        `${label}子内容超出自然高度`);
      assert.ok(card.left >= -tolerance && card.right <= card.viewportWidth + tolerance,
        `${label}超出视口宽度`);
      if (card.hostLeft !== null && card.hostRight !== null) {
        assert.ok(card.left >= card.hostLeft - tolerance && card.right <= card.hostRight + tolerance,
          `${label}超出右侧属性栏宽度`);
      }
    }
    for (let i = 0; i < metrics.length; i++) {
      for (let j = i + 1; j < metrics.length; j++) {
        const a = metrics[i];
        const b = metrics[j];
        const separated =
          a.right <= b.left + tolerance ||
          b.right <= a.left + tolerance ||
          a.bottom <= b.top + tolerance ||
          b.bottom <= a.top + tolerance;
        assert.ok(separated, `第 ${i + 1} 与第 ${j + 1} 个公交方案卡发生重叠`);
      }
    }

    await cards.nth(1).click();
    const applyButton = await waitUntil(async () => {
      const scoped = cards.nth(1).getByRole('button', { name: '应用方案', exact: true });
      const scopedCount = await scoped.count();
      for (let i = 0; i < scopedCount; i++) {
        if (await scoped.nth(i).isVisible() && await scoped.nth(i).isEnabled()) {
          return scoped.nth(i);
        }
      }
      const globalButtons = page.getByRole('button', { name: '应用方案', exact: true });
      const count = await globalButtons.count();
      const visible = [];
      for (let i = 0; i < count; i++) {
        const button = globalButtons.nth(i);
        if (await button.isVisible() && await button.isEnabled()) visible.push(button);
      }
      return visible.length === 1 ? visible[0] : null;
    }, '第二项公交方案的「应用方案」按钮');
    await applyButton.click();
    await waitUntil(async () => {
      const states = await cards.evaluateAll(nodes =>
        nodes.map(node => node.classList.contains('is-applied')));
      return states[1] === true && states.every((applied, index) => index === 1 || !applied);
    }, '第二项公交方案成为已应用方案');
  } finally {
    await context.close();
  }
}

async function testPhone({ browser, origin }) {
  const user = await registerAccount(origin, 'phone');
  const title = '手机路线';
  const data = projectData(title);
  data.viewport = { center: [110, 20], zoom: 12 };
  const id = await createProject(origin, user, title, { data });
  const { page, context } = await openPage(browser, origin, user, { phone: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const tap = name => page.getByRole('button', { name, exact: true }).first().tap({timeout:5000});
  const dock = page.locator('.phone-dock');
  try {
    page.setDefaultTimeout(6000);
    await clickButton(page, '打开编辑器 · ' + title);
    await dock.waitFor();
    await page.waitForTimeout(900);
    for (const width of [320, 390, 430, 390]) {
      await page.setViewportSize({width, height:710});
      await page.waitForTimeout(160);
      assert.equal(await dock.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
      assert.equal(await page.locator('.rms-rail:visible').count(),0);
    }
    await dock.locator('nav button').first().tap();
    await page.locator('.rms-mobile-itinerary').waitFor();
    await tap('展开面板');
    await page.goBack();
    await tap('设计');
    await page.locator('.rms-mobile-design-tabs').waitFor();
    await page.waitForTimeout(400);
    await tap('导出');
    await page.waitForTimeout(400);
    const [download] = await Promise.all([page.waitForEvent('download', {timeout:13000}),tap('导出 PNG')]); assert.match(download.suggestedFilename(), /px\.png$/);
    await tap('收起面板');
    await tap('添加');
    await tap('地图选点');
    await tap('添加地点');
    await page.locator('[data-sheet=object]').waitFor({timeout:4000});
    await tap('移动');
    await tap('确认移动');
    await tap('收起面板');
    await tap('添加');
    await tap('连接已有地点');
    await tap('取消');
    await page.waitForTimeout(1500);
    const {body} = await request(origin,user.token,'/projects/'+id,{expected:200});
    assert.deepEqual(body.data.viewport, data.viewport);assert.equal(body.data.nodes.length,3);
    assert.deepEqual(errors, []);
    await tap('文件菜单');
    await tap('切换至桌面布局');
    await page.locator('.rms-rail').waitFor();
    await tap('文件菜单');
    await tap('恢复手机布局');
    await dock.waitFor();
    await page.setViewportSize({width:1440,height:900});
    await page.locator('.rms-rail').waitFor();
    assert.equal(await dock.count(), 0);
  } catch (error) {
    console.log(errors, (await page.locator('body').innerText()).slice(-450));
    throw error;
  } finally { await context.close(); }
}

async function launchBrowser() {
  const playwrightEntry = process.env.ROUTEMAP_QA_PLAYWRIGHT;
  const browserExecutable = process.env.ROUTEMAP_QA_BROWSER;
  if (playwrightEntry && !isAbsolute(playwrightEntry)) {
    throw new Error('ROUTEMAP_QA_PLAYWRIGHT 必须是绝对路径');
  }
  if (browserExecutable && !isAbsolute(browserExecutable)) {
    throw new Error('ROUTEMAP_QA_BROWSER 必须是绝对路径');
  }
  const { chromium: playwrightChromium } = playwrightEntry
    ? await import(pathToFileURL(playwrightEntry).href)
    : await import('playwright-core');
  if (browserExecutable) {
    return playwrightChromium.launch({
      executablePath: browserExecutable,
      headless: true,
    });
  }
  const { default: chromium } = await import('@sparticuz/chromium');
  return playwrightChromium.launch({
    executablePath: await chromium.executablePath(),
    args: chromium.args.filter(arg => arg !== '--single-process'),
    headless: true,
  });
}

async function main() {
  let mock;
  let dataDir;
  let server;
  let browser;
  try {
    mock = await startMockTiles();
    dataDir = await mkdtemp(join(tmpdir(), 'routemap-qa-'));
    server = await startServer(mock.origin, dataDir);
    browser = await launchBrowser();
    const context = { browser, origin: server.origin };
    console.log('1/6 慢请求不覆盖栏目…');
    await testSlowLoginNavigation(context);
    console.log('2/6 邀请接受、撤父与子级独立授权…');
    await testInvitationsAndAuthorization(context);
    console.log('3/6 移除引用保留来源项目…');
    await testReferenceRemovalKeepsSource(context);
    console.log('4/6 日程、同地点多次停留、只读与足迹隔离…');
    await testVisitPlanner(context);
    console.log('5/6 分栏属性公交方案卡布局与应用切换…');
    await testSplitInspectorTransitCards(context);
    console.log('6/6 手机触控、成品下载与项目视野隔离…');
    await testPhone(context);
    console.log('浏览器回归全部通过。');
  } finally {
    try { await browser?.close(); } catch { /* ignore */ }
    try { await stopServer(server?.child); } catch { /* ignore */ }
    try { await mock?.close(); } catch { /* ignore */ }
    if (dataDir) {
      try {
        await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch { /* ignore */ }
    }
  }
}

main().catch(error => {
  console.error('浏览器回归失败：', error?.stack || error);
  process.exitCode = 1;
});
