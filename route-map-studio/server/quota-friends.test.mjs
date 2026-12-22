import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const defaultQuota = 2147483648;
const password = randomUUID();
const emptyProject = {
  version: 2, title: 'Trip', nodes: [], routes: [], viewport: { center: [135, 35], zoom: 8 },
  style: { themeId: 'gold', fontFamily: 'serif', hud: {}, basemapProvider: 'openfreemap' },
};
const point = (id, lng) => ({ id, lng, lat: 35, name: id, tier: 'major', labelOffset: [1, 2], labelAnchor: 'start' });
const edge = (from, to, coords = []) => ({
  id: `${from}-${to}`, fromId: from, toId: to, mode: 'walking', viaPoints: [], rawCoords: coords,
});

async function fixture(t, { admins = '', tileBytes = 0 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-quota-friends-'));
  let child;
  let origin;
  let mockOrigin;
  const mock = createServer((req, res) => {
    if (req.url === '/planet') {
      return res.end(JSON.stringify({ tiles: [`${mockOrigin}/tile/{z}/{x}/{y}.pbf`] }));
    }
    res.writeHead(tileBytes ? 200 : 204).end(tileBytes ? Buffer.alloc(tileBytes, 1) : undefined);
  });
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    await exit;
  }
  t.after(async () => {
    await stop();
    await new Promise(resolve => mock.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  mockOrigin = `http://127.0.0.1:${mock.address().port}`;
  async function start(names = admins) {
    child = fork(new URL('./main.mjs', import.meta.url), [], {
      env: { ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, PORT: '0',
        ROUTEMAP_TILE_CACHE: join(dir, 'tile-cache'), ADMIN_USERNAMES: names, OPENFREEMAP_ORIGIN: mockOrigin },
    });
    const [port] = await Promise.race([
      once(child, 'message'), once(child, 'exit').then(() => { throw new Error('Server stopped before startup'); }),
    ]);
    origin = `http://127.0.0.1:${port}/api`;
  }
  await start();
  async function request(user, path, body, expected = 200, method = body === undefined ? 'GET' : 'POST') {
    const response = await fetch(origin + path, {
      method, headers: { Authorization: `Bearer ${user?.token ?? ''}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    const statuses = Array.isArray(expected) ? expected : [expected];
    assert.ok(statuses.includes(response.status), `${path} returned ${response.status}, expected ${statuses}: ${result.error ?? ''}`);
    return result;
  }
  const register = username => request(null, '/register', { username, password });
  const me = account => request(account, '/me');
  return { request, register, me, start, stop, create: async (user, data = emptyProject) =>
    '/projects/' + (await request(user, '/projects', data)).id };
}

test('admin bootstrap, persisted roles, permissions and default quota', { timeout: 90000 }, async t => {
  const { request, register, me, start, stop } = await fixture(t);
  const admin = await register('first');
  const user = await register('second');
  assert.equal(admin.role, 'admin');
  assert.equal(user.role, 'user');
  const adminId = (await me(admin)).id;
  const userId = (await me(user)).id;
  assert.equal((await me(user)).storage.quota_bytes, defaultQuota);
  assert.deepEqual(await request(user, '/admin/users', undefined, 403), { error: '需要管理员权限' });
  await request(user, `/admin/users/${userId}/quota`, { quota_bytes: 1024 }, 403);
  await request(user, `/admin/users/${userId}/role`, { role: 'admin' }, 403);
  await request(user, '/admin/settings', { default_quota_bytes: 1024 }, 403);
  assert.equal((await request(admin, `/admin/users/${adminId}/role`, { role: 'user' }, 400)).error,
    '系统至少需要保留一名管理员');

  await stop();
  await start(' SECOND , Named ');
  assert.equal((await me(user)).role, 'admin');
  assert.equal((await register('nAmEd')).role, 'admin');
  await request(admin, `/admin/users/${userId}/role`, { role: 'user' });
  assert.equal((await me(user)).role, 'user');
  assert.equal((await request(null, '/login', { username: ' SECOND ', password })).role, 'admin');
  const list = await request(admin, '/admin/users');
  assert.equal(list.default_quota_bytes, defaultQuota);
  assert.equal(list.total_used_bytes, 0);
  assert.equal(list.users.length, 3);
  assert.ok(list.users.every(row => row.role === 'admin' && Date.parse(row.created_at) > 0));
});

test('quota enforcement for creation, growth, shared-editor saves and deletion', { timeout: 90000 }, async t => {
  const { request, register, me, create } = await fixture(t);
  const admin = await register('admin');
  await request(admin, '/admin/settings', { default_quota_bytes: 4096 });
  await request(admin, '/admin/settings', { default_quota_bytes: 1023 }, 400);
  const user = await register('owner');
  const editor = await register('editor');
  const userId = (await me(user)).id;
  assert.equal((await me(user)).storage.quota_bytes, 4096);
  const quotaPath = `/admin/users/${userId}/quota`;
  await request(admin, quotaPath, { quota_bytes: 2048 });
  const large = { ...emptyProject, style: { ...emptyProject.style, hud: { subtitle: '旅'.repeat(900) } } };
  const rejected = await request(user, '/projects', large, 413);
  assert.equal(rejected.code, 'QUOTA_EXCEEDED');
  assert.equal(rejected.storage.used_bytes, 0);
  const path = await create(user);
  assert.equal((await request(user, path + '/save', { base: 1, data: large }, 413)).code, 'QUOTA_EXCEEDED');
  await request(admin, quotaPath, { quota_bytes: 8192 });
  await request(user, path + '/save', { base: 1, data: large });
  assert.ok((await me(user)).storage.used_bytes > 2048);
  await request(admin, quotaPath, { quota_bytes: 1024 });
  await request(user, path + '/save', { base: 2, data: { ...large, title: 'Trip2' } }, 413);
  await request(user, path + '/save', { base: 2, data: large });
  await request(user, path + '/save', { base: 3, data: emptyProject });
  await request(user, path, undefined, 200, 'DELETE');
  assert.equal((await me(user)).storage.used_bytes, 0);

  await request(admin, quotaPath, { quota_bytes: 4096 });
  const concurrent = await Promise.all(Array.from({ length: 2 }, () => request(user, '/projects', large, [200, 413])));
  assert.equal(concurrent.filter(item => item.code === 'QUOTA_EXCEEDED').length, 1);
  const created = concurrent.find(item => item.id);
  assert.ok(created);
  await request(user, `/projects/${created.id}`, undefined, 200, 'DELETE');

  const graph = { ...large, nodes: [point('a', 135), point('b', 135.1)], routes: [edge('a', 'b')] };
  const trip = await create(user, graph);
  await request(admin, quotaPath, { quota_bytes: 1024 });
  assert.equal((await request(user, trip + '/share', { base: 1, ids: ['a-b'], name: 'Day' }, 413)).code, 'QUOTA_EXCEEDED');
  await request(admin, quotaPath, { quota_bytes: 8192 });
  const segment = '/projects/' + (await request(user, trip + '/share', { base: 1, ids: ['a-b'], name: 'Day' })).id;
  await request(user, segment + '/members', { username: 'editor', role: 'editor' });
  await request(admin, quotaPath, { quota_bytes: 1024 });
  const change = { base: 1, changes: [{ kind: 'routes', id: 'a-b', value: edge('a', 'b', Array(200).fill([135, 35])) }] };
  const failed = await request(editor, segment + '/save', change, 413);
  assert.equal(failed.storage.quota_bytes, 1024);
  assert.equal((await request(editor, segment + '/tiles/cache', {}, 413)).code, 'QUOTA_EXCEEDED');
  await request(admin, quotaPath, { quota_bytes: 8192 });
  await request(editor, segment + '/save', change);
  assert.equal((await me(editor)).storage.used_bytes, 0);
  assert.equal((await me(user)).storage.shared_count, 1);
});

test('friend requests, shared counts, acceptance, rejection and removal', { timeout: 90000 }, async t => {
  const { request, register, create } = await fixture(t);
  const alice = await register('alice');
  const bob = await register('bob');
  const send = (user, username, status = 200) => request(user, '/friends/request', { username }, status);
  const friends = user => request(user, '/friends');
  const respond = (action, status = 200) => request(bob, '/friends/respond', { username: 'alice', action }, status);
  await send(alice, ' ALICE ', 400);
  await send(alice, 'missing', 404);
  assert.deepEqual(await send(alice, ' BOB '), { status: 'pending', username: 'bob' });
  await send(alice, 'bob');
  assert.deepEqual((await friends(alice)).outgoing.map(row => row.username), ['bob']);
  assert.deepEqual((await friends(bob)).incoming.map(row => row.username), ['alice']);
  assert.deepEqual(await respond('reject'), { status: 'rejected' });
  await respond('accept', 404);
  await send(alice, 'bob');
  assert.deepEqual(await respond('accept'), { status: 'accepted' });
  const trip = await create(alice, { ...emptyProject, nodes: [point('a', 135), point('b', 136)], routes: [edge('a', 'b')] });
  const { id } = await request(alice, trip + '/share', { base: 1, ids: ['a-b'], name: 'Together' });
  await request(alice, `/projects/${id}/members`, { username: 'bob', role: 'viewer' });
  for (const [account, name] of [[alice, 'bob'], [bob, 'alice']]) {
    const list = await friends(account);
    assert.deepEqual(list.friends.map(row => [row.username, row.shared_count]), [[name, 1]]);
    assert.ok(Date.parse(list.friends[0].since) > 0);
    assert.deepEqual(list.incoming, []);
    assert.deepEqual(list.outgoing, []);
  }
  await send(bob, 'alice', 409);
  await request(alice, '/friends/remove', { username: 'bob' });
  assert.deepEqual((await friends(bob)).friends, []);
  const crossed = await Promise.all([send(alice, 'bob'), send(bob, 'alice')]);
  assert.deepEqual(crossed.map(row => row.status).sort(), ['accepted', 'pending']);
  await request(bob, '/friends/ALICE', undefined, 200, 'DELETE');
  assert.deepEqual(await friends(alice), { friends: [], incoming: [], outgoing: [] });
  assert.deepEqual(await friends(bob), { friends: [], incoming: [], outgoing: [] });
});

test('rename and thumbnail metadata, tile quota caps and per-owner deduplication', { timeout: 90000 }, async t => {
  const { request, register, me, create } = await fixture(t, { tileBytes: 1024 });
  const user = await register('mapper');
  const { id: userId } = await me(user);
  const nodes = Array.from({ length: 30 }, (_, i) => ({ ...point(`n${i}`, 135 + i / 10000), day: 3 }));
  const routes = nodes.slice(1).map((node, i) => edge(nodes[i].id, node.id,
    Array.from({ length: 18 }, (_, j) => [nodes[i].lng + j / 170000, 35])));
  const graph = { ...emptyProject, nodes, routes, style: { ...emptyProject.style, hud: { daysOverride: 5 } } };
  const setup = await create(user, graph);
  const { storage } = await me(user);
  await request(user, `/admin/users/${userId}/quota`, { quota_bytes: storage.project_bytes + 1024 });
  const cached = await request(user, setup + '/tiles/cache?wait=1', {});
  assert.equal(cached.bytes, 1024);
  assert.equal(cached.quotaExceeded, true);
  await request(user, setup + '/tiles/cache', {}, 413);

  await request(user, `/admin/users/${userId}/quota`, { quota_bytes: defaultQuota });
  assert.equal((await request(user, setup + '/rename', { title: '  島の旅  ' })).title, '島の旅');
  assert.equal((await request(user, setup)).revision, 2);
  await request(user, setup + '/rename', { title: '  ' }, 400);
  const second = await create(user, graph);
  await request(user, setup + '/tiles/cache?wait=1', {});
  await request(user, second + '/tiles/cache?wait=1', {});
  const library = await request(user, '/projects');
  assert.equal(library.role, 'admin');
  const summary = library.projects.find(row => setup.endsWith(row.id));
  assert.equal(summary.title, '島の旅');
  assert.equal(summary.node_count, 30);
  assert.equal(summary.count, 29);
  assert.equal(summary.days, 5);
  assert.equal(summary.theme_id, 'gold');
  assert.ok(summary.data_bytes > 0 && summary.tile_bytes > 0);
  assert.equal(summary.total_bytes, summary.data_bytes + summary.tile_bytes);
  assert.equal(library.storage.tile_bytes, summary.tile_bytes);
  assert.equal(library.storage.project_bytes, library.projects.reduce((total, row) => total + row.data_bytes, 0));
  assert.equal(summary.preview.nodes.length, 24);
  assert.deepEqual(summary.preview.nodes.at(-1), { lng: nodes.at(-1).lng, lat: 35, major: true });
  assert.equal(summary.preview.routes.length, 24);
  assert.ok(summary.preview.routes.every(route => route.length === 12));
  assert.deepEqual(summary.preview.routes[0].at(-1), routes[0].rawCoords.at(-1));
  await request(user, setup, undefined, 200, 'DELETE');
  assert.equal((await me(user)).storage.tile_bytes, summary.tile_bytes);
  await request(user, second, undefined, 200, 'DELETE');
  assert.equal((await me(user)).storage.used_bytes, 0);
});
