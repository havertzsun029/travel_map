import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, resolve, sep } from 'node:path';

const MAX_PROJECT_TILES = 180;
const PLANET_TTL_MS = 6 * 60 * 60 * 1000;
const PLANET_STALE_MS = 5 * 60 * 1000;
const DEFAULT_RAM_MAX_BYTES = 64 * 1024 * 1024;
const DEFAULT_RAM_MAX_ENTRIES = 600;
const FONT_NOTO_SANS_KEY = 'fonts/Noto%20Sans%20Regular/0-255.pbf';

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

export function isGzip(buf) {
  return Boolean(buf && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b);
}

export function pbfKey(z, x, y) {
  const zs = String(z);
  const xs = String(x);
  const ys = String(y);
  if (!/^\d+$/.test(zs) || !/^\d+$/.test(xs) || !/^\d+$/.test(ys)) {
    throw badRequest('无效的瓦片坐标');
  }
  const zi = Number(zs);
  const xi = Number(xs);
  const yi = Number(ys);
  if (zi < 0 || zi > 15) {
    throw badRequest('瓦片缩放级别超出范围');
  }
  const limit = 1 << zi;
  if (xi < 0 || xi >= limit || yi < 0 || yi >= limit) {
    throw badRequest('瓦片坐标超出范围');
  }
  return `pbf/${zi}/${xi}/${yi}.pbf`;
}

export function fontKey(fontstack, range) {
  if (
    typeof fontstack !== 'string' ||
    !fontstack ||
    fontstack.includes('..') ||
    !/^[A-Za-z0-9 _.,-]+$/.test(fontstack)
  ) {
    throw badRequest('无效的字体名称');
  }
  if (typeof range !== 'string' || !/^\d+-\d+$/.test(range) || range.length > 24) {
    throw badRequest('无效的字形范围');
  }
  return `fonts/${encodeURIComponent(fontstack)}/${range}.pbf`;
}

export function lngLatToTile(lng, lat, z) {
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const clampedLng = Math.max(-180, Math.min(180, lng));
  const n = 1 << z;
  const x = Math.min(n - 1, Math.max(0, Math.floor(((clampedLng + 180) / 360) * n)));
  const latRad = (clampedLat * Math.PI) / 180;
  const y = Math.min(
    n - 1,
    Math.max(
      0,
      Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n)
    )
  );
  return [x, y];
}

function mercatorY(lat) {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function sampleCoords(coords, maxCount = 20) {
  if (!Array.isArray(coords) || coords.length === 0) return [];
  if (coords.length <= maxCount) return coords;
  const out = [];
  for (let i = 0; i < maxCount; i++) {
    const idx = Math.round((i * (coords.length - 1)) / (maxCount - 1));
    out.push(coords[idx]);
  }
  return out;
}

export function computeProjectTileKeys(data, extraViewport) {
  if (!data || ((data.nodes?.length ?? 0) === 0 && (data.routes?.length ?? 0) === 0)) {
    return [];
  }

  const points = [];
  const pushCoord = c => {
    if (Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])) {
      points.push([
        Math.max(-180, Math.min(180, c[0])),
        Math.max(-85.0511, Math.min(85.0511, c[1])),
      ]);
    }
  };

  for (const node of data.nodes ?? []) {
    if (Number.isFinite(node?.lng) && Number.isFinite(node?.lat)) {
      pushCoord([node.lng, node.lat]);
    }
  }
  for (const route of data.routes ?? []) {
    for (const vp of route?.viaPoints ?? []) pushCoord(vp);
    for (const rc of sampleCoords(route?.rawCoords, 20)) pushCoord(rc);
  }
  if (extraViewport?.center) pushCoord(extraViewport.center);

  if (points.length === 0) return [];

  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of points) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  const spanLng = Math.max(0.06, maxLng - minLng) * 1.25;
  const spanLat = Math.max(0.06, maxLat - minLat) * 1.25;

  const bMinLng = Math.max(-180, centerLng - spanLng / 2);
  const bMaxLng = Math.min(180, centerLng + spanLng / 2);
  const bMinLat = Math.max(-85.0511, centerLat - spanLat / 2);
  const bMaxLat = Math.min(85.0511, centerLat + spanLat / 2);

  const lngFrac = Math.max(1e-6, (bMaxLng - bMinLng) / 360);
  const latFrac = Math.max(1e-6, Math.abs(mercatorY(bMinLat) - mercatorY(bMaxLat)));
  const zoomX = Math.log2(900 / (512 * lngFrac));
  const zoomY = Math.log2(700 / (512 * latFrac));
  const fitZoom = Math.min(12, Math.max(3, Math.floor(Math.min(zoomX, zoomY))));

  const rawTarget = extraViewport?.zoom ?? data.viewport?.zoom ?? fitZoom;
  const targetZoom = Math.min(13, Math.max(3, Math.round(Number.isFinite(rawTarget) ? rawTarget : fitZoom)));

  const keys = new Set();

  // Always include the fitZoom center tile even for very wide bounding boxes.
  const [cx, cy] = lngLatToTile(centerLng, centerLat, fitZoom);
  keys.add(pbfKey(fitZoom, cx, cy));

  // Include Noto Sans Regular 0-255 glyph range so reference labels render offline too.
  keys.add(FONT_NOTO_SANS_KEY);

  const zoomList = [];
  const addZoom = z => {
    const clamped = Math.min(13, Math.max(2, z));
    if (!zoomList.includes(clamped)) zoomList.push(clamped);
  };
  for (let z = 2; z <= Math.max(4, fitZoom - 1); z++) addZoom(z);
  addZoom(fitZoom);
  addZoom(targetZoom);
  addZoom(fitZoom + 1);
  addZoom(targetZoom + 1);
  addZoom(fitZoom + 2);

  for (const z of zoomList) {
    const [x0, y0] = lngLatToTile(bMinLng, bMaxLat, z);
    const [x1, y1] = lngLatToTile(bMaxLng, bMinLat, z);
    const levelTiles = [];
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
        const k = pbfKey(z, x, y);
        if (!keys.has(k)) levelTiles.push(k);
      }
    }
    if (keys.size + levelTiles.length > MAX_PROJECT_TILES) {
      continue;
    }
    for (const k of levelTiles) keys.add(k);
  }

  // If user requested an explicit zoomed-in viewport on a wide trip, add a 3x3 around it if space permits.
  if (extraViewport?.center && Number.isFinite(extraViewport.center[0]) && Number.isFinite(extraViewport.center[1])) {
    const [vx, vy] = lngLatToTile(extraViewport.center[0], extraViewport.center[1], targetZoom);
    const limit = 1 << targetZoom;
    const focusTiles = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const tx = vx + dx;
        const ty = vy + dy;
        if (tx >= 0 && tx < limit && ty >= 0 && ty < limit) {
          const k = pbfKey(targetZoom, tx, ty);
          if (!keys.has(k)) focusTiles.push(k);
        }
      }
    }
    if (keys.size + focusTiles.length <= MAX_PROJECT_TILES) {
      for (const k of focusTiles) keys.add(k);
    }
  }

  return Array.from(keys);
}

export function createTileManager({
  db,
  cacheDir,
  withStorageLock = work => work(),
  upstreamOrigin = (process.env.OPENFREEMAP_ORIGIN || 'https://tiles.openfreemap.org').replace(/\/+$/, ''),
}) {
  const origin = upstreamOrigin.replace(/\/+$/, '');
  const resolvedCacheDir = resolve(cacheDir);
  const ramCache = new Map();
  let ramBytes = 0;
  const inFlight = new Map();
  let cachedPlanet = null;
  let planetInFlight = null;
  const debounceTimers = new Map();
  const syncGen = new Map();
  const syncState = new Map();
  let closed = false;

  function resolveDiskPath(tileKey) {
    if (
      !tileKey ||
      typeof tileKey !== 'string' ||
      tileKey.includes('..') ||
      tileKey.startsWith('/') ||
      tileKey.includes('\\')
    ) {
      throw badRequest('非法的瓦片缓存键');
    }
    const full = resolve(resolvedCacheDir, tileKey);
    if (!full.startsWith(resolvedCacheDir + sep)) {
      throw badRequest('非法的缓存路径');
    }
    return full;
  }

  function lruGet(key) {
    if (!ramCache.has(key)) return undefined;
    const entry = ramCache.get(key);
    ramCache.delete(key);
    ramCache.set(key, entry);
    return entry;
  }

  function lruSet(key, buf) {
    const bytes = buf ? buf.length : 0;
    if (bytes > DEFAULT_RAM_MAX_BYTES) return;
    if (ramCache.has(key)) {
      const old = ramCache.get(key);
      ramBytes -= old.bytes;
      ramCache.delete(key);
    }
    while ((ramBytes + bytes > DEFAULT_RAM_MAX_BYTES || ramCache.size >= DEFAULT_RAM_MAX_ENTRIES) && ramCache.size > 0) {
      const oldestKey = ramCache.keys().next().value;
      const oldest = ramCache.get(oldestKey);
      ramBytes -= oldest.bytes;
      ramCache.delete(oldestKey);
    }
    ramCache.set(key, { buf, bytes });
    ramBytes += bytes;
  }

  async function writeAtomic(filePath, data) {
    await mkdir(dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
    try {
      await writeFile(tmpPath, data);
      await rename(tmpPath, filePath);
    } catch (err) {
      await unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  async function fetchWithRetry(url, { timeoutMs = 8000, retries = 2, backoffMs = 250 } = {}) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (closed) throw Object.assign(new Error('服务已关闭'), { status: 503 });
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
        if (res.status >= 500 && attempt < retries) {
          await new Promise(r => setTimeout(r, backoffMs * (attempt + 1)));
          continue;
        }
        return res;
      } catch (err) {
        lastError = err;
        if (attempt < retries && !closed) {
          await new Promise(r => setTimeout(r, backoffMs * (attempt + 1)));
          continue;
        }
      }
    }
    throw lastError ?? new Error('上游请求失败');
  }

  async function fetchPlanetJson(forceRefresh = false) {
    if (!forceRefresh && cachedPlanet && Date.now() - cachedPlanet.fetchedAt < PLANET_TTL_MS) {
      return cachedPlanet.data;
    }
    if (planetInFlight && !forceRefresh) {
      return planetInFlight;
    }

    const work = (async () => {
      const metaPath = resolve(resolvedCacheDir, '_meta', 'planet.json');
      try {
        const res = await fetchWithRetry(`${origin}/planet`, {
          timeoutMs: 10000,
          retries: 1,
          backoffMs: 250,
        });
        if (!res.ok) {
          throw Object.assign(new Error(`上游 TileJSON 请求失败: ${res.status}`), { status: 502 });
        }
        const json = await res.json();
        if (!json || !Array.isArray(json.tiles) || typeof json.tiles[0] !== 'string') {
          throw Object.assign(new Error('上游 TileJSON 格式无效'), { status: 502 });
        }
        cachedPlanet = { data: json, fetchedAt: Date.now() };
        if (existsSync(resolvedCacheDir)) {
          await writeAtomic(metaPath, JSON.stringify(json)).catch(() => {});
        }
        return json;
      } catch (err) {
        if (cachedPlanet) return cachedPlanet.data;
        try {
          const raw = await readFile(metaPath, 'utf8');
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.tiles) && typeof parsed.tiles[0] === 'string') {
            cachedPlanet = { data: parsed, fetchedAt: Date.now() };
            return parsed;
          }
        } catch {
          // ignore fallback read error
        }
        throw Object.assign(new Error(err?.message || '无法获取底图 TileJSON'), { status: 502 });
      }
    })();

    planetInFlight = work;
    try {
      return await work;
    } finally {
      if (planetInFlight === work) planetInFlight = null;
    }
  }

  async function getPlanetJson(publicBaseUrl) {
    const planet = await fetchPlanetJson(false);
    const base = publicBaseUrl.replace(/\/+$/, '');
    return {
      ...planet,
      tiles: [`${base}/pbf/{z}/{x}/{y}.pbf`],
    };
  }

  function upstreamUrlForKey(tileKey) {
    if (tileKey.startsWith('pbf/')) {
      const match = /^pbf\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(tileKey);
      if (!match) throw badRequest('无效的 PBF 键');
      const [, z, x, y] = match;
      return async (forceRefresh = false) => {
        const planet = await fetchPlanetJson(forceRefresh);
        return planet.tiles[0].replace('{z}', z).replace('{x}', x).replace('{y}', y);
      };
    }
    if (tileKey.startsWith('fonts/')) {
      const match = /^fonts\/([^/]+)\/(\d+-\d+)\.pbf$/.exec(tileKey);
      if (!match) throw badRequest('无效的字体键');
      const [, encodedStack, range] = match;
      return () => `${origin}/fonts/${encodedStack}/${range}.pbf`;
    }
    throw badRequest('不支持的瓦片类型');
  }

  async function fetchTileToRam(tileKey, upstreamUrlBuilder) {
    let url = await upstreamUrlBuilder(false);
    let res = await fetchWithRetry(url, { timeoutMs: 8000, retries: 2, backoffMs: 250 });

    if (
      (res.status === 404 || res.status === 410) &&
      tileKey.startsWith('pbf/') &&
      cachedPlanet &&
      Date.now() - cachedPlanet.fetchedAt > PLANET_STALE_MS
    ) {
      await fetchPlanetJson(true);
      url = await upstreamUrlBuilder(true);
      res = await fetchWithRetry(url, { timeoutMs: 8000, retries: 2, backoffMs: 250 });
    }

    if (res.status === 204 || res.status === 404) {
      lruSet(tileKey, null);
      return { status: 204, buf: null, source: 'upstream' };
    }
    if (!res.ok) {
      throw Object.assign(new Error(`上游瓦片返回状态 ${res.status}`), { status: 502 });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      lruSet(tileKey, null);
      return { status: 204, buf: null, source: 'upstream' };
    }
    lruSet(tileKey, buf);
    return { status: 200, buf, source: 'upstream' };
  }

  async function getTile(tileKey, upstreamUrlBuilder) {
    const diskPath = resolveDiskPath(tileKey);

    try {
      const buf = await readFile(diskPath);
      return { status: 200, buf, source: 'disk' };
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }

    const mem = lruGet(tileKey);
    if (mem !== undefined) {
      return { status: mem.buf ? 200 : 204, buf: mem.buf, source: 'memory' };
    }

    if (inFlight.has(tileKey)) {
      return inFlight.get(tileKey);
    }

    const builder = upstreamUrlBuilder ?? upstreamUrlForKey(tileKey);
    const pending = fetchTileToRam(tileKey, builder);
    inFlight.set(tileKey, pending);
    try {
      return await pending;
    } finally {
      inFlight.delete(tileKey);
    }
  }

  async function gcOrphanTiles(candidateKeys) {
    if (!candidateKeys || candidateKeys.length === 0) return 0;
    const unique = Array.from(new Set(candidateKeys));
    const res = await db.query(
      'SELECT DISTINCT tile_key FROM project_tiles WHERE tile_key = ANY($1::text[])',
      [unique]
    );
    const referenced = new Set(res.rows.map(r => r.tile_key));
    let removed = 0;
    for (const key of unique) {
      if (referenced.has(key)) continue;
      try {
        await unlink(resolveDiskPath(key));
        removed++;
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          // ignore non-fatal unlink issues
        }
      }
    }
    return removed;
  }

  async function releaseProjectTiles(docId, conn = db) {
    const res = await conn.query('SELECT tile_key FROM project_tiles WHERE doc_id = $1', [docId]);
    return res.rows.map(r => r.tile_key);
  }

  async function diskTileSize(key) {
    try {
      const info = await stat(resolveDiskPath(key));
      return info.isFile() ? info.size : undefined;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  async function getAccountTileKeys(accountId, conn = db) {
    const { rows } = await conn.query(`SELECT DISTINCT pt.tile_key FROM project_tiles pt
      JOIN documents d ON d.id = pt.doc_id WHERE d.owner = $1`, [accountId]);
    return rows.map(row => row.tile_key);
  }

  async function getTileSizes(keys) {
    const sizes = new Map();
    const unique = [...new Set(keys)];
    for (let i = 0; i < unique.length; i += 32) {
      await Promise.all(unique.slice(i, i + 32).map(async key => {
        const size = await diskTileSize(key);
        if (size !== undefined) sizes.set(key, size);
      }));
    }
    return sizes;
  }

  async function getAccountTileUsage(accountId, conn = db) {
    const sizes = await getTileSizes(await getAccountTileKeys(accountId, conn));
    return { tiles: sizes.size, bytes: [...sizes.values()].reduce((sum, size) => sum + size, 0) };
  }

  async function getProjectsTileBytes(docIds) {
    const projects = new Map(docIds.map(id => [id, { tiles: 0, bytes: 0 }]));
    if (!projects.size) return projects;
    const { rows } = await db.query('SELECT doc_id, tile_key FROM project_tiles WHERE doc_id = ANY($1::uuid[])', [docIds]);
    const sizes = await getTileSizes(rows.map(row => row.tile_key));
    for (const { doc_id, tile_key } of rows) {
      const size = sizes.get(tile_key);
      if (size === undefined) continue;
      const usage = projects.get(doc_id);
      usage.tiles++;
      usage.bytes += size;
    }
    return projects;
  }

  async function getProjectTileStatus(docId) {
    const { tiles: cached, bytes } = (await getProjectsTileBytes([docId])).get(docId);
    const live = syncState.get(docId);
    const syncing = Boolean(live?.syncing);
    const done = syncing ? live.done : cached;
    const total = syncing ? live.total : cached;
    return { cached, total, syncing, bytes, done, ...(live?.quotaExceeded && { quotaExceeded: true }) };
  }

  async function syncProjectTiles(docId, data, extraViewport, options) {
    if (closed) return getProjectTileStatus(docId);
    clearTimeout(debounceTimers.get(docId));
    debounceTimers.delete(docId);

    const gen = (syncGen.get(docId) ?? 0) + 1;
    syncGen.set(docId, gen);
    const current = () => !closed && syncGen.get(docId) === gen;
    const desiredKeys = computeProjectTileKeys(data, extraViewport);
    syncState.set(docId, { syncing: true, done: 0, total: desiredKeys.length });

    try {
      const doc = await withStorageLock(async () => {
        if (!current()) return;
        const { rows: [doc] } = await db.query('SELECT owner FROM documents WHERE id=$1', [docId]);
        if (!doc) return;
        const desired = new Set(desiredKeys);
        const obsolete = (await releaseProjectTiles(docId)).filter(key => !desired.has(key));
        if (obsolete.length) {
          await db.query('DELETE FROM project_tiles WHERE doc_id=$1 AND tile_key=ANY($2::text[])', [docId, obsolete]);
          await gcOrphanTiles(obsolete);
        }
        return doc;
      });
      if (!doc) {
        if (current()) syncState.delete(docId);
        return getProjectTileStatus(docId);
      }

      let quotaExceeded = false;
      for (let i = 0; i < desiredKeys.length && current() && !quotaExceeded; i += 4) {
        // Fetch outside the write lock, then account for each persisted batch under it.
        const batch = await Promise.all(desiredKeys.slice(i, i + 4).map(async key => {
          try {
            return { key, buf: (await getTile(key)).buf };
          } catch {
            return { key, buf: null };
          }
        }));
        await withStorageLock(async () => {
          if (!current()) return;
          const { rows } = await db.query('SELECT id FROM documents WHERE id=$1', [docId]);
          if (!rows.length) return;
          let remaining = options?.getRemainingBytes ? await options.getRemainingBytes() : Infinity;
          const owned = Number.isFinite(remaining) ? new Set(await getAccountTileKeys(doc.owner)) : new Set();
          for (const { key, buf } of batch) {
            if (!current()) return;
            if (!buf) continue;
            const existing = await diskTileSize(key);
            const extra = existing !== undefined && owned.has(key) ? 0 : (existing ?? buf.length);
            if (extra > 0 && extra > remaining) {
              quotaExceeded = true;
              break;
            }
            if (existing === undefined) await writeAtomic(resolveDiskPath(key), buf);
            try {
              await db.query('INSERT INTO project_tiles (doc_id, tile_key) VALUES ($1,$2) ON CONFLICT DO NOTHING', [docId, key]);
            } catch (err) {
              if (existing === undefined) await gcOrphanTiles([key]);
              throw err;
            }
            remaining -= extra;
          }
        });
        if (current()) syncState.set(docId, { syncing: true, done: Math.min(i + 4, desiredKeys.length), total: desiredKeys.length });
      }
      if (current()) syncState.set(docId, { syncing: false, quotaExceeded });
      return getProjectTileStatus(docId);
    } catch (err) {
      if (current()) syncState.delete(docId);
      throw err;
    }
  }

  function scheduleProjectSync(docId, data, extraViewport, options) {
    if (closed) return;
    clearTimeout(debounceTimers.get(docId));
    const timer = setTimeout(() => {
      void syncProjectTiles(docId, data, extraViewport, options).catch(() => {});
    }, 800);
    timer.unref?.();
    debounceTimers.set(docId, timer);
  }

  function close() {
    closed = true;
    for (const timer of debounceTimers.values()) {
      clearTimeout(timer);
    }
    debounceTimers.clear();
  }

  return {
    getPlanetJson,
    getTile,
    syncProjectTiles,
    scheduleProjectSync,
    getProjectTileStatus,
    getAccountTileUsage,
    getProjectsTileBytes,
    releaseProjectTiles,
    gcOrphanTiles,
    close,
  };
}
