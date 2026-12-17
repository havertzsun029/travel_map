import express from 'express';
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { openDatabase, resolveTileCacheDir } from './database.mjs';
import { ensureCoverAsset, getActiveCoverAsset } from './cover.mjs';
import { applyEdits, extractSegment, project, requireThat, validateGraph } from './graph.mjs';
import { createTileManager, fontKey, isGzip, pbfKey } from './tiles.mjs';

const app = express();
const server = createServer(app);
const sockets = new WebSocketServer({ server, path: '/live', maxPayload: 256 });
const port = Number(process.env.PORT ?? 5180);
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const derive = promisify(scrypt);
const digest = token => createHash('sha256').update(token).digest('hex');
const username = z.string().trim().toLowerCase().regex(/^[\p{L}\p{N}_.-]{2,32}$/u);
const credentials = z.object({ username, password: z.string().min(8).max(128) });
const revision = z.int().positive();
const adminUsernames = (process.env.ADMIN_USERNAMES ?? '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
const defaultQuota = 2147483648;
const quotaValue = z.int().min(1024).max(1099511627776);
let db;
let tileManager;
let storageWrites = Promise.resolve();

// The cloud server is single-process. Serialize quota checks with document and tile writes.
function withStorageLock(work) {
  const result = storageWrites.then(work);
  storageWrites = result.catch(() => {});
  return result;
}

async function one(conn, sql, values) {
  return (await conn.query(sql, values)).rows[0];
}

async function authenticate(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return;
  const row = await one(db, `SELECT id, username, role, storage_quota_bytes, expires_at FROM sessions JOIN accounts ON id=account
    WHERE digest=$1 AND expires_at>now()`, [digest(token)]);
  if (row) return { ...row, storage_quota_bytes: Number(row.storage_quota_bytes) };
}

async function ensureAdminBootstrap(conn) {
  await conn.transaction(async tx => {
    await tx.query('LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE');
    if (adminUsernames.length) {
      await tx.query("UPDATE accounts SET role='admin' WHERE username=ANY($1::text[])", [adminUsernames]);
      return;
    }
    await tx.query(`UPDATE accounts SET role='admin' WHERE id=(
      SELECT id FROM accounts ORDER BY created_at, username LIMIT 1
    ) AND NOT EXISTS (SELECT 1 FROM accounts WHERE role='admin')`);
  });
}

async function getDefaultQuota(conn = db) {
  const setting = await one(conn, "SELECT value FROM app_settings WHERE key='default_storage_quota_bytes'");
  const parsed = quotaValue.safeParse(Number(setting?.value));
  return parsed.success ? parsed.data : defaultQuota;
}

// Only invalidations cross the socket. Every document read rechecks current membership.
function notify(accounts) {
  for (const socket of sockets.clients) {
    if (accounts.includes(socket.account) && socket.readyState === 1) socket.send('refresh');
  }
}
sockets.on('connection', (socket, request) => {
  socket.on('error', () => socket.terminate());
  socket.alive = true;
  socket.on('pong', () => { socket.alive = true; });
  if (request.headers.origin && !['http://', 'https://'].some(scheme => request.headers.origin === scheme + request.headers.host)) {
    socket.close(1008);
    return;
  }
  const timeout = setTimeout(() => socket.terminate(), 5000);
  socket.on('close', () => clearTimeout(timeout));
  socket.once('message', async data => {
    try {
      const token = data.toString();
      const user = await authenticate(token);
      if (!user) return socket.close(4001);
      clearTimeout(timeout);
      socket.account = user.id;
      socket.digest = digest(token);
      socket.expiry = new Date(user.expires_at).getTime();
      socket.send('refresh');
    } catch {
      socket.terminate();
    }
  });
});
setInterval(() => {
  for (const socket of sockets.clients) {
    if (!socket.alive || socket.expiry <= Date.now()) socket.terminate();
    else {
      socket.alive = false;
      socket.ping();
    }
  }
}, 25000).unref();

app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use((req, res, next) => db ? next() : res.status(503).json({ error: '服务启动中' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api', express.json({ limit: '10mb' }));
const attempts = new Map();
app.post(['/api/register','/api/login'], async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  requireThat(parsed.success, 400, '用户名为 2–32 位字母、汉字、数字或 _.-，密码为 8–128 位');
  const input = parsed.data;
  const key = req.ip;
  let bucket = attempts.get(key);
  if (!bucket || Date.now() > bucket.until) {
    bucket = { count: 0, until: Date.now() + 60000 };
    attempts.set(key, bucket);
  }
  requireThat(++bucket.count <= 30, 429, '请求频繁，请稍后重试');
  const register = req.path === '/api/register';
  const account = await one(db, 'SELECT * FROM accounts WHERE username=$1', [input.username]);
  const salt = account?.password_hash.split(':')[0] ?? randomBytes(16).toString('hex');
  const hash = await derive(input.password, salt, 64);
  const token = randomBytes(32).toString('hex');
  const id = account?.id ?? randomUUID();
  const role = await db.transaction(async tx => {
    let currentRole;
    if (register) {
      await tx.query('LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE');
      requireThat(!await one(tx, 'SELECT id FROM accounts WHERE username=$1', [input.username]), 409, '用户名已被使用');
      const admin = adminUsernames.length === 0 && await one(tx, "SELECT id FROM accounts WHERE role='admin' LIMIT 1");
      currentRole = adminUsernames.includes(input.username) || (!adminUsernames.length && !admin) ? 'admin' : 'user';
      await tx.query('INSERT INTO accounts (id,username,password_hash,role,storage_quota_bytes) VALUES ($1,$2,$3,$4,$5)',
        [id, input.username, salt + ':' + hash.toString('hex'), currentRole, await getDefaultQuota(tx)]);
    } else {
      requireThat(account && timingSafeEqual(hash, Buffer.from(account.password_hash.split(':')[1], 'hex')),
        401, '用户名或密码错误');
      if (adminUsernames.includes(input.username)) {
        await tx.query("UPDATE accounts SET role='admin' WHERE id=$1 AND role<>'admin'", [id]);
      }
      currentRole = (await one(tx, 'SELECT role FROM accounts WHERE id=$1', [id])).role;
    }
    await tx.query('DELETE FROM sessions WHERE expires_at<=now()');
    await tx.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '7 days')", [digest(token), id]);
    return currentRole;
  });
  res.json({ token, username: input.username, role });
});

const coverTileBase = '/api/cover/tiles';
app.get('/api/cover', async (_req, res) => {
  const cover = await getActiveCoverAsset(db);
  requireThat(cover, 404, '暂无可用封面');
  const tile_status = await tileManager.getCoverTileStatus(cover.slug);
  res.json({ ...cover, tile_base: coverTileBase, tile_status });
});

app.get(coverTileBase + '/planet', async (req, res) => {
  const publicBaseUrl = `${req.protocol}://${req.get('host')}${coverTileBase}`;
  const planet = await tileManager.getPlanetJson(publicBaseUrl, { persist: true });
  res.set('Cache-Control', 'public, max-age=3600').json(planet);
});

app.get(coverTileBase + '/pbf/:z/:x/:y.pbf', async (req, res) => {
  const { z, x, y } = req.params;
  const key = pbfKey(z, x, y);
  const cover = await one(db, 'SELECT slug FROM cover_assets WHERE active ORDER BY updated_at DESC LIMIT 1');
  requireThat(cover && await tileManager.isCoverTileAllowed(cover.slug, z, x, y), 403, '超出封面底图范围');
  sendTile(res, await tileManager.getCoverTile(cover.slug, key), 'public, max-age=86400');
});

app.get(coverTileBase + '/fonts/:fontstack/:range.pbf', async (req, res) => {
  const key = fontKey(req.params.fontstack, req.params.range);
  sendTile(res, await tileManager.getTile(key), 'public, max-age=86400');
});

app.use('/api', async (req, res, next) => {
  req.token = req.get('Authorization')?.replace(/^Bearer /, '');
  req.user = await authenticate(req.token);
  requireThat(req.user, 401, '请重新登录');
  next();
});
app.post('/api/logout', async (req, res) => {
  const key = digest(req.token);
  await db.query('DELETE FROM sessions WHERE digest=$1', [key]);
  for (const socket of sockets.clients) if (socket.digest === key) socket.close(4001);
  res.json({});
});

const dataBytes = 'octet_length(d.data::text) + octet_length(d.clocks::text)';
const projectStorage = `SELECT COALESCE(SUM(${dataBytes}),0)::bigint AS project_bytes,
  COUNT(*) FILTER (WHERE NOT shared)::int AS project_count,
  COUNT(*) FILTER (WHERE shared)::int AS shared_count FROM documents d WHERE d.owner=$1`;
async function getAccountStorage(accountId, conn = db) {
  const account = await one(conn, 'SELECT storage_quota_bytes FROM accounts WHERE id=$1', [accountId]);
  const projects = await one(conn, projectStorage, [accountId]);
  const { bytes: tile_bytes } = await tileManager.getAccountTileUsage(accountId, conn);
  const project_bytes = Number(projects.project_bytes);
  return { ...projects, project_bytes, tile_bytes, used_bytes: project_bytes + tile_bytes,
    quota_bytes: Number(account.storage_quota_bytes) };
}

const quotaMessage = '个人存储空间已超出上限，请删除部分项目或联系管理员扩容';
function quotaError(storage, message = quotaMessage) {
  return Object.assign(new Error(message), { status: 413, code: 'QUOTA_EXCEEDED', storage });
}
async function checkQuota(conn, owner, delta) {
  if (delta <= 0) return;
  const storage = await getAccountStorage(owner, conn);
  if (storage.used_bytes + delta > storage.quota_bytes) throw quotaError(storage);
}
async function documentBytes(conn, data, clocks = {}) {
  // Measure PostgreSQL's stored JSONB representation, including UTF-8 and clocks.
  const row = await one(conn, 'SELECT octet_length($1::jsonb::text) + octet_length($2::jsonb::text) AS bytes',
    [JSON.stringify(data), JSON.stringify(clocks)]);
  return row.bytes;
}
function tileOptions(owner) {
  return { async getRemainingBytes() {
    const storage = await getAccountStorage(owner);
    return storage.quota_bytes - storage.used_bytes;
  } };
}

app.get('/api/me', async (req, res) => {
  const { id, username, role } = req.user;
  res.json({ id, username, role, storage: await getAccountStorage(id) });
});

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: '需要管理员权限' });
  next();
}
app.use('/api/admin', requireAdmin);
app.get('/api/admin/users', async (_req, res) => {
  const { rows } = await db.query('SELECT id,username,role,created_at FROM accounts ORDER BY username');
  const users = [];
  let total_used_bytes = 0;
  for (const row of rows) {
    const { quota_bytes, ...usage } = await getAccountStorage(row.id);
    users.push({ ...row, ...usage, storage_quota_bytes: quota_bytes });
    total_used_bytes += usage.used_bytes;
  }
  res.json({ default_quota_bytes: await getDefaultQuota(), total_used_bytes, users });
});
app.post('/api/admin/users/:id/quota', async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const { quota_bytes } = z.object({ quota_bytes: quotaValue }).parse(req.body);
  const row = await withStorageLock(() => one(db,
    'UPDATE accounts SET storage_quota_bytes=$1 WHERE id=$2 RETURNING id', [quota_bytes, id]));
  requireThat(row, 404, '未找到该用户');
  notify([id]);
  res.json({ id, storage_quota_bytes: quota_bytes });
});
app.post('/api/admin/users/:id/role', async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const { role } = z.object({ role: z.enum(['user', 'admin']) }).parse(req.body);
  const row = await db.transaction(async tx => {
    await tx.query('LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE');
    const actor = await one(tx, 'SELECT role FROM accounts WHERE id=$1', [req.user.id]);
    requireThat(actor?.role === 'admin', 403, '需要管理员权限');
    const target = await one(tx, 'SELECT role FROM accounts WHERE id=$1', [id]);
    requireThat(target, 404, '未找到该用户');
    if (role === 'user' && target.role === 'admin') {
      const other = await one(tx, "SELECT id FROM accounts WHERE role='admin' AND id<>$1 LIMIT 1", [id]);
      requireThat(other, 400, '系统至少需要保留一名管理员');
    }
    return one(tx, 'UPDATE accounts SET role=$1 WHERE id=$2 RETURNING id,role', [role, id]);
  });
  notify([id]);
  res.json(row);
});
app.post('/api/admin/settings', async (req, res) => {
  const { default_quota_bytes } = z.object({ default_quota_bytes: quotaValue }).parse(req.body);
  await db.query(`INSERT INTO app_settings (key,value) VALUES ('default_storage_quota_bytes',$1)
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [String(default_quota_bytes)]);
  res.json({ default_quota_bytes });
});

app.get('/api/friends', async (req, res) => {
  const { rows } = await db.query(`SELECT a.id,a.username,f.status,f.created_at,f.updated_at,f.requester,
    CASE WHEN f.status='accepted' THEN (
      SELECT COUNT(*)::int FROM documents d WHERE
        (d.owner=$1 OR EXISTS (SELECT 1 FROM members WHERE doc=d.id AND account=$1)) AND
        (d.owner=a.id OR EXISTS (SELECT 1 FROM members WHERE doc=d.id AND account=a.id))
    ) END AS shared_count
    FROM friendships f JOIN accounts a ON a.id=CASE WHEN f.requester=$1 THEN f.addressee ELSE f.requester END
    WHERE f.requester=$1 OR f.addressee=$1 ORDER BY a.username`, [req.user.id]);
  const payload = { friends: [], incoming: [], outgoing: [] };
  for (const { id, username, status, created_at, updated_at, requester, shared_count } of rows) {
    if (status === 'accepted') payload.friends.push({ id, username, since: updated_at, shared_count });
    else payload[requester === req.user.id ? 'outgoing' : 'incoming'].push({ id, username, created_at });
  }
  res.json(payload);
});

const friendshipPair = '((requester=$1 AND addressee=$2) OR (requester=$2 AND addressee=$1))';
async function lockFriendshipPair(tx, me, target) {
  // Lock the same pair in the same order for concurrent requests in either direction.
  await tx.query('SELECT id FROM accounts WHERE id IN ($1,$2) ORDER BY id FOR NO KEY UPDATE', [me, target]);
}
app.post('/api/friends/request', async (req, res) => {
  const input = z.object({ username }).parse(req.body);
  const me = req.user.id;
  requireThat(input.username !== req.user.username, 400, '不能添加自己为好友');
  const target = await one(db, 'SELECT id,username FROM accounts WHERE username=$1', [input.username]);
  requireThat(target, 404, '未找到该用户');
  const { status, targets } = await db.transaction(async tx => {
    await lockFriendshipPair(tx, me, target.id);
    const existing = await one(tx, `SELECT requester,status FROM friendships WHERE ${friendshipPair}
      ORDER BY (status='accepted') DESC, (requester=$2) DESC LIMIT 1`, [me, target.id]);
    requireThat(existing?.status !== 'accepted', 409, '你们已经是好友了');
    if (existing?.requester === target.id) {
      await tx.query("UPDATE friendships SET status='accepted',updated_at=now() WHERE requester=$2 AND addressee=$1", [me, target.id]);
      return { status: 'accepted', targets: [me, target.id] };
    }
    if (existing) return { status: 'pending', targets: [] };
    await tx.query("INSERT INTO friendships (requester,addressee,status) VALUES ($1,$2,'pending')", [me, target.id]);
    return { status: 'pending', targets: [target.id] };
  });
  notify(targets);
  res.json({ status, username: target.username });
});
app.post('/api/friends/respond', async (req, res) => {
  const input = z.object({ username, action: z.enum(['accept', 'reject']) }).parse(req.body);
  const me = req.user.id;
  const target = await one(db, 'SELECT id FROM accounts WHERE username=$1', [input.username]);
  requireThat(target, 404, '未找到待处理的好友请求');
  const accepted = input.action === 'accept';
  await db.transaction(async tx => {
    await lockFriendshipPair(tx, me, target.id);
    const mutation = accepted ? "UPDATE friendships SET status='accepted',updated_at=now()" : 'DELETE FROM friendships';
    const row = await one(tx, `${mutation} WHERE requester=$1 AND addressee=$2 AND status='pending' RETURNING requester`, [target.id, me]);
    requireThat(row, 404, '未找到待处理的好友请求');
  });
  notify(accepted ? [me, target.id] : [target.id]);
  res.json({ status: accepted ? 'accepted' : 'rejected' });
});
async function removeFriend(req, res) {
  const name = username.parse(req.params.username ?? req.body?.username);
  const me = req.user.id;
  const target = await one(db, 'SELECT id FROM accounts WHERE username=$1', [name]);
  if (target) {
    await db.transaction(async tx => {
      await lockFriendshipPair(tx, me, target.id);
      await tx.query(`DELETE FROM friendships WHERE ${friendshipPair}`, [me, target.id]);
    });
    notify([me, target.id]);
  }
  res.json({});
}
app.post('/api/friends/remove', removeFriend);
app.delete('/api/friends/:username', removeFriend);

const access = `SELECT d.*, ${dataBytes} AS data_bytes, CASE WHEN owner=$2 THEN 'owner' ELSE m.role END AS role
  FROM documents d LEFT JOIN members m ON m.doc=d.id AND m.account=$2
  WHERE d.id=$1 AND (owner=$2 OR m.role IS NOT NULL)`;
async function load(tx, id, account, lock = false) {
  const doc = await one(tx, access + (lock ? ' FOR UPDATE OF d' : ''), [z.uuid().parse(id), account]);
  requireThat(doc, 404, '行程不存在或访问权限已取消');
  return doc;
}
async function audience(tx, doc) {
  const result = await tx.query('SELECT account FROM members WHERE doc=$1', [doc.id]);
  return [doc.owner, ...result.rows.map(row => row.account)];
}
function sample(items, max) {
  if (items.length <= max) return items;
  return Array.from({ length: max }, (_, i) => items[Math.round(i * (items.length - 1) / (max - 1))]);
}
function previewCoord([lng, lat]) {
  return [lng < -180 || lng > 180 ? ((lng + 180) % 360 + 360) % 360 - 180 : lng, lat];
}
function summarizeProject({ data, ...row }, tileBytes) {
  const { nodes, routes } = data;
  const style = data.styleConfig ?? data.style;
  const byId = new Map(nodes.map(node => [node.id, [node.lng, node.lat]]));
  const preview = {
    nodes: sample(nodes, 24).map(node => {
      const [lng, lat] = previewCoord([node.lng, node.lat]);
      return { lng, lat, major: node.tier === 'major' };
    }),
    routes: sample(routes, 24).map(route => {
      const coords = route.rawCoords?.length > 1 ? route.rawCoords :
        [byId.get(route.fromId), ...(route.viaPoints ?? []), byId.get(route.toId)].filter(Boolean);
      return sample(coords, 12).map(previewCoord);
    }),
  };
  const maxDay = Math.max(1, ...nodes.map(node => node.day ?? 1), ...routes.map(route => route.day ?? 1));
  const override = style?.hud?.daysOverride;
  const days = nodes.length || routes.length ? (Number.isFinite(override) && override >= 1 ? Math.trunc(override) : maxDay) : 0;
  return { ...row, node_count: nodes.length, days, theme_id: style?.themeId || 'hokuriku-gold',
    tile_bytes: tileBytes, total_bytes: row.data_bytes + tileBytes, preview };
}
app.get('/api/projects', async (req, res) => {
  const { id, username, role } = req.user;
  const { rows } = await db.query(`SELECT d.id,shared,data->>'title' AS title,updated_at,d.data,${dataBytes} AS data_bytes,
      CASE WHEN owner=$1 THEN 'owner' ELSE m.role END AS role,
      jsonb_array_length(data->'routes') AS count, a.username AS creator
    FROM documents d JOIN accounts a ON a.id=d.owner
    LEFT JOIN members m ON m.doc=d.id AND m.account=$1
    WHERE owner=$1 OR m.role IS NOT NULL ORDER BY updated_at DESC`, [id]);
  const [tiles, storage] = await Promise.all([
    tileManager.getProjectsTileBytes(rows.map(row => row.id)), getAccountStorage(id),
  ]);
  res.json({ username, role, storage, projects: rows.map(row => summarizeProject(row, tiles.get(row.id).bytes)) });
});
app.post('/api/projects', async (req, res) => {
  const data = validateGraph(project.parse(req.body));
  const id = randomUUID();
  await withStorageLock(async () => {
    await checkQuota(db, req.user.id, await documentBytes(db, data));
    await db.query('INSERT INTO documents (id,owner,shared,data) VALUES ($1,$2,false,$3)',
      [id, req.user.id, JSON.stringify(data)]);
  });
  if ((data.nodes?.length ?? 0) > 0 || (data.routes?.length ?? 0) > 0) {
    tileManager.scheduleProjectSync(id, data, undefined, tileOptions(req.user.id));
  }
  notify([req.user.id]);
  res.json({ id });
});
app.get('/api/projects/:id', async (req, res) => {
  const account = req.user.id;
  const doc = await load(db, req.params.id, account);
  const links = await db.query(`SELECT d.id,d.data,l.day FROM links l JOIN documents d ON d.id=l.segment
    LEFT JOIN members m ON m.doc=d.id AND m.account=$2 WHERE l.project=$1
    AND (d.owner=$2 OR m.role IS NOT NULL) ORDER BY d.id`, [doc.id, account]);
  const members = doc.shared && doc.role === 'owner'
    ? (await db.query(`SELECT username,members.role FROM members JOIN accounts ON account=id
      WHERE doc=$1 ORDER BY username`, [doc.id])).rows : [];
  res.json({ id: doc.id, shared: doc.shared, revision: doc.revision, data: doc.data,
    role: doc.role, links: links.rows, members });
});

// Serialize a document's modifications, including permission changes, on the same row.
function mutate(path, operation) {
  app.post('/api/projects/:id' + path, async (req, res) => {
    const account = req.user.id;
    const outcome = await withStorageLock(() => db.transaction(async tx => {
      const doc = await load(tx, req.params.id, account, true);
      requireThat(doc.role === 'owner' || (doc.role === 'editor' && path === '/save'), 403, '没有编辑权限');
      const targets = await audience(tx, doc);
      const syncs = [];
      const response = await operation(tx, doc, req.body, targets, syncs);
      return { targets, response, syncs, owner: doc.owner };
    }));
    notify(outcome.targets);
    for (const item of outcome.syncs) {
      tileManager.scheduleProjectSync(item.id, item.data, undefined, tileOptions(outcome.owner));
    }
    res.json(outcome.response);
  });
}
function checkVersion(doc, body) {
  requireThat(doc.revision === revision.parse(body.base), 409, '行程已在其他窗口更新');
}
async function update(tx, doc, data, clocks = {}) {
  await tx.query(`UPDATE documents SET revision=revision+1,data=$2,clocks=$3,updated_at=now()
    WHERE id=$1`, [doc.id, JSON.stringify(data), JSON.stringify(clocks)]);
  return { revision: doc.revision + 1 };
}
async function updateWithQuota(tx, doc, data, clocks = {}) {
  const bytes = await documentBytes(tx, data, clocks);
  await checkQuota(tx, doc.owner, Math.max(0, bytes - doc.data_bytes));
  return update(tx, doc, data, clocks);
}
mutate('/save', async (tx, doc, body, _targets, syncs) => {
  if (!doc.shared) {
    checkVersion(doc, body);
    const saved = validateGraph(project.parse(body.data));
    const result = await updateWithQuota(tx, doc, saved);
    syncs.push({ id: doc.id, data: saved });
    return result;
  }
  const next = applyEdits(doc, body);
  const result = await updateWithQuota(tx, doc, next.data, next.clocks);
  syncs.push({ id: doc.id, data: next.data });
  // Include the canonical graph when another edit landed while this tab was editing.
  if (body.base !== doc.revision) return { ...result, merged: next.data };
  return result;
});
mutate('/rename', async (tx, doc, body) => {
  const { title } = z.object({ title: z.string().trim().min(1).max(120) }).parse(body);
  const clocks = doc.shared ? { ...doc.clocks, 'title/title': doc.revision + 1 } : doc.clocks;
  await updateWithQuota(tx, doc, { ...doc.data, title }, clocks);
  return { id: doc.id, title };
});
mutate('/share', async (tx, doc, body, _targets, syncs) => {
  requireThat(!doc.shared, 400, '请从个人行程中选择路段');
  checkVersion(doc, body);
  const { personal, segment } = extractSegment(doc.data, body);
  await checkQuota(tx, doc.owner, await documentBytes(tx, segment));
  const id = randomUUID();
  await tx.query('INSERT INTO documents (id,owner,shared,data) VALUES ($1,$2,true,$3)',
    [id, doc.owner, JSON.stringify(segment)]);
  await tx.query('INSERT INTO links(project,segment) VALUES ($1,$2)', [doc.id, id]);
  await update(tx, doc, personal);
  syncs.push({ id, data: segment }, { id: doc.id, data: personal });
  return { id };
});
mutate('/members', async (tx, doc, body, targets) => {
  requireThat(doc.shared, 400, '仅可邀请成员加入共享路线');
  const input = z.object({ username, role: z.enum(['editor','viewer']).nullable() }).parse(body);
  const member = await one(tx, 'SELECT id FROM accounts WHERE username=$1', [input.username]);
  requireThat(member && member.id !== doc.owner, 400, '请输入其他已注册用户的用户名');
  targets.push(member.id);
  if (input.role) {
    await tx.query(`INSERT INTO members VALUES ($1,$2,$3) ON CONFLICT(doc,account)
      DO UPDATE SET role=EXCLUDED.role`, [doc.id, member.id, input.role]);
  } else {
    await tx.query('DELETE FROM members WHERE doc=$1 AND account=$2', [doc.id, member.id]);
    await tx.query(`DELETE FROM links WHERE segment=$1 AND project IN
      (SELECT id FROM documents WHERE owner=$2)`, [doc.id, member.id]);
  }
  return {};
});
mutate('/links', async (tx, doc, body) => {
  requireThat(!doc.shared, 400, '请选择个人行程');
  checkVersion(doc, body);
  const { id, day, remove } = z.object({
    id: z.uuid(), day: z.int().min(1).max(365).nullable(), remove: z.boolean().optional(),
  }).parse(body);
  if (remove) {
    await tx.query('DELETE FROM links WHERE project=$1 AND segment=$2', [doc.id, id]);
  } else {
    requireThat(id !== doc.id, 400, '请选择共享路线');
    const segment = await load(tx, id, doc.owner, true);
    requireThat(segment.shared, 400, '请选择共享路线');
    await tx.query(`INSERT INTO links VALUES ($1,$2,$3) ON CONFLICT(project,segment)
      DO UPDATE SET day=EXCLUDED.day`, [doc.id, id, day]);
  }
  return update(tx, doc, doc.data);
});

app.delete('/api/projects/:id', async (req, res) => {
  const account = req.user.id;
  const targets = await withStorageLock(async () => {
    const outcome = await db.transaction(async tx => {
      const doc = await load(tx, req.params.id, account, true);
      requireThat(doc.role === 'owner', 403, '仅所有者可删除行程');
      const targets = await audience(tx, doc);
      if (doc.shared) {
        const linkers = await tx.query(
          'SELECT DISTINCT d.owner FROM links l JOIN documents d ON d.id=l.project WHERE l.segment=$1',
          [doc.id]
        );
        for (const row of linkers.rows) targets.push(row.owner);
      }
      const tileKeys = await tileManager.releaseProjectTiles(doc.id, tx);
      await tx.query('DELETE FROM members WHERE doc=$1', [doc.id]);
      await tx.query('DELETE FROM links WHERE project=$1 OR segment=$1', [doc.id]);
      await tx.query('DELETE FROM documents WHERE id=$1', [doc.id]);
      return { targets, tileKeys };
    });
    await tileManager.gcOrphanTiles(outcome.tileKeys);
    return outcome.targets;
  });
  notify(targets);
  res.json({});
});

const tileCacheViewportSchema = z.object({
  viewport: z.object({
    center: z.tuple([z.number().finite(), z.number().finite()]),
    zoom: z.number().finite(),
  }).optional(),
}).optional();

app.get('/api/projects/:id/tiles', async (req, res) => {
  const doc = await load(db, req.params.id, req.user.id);
  res.json(await tileManager.getProjectTileStatus(doc.id));
});

app.post('/api/projects/:id/tiles/cache', async (req, res) => {
  const doc = await load(db, req.params.id, req.user.id);
  requireThat(doc.role === 'owner' || doc.role === 'editor', 403, '没有编辑权限');
  const parsed = tileCacheViewportSchema.parse(req.body ?? {});
  const viewport = parsed?.viewport;
  const storage = await getAccountStorage(doc.owner);
  if (storage.used_bytes >= storage.quota_bytes) throw quotaError(storage, '个人存储空间已满，无法继续缓存底图');
  const options = tileOptions(doc.owner);
  if (req.query.wait === '1') {
    return res.json(await tileManager.syncProjectTiles(doc.id, doc.data, viewport, options));
  }
  void tileManager.syncProjectTiles(doc.id, doc.data, viewport, options).catch(() => {});
  res.json(await tileManager.getProjectTileStatus(doc.id));
});

app.get('/api/tiles/planet', async (req, res) => {
  const publicBaseUrl = `${req.protocol}://${req.get('host')}/api/tiles`;
  const planet = await tileManager.getPlanetJson(publicBaseUrl);
  res.set('Cache-Control', 'private, max-age=3600');
  res.json(planet);
});

function sendTile(res, result, cacheControl) {
  res.set('Cache-Control', cacheControl);
  if (result.status === 204 || !result.buf) {
    return res.status(204).end();
  }
  res.set('Content-Type', 'application/x-protobuf');
  if (isGzip(result.buf)) res.set('Content-Encoding', 'gzip');
  res.status(200).send(result.buf);
}

app.get('/api/tiles/pbf/:z/:x/:y.pbf', async (req, res) => {
  const key = pbfKey(req.params.z, req.params.x, req.params.y);
  sendTile(res, await tileManager.getTile(key), 'private, max-age=86400');
});

app.get('/api/tiles/fonts/:fontstack/:range.pbf', async (req, res) => {
  const key = fontKey(req.params.fontstack, req.params.range);
  sendTile(res, await tileManager.getTile(key), 'private, max-age=604800');
});

app.use((err, req, res, next) => {
  if (err instanceof z.ZodError) return res.status(400).json({ error: '请检查输入或工程数据格式' });
  if (err.code === '23505') return res.status(409).json({ error: '记录已存在' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: '无效的 JSON' });
  if (err.code === 'QUOTA_EXCEEDED') return res.status(413).json({ error: err.message, code: err.code, storage: err.storage });
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
  console.error('Request failed', err.code, err.name);
  res.status(500).json({ error: '服务器暂时无法保存，请重试' });
});
app.get(['/', '/index.html'], async (req, res) => {
  const html = await readFile(dist + 'index.html', 'utf8');
  res.set('Cache-Control', 'no-store').type('html').send(html.replace('<body ', '<body data-cloud '));
});
app.use(express.static(dist));

server.on('close', () => {
  tileManager?.close();
});

let shuttingDown = false;
server.listen(port, '127.0.0.1', async () => {
  try {
    const opened = await openDatabase();
    await ensureAdminBootstrap(opened);
    const cacheDir = opened.tileCacheDir || resolveTileCacheDir();
    tileManager = createTileManager({ db: opened, cacheDir, withStorageLock });
    const cover = await ensureCoverAsset(opened);
    db = opened;
    // Existing node:test fixtures exercise RAM-only browsing and must start with an empty tile cache.
    const skipCoverWarm = process.env.ROUTEMAP_SKIP_COVER_WARM ?? (process.env.NODE_TEST_CONTEXT ? '1' : '0');
    if (cover && skipCoverWarm !== '1') {
      void tileManager.syncCoverTiles(cover).catch(error => {
        if (!shuttingDown) console.warn('Cover tile warm-up failed:', error.message);
      });
    }
    const address = server.address();
    process.send?.(address.port);
    console.log('RouteMap Studio ready on 127.0.0.1:' + address.port);
  } catch (error) {
    console.error('Database initialization failed:', error.message);
    process.exit(1);
  }
});
async function shutdown() {
  shuttingDown = true;
  tileManager?.close();
  server.close();
  for (const socket of sockets.clients) socket.terminate();
  await db?.close();
  process.exit(0);
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
