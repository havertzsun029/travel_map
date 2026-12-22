import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { PGlite } from '@electric-sql/pglite';

const point = (id, lng, extra = {}) => ({
  id, lng, lat: 35, name: id, tier: 'major', labelOffset: [1, 2], labelAnchor: 'start', ...extra,
});
const edge = (id, fromId, toId, extra = {}) => ({
  id, fromId, toId, mode: 'walking', viaPoints: [], rawCoords: [[135, 35], [136, 35]], ...extra,
});
const projectData = (title, prefix = 'n') => ({
  version: 2,
  title,
  nodes: [point(prefix + 'a', 135), point(prefix + 'b', 136)],
  routes: [edge(prefix + 'r', prefix + 'a', prefix + 'b')],
  viewport: { center: [135.5, 35], zoom: 8 },
  style: {
    themeId: 'gold', fontFamily: 'serif', hud: { subtitle: title },
    basemapProvider: 'openfreemap', mapboxToken: '',
  },
});
const visitBody = (overrides = {}) => ({
  nodeId: null,
  title: '活动',
  date: null,
  startTime: null,
  endTime: null,
  note: '',
  done: false,
  ...overrides,
});
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-visits-'));
  let child;
  let origin;
  async function start() {
    child = fork(new URL('./main.mjs', import.meta.url), [], {
      env: {
        ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, PORT: '0',
        ROUTEMAP_TILE_CACHE: join(dir, 'tile-cache'), ADMIN_USERNAMES: '',
        OPENFREEMAP_ORIGIN: 'http://127.0.0.1:1', ROUTEMAP_SKIP_COVER_WARM: '1',
      },
    });
    const exit = once(child, 'exit');
    const [port] = await Promise.race([
      once(child, 'message'),
      exit.then(() => { throw new Error('Server stopped before startup'); }),
    ]);
    origin = 'http://127.0.0.1:' + port;
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    await exit;
    child = undefined;
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  await start();

  async function request(user, path, body, expected = 200, method = body === undefined ? 'GET' : 'POST') {
    const token = typeof user === 'string' ? user : user?.token ?? '';
    const response = await fetch(origin + '/api' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    const statuses = Array.isArray(expected) ? expected : [expected];
    assert.ok(statuses.includes(response.status),
      `${method} ${path} returned ${response.status}, expected ${statuses}: ${result.error ?? ''}`);
    return result;
  }
  const register = username => request('', '/register', { username, password: randomUUID() });
  return {
    dir, start, stop, request, register,
    origin: () => origin,
    ws: () => origin.replace('http:', 'ws:') + '/live',
  };
}

function nextRefresh(socket, timeout = 6000) {
  return once(socket, 'message', { signal: AbortSignal.timeout(timeout) }).then(([data]) => {
    assert.equal(data.toString(), 'refresh');
  });
}

async function connectSocket(t, url, token) {
  const socket = new WebSocket(url);
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const connected = nextRefresh(socket);
  socket.send(token);
  await connected;
  return socket;
}

test('visits: CRUD, validation, repeat stops, permissions, inheritance, node deletion and WS', { timeout: 180000 }, async t => {
  const f = await fixture(t);
  const alice = await f.register('visit_alice');
  const bob = await f.register('visit_bob');
  const carol = await f.register('visit_carol');
  const dave = await f.register('visit_dave');

  const parentId = (await f.request(alice, '/projects', projectData('Visit Parent', 'p'))).id;
  const childId = (await f.request(alice, '/projects', {
    ...projectData('Visit Child', 'c'), parentId,
  })).id;
  const parentPath = '/projects/' + parentId;
  const childPath = '/projects/' + childId;
  assert.deepEqual(await f.request(alice, parentPath + '/visits'), { visits: [] });

  // Project dates are hints only and visits never alter map revision or project dates.
  await f.request(alice, parentPath + '/schedule', {
    phase: 'traveling', startDate: '2026-05-01', endDate: '2026-05-05',
  });
  const beforeDoc = await f.request(alice, parentPath);
  assert.equal(beforeDoc.revision, 1);

  const suppliedId = randomUUID();
  const created = await f.request(alice, parentPath + '/visits', visitBody({
    nodeId: 'pa', title: '  City Walk  ', date: '2026-05-01',
    startTime: '09:00', endTime: '11:00', note: '旧城散步', done: false,
    id: suppliedId, revision: 99,
  }));
  const first = created.visit;
  assert.deepEqual(Object.keys(first).sort(),
    ['date', 'done', 'endTime', 'id', 'nodeId', 'note', 'revision', 'startTime', 'title']);
  assert.match(first.id, uuidPattern);
  assert.notEqual(first.id, suppliedId);
  assert.equal(first.revision, 1);
  assert.equal(first.title, 'City Walk');
  assert.equal(first.nodeId, 'pa');
  assert.equal(first.date, '2026-05-01');
  assert.equal(first.startTime, '09:00');
  assert.equal(first.endTime, '11:00');
  assert.equal(first.note, '旧城散步');
  assert.equal(first.done, false);

  // Repeated stops at the same place/day are independent records; undated entries are allowed.
  const second = (await f.request(alice, parentPath + '/visits', visitBody({
    nodeId: 'pa', title: '午后咖啡', date: '2026-05-01',
    startTime: '14:00', endTime: null, note: '同一地点再次停留', done: false,
  }))).visit;
  const third = (await f.request(alice, parentPath + '/visits', visitBody({
    nodeId: null, title: '未定日期活动', date: null, note: '', done: false,
  }))).visit;
  assert.equal(new Set([first.id, second.id, third.id]).size, 3);
  let listed = await f.request(alice, parentPath + '/visits');
  assert.equal(listed.visits.length, 3);
  assert.ok(listed.visits.every(row => row.id !== first.id || row.title === 'City Walk'));
  const afterDoc = await f.request(alice, parentPath);
  assert.equal(afterDoc.revision, beforeDoc.revision);
  assert.deepEqual(afterDoc.data, beforeDoc.data);
  const summary = (await f.request(alice, '/projects')).projects.find(row => row.id === parentId);
  assert.deepEqual([summary.phase, summary.startDate, summary.endDate],
    ['traveling', '2026-05-01', '2026-05-05']);

  // Validation: title, note, calendar date, clock time, end/start relation and node IDs.
  const invalid = [
    visitBody({ title: '   ' }),
    visitBody({ title: 'x'.repeat(101) }),
    visitBody({ title: 'ok', note: 'n'.repeat(2001) }),
    visitBody({ title: 'ok', date: '2026-02-30' }),
    visitBody({ title: 'ok', date: '2023-02-29' }),
    visitBody({ title: 'ok', date: '2026-5-1' }),
    visitBody({ title: 'ok', date: '0000-01-01' }),
    visitBody({ title: 'ok', startTime: '24:00' }),
    visitBody({ title: 'ok', startTime: '9:00' }),
    visitBody({ title: 'ok', startTime: '09:60' }),
    visitBody({ title: 'ok', endTime: '10:00' }),
    visitBody({ title: 'ok', startTime: '10:00', endTime: '10:00' }),
    visitBody({ title: 'ok', startTime: '11:00', endTime: '10:00' }),
    visitBody({ title: 'ok', nodeId: 'missing' }),
    visitBody({ title: 'ok', nodeId: 'ca' }),
    { title: '缺少其他字段' },
    visitBody({ title: 'ok', done: 'yes' }),
  ];
  for (const body of invalid) {
    await f.request(alice, parentPath + '/visits', body, 400);
  }
  assert.equal((await f.request(alice, parentPath + '/visits')).visits.length, 3);
  // Real leap day is accepted.
  const leap = (await f.request(alice, parentPath + '/visits', visitBody({
    title: '闰日活动', date: '2024-02-29', startTime: '00:00', endTime: '00:01',
  }))).visit;
  assert.equal(leap.date, '2024-02-29');

  // Update: server trims title, bumps only the visit revision, and enforces optimistic revision.
  const updated = (await f.request(alice, parentPath + '/visits/' + first.id, {
    ...visitBody({
      nodeId: 'pa', title: '  Updated Walk  ', date: '2026-05-02',
      startTime: '10:00', endTime: '12:30', note: '更新笔记', done: true,
    }),
    revision: first.revision, extra: 'ignored',
  })).visit;
  assert.equal(updated.id, first.id);
  assert.equal(updated.revision, 2);
  assert.equal(updated.title, 'Updated Walk');
  assert.equal(updated.done, true);
  assert.equal(updated.endTime, '12:30');
  await f.request(alice, parentPath + '/visits/' + first.id, {
    ...visitBody({
      nodeId: 'pa', title: 'stale', date: null, done: false,
    }),
    revision: 1,
  }, 409);
  await f.request(alice, parentPath + '/visits/' + first.id, {
    ...visitBody({
      nodeId: 'ca', title: 'cross-project node', date: null, done: false,
    }),
    revision: 2,
  }, 400);

  // Delete requires the current revision and does not touch other visits.
  await f.request(alice, parentPath + '/visits/' + third.id, { revision: 2 }, 409, 'DELETE');
  assert.deepEqual(await f.request(alice, parentPath + '/visits/' + third.id, {
    revision: third.revision,
  }, 200, 'DELETE'), { ok: true });
  await f.request(alice, parentPath + '/visits/' + third.id, {
    revision: third.revision,
  }, 404, 'DELETE');
  await f.request(alice, parentPath + '/visits/' + third.id, {
    ...visitBody({ title: 'gone' }), revision: third.revision + 1,
  }, 404);
  listed = await f.request(alice, parentPath + '/visits');
  assert.equal(listed.visits.length, 3);
  assert.ok(listed.visits.every(row => row.id !== third.id));

  // Direct and inherited permissions: editor writes, viewer reads only, unrelated gets 404.
  await f.request(alice, parentPath + '/members', { username: bob.username, role: 'editor' });
  await f.request(alice, parentPath + '/members', { username: carol.username, role: 'viewer' });
  const aliceStorageBeforeBob = (await f.request(alice, '/me')).storage;
  const bobStorageBefore = (await f.request(bob, '/me')).storage;
  assert.equal(bobStorageBefore.project_bytes, 0);

  const childVisit = (await f.request(bob, childPath + '/visits', visitBody({
    nodeId: 'ca', title: '子项目停留', date: '2026-06-01', startTime: '08:00',
    endTime: '09:00', note: '继承编辑权限', done: false,
  }))).visit;
  assert.equal(childVisit.revision, 1);
  assert.ok((await f.request(alice, '/me')).storage.project_bytes > aliceStorageBeforeBob.project_bytes);
  assert.equal((await f.request(bob, '/me')).storage.project_bytes, 0);
  assert.equal((await f.request(carol, childPath + '/visits')).visits.length, 1);

  await f.request(carol, parentPath + '/visits', visitBody({ title: '禁止写入' }), 403);
  await f.request(carol, parentPath + '/visits/' + first.id, {
    ...visitBody({ title: '禁止修改' }), revision: updated.revision,
  }, 403);
  await f.request(carol, parentPath + '/visits/' + first.id, {
    revision: updated.revision,
  }, 403, 'DELETE');
  await f.request(carol, childPath + '/visits', visitBody({ title: '禁止继承写入' }), 403);

  await f.request(dave, parentPath + '/visits', undefined, 404);
  await f.request(dave, parentPath + '/visits', visitBody({ title: '越权' }), 404);
  await f.request(dave, parentPath + '/visits/' + first.id, {
    ...visitBody({ title: '越权' }), revision: updated.revision,
  }, 404);
  await f.request(dave, parentPath + '/visits/' + first.id, {
    revision: updated.revision,
  }, 404, 'DELETE');

  // Cross-project visit IDs cannot be read, modified or deleted through another project path.
  await f.request(alice, parentPath + '/visits/' + childVisit.id, {
    ...visitBody({ title: 'cross project' }), revision: childVisit.revision,
  }, 404);
  await f.request(alice, parentPath + '/visits/' + childVisit.id, {
    revision: childVisit.revision,
  }, 404, 'DELETE');
  await f.request(alice, childPath + '/visits/' + first.id, {
    ...visitBody({ title: 'cross project reverse' }), revision: updated.revision,
  }, 404);

  // WebSocket emits only the existing refresh signal for visit mutations.
  const bobSocket = await connectSocket(t, f.ws(), bob.token);
  const carolSocket = await connectSocket(t, f.ws(), carol.token);
  const wsCreatedRefresh = [nextRefresh(bobSocket), nextRefresh(carolSocket)];
  const wsCreated = (await f.request(alice, parentPath + '/visits', visitBody({
    nodeId: 'pb', title: '同步测试', date: '2026-05-03',
  }))).visit;
  await Promise.all(wsCreatedRefresh);
  const wsUpdatedRefresh = [nextRefresh(bobSocket), nextRefresh(carolSocket)];
  await f.request(alice, parentPath + '/visits/' + wsCreated.id, {
    ...visitBody({ nodeId: 'pb', title: '同步更新', date: '2026-05-03' }),
    revision: wsCreated.revision,
  });
  await Promise.all(wsUpdatedRefresh);
  const wsDeletedRefresh = [nextRefresh(bobSocket), nextRefresh(carolSocket)];
  await f.request(alice, parentPath + '/visits/' + wsCreated.id, {
    revision: wsCreated.revision + 1,
  }, 200, 'DELETE');
  await Promise.all(wsDeletedRefresh);
  bobSocket.terminate();
  carolSocket.terminate();

  // Deleting a map node keeps every visit; stale links remain and can be kept, changed or cleared.
  const mapBeforeDelete = await f.request(alice, parentPath);
  await f.request(alice, parentPath + '/save', {
    base: mapBeforeDelete.revision,
    changes: [
      { kind: 'routes', id: 'pr', value: null },
      { kind: 'nodes', id: 'pa', value: null },
    ],
  });
  const mapAfterDelete = await f.request(alice, parentPath);
  assert.equal(mapAfterDelete.revision, mapBeforeDelete.revision + 1);
  assert.ok(!mapAfterDelete.data.nodes.some(node => node.id === 'pa'));
  const visitsAfterNodeDelete = (await f.request(alice, parentPath + '/visits')).visits;
  const preservedFirst = visitsAfterNodeDelete.find(row => row.id === first.id);
  assert.ok(preservedFirst);
  assert.equal(preservedFirst.nodeId, 'pa');
  assert.equal(preservedFirst.revision, updated.revision);

  // Existing stale association may be preserved while editing other fields...
  const keptStale = (await f.request(alice, parentPath + '/visits/' + preservedFirst.id, {
    ...visitBody({
      nodeId: 'pa', title: '保留旧关联', date: '2026-05-02',
      startTime: '10:00', endTime: '12:30', note: '节点已删除', done: true,
    }),
    revision: preservedFirst.revision,
  })).visit;
  assert.equal(keptStale.nodeId, 'pa');
  assert.equal(keptStale.revision, preservedFirst.revision + 1);
  // ...or cleared, while assigning a new invalid node remains rejected.
  const cleared = (await f.request(alice, parentPath + '/visits/' + keptStale.id, {
    ...visitBody({
      nodeId: null, title: '解除旧关联', date: '2026-05-02',
      startTime: '10:00', endTime: '12:30', note: '节点已删除', done: true,
    }),
    revision: keptStale.revision,
  })).visit;
  assert.equal(cleared.nodeId, null);
  await f.request(alice, parentPath + '/visits', visitBody({ nodeId: 'pa', title: '新关联已删除节点' }), 400);

  // Legacy individually shared segments never accept visits.
  const legacyProjectId = (await f.request(alice, '/projects', projectData('Legacy Visit', 'l'))).id;
  const legacyPath = '/projects/' + legacyProjectId;
  const legacyDoc = await f.request(alice, legacyPath);
  const segmentId = (await f.request(alice, legacyPath + '/share', {
    base: legacyDoc.revision, ids: ['lr'], name: 'Legacy segment',
  })).id;
  const segmentPath = '/projects/' + segmentId;
  await f.request(alice, segmentPath + '/visits', undefined, 400);
  await f.request(alice, segmentPath + '/visits', visitBody({ title: '共享路段禁用' }), 400);
  await f.request(alice, segmentPath + '/visits/' + first.id, {
    ...visitBody({ title: '共享路段禁用' }), revision: updated.revision,
  }, 400);

  // Revoking inherited access immediately blocks reads and writes on descendants.
  await f.request(alice, parentPath + '/members', { username: bob.username, role: null });
  await f.request(bob, childPath + '/visits', undefined, 404);
  await f.request(bob, childPath + '/visits', visitBody({ title: '撤权后写入' }), 404);
  await f.request(bob, childPath + '/visits/' + childVisit.id, {
    ...visitBody({ title: '撤权后修改' }), revision: childVisit.revision,
  }, 404);
  await f.request(bob, childPath + '/visits/' + childVisit.id, {
    revision: childVisit.revision,
  }, 404, 'DELETE');

  // Project deletion cascades visit records.
  await f.request(alice, childPath, undefined, 200, 'DELETE');
  await f.request(alice, childPath + '/visits', undefined, 404);

  // Simulate a v2.6 database without the visits table, then restart to verify migration.
  await f.stop();
  const raw = new PGlite(f.dir);
  await raw.exec('DROP TABLE IF EXISTS visits');
  await raw.close();
  await f.start();
  assert.deepEqual(await f.request(alice, parentPath + '/visits'), { visits: [] });
  const migrated = (await f.request(alice, parentPath + '/visits', visitBody({
    title: '迁移后活动', date: '2026-09-01',
  }))).visit;
  assert.equal(migrated.revision, 1);
  assert.equal((await f.request(alice, parentPath + '/visits')).visits.length, 1);
});

test('visits: quota, storage bytes, concurrency, cascades and atomic project cap', { timeout: 180000 }, async t => {
  const f = await fixture(t);
  const admin = await f.register('visit_admin');
  const owner = await f.register('visit_owner');
  const editor = await f.register('visit_editor');
  const ownerId = (await f.request(owner, '/me')).id;
  const quotaPath = `/admin/users/${ownerId}/quota`;

  const projectId = (await f.request(owner, '/projects', projectData('Quota Visits', 'q'))).id;
  const projectPath = '/projects/' + projectId;
  const initialStorage = (await f.request(owner, '/me')).storage;
  const initialSummary = (await f.request(owner, '/projects')).projects.find(row => row.id === projectId);
  assert.ok(initialStorage.project_bytes > 0);
  assert.equal(initialStorage.project_bytes, initialSummary.data_bytes);

  const largeNote = '旅'.repeat(1600);
  const bigVisit = (await f.request(owner, projectPath + '/visits', visitBody({
    nodeId: 'qa', title: '大笔记活动', date: '2026-07-01',
    startTime: '09:00', endTime: '10:00', note: largeNote, done: false,
  }))).visit;
  const smallVisit = (await f.request(owner, projectPath + '/visits', visitBody({
    nodeId: 'qa', title: '小活动', date: '2026-07-01',
    startTime: '11:00', endTime: '12:00', note: '', done: false,
  }))).visit;

  const afterVisitStorage = (await f.request(owner, '/me')).storage;
  const afterVisitSummary = (await f.request(owner, '/projects')).projects.find(row => row.id === projectId);
  assert.ok(afterVisitStorage.project_bytes > initialStorage.project_bytes);
  assert.equal(afterVisitSummary.data_bytes, afterVisitStorage.project_bytes);
  assert.equal(afterVisitSummary.total_bytes, afterVisitSummary.data_bytes + afterVisitSummary.tile_bytes);
  assert.ok(afterVisitSummary.data_bytes > initialSummary.data_bytes);

  // Editor-created visits bill the project owner's storage, never the editor's.
  await f.request(owner, projectPath + '/members', { username: editor.username, role: 'editor' });
  const beforeEditorVisit = (await f.request(owner, '/me')).storage.project_bytes;
  const editorVisit = (await f.request(editor, projectPath + '/visits', visitBody({
    nodeId: 'qb', title: '编辑者创建', date: '2026-07-02',
  }))).visit;
  assert.ok((await f.request(owner, '/me')).storage.project_bytes > beforeEditorVisit);
  assert.equal((await f.request(editor, '/me')).storage.project_bytes, 0);
  await f.request(owner, projectPath + '/visits/' + editorVisit.id, {
    revision: editorVisit.revision,
  }, 200, 'DELETE');
  await f.request(owner, projectPath + '/members', { username: editor.username, role: null });

  // Tight quota: visit creation and growth are rejected atomically with 413.
  const usedNow = (await f.request(owner, '/me')).storage.used_bytes;
  assert.ok(usedNow >= 1024);
  await f.request(admin, quotaPath, { quota_bytes: usedNow + 1 });
  const rejectedCreate = await f.request(owner, projectPath + '/visits', visitBody({
    title: '超额新增', note: '12345',
  }), 413);
  assert.equal(rejectedCreate.code, 'QUOTA_EXCEEDED');
  assert.equal((await f.request(owner, projectPath + '/visits')).visits.length, 2);

  await f.request(admin, quotaPath, { quota_bytes: usedNow + 20 });
  await f.request(owner, projectPath + '/visits/' + smallVisit.id, {
    ...visitBody({
      nodeId: 'qa', title: '小活动', date: '2026-07-01',
      startTime: '11:00', endTime: '12:00', note: 'n'.repeat(500), done: false,
    }),
    revision: smallVisit.revision,
  }, 413);
  const unchanged = (await f.request(owner, projectPath + '/visits')).visits
    .find(row => row.id === smallVisit.id);
  assert.equal(unchanged.revision, smallVisit.revision);
  assert.equal(unchanged.note, '');

  // Existing map full-save quota logic must not treat visit bytes as old map bytes and undercount.
  const docBeforeMap = await f.request(owner, projectPath);
  const grownMap = {
    ...docBeforeMap.data,
    title: 'M'.repeat(240),
    style: {
      ...docBeforeMap.data.style,
      hud: { ...docBeforeMap.data.style.hud, subtitle: 'S'.repeat(240) },
    },
  };
  await f.request(owner, projectPath + '/save', {
    base: docBeforeMap.revision, data: grownMap,
  }, 413);
  const docAfterRejected = await f.request(owner, projectPath);
  assert.equal(docAfterRejected.revision, docBeforeMap.revision);
  assert.equal(docAfterRejected.data.title, docBeforeMap.data.title);

  // Deleting a visit frees quota and allows the map save; visits remain independent of map revision.
  assert.deepEqual(await f.request(owner, projectPath + '/visits/' + bigVisit.id, {
    revision: bigVisit.revision,
  }, 200, 'DELETE'), { ok: true });
  const freedStorage = (await f.request(owner, '/me')).storage;
  assert.ok(freedStorage.project_bytes < usedNow);

  const savedMap = await f.request(owner, projectPath + '/save', {
    base: docBeforeMap.revision, data: grownMap,
  });
  assert.equal(savedMap.revision, docBeforeMap.revision + 1);
  const visitAfterMapSave = (await f.request(owner, projectPath + '/visits')).visits
    .find(row => row.id === smallVisit.id);
  assert.equal(visitAfterMapSave.revision, smallVisit.revision);
  assert.equal(visitAfterMapSave.note, '');

  await f.request(admin, quotaPath, { quota_bytes: 2147483648 });
  const grownVisit = (await f.request(owner, projectPath + '/visits/' + smallVisit.id, {
    ...visitBody({
      nodeId: 'qa', title: '小活动', date: '2026-07-01',
      startTime: '11:00', endTime: '12:00', note: 'n'.repeat(500), done: false,
    }),
    revision: smallVisit.revision,
  })).visit;
  assert.equal(grownVisit.revision, smallVisit.revision + 1);

  // Concurrent updates of the same record: exactly one wins, the other gets 409.
  const raceUpdates = await Promise.all([
    f.request(owner, projectPath + '/visits/' + smallVisit.id, {
      ...visitBody({
        nodeId: 'qa', title: '并发 A', date: '2026-07-01',
        startTime: '11:00', endTime: '12:00', note: 'a', done: false,
      }),
      revision: grownVisit.revision,
    }, [200, 409]),
    f.request(owner, projectPath + '/visits/' + smallVisit.id, {
      ...visitBody({
        nodeId: 'qa', title: '并发 B', date: '2026-07-01',
        startTime: '11:00', endTime: '12:00', note: 'b', done: false,
      }),
      revision: grownVisit.revision,
    }, [200, 409]),
  ]);
  assert.equal(raceUpdates.filter(row => row.visit).length, 1);
  const afterRace = (await f.request(owner, projectPath + '/visits')).visits
    .find(row => row.id === smallVisit.id);
  assert.equal(afterRace.revision, grownVisit.revision + 1);

  // Map save and visit update coordinate through the shared lock/row lock.
  const raceProjectId = (await f.request(owner, '/projects', projectData('Race Visits', 'r'))).id;
  const racePath = '/projects/' + raceProjectId;
  const raceVisit = (await f.request(owner, racePath + '/visits', visitBody({
    nodeId: 'ra', title: '并发活动', date: '2026-08-01',
  }))).visit;
  const raceDoc = await f.request(owner, racePath);
  const raceMap = { ...raceDoc.data, title: 'Race Map Saved' };
  const [visitRace, mapRace] = await Promise.all([
    f.request(owner, racePath + '/visits/' + raceVisit.id, {
      ...visitBody({
        nodeId: 'ra', title: '并发活动已改', date: '2026-08-01',
        note: '同时保存', done: true,
      }),
      revision: raceVisit.revision,
    }),
    f.request(owner, racePath + '/save', { base: raceDoc.revision, data: raceMap }),
  ]);
  assert.equal(visitRace.visit.revision, raceVisit.revision + 1);
  assert.equal(mapRace.revision, raceDoc.revision + 1);
  const raceFinalDoc = await f.request(owner, racePath);
  assert.equal(raceFinalDoc.revision, raceDoc.revision + 1);
  assert.equal(raceFinalDoc.data.title, 'Race Map Saved');
  const raceFinalVisit = (await f.request(owner, racePath + '/visits')).visits[0];
  assert.equal(raceFinalVisit.revision, raceVisit.revision + 1);
  assert.equal(raceFinalVisit.title, '并发活动已改');
  assert.equal(raceFinalVisit.done, true);

  // Concurrent deletes: one succeeds, the other observes a missing record.
  const deleteRaceVisit = (await f.request(owner, racePath + '/visits', visitBody({
    title: '并发删除',
  }))).visit;
  const deletes = await Promise.all([
    f.request(owner, racePath + '/visits/' + deleteRaceVisit.id, {
      revision: deleteRaceVisit.revision,
    }, [200, 404], 'DELETE'),
    f.request(owner, racePath + '/visits/' + deleteRaceVisit.id, {
      revision: deleteRaceVisit.revision,
    }, [200, 404], 'DELETE'),
  ]);
  assert.equal(deletes.filter(row => row.ok).length, 1);

  // Project deletion cascades visits and frees storage.
  await f.request(owner, racePath, undefined, 200, 'DELETE');
  await f.request(owner, racePath + '/visits', undefined, 404);
  await f.request(owner, projectPath, undefined, 200, 'DELETE');
  await f.request(owner, projectPath + '/visits', undefined, 404);
  await f.request(admin, quotaPath, { quota_bytes: 2147483648 });
  assert.equal((await f.request(owner, '/me')).storage.used_bytes, 0);

  // Project visit count cap is enforced atomically under the project row lock.
  const capProjectId = (await f.request(owner, '/projects', projectData('Cap Visits', 'v'))).id;
  const capPath = '/projects/' + capProjectId;
  for (let i = 0; i < 199; i++) {
    await f.request(owner, capPath + '/visits', visitBody({ title: '活动 ' + i }));
  }
  const capConcurrent = await Promise.all([
    f.request(owner, capPath + '/visits', visitBody({ title: '上限并发 A' }), [200, 409]),
    f.request(owner, capPath + '/visits', visitBody({ title: '上限并发 B' }), [200, 409]),
  ]);
  assert.equal(capConcurrent.filter(row => row.visit).length, 1);
  assert.equal((await f.request(owner, capPath + '/visits')).visits.length, 200);
  await f.request(owner, capPath + '/visits', visitBody({ title: '超过上限' }), 409);
});
