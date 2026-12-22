import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import WebSocket from 'ws';

test('accounts, private trips, shared edits, conflict protection and revocation', { timeout: 90000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-integration-'));
  let child;
  let origin;
  async function start() {
    child = fork(new URL('./main.mjs', import.meta.url), [], {
      env: { ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, PORT: '0' },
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

  const airport = { ...afterOrder.data.nodes.find(n => n.id === 'a'), icon: 'airport', hideLabel: true };
  const flight = edge('flight', 'a', 'b', { mode: 'flight', day: 1, rawCoords: [], curveArch: 0.24 });
  const returnFlight = { ...flight, id: 'return', fromId: 'b', toId: 'a' };
  const nextDay = { ...flight, id: 'next-day', day: 2 };
  const planned = await request(b, save, {
    base: 7,
    changes: [
      { kind: 'nodes', id: airport.id, value: airport },
      ...[flight, returnFlight, nextDay].map(value => ({ kind: 'routes', id: value.id, value })),
    ],
  });
  const linked = (await request(a, path)).links[0].data;
  assert.deepEqual(linked.nodes.find(n => n.id === airport.id), airport);
  assert.deepEqual(linked.routes.filter(r => r.mode === 'flight'), [flight, returnFlight, nextDay]);
  const duplicate = { ...flight, id: 'duplicate' };
  await request(a, save, {
    base: planned.revision,
    changes: [{ kind: 'routes', id: duplicate.id, value: duplicate }],
  }, 409);

  await request(a, members, { username: bob.username, role: null });
  await request(b, segment, undefined, 404);
  await request(b, save, change(0, '越权', 4), 404);
  assert.deepEqual((await request(b, other)).links, []);
  await request(b, '/logout', {});
  await request(b, '/projects', undefined, 401);
});

test('tile proxy, RAM-only browsing cache, project persistence, and orphan GC', { timeout: 90000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-tiles-'));
  const hits = new Map();
  let mockOrigin = '';
  const mockServer = createServer((req, res) => {
    const path = (req.url || '').split('?')[0];
    hits.set(path, (hits.get(path) ?? 0) + 1);
    if (path === '/planet') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        tilejson: '3.0.0',
        name: 'Mock OpenFreeMap',
        minzoom: 0,
        maxzoom: 14,
        tiles: [`${mockOrigin}/planet/mock_v1/{z}/{x}/{y}.pbf`],
        vector_layers: [{ id: 'water' }],
      }));
      return;
    }
    const pbfMatch = /^\/planet\/mock_v1\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(path);
    if (pbfMatch) {
      const payload = gzipSync(Buffer.from(`tile:${pbfMatch[1]}/${pbfMatch[2]}/${pbfMatch[3]}`));
      res.writeHead(200, { 'Content-Type': 'application/x-protobuf' });
      res.end(payload);
      return;
    }
    if (path.startsWith('/fonts/')) {
      res.writeHead(200, { 'Content-Type': 'application/x-protobuf' });
      res.end(Buffer.from('mock-glyph-pbf'));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise(resolve => mockServer.listen(0, '127.0.0.1', resolve));
  mockOrigin = 'http://127.0.0.1:' + mockServer.address().port;

  const child = fork(new URL('./main.mjs', import.meta.url), [], {
    env: { ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, OPENFREEMAP_ORIGIN: mockOrigin, PORT: '0' },
  });
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) {
      const exit = once(child, 'exit');
      child.kill('SIGTERM');
      await exit;
    }
    await new Promise(resolve => mockServer.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });

  const [port] = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => { throw new Error('Server stopped before startup'); }),
  ]);
  const origin = 'http://127.0.0.1:' + port;

  const regRes = await fetch(origin + '/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'tileuser', password: randomUUID() }),
  });
  assert.equal(regRes.status, 200);
  const { token } = await regRes.json();

  // Unauthenticated tile request rejected with 401
  const unauthPlanet = await fetch(origin + '/api/tiles/planet');
  assert.equal(unauthPlanet.status, 401);

  // Authenticated planet TileJSON rewrites tile URL template
  const planetRes = await fetch(origin + '/api/tiles/planet', {
    headers: { Authorization: 'Bearer ' + token },
  });
  assert.equal(planetRes.status, 200);
  const planet = await planetRes.json();
  assert.equal(planet.tiles[0], `${origin}/api/tiles/pbf/{z}/{x}/{y}.pbf`);
  assert.equal(planet.vector_layers[0].id, 'water');

  // Path traversal and invalid coordinate checks -> 400
  const badFont1 = await fetch(origin + '/api/tiles/fonts/..%2F..%2Fetc/0-255.pbf', {
    headers: { Authorization: 'Bearer ' + token },
  });
  assert.equal(badFont1.status, 400);
  const badFont2 = await fetch(origin + '/api/tiles/fonts/Noto..Sans/0-255.pbf', {
    headers: { Authorization: 'Bearer ' + token },
  });
  assert.equal(badFont2.status, 400);
  for (const badCoord of ['/api/tiles/pbf/99/0/0.pbf', '/api/tiles/pbf/2/4/0.pbf', '/api/tiles/pbf/abc/0/0.pbf']) {
    const r = await fetch(origin + badCoord, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(r.status, 400, badCoord);
  }

  // Browsing tile hits upstream once, caches in RAM, and writes ZERO files to tile-cache/pbf
  const browsePath = '/api/tiles/pbf/10/856/418.pbf';
  const b1 = await fetch(origin + browsePath, { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(b1.status, 200);
  assert.equal(await b1.text(), 'tile:10/856/418');
  assert.equal(hits.get('/planet/mock_v1/10/856/418.pbf'), 1);

  const b2 = await fetch(origin + browsePath, { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(b2.status, 200);
  assert.equal(await b2.text(), 'tile:10/856/418');
  assert.equal(hits.get('/planet/mock_v1/10/856/418.pbf'), 1);

  const pbfDir = join(dir, 'tile-cache', 'pbf');
  const pbfExists = await readdir(pbfDir).then(() => true, () => false);
  assert.equal(pbfExists, false, 'browsing must not create disk files under tile-cache/pbf');

  // Create two projects: Kyoto (A) and Tokyo (B)
  const makeProject = (title, lng, lat) => ({
    version: 2,
    title,
    nodes: [
      { id: 'n1', name: 'A', lng, lat, tier: 'major', labelOffset: [10, 0], labelAnchor: 'start' },
      { id: 'n2', name: 'B', lng: lng + 0.02, lat: lat + 0.01, tier: 'minor', labelOffset: [10, 0], labelAnchor: 'start' },
    ],
    routes: [],
    viewport: { center: [lng + 0.01, lat + 0.005], zoom: 12 },
    style: { themeId: 'hokuriku-gold', fontFamily: 'irohamaru', hud: {}, basemapProvider: 'openfreemap' },
  });

  const createProject = async payload => {
    const r = await fetch(origin + '/api/projects', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(r.status, 200);
    return (await r.json()).id;
  };

  const idA = await createProject(makeProject('Kyoto', 135.75, 35.0));
  const idB = await createProject(makeProject('Tokyo', 139.75, 35.68));

  const cacheA = await fetch(origin + `/api/projects/${idA}/tiles/cache?wait=1`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(cacheA.status, 200);
  const statusA = await cacheA.json();
  assert.ok(statusA.cached > 0);
  assert.ok(statusA.bytes > 0);
  assert.equal(statusA.syncing, false);

  const getStatusA = await fetch(origin + `/api/projects/${idA}/tiles`, {
    headers: { Authorization: 'Bearer ' + token },
  });
  assert.equal(getStatusA.status, 200);
  const statusA2 = await getStatusA.json();
  assert.equal(statusA2.cached, statusA.cached);
  assert.equal(statusA2.bytes, statusA.bytes);

  const cacheB = await fetch(origin + `/api/projects/${idB}/tiles/cache?wait=1`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(cacheB.status, 200);
  const statusB = await cacheB.json();
  assert.ok(statusB.cached > 0);

  // Check exclusive Kyoto z=12 tile (135.76, 35.005 -> x=3592, y=1622) & shared z=2 tile (3, 1)
  const kyotoTile = join(dir, 'tile-cache', 'pbf', '12', '3592', '1622.pbf');
  const tokyoTile = join(dir, 'tile-cache', 'pbf', '12', '3638', '1612.pbf');
  const sharedOverview = join(dir, 'tile-cache', 'pbf', '2', '3', '1.pbf');
  const sharedFont = join(dir, 'tile-cache', 'fonts', 'Noto%20Sans%20Regular', '0-255.pbf');

  assert.ok((await stat(kyotoTile)).isFile());
  assert.ok((await stat(tokyoTile)).isFile());
  assert.ok((await stat(sharedOverview)).isFile());
  assert.ok((await stat(sharedFont)).isFile());

  // Delete Kyoto (A) -> exclusive Kyoto tile removed, shared + Tokyo tiles remain!
  const delA = await fetch(origin + `/api/projects/${idA}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + token },
  });
  assert.equal(delA.status, 200);

  await assert.rejects(stat(kyotoTile), { code: 'ENOENT' });
  assert.ok((await stat(tokyoTile)).isFile());
  assert.ok((await stat(sharedOverview)).isFile());
  assert.ok((await stat(sharedFont)).isFile());
});
