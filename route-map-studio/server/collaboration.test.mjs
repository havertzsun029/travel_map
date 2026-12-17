import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

test('accounts, private trips, shared edits, conflict protection and revocation', { timeout: 90000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-integration-'));
  let child;
  let origin;
  async function start() {
    child = fork(new URL('./main.mjs', import.meta.url), [], {
      env: { ...process.env, DATABASE_URL: '', ROUTEMAP_DATA: dir, PORT: '0' },
    });
    const [port] = await Promise.race([
      once(child, 'message'),
      once(child, 'exit').then(() => { throw new Error('Server stopped before startup'); }),
    ]);
    origin = 'http://127.0.0.1:' + port;
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    await exit;
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  await start();

  async function request(token, path, body, expected = 200) {
    const response = await fetch(origin + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expected, path + ' ' + (result.error ?? ''));
    return result;
  }
  const alice = { username: '小夏', password: randomUUID() };
  const bob = { username: '旅伴', password: randomUUID() };
  let a = (await request('', '/register', alice)).token;
  const b = (await request('', '/register', bob)).token;
  await request('', '/login', { ...bob, password: randomUUID() }, 401);
  await request('', '/projects', undefined, 401);
  const point = (id, lng) => ({
    id, lng, lat: 35, name: id, tier: 'major', labelOffset: [1, 2], labelAnchor: 'start',
  });
  const edge = (id, fromId, toId, extra = {}) => ({
    id, fromId, toId, mode: 'walking', viaPoints: [], rawCoords: [[135,35],[136,35]], ...extra,
  });
  const data = {
    version: 2, title: '私人路线', nodes: [point('a', 135), point('b', 136), point('private', 137)],
    routes: [edge('ab', 'a', 'b', { mode: 'transit', transitPreference: 'rail' }), edge('bc', 'b', 'private')],
    viewport: { center: [135,35], zoom: 8 },
    style: { themeId: 'gold', fontFamily: 'serif', hud: { subtitle: '个人备注' }, basemapProvider: 'openfreemap' },
  };
  const path = '/projects/' + (await request(a, '/projects', data)).id;
  await request(b, path, undefined, 404);
  assert.equal((await request(b, '/projects')).projects.length, 0);
  await request(a, path + '/save', { base: 1, data: { ...data, title: '京都' } });
  await request(a, path + '/save', { base: 1, data }, 409);
  await stop();
  await start();
  a = (await request('', '/login', alice)).token;
  assert.equal((await request(a, path)).data.title, '京都');

  const { id } = await request(a, path + '/share', { base: 2, ids: ['ab'], name: '一起走' });
  const segment = '/projects/' + id;
  await request(b, segment, undefined, 404);
  const members = segment + '/members';
  await request(a, members, { username: bob.username, role: 'viewer' });
  const initial = await request(b, segment);
  assert.equal(initial.role, 'viewer');
  assert.equal(initial.data.nodes.length, 2);
  assert.equal(initial.data.routes.length, 1);
  assert.equal(initial.data.routes[0].transitPreference, 'rail');
  assert.equal(initial.data.style, undefined);
  assert.ok(!JSON.stringify(initial).includes('private'));
  const save = segment + '/save';
  const change = (index, name, base = 1) => {
    const node = initial.data.nodes[index];
    return { base, changes: [{ kind: 'nodes', id: node.id, value: { ...node, name } }] };
  };
  await request(b, save, change(0,'只读'), 403);
  await request(a, members, { username: bob.username, role: 'editor' });
  await request(b, members, { username: alice.username, role: 'viewer' }, 403);
  const other = '/projects/' + (await request(b, '/projects', { ...data, nodes: [], routes: [] })).id;
  await request(b, other + '/links', { base: 1, id, day: 4 });
  const socket = new WebSocket(origin.replace('http:', 'ws:') + '/live');
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const nextMessage = () => once(socket, 'message', { signal: AbortSignal.timeout(6000) });
  const connected = nextMessage();
  socket.send(b);
  await connected;
  const update = nextMessage();
  await Promise.all([request(a, save, change(0, '京都站')), request(b, save, change(1, '金泽站'))]);
  assert.equal((await update)[0].toString(), 'refresh');
  const merged = await request(b, segment);
  assert.deepEqual(merged.data.nodes.map(n => n.name), ['京都站', '金泽站']);
  assert.equal(merged.revision, 3);
  assert.equal((await request(a, path)).links[0].data.nodes[1].name, '金泽站');
  assert.equal((await request(b, other)).links[0].day, 4);
  await request(b, save, change(0, '过期操作'), 409);
  const moved = change(0, '京都站', 3);
  moved.changes[0].value.lng += 0.01;
  await request(a, save, moved);
  const movedDoc = await request(b, segment);
  assert.deepEqual(movedDoc.data.routes[0].rawCoords, []);
  await request(b, save, { base: 3, changes: [{ kind: 'routes', id: 'ab', value: data.routes[0] }] }, 409);
  await request(b, save, { base: 4, changes: [{ kind: 'nodes', id: 'a', value: null }] }, 409);
  assert.equal((await request(a, segment)).revision, 4);
  await request(b, save, { base: 4, changes: [{ kind: 'nodes', id: 'c', value: point('c', 138) }] });
  const ordered = await request(a, save, { base: 4, changes: [{ kind: 'order', target: 'nodes', ids: ['b', 'a'] }] });
  assert.equal(ordered.revision, 6);
  assert.deepEqual(ordered.merged.nodes.map(n => n.id), ['b', 'a', 'c']);
  const afterOrder = await request(b, segment);
  assert.deepEqual(afterOrder.data.nodes.map(n => n.id), ['b', 'a', 'c']);
  await request(a, save, {
    base: 6,
    changes: [{ kind: 'routes', id: 'ab', value: { ...afterOrder.data.routes[0], transitPreference: 'bus' } }],
  });
  assert.equal((await request(b, segment)).data.routes[0].transitPreference, 'bus');
  await request(a, members, { username: bob.username, role: null });
  await request(b, segment, undefined, 404);
  await request(b, save, change(0, '越权', 4), 404);
  assert.deepEqual((await request(b, other)).links, []);
  await request(b, '/logout', {});
  await request(b, '/projects', undefined, 401);
});
