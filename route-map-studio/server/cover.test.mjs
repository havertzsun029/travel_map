import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { PGlite } from '@electric-sql/pglite';
import { DEFAULT_COVER_ASSET } from './cover.mjs';
import { computeCoverTileKeys, createTileManager, lngLatToTile, pbfKey } from './tiles.mjs';

async function fixture(t, warm = false) {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-cover-'));
  const cache = join(dir, 'tile-cache');
  const hits = new Map();
  const mock = createServer((req, res) => {
    hits.set(req.url, (hits.get(req.url) ?? 0) + 1);
    if (req.url === '/planet') {
      return res.end(JSON.stringify({ tiles: [`${mockOrigin}/pbf/{z}/{x}/{y}.pbf`], maxzoom: 14 }));
    }
    res.end(req.url);
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  const mockOrigin = `http://127.0.0.1:${mock.address().port}`;
  const child = fork(new URL('./main.mjs', import.meta.url), [], {
    env: {
      ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, ROUTEMAP_TILE_CACHE: cache, PORT: '0',
      OPENFREEMAP_ORIGIN: mockOrigin, ROUTEMAP_SKIP_COVER_WARM: warm ? '0' : '1',
    },
  });
  const exit = once(child, 'exit');
  async function stop() {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    await exit;
  }
  t.after(async () => {
    await stop();
    await new Promise(resolve => mock.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const [port] = await Promise.race([
    once(child, 'message'),
    exit.then(() => { throw new Error('Server stopped before startup'); }),
  ]);
  const origin = `http://127.0.0.1:${port}`;
  return { dir, cache, hits, mockOrigin, origin, stop };
}

async function responseJson(response, expected = 200) {
  const body = await response.json();
  assert.equal(response.status, expected, JSON.stringify(body));
  return body;
}

test('public cover asset and background tile warm-up', { timeout: 45000 }, async t => {
  const { origin, cache, mockOrigin } = await fixture(t, true);
  const getCover = async () => responseJson(await fetch(origin + '/api/cover'));
  const cover = await getCover();
  assert.equal(cover.slug, 'hakodate-bay');
  assert.equal(cover.title, '函馆 · 双湾与星城漫游');
  assert.equal(cover.tile_base, '/api/cover/tiles');
  assert.deepEqual(cover.camera, DEFAULT_COVER_ASSET.camera);
  assert.equal(cover.data.nodes.length, 8);
  for (const node of cover.data.nodes) {
    assert.deepEqual(Object.keys(node).sort(), ['id', 'lat', 'lng', 'major', 'name']);
    assert.equal(typeof node.id, 'string');
    assert.equal(typeof node.name, 'string');
    assert.ok(Number.isFinite(node.lng));
    assert.ok(Number.isFinite(node.lat));
    assert.equal(typeof node.major, 'boolean');
  }
  assert.deepEqual(new Set(cover.data.routes.map(route => route.mode)), new Set(['rail', 'transit', 'walk']));
  assert.equal(cover.data.routes.length, 6);
  for (const route of cover.data.routes) {
    assert.ok(route.coordinates.length >= 8, route.id);
  }
  const keys = computeCoverTileKeys(cover);
  assert.ok(keys.length <= 120);
  assert.deepEqual(new Set(keys.map(key => Number(key.split('/')[1]))), new Set([10, 11, 12, 13, 14]));
  let status = cover.tile_status;
  for (let attempt = 0; !status.ready && attempt < 80; attempt++) {
    await delay(100);
    status = (await getCover()).tile_status;
  }
  assert.deepEqual(status, { cached: keys.length, total: keys.length, ready: true });
  const diskPlanet = JSON.parse(await readFile(join(cache, '_meta', 'planet.json'), 'utf8'));
  assert.deepEqual(diskPlanet.tiles, [`${mockOrigin}/pbf/{z}/{x}/{y}.pbf`]);
});

test('public cover tiles are scoped, persist on demand and survive project deletion', { timeout: 45000 }, async t => {
  const { origin, dir, cache, hits, stop, mockOrigin } = await fixture(t);
  const coverPath = '/api/cover/tiles';
  const planetRes = await fetch(origin + coverPath + '/planet', { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.equal(planetRes.headers.get('cache-control'), 'public, max-age=3600');
  assert.deepEqual((await responseJson(planetRes)).tiles,
    [`https://${new URL(origin).host}${coverPath}/pbf/{z}/{x}/{y}.pbf`]);
  const z = 9;
  const [lng, lat] = DEFAULT_COVER_ASSET.camera.center;
  const key = pbfKey(z, ...lngLatToTile(lng, lat, z));
  const diskPath = join(cache, key);
  await assert.rejects(readFile(diskPath), { code: 'ENOENT' });
  const tile = await fetch(`${origin}${coverPath}/${key}`);
  assert.equal(tile.status, 200);
  assert.equal(tile.headers.get('content-type'), 'application/x-protobuf');
  assert.equal(tile.headers.get('cache-control'), 'public, max-age=86400');
  assert.equal(await tile.text(), '/' + key);
  assert.equal(await readFile(diskPath, 'utf8'), '/' + key);
  const horizonKeys = [11, 15].map(zoom => pbfKey(zoom, ...lngLatToTile(140.55, 41.90, zoom)));
  for (const horizon of horizonKeys) {
    const result = await fetch(`${origin}${coverPath}/${horizon}`);
    assert.equal(result.status, 200, horizon);
    assert.equal(await result.text(), '/' + horizon);
  }
  for (const point of [[-74.006, 40.713], [139.692, 35.689]]) {
    const distant = pbfKey(12, ...lngLatToTile(...point, 12));
    assert.deepEqual(await responseJson(await fetch(`${origin}${coverPath}/${distant}`), 403),
      { error: '超出封面底图范围' });
    assert.equal(hits.has('/' + distant), false);
  }
  assert.equal((await fetch(origin + coverPath + '/pbf/12/abc/0.pbf')).status, 400);
  const font = await fetch(origin + coverPath + '/fonts/Noto%20Sans%20Regular/0-255.pbf');
  assert.equal(font.status, 200);
  assert.equal(font.headers.get('cache-control'), 'public, max-age=86400');
  await font.arrayBuffer();

  const { token } = await responseJson(await fetch(origin + '/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'cover-test', password: randomUUID() }),
  }));
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const { id } = await responseJson(await fetch(origin + '/api/projects', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      version: 2, title: 'Hakodate', viewport: { center: [lng, lat], zoom: 12 },
      nodes: [{ id: 'a', name: 'Hakodate', lng, lat, tier: 'major', labelOffset: [1, 2], labelAnchor: 'start' }],
      routes: [], style: { themeId: 'gold', fontFamily: 'serif', hud: {}, basemapProvider: 'openfreemap' },
    }),
  }));
  const project = `/api/projects/${id}`;
  const projectTiles = await responseJson(await fetch(origin + project + '/tiles/cache?wait=1', {
    method: 'POST', headers, body: '{}',
  }));
  assert.ok(projectTiles.cached > 0);
  const projectOnly = join(cache, 'fonts/Noto%20Sans%20Regular/0-255.pbf');
  await readFile(projectOnly);
  await responseJson(await fetch(origin + project, { method: 'DELETE', headers }));
  await assert.rejects(readFile(projectOnly), { code: 'ENOENT' });
  assert.equal(await readFile(diskPath, 'utf8'), '/' + key);
  assert.equal(hits.get('/' + key), 1);

  await stop();
  const db = new PGlite(dir);
  const tileManager = createTileManager({ db, cacheDir: cache, upstreamOrigin: mockOrigin });
  try {
    assert.deepEqual((await db.query('SELECT slug, tile_key FROM cover_tiles ORDER BY tile_key')).rows,
      [key, ...horizonKeys].sort().map(tile_key => ({ slug: 'hakodate-bay', tile_key })));
    assert.deepEqual((await db.query('SELECT tile_key FROM project_tiles WHERE doc_id = $1', [id])).rows, []);
    await tileManager.syncCoverTiles(DEFAULT_COVER_ASSET);
    for (const horizon of horizonKeys) {
      const { rows } = await db.query('SELECT slug FROM cover_tiles WHERE tile_key = $1', [horizon]);
      assert.deepEqual(rows, [{ slug: 'hakodate-bay' }]);
      assert.equal(await readFile(join(cache, horizon), 'utf8'), '/' + horizon);
      assert.equal(hits.get('/' + horizon), 1);
    }
  } finally {
    tileManager.close();
    await db.close();
  }
});
