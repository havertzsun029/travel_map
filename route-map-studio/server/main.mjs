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
import { buildFootprintProject, dedupeIds } from './footprints.mjs';
import {
  applyEdits, applyProjectPatch, extractSegment, project, projectBaselineClock, requireThat, validateGraph,
} from './graph.mjs';
import { createTileManager, fontKey, isGzip, pbfKey } from './tiles.mjs';

const app = express();
const server = createServer(app);
const sockets = new WebSocketServer({ server, path: '/live', maxPayload: 256 });
const port = Number(process.env.PORT ?? 5180);
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const derive = promisify(scrypt);
const digest = token => createHash('sha256').update(token).digest('hex');
const username = z.string().trim().toLowerCase().regex(/^[\p{L}\p{N}_.-]{2,32}$/u);
const openRegistration = process.env.ROUTEMAP_REGISTRATION === 'open';
const credentials = z.object({ username, password: z.string().min(8).max(128) });
const revision = z.int().positive();
const adminUsernames = (process.env.ADMIN_USERNAMES ?? '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
const defaultQuota = 2147483648;
const quotaValue = z.int().min(1024).max(1099511627776);
const MAX_WISHES_PER_ACCOUNT = 100;
const MAX_PENDING_INVITATIONS = 50;
const MAX_VISITS_PER_PROJECT = 200;

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= days;
}
function isClockTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
const scheduleInput = z.object({
  phase: z.enum(['planning', 'traveling', 'completed']).nullable(),
  startDate: z.string().refine(isCalendarDate, { message: '开始日期无效' }).nullable(),
  endDate: z.string().refine(isCalendarDate, { message: '结束日期无效' }).nullable(),
});
const visitFields = {
  nodeId: z.string().min(1).max(140).nullable(),
  title: z.string().trim().min(1).max(100),
  date: z.string().refine(isCalendarDate, { message: '日期无效' }).nullable(),
  startTime: z.string().refine(isClockTime, { message: '开始时间无效' }).nullable(),
  endTime: z.string().refine(isClockTime, { message: '结束时间无效' }).nullable(),
  note: z.string().max(2000),
  done: z.boolean(),
};
function validVisitTimes(value) {
  if (value.endTime && !value.startTime) return false;
  if (value.startTime && value.endTime && value.endTime <= value.startTime) return false;
  return true;
}
const visitCreateInput = z.object(visitFields).refine(validVisitTimes, { message: '结束时间无效' });
const visitUpdateInput = z.object({ ...visitFields, revision }).refine(validVisitTimes, { message: '结束时间无效' });
const wishInput = z.object({
  name: z.string().trim().min(1).max(100),
  note: z.string().max(500),
});
const invitationInput = z.object({
  projectId: z.uuid(),
  username,
  role: z.enum(['editor', 'viewer']),
});
const invitationActionInput = z.object({
  action: z.enum(['accept', 'decline', 'cancel']),
});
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
app.post('/api/register', (req, res) => authenticateAccount(req, res, true));
app.post('/api/login', (req, res) => authenticateAccount(req, res, false));

async function authenticateAccount(req, res, register) {
  const invite = req.body?.invite;
  if (register && !openRegistration) {
    requireThat(typeof invite === 'string' && /^[a-f0-9]{64}$/.test(invite), 403, '无法创建账号');
  }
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
  const account = await one(db, 'SELECT * FROM accounts WHERE username=$1', [input.username]);
  const salt = account?.password_hash.split(':')[0] ?? randomBytes(16).toString('hex');
  const hash = await derive(input.password, salt, 64);
  const token = randomBytes(32).toString('hex');
  const id = account?.id ?? randomUUID();
  const role = await db.transaction(async tx => {
    let currentRole;
    if (register) {
      await tx.query('LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE');
      if (!openRegistration) {
        const redeemed = await one(tx, `DELETE FROM signup_invites WHERE digest=$1 AND expires_at>now()
          AND issuer IN (SELECT id FROM accounts WHERE role='admin') RETURNING issuer`, [digest(invite)]);
        requireThat(redeemed, 403, '链接无效、已使用或已过期，请联系管理员');
        requireThat(!adminUsernames.includes(input.username), 409, '用户名已被保留');
      }
      requireThat(!await one(tx, 'SELECT id FROM accounts WHERE username=$1', [input.username]), 409, '用户名已被使用');
      const admin = adminUsernames.length === 0 && await one(tx, "SELECT id FROM accounts WHERE role='admin' LIMIT 1");
      currentRole = openRegistration && (adminUsernames.includes(input.username) || (!adminUsernames.length && !admin)) ? 'admin' : 'user';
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
}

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

const visitColumns = `vs.id,vs.revision,vs.node_id,vs.title,vs.date::text AS date,
  vs.start_time,vs.end_time,vs.note,vs.done`;
const visitJsonb = `jsonb_build_object(
  'id',vs.id,'revision',vs.revision,'nodeId',vs.node_id,'title',vs.title,
  'date',vs.date::text,'startTime',vs.start_time,'endTime',vs.end_time,
  'note',vs.note,'done',vs.done)`;
const visitByteLength = `octet_length((${visitJsonb})::text)`;
const projectVisitBytes = `(SELECT COALESCE(SUM(${visitByteLength}),0)::int
  FROM visits vs WHERE vs.project=d.id)`;
function visitFromRow(row) {
  return {
    id: row.id,
    revision: Number(row.revision),
    nodeId: row.node_id ?? null,
    title: row.title,
    date: row.date ?? null,
    startTime: row.start_time ?? null,
    endTime: row.end_time ?? null,
    note: row.note,
    done: Boolean(row.done),
  };
}
async function visitRecordBytes(conn, visit) {
  const row = await one(conn, `SELECT octet_length(jsonb_build_object(
    'id',$1::uuid,'revision',$2::int,'nodeId',$3::text,'title',$4::text,
    'date',$5::text,'startTime',$6::text,'endTime',$7::text,
    'note',$8::text,'done',$9::boolean)::text) AS bytes`, [
    visit.id, visit.revision, visit.nodeId, visit.title, visit.date,
    visit.startTime, visit.endTime, visit.note, visit.done,
  ]);
  return Number(row.bytes);
}
const dataBytes = 'octet_length(d.data::text) + octet_length(d.clocks::text)';
const projectStorage = `SELECT COALESCE(SUM(${dataBytes} + ${projectVisitBytes}),0)::bigint AS project_bytes,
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
app.post('/api/admin/signup-invites', async (req, res) => {
  const invite = randomBytes(32).toString('hex');
  await db.query('DELETE FROM signup_invites WHERE expires_at<=now()');
  await db.query("INSERT INTO signup_invites VALUES ($1,$2,now()+interval '7 days')", [digest(invite), req.user.id]);
  res.json({ invite });
});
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
async function lockAdmin(tx, id) {
  await tx.query('LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE');
  const actor = await one(tx, 'SELECT role FROM accounts WHERE id=$1', [id]);
  requireThat(actor?.role === 'admin', 403, '需要管理员权限');
}

app.post('/api/admin/users', async (req, res) => {
  const parsed = credentials.safeParse(req.body);
  requireThat(parsed.success, 400, '用户名为 2–32 位字母、汉字、数字或 _.-，密码为 8–128 位');
  const { username, password } = parsed.data;
  requireThat(!adminUsernames.includes(username), 409, '用户名已被保留');
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(password, salt, 64);
  const user = await db.transaction(async tx => {
    await lockAdmin(tx, req.user.id);
    requireThat(!await one(tx, 'SELECT id FROM accounts WHERE username=$1', [username]), 409, '用户名已被使用');
    return one(tx, `INSERT INTO accounts (id,username,password_hash,role,storage_quota_bytes)
      VALUES ($1,$2,$3,'user',$4) RETURNING id,username,role`,
      [randomUUID(), username, salt + ':' + hash.toString('hex'), await getDefaultQuota(tx)]);
  });
  res.json(user);
});

app.delete('/api/admin/users/:id', async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  await db.transaction(async tx => {
    await lockAdmin(tx, req.user.id);
    const target = await one(tx, 'SELECT username,role FROM accounts WHERE id=$1 FOR UPDATE', [id]);
    requireThat(target, 404, '未找到该用户');
    requireThat(id !== req.user.id && target.role !== 'admin' && !adminUsernames.includes(target.username),
      403, '不能删除本人或管理员');
    requireThat(req.body?.username === target.username, 400, '请准确输入要删除的用户名');
    requireThat(!await one(tx, 'SELECT id FROM documents WHERE owner=$1 LIMIT 1', [id]),
      409, '该用户仍拥有项目，请先由本人备份并处理项目');
    await tx.query('DELETE FROM sessions WHERE account=$1', [id]);
    await tx.query('DELETE FROM members WHERE account=$1', [id]);
    await tx.query('DELETE FROM accounts WHERE id=$1', [id]);
  });
  for (const socket of sockets.clients) {
    if (socket.account === id) socket.close(4001);
    else if (socket.readyState === 1) socket.send('refresh');
  }
  res.json({ id });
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
    await lockAdmin(tx, req.user.id);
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

app.get('/api/wishes', async (req, res) => {
  const { rows } = await db.query(
    'SELECT id,name,note FROM wishes WHERE account=$1 ORDER BY created_at,id', [req.user.id]);
  res.json({ wishes: rows.map(({ id, name, note }) => ({ id, name, note })) });
});
app.post('/api/wishes', async (req, res) => {
  const input = wishInput.parse(req.body);
  const account = req.user.id;
  await db.transaction(async tx => {
    await tx.query('SELECT id FROM accounts WHERE id=$1 FOR NO KEY UPDATE', [account]);
    const { count } = await one(tx, 'SELECT COUNT(*)::int AS count FROM wishes WHERE account=$1', [account]);
    requireThat(count < MAX_WISHES_PER_ACCOUNT, 409, '愿望清单数量已达上限');
    await tx.query('INSERT INTO wishes (id,account,name,note) VALUES ($1,$2,$3,$4)',
      [randomUUID(), account, input.name, input.note]);
  });
  res.json({ ok: true });
});
app.post('/api/wishes/:id', async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const input = wishInput.parse(req.body);
  const row = await one(db, `UPDATE wishes SET name=$3,note=$4,updated_at=now()
    WHERE id=$1 AND account=$2 RETURNING id`, [id, req.user.id, input.name, input.note]);
  requireThat(row, 404, '愿望不存在');
  res.json({ ok: true });
});
app.delete('/api/wishes/:id', async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const row = await one(db, 'DELETE FROM wishes WHERE id=$1 AND account=$2 RETURNING id', [id, req.user.id]);
  requireThat(row, 404, '愿望不存在');
  res.json({ ok: true });
});

function checkInvitationActor(inv, me, action) {
  requireThat(inv.inviter === me || inv.invitee === me, 404, '邀请不存在或已失效');
  if (action === 'cancel') {
    requireThat(inv.inviter === me, 403, '仅邀请人可撤回邀请');
  } else {
    requireThat(inv.invitee === me, 403, '仅受邀用户可处理邀请');
  }
}

app.get('/api/invitations', async (req, res) => {
  const { rows } = await db.query(`SELECT i.id,i.project,i.inviter,i.invitee,i.role,
      a1.username AS from_username,a2.username AS to_username,
      COALESCE(d.data->>'title','') AS title
    FROM invitations i
    JOIN documents d ON d.id=i.project
    JOIN accounts a1 ON a1.id=i.inviter
    JOIN accounts a2 ON a2.id=i.invitee
    WHERE i.invitee=$1 OR i.inviter=$1
    ORDER BY i.created_at DESC,i.id`, [req.user.id]);
  const incoming = [];
  const outgoing = [];
  for (const row of rows) {
    const item = {
      id: row.id, projectId: row.project, title: row.title,
      from: row.from_username, to: row.to_username, role: row.role,
    };
    if (row.invitee === req.user.id) incoming.push(item);
    else outgoing.push(item);
  }
  res.json({ incoming, outgoing });
});
app.post('/api/invitations', async (req, res) => {
  const input = invitationInput.parse(req.body);
  const me = req.user.id;
  requireThat(input.username !== req.user.username, 400, '不能邀请自己');
  const target = await one(db, 'SELECT id,username FROM accounts WHERE username=$1', [input.username]);
  requireThat(target, 404, '未找到该用户');
  requireThat(target.id !== me, 400, '不能邀请自己');
  const targets = await db.transaction(async tx => {
    await tx.query('SELECT id FROM accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE',
      [[me, target.id]]);
    const doc = await load(tx, input.projectId, me, true);
    requireThat(doc.role === 'owner', 403, '仅所有者可发送邀请');
    requireThat(!doc.shared, 400, '仅完整项目可发送邀请');
    const access = await accessInfo(tx, doc, target.id);
    requireThat(!access.role, 409, '对方已有访问权限');
    const existing = await one(tx,
      'SELECT id FROM invitations WHERE project=$1 AND invitee=$2', [doc.id, target.id]);
    requireThat(!existing, 409, '已有待处理的邀请');
    const outgoing = await one(tx,
      'SELECT COUNT(*)::int AS count FROM invitations WHERE inviter=$1', [me]);
    requireThat(outgoing.count < MAX_PENDING_INVITATIONS, 409, '待处理邀请数量已达上限');
    const incoming = await one(tx,
      'SELECT COUNT(*)::int AS count FROM invitations WHERE invitee=$1', [target.id]);
    requireThat(incoming.count < MAX_PENDING_INVITATIONS, 409, '待处理邀请数量已达上限');
    await tx.query(`INSERT INTO invitations (id,project,inviter,invitee,role)
      VALUES ($1,$2,$3,$4,$5)`, [randomUUID(), doc.id, me, target.id, input.role]);
    return [me, target.id];
  });
  notify(targets);
  res.json({ ok: true });
});
app.post('/api/invitations/:id', async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const { action } = invitationActionInput.parse(req.body);
  const me = req.user.id;
  const targets = await db.transaction(async tx => {
    const snapshot = await one(tx,
      'SELECT id,project,inviter,invitee,role FROM invitations WHERE id=$1', [id]);
    requireThat(snapshot, 404, '邀请不存在或已失效');
    checkInvitationActor(snapshot, me, action);
    if (action === 'accept') {
      const doc = await one(tx,
        'SELECT id,owner,shared,parent_id FROM documents WHERE id=$1 FOR UPDATE', [snapshot.project]);
      requireThat(doc, 404, '邀请不存在或已失效');
      const subtree = await lockSubtree(tx, doc.id);
      const inv = await one(tx,
        'SELECT id,project,inviter,invitee,role FROM invitations WHERE id=$1 FOR UPDATE', [id]);
      requireThat(inv && inv.project === doc.id, 404, '邀请不存在或已失效');
      checkInvitationActor(inv, me, action);
      requireThat(!doc.shared, 409, '邀请已失效');
      requireThat(doc.owner === inv.inviter, 409, '邀请已失效');
      const existing = await accessInfo(tx, doc, inv.invitee);
      requireThat(!existing.role, 409, '你已拥有该项目访问权限');
      await tx.query('INSERT INTO members (doc,account,role) VALUES ($1,$2,$3)',
        [doc.id, inv.invitee, inv.role]);
      await tx.query('DELETE FROM invitations WHERE invitee=$1 AND project=ANY($2::uuid[])',
        [inv.invitee, subtree]);
      const affected = await affectedAccounts(tx, [doc]);
      return [...new Set([inv.inviter, inv.invitee, ...affected])];
    }
    const doc = await one(tx, 'SELECT id FROM documents WHERE id=$1 FOR UPDATE', [snapshot.project]);
    requireThat(doc, 404, '邀请不存在或已失效');
    const inv = await one(tx,
      'SELECT id,project,inviter,invitee,role FROM invitations WHERE id=$1 FOR UPDATE', [id]);
    requireThat(inv && inv.project === doc.id, 404, '邀请不存在或已失效');
    checkInvitationActor(inv, me, action);
    await tx.query('DELETE FROM invitations WHERE id=$1', [id]);
    return [inv.inviter, inv.invitee];
  });
  notify(targets);
  res.json({ ok: true });
});

const roleRank = { viewer: 1, editor: 2 };

async function docStub(tx, id) {
  return one(tx, 'SELECT id,owner,shared,parent_id FROM documents WHERE id=$1', [z.uuid().parse(id)]);
}
async function ancestorStubs(tx, doc) {
  const chain = [];
  const seen = new Set([doc.id]);
  let current = doc;
  while (current?.parent_id && !seen.has(current.parent_id)) {
    const parent = await docStub(tx, current.parent_id);
    if (!parent) break;
    chain.push(parent);
    seen.add(parent.id);
    current = parent;
  }
  return chain;
}
// Effective permission combines direct membership on this document with the
// highest role inherited from its ancestor chain. Descendants never grant
// access upward or sideways.
async function accessInfo(tx, doc, account) {
  const ancestors = await ancestorStubs(tx, doc);
  const chainIds = [doc.id, ...ancestors.map(item => item.id)];
  const { rows } = await tx.query(
    'SELECT doc,role FROM members WHERE account=$1 AND doc=ANY($2::uuid[])', [account, chainIds]);
  const byDoc = new Map(rows.map(row => [row.doc, row.role]));
  if (doc.owner === account) {
    return { ancestors, byDoc, role: 'owner', directRole: null, inheritedRole: null };
  }
  const directRole = byDoc.get(doc.id) ?? null;
  let inheritedRole = null;
  for (let i = 1; i < chainIds.length; i++) {
    const role = byDoc.get(chainIds[i]);
    if (role && (!inheritedRole || roleRank[role] > roleRank[inheritedRole])) inheritedRole = role;
  }
  let role = inheritedRole;
  if (directRole && (!role || roleRank[directRole] > roleRank[role])) role = directRole;
  return { ancestors, byDoc, role, directRole, inheritedRole };
}
async function load(tx, id, account, lock = false) {
  const doc = await one(tx, `SELECT d.id,d.owner,d.shared,d.parent_id,d.anchor_node_id,d.data,d.clocks,d.revision,d.updated_at,
    d.phase,d.start_date::text AS start_date,d.end_date::text AS end_date,
    ${dataBytes} AS data_bytes FROM documents d
    WHERE d.id=$1${lock ? ' FOR UPDATE' : ''}`, [z.uuid().parse(id)]);
  requireThat(doc, 404, '行程不存在或访问权限已取消');
  const info = await accessInfo(tx, doc, account);
  requireThat(info.role, 404, '行程不存在或访问权限已取消');
  return Object.assign(doc, info);
}
async function rootOf(tx, doc) {
  const ancestors = await ancestorStubs(tx, doc);
  return ancestors.length ? ancestors[ancestors.length - 1].id : doc.id;
}
async function descendantRows(tx, rootId) {
  const { rows } = await tx.query(`WITH RECURSIVE tree(id) AS (
    SELECT id FROM documents WHERE id=$1 AND shared=false
    UNION ALL
    SELECT d.id FROM documents d JOIN tree t ON d.parent_id=t.id WHERE d.shared=false
  ) SELECT d.id,d.owner,d.shared,d.parent_id,d.data FROM documents d JOIN tree t ON d.id=t.id`, [rootId]);
  return rows;
}
async function treeDocIds(tx, doc) {
  const rootId = await rootOf(tx, doc);
  const { rows } = await tx.query(`WITH RECURSIVE tree(id) AS (
    SELECT id FROM documents WHERE id=$1
    UNION ALL
    SELECT d.id FROM documents d JOIN tree t ON d.parent_id=t.id
  ) SELECT id FROM tree`, [rootId]);
  return rows.map(row => row.id);
}
async function subtreeDocIds(tx, docId) {
  const { rows } = await tx.query(`WITH RECURSIVE tree(id) AS (
    SELECT id FROM documents WHERE id=$1
    UNION
    SELECT d.id FROM documents d JOIN tree t ON d.parent_id=t.id
  ) SELECT id FROM tree ORDER BY id`, [z.uuid().parse(docId)]);
  return rows.map(row => row.id);
}
async function lockSubtree(tx, docId) {
  const ids = await subtreeDocIds(tx, docId);
  if (ids.length) {
    await tx.query('SELECT id FROM documents WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
  }
  return ids;
}
async function affectedAccounts(tx, docs) {
  const accountIds = new Set();
  const treeIds = new Set();
  for (const doc of docs) {
    if (!doc) continue;
    for (const id of await treeDocIds(tx, doc)) treeIds.add(id);
  }
  if (!treeIds.size) return [];
  const ids = [...treeIds];
  const addTreeAccounts = async docIds => {
    const { rows: owners } = await tx.query(
      'SELECT DISTINCT owner FROM documents WHERE id=ANY($1::uuid[])', [docIds]);
    for (const row of owners) accountIds.add(row.owner);
    const { rows: members } = await tx.query(
      'SELECT DISTINCT account FROM members WHERE doc=ANY($1::uuid[])', [docIds]);
    for (const row of members) accountIds.add(row.account);
  };
  await addTreeAccounts(ids);
  // Any project whose read-only overlay can include one of these documents
  // (old shared segment links or new project references) must refresh too.
  const { rows: oldTargets } = await tx.query(
    'SELECT DISTINCT project FROM links WHERE segment=ANY($1::uuid[])', [ids]);
  const { rows: refTargets } = await tx.query(
    'SELECT DISTINCT project FROM project_references WHERE source=ANY($1::uuid[])', [ids]);
  const externalIds = new Set([...oldTargets, ...refTargets].map(row => row.project));
  if (externalIds.size) {
    const { rows: externalDocs } = await tx.query(
      'SELECT id,owner,shared,parent_id FROM documents WHERE id=ANY($1::uuid[])', [[...externalIds]]);
    const externalTree = new Set();
    for (const doc of externalDocs) {
      for (const id of await treeDocIds(tx, doc)) externalTree.add(id);
    }
    if (externalTree.size) await addTreeAccounts([...externalTree]);
  }
  return [...accountIds];
}
async function directMembersOf(tx, docId) {
  const { rows } = await tx.query(`SELECT a.username,m.role FROM members m JOIN accounts a ON a.id=m.account
    WHERE m.doc=$1 ORDER BY a.username`, [docId]);
  return rows.map(row => ({ username: row.username, role: row.role }));
}
async function inheritedMembersOf(tx, info) {
  if (!info.ancestors.length) return [];
  const { rows } = await tx.query(`SELECT a.username,m.role FROM members m JOIN accounts a ON a.id=m.account
    WHERE m.doc=ANY($1::uuid[]) ORDER BY a.username`, [info.ancestors.map(item => item.id)]);
  const roles = new Map();
  for (const row of rows) {
    const current = roles.get(row.username);
    if (!current || roleRank[row.role] > roleRank[current]) roles.set(row.username, row.role);
  }
  return [...roles].map(([username, role]) => ({ username, role }))
    .sort((a, b) => a.username.localeCompare(b.username));
}
const visibleCte = `WITH RECURSIVE member_docs AS (
    SELECT doc AS id FROM members WHERE account=$1
  ), visible(id) AS (
    SELECT d.id FROM documents d WHERE d.owner=$1 OR d.id IN (SELECT id FROM member_docs)
    UNION
    SELECT c.id FROM visible v JOIN documents p ON p.id=v.id
      JOIN documents c ON c.parent_id=p.id
    WHERE p.shared=false AND c.shared=false AND c.owner=p.owner
  )`;

// Load the complete visible project set (owned, directly shared and inherited
// descendants) in one recursive query. Effective roles, ancestor inheritance
// and collaborative flags are derived in memory from the visible parent chain.
async function loadVisible(tx, account, { full = false } = {}) {
  const columns = full
    ? `d.id,d.owner,d.shared,d.parent_id,d.anchor_node_id,d.data,d.revision,d.updated_at,
      d.phase,d.start_date::text AS start_date,d.end_date::text AS end_date,
      d.data->>'title' AS title, ${dataBytes} + ${projectVisitBytes} AS data_bytes,
      jsonb_array_length(d.data->'routes') AS count,a.username AS creator,
      m.role AS direct_role,(mf.id IS NOT NULL) AS has_members_self`
    : `d.id,d.owner,d.shared,d.parent_id,d.anchor_node_id,
      m.role AS direct_role,(mf.id IS NOT NULL) AS has_members_self`;
  const { rows } = await tx.query(`${visibleCte}, member_flags AS (
      SELECT doc AS id FROM members GROUP BY doc
    )
    SELECT ${columns}
    FROM documents d JOIN accounts a ON a.id=d.owner
    JOIN visible v ON v.id=d.id
    LEFT JOIN members m ON m.doc=d.id AND m.account=$1
    LEFT JOIN member_flags mf ON mf.id=d.id${full ? ' ORDER BY d.updated_at DESC' : ''}`, [account]);
  const byId = new Map(rows.map(row => [row.id, row]));
  const info = new Map();
  const resolving = new Set();
  const resolve = row => {
    if (info.has(row.id)) return info.get(row.id);
    if (resolving.has(row.id)) return null;
    resolving.add(row.id);
    const parent = row.parent_id ? byId.get(row.parent_id) ?? null : null;
    const parentInfo = parent && parent.id !== row.id ? resolve(parent) : null;
    const hasMembersChain = Boolean(row.has_members_self) || Boolean(parentInfo?.hasMembersChain);
    const collaborative = Boolean(row.shared) || hasMembersChain;
    let role = null;
    let directRole = null;
    let inheritedRole = null;
    if (row.owner === account) {
      role = 'owner';
    } else {
      directRole = row.direct_role ?? null;
      inheritedRole = parentInfo?.role && parentInfo.role !== 'owner' ? parentInfo.role : null;
      if (directRole && inheritedRole) {
        role = roleRank[directRole] >= roleRank[inheritedRole] ? directRole : inheritedRole;
      } else {
        role = directRole ?? inheritedRole;
      }
    }
    const value = {
      role, directRole, inheritedRole, collaborative, hasMembersChain,
      parentId: parent ? row.parent_id : null,
      anchorNodeId: parent ? (row.anchor_node_id ?? null) : null,
    };
    resolving.delete(row.id);
    info.set(row.id, value);
    return value;
  };
  for (const row of rows) resolve(row);
  return { rows, byId, info };
}

async function loadVisibleReferences(tx, visible) {
  const ids = [...visible.byId.keys()];
  const refs = new Map();
  if (!ids.length) return refs;
  const { rows } = await tx.query(`SELECT r.project,r.source
    FROM project_references r JOIN documents s ON s.id=r.source
    WHERE r.project=ANY($1::uuid[]) AND r.source=ANY($1::uuid[]) AND s.shared=false
    ORDER BY r.ord,r.source`, [ids]);
  for (const row of rows) {
    if (!visible.info.has(row.source)) continue;
    if (!refs.has(row.project)) refs.set(row.project, []);
    refs.get(row.project).push(row.source);
  }
  return refs;
}

async function removeGhostReferences(tx, ownerAccount) {
  const { rows } = await tx.query(`${visibleCte} SELECT id FROM visible`, [ownerAccount]);
  const visibleIds = rows.map(row => row.id);
  if (!visibleIds.length) {
    await tx.query(`DELETE FROM project_references
      WHERE project IN (SELECT id FROM documents WHERE owner=$1)`, [ownerAccount]);
    return;
  }
  await tx.query(`DELETE FROM project_references
    WHERE project IN (SELECT id FROM documents WHERE owner=$1)
      AND NOT (source=ANY($2::uuid[]))`, [ownerAccount, visibleIds]);
}

async function metadataFor(tx, doc, account, visible = null) {
  const view = visible ?? await loadVisible(tx, account, { full: false });
  const info = view.info.get(doc.id);
  const refs = doc.shared ? new Map() : await loadVisibleReferences(tx, view);
  return {
    role: info?.role ?? doc.role,
    inheritedRole: info ? info.inheritedRole : (doc.role === 'owner' ? null : doc.inheritedRole),
    parentId: info?.parentId ?? null,
    anchorNodeId: info?.anchorNodeId ?? null,
    collaborative: info?.collaborative ?? Boolean(doc.shared),
    referenceIds: doc.shared ? [] : (refs.get(doc.id) ?? []),
  };
}

async function descendantRowsForRoots(tx, rootIds) {
  const map = new Map(rootIds.map(id => [id, []]));
  if (!rootIds.length) return map;
  const { rows } = await tx.query(`WITH RECURSIVE roots AS (
      SELECT id FROM documents WHERE id=ANY($1::uuid[]) AND shared=false
    ), tree(root_id,id) AS (
      SELECT id,id FROM roots
      UNION ALL
      SELECT t.root_id,d.id FROM tree t JOIN documents d ON d.parent_id=t.id
      WHERE d.shared=false
    )
    SELECT t.root_id,d.id,d.owner,d.shared,d.parent_id,d.data
    FROM tree t JOIN documents d ON d.id=t.id`, [rootIds]);
  for (const row of rows) {
    if (!map.has(row.root_id)) map.set(row.root_id, []);
    map.get(row.root_id).push(row);
  }
  return map;
}

async function buildLinks(tx, doc, account, visible = null) {
  // Caller already has access to doc; the batch visibility set filters every
  // referenced source/old segment independently without per-node ancestor queries.
  const view = visible ?? await loadVisible(tx, account, { full: false });
  const links = new Map();
  const orderedDocs = [];
  const includedDocs = new Map();
  const includeDoc = row => {
    if (includedDocs.has(row.id)) return;
    includedDocs.set(row.id, row);
    orderedDocs.push(row);
  };
  const addLink = (row, kind, day = null) => {
    if (links.has(row.id) || row.id === doc.id) return;
    const data = row.data ?? {};
    links.set(row.id, {
      id: row.id, kind, day: day ?? null,
      data: { title: data.title, nodes: data.nodes ?? [], routes: data.routes ?? [] },
    });
  };
  includeDoc(doc);
  const treeIds = [doc.id];
  if (!doc.shared) {
    const rows = (await descendantRows(tx, doc.id))
      .filter(row => row.id !== doc.id)
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const row of rows) {
      if (row.owner !== doc.owner) continue;
      if (!view.info.get(row.id)?.role) continue;
      treeIds.push(row.id);
      includeDoc(row);
      addLink(row, 'child');
    }
    const { rows: refs } = await tx.query(`SELECT r.source,s.id,s.owner,s.shared,s.parent_id
      FROM project_references r JOIN documents s ON s.id=r.source
      WHERE r.project=ANY($1::uuid[]) AND s.shared=false
      ORDER BY r.ord,r.source`, [treeIds]);
    const seenSources = new Set();
    const visibleSources = [];
    for (const source of refs) {
      if (seenSources.has(source.source)) continue;
      seenSources.add(source.source);
      if (!view.info.get(source.id)?.role) continue;
      visibleSources.push(source);
    }
    const subtrees = await descendantRowsForRoots(tx, visibleSources.map(source => source.id));
    for (const source of visibleSources) {
      const subtree = (subtrees.get(source.id) ?? [])
        .sort((a, b) => (a.id === source.id ? -1 : b.id === source.id ? 1 : a.id.localeCompare(b.id)));
      for (const row of subtree) {
        if (row.id === doc.id || row.owner !== source.owner) continue;
        if (!view.info.get(row.id)?.role) continue;
        includeDoc(row);
        addLink(row, 'reference');
      }
    }
  }
  const includedIds = orderedDocs.map(row => row.id);
  const { rows: oldLinks } = await tx.query(`SELECT l.project,l.segment,l.day,
      d.id,d.owner,d.shared,d.parent_id,d.data
    FROM links l JOIN documents d ON d.id=l.segment
    WHERE l.project=ANY($1::uuid[]) AND d.shared=true
    ORDER BY l.project,l.segment`, [includedIds]);
  const byProject = new Map();
  for (const row of oldLinks) {
    if (!byProject.has(row.project)) byProject.set(row.project, []);
    byProject.get(row.project).push(row);
  }
  for (const projectDoc of orderedDocs) {
    for (const row of byProject.get(projectDoc.id) ?? []) {
      if (row.id === doc.id) continue;
      if (!view.info.get(row.id)?.role) continue;
      addLink(row, 'segment', row.day);
    }
  }
  return [...links.values()];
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
  const visible = await loadVisible(db, id, { full: true });
  const refs = await loadVisibleReferences(db, visible);
  const [tiles, storage] = await Promise.all([
    tileManager.getProjectsTileBytes(visible.rows.map(row => row.id)), getAccountStorage(id),
  ]);
  const projects = [];
  for (const row of visible.rows) {
    const info = visible.info.get(row.id);
    if (!info?.role) continue;
    projects.push(summarizeProject({
      id: row.id, shared: row.shared, title: row.title, updated_at: row.updated_at,
      data: row.data, data_bytes: row.data_bytes, role: info.role, count: row.count,
      creator: row.creator, parentId: info.parentId, collaborative: info.collaborative,
      anchorNodeId: info.anchorNodeId,
      inheritedRole: info.inheritedRole,
      referenceIds: row.shared ? [] : (refs.get(row.id) ?? []),
      ...(row.shared ? {} : {
        phase: row.phase ?? null,
        startDate: row.start_date ?? null,
        endDate: row.end_date ?? null,
      }),
    }, tiles.get(row.id)?.bytes ?? 0));
  }
  res.json({ username, role, storage, projects });
});
app.post('/api/projects', async (req, res) => {
  const data = validateGraph(project.parse(req.body));
  const parentInput = z.object({
    parentId: z.uuid().nullable().optional(),
    anchorNodeId: z.string().min(1).max(140).regex(/^[\w.:-]+$/)
      .refine(value => !value.startsWith('link:')).nullable().optional(),
  }).parse(req.body);
  const parentId = parentInput.parentId ?? null;
  const anchorNodeId = parentInput.anchorNodeId ?? null;
  requireThat(anchorNodeId === null || parentId !== null, 400, '关联地点仅适用于子项目');
  const id = randomUUID();
  let targets = [req.user.id];
  await withStorageLock(() => db.transaction(async tx => {
    if (parentId) {
      const parent = await load(tx, parentId, req.user.id, true);
      requireThat(parent.role === 'owner', 403, '仅所有者可创建子项目');
      requireThat(!parent.shared, 400, '仅完整项目可包含子项目');
      if (anchorNodeId !== null) {
        requireThat(parent.owner === req.user.id, 403, '仅所有者可关联父项目地点');
        const nodes = Array.isArray(parent.data?.nodes) ? parent.data.nodes : [];
        requireThat(nodes.some(node => node && node.id === anchorNodeId), 400, '关联地点不存在');
      }
    }
    await checkQuota(tx, req.user.id, await documentBytes(tx, data));
    await tx.query(`INSERT INTO documents (id,owner,shared,data,parent_id,anchor_node_id,phase)
      VALUES ($1,$2,false,$3,$4,$5,'planning')`,
      [id, req.user.id, JSON.stringify(data), parentId, anchorNodeId]);
    const created = await docStub(tx, id);
    targets = [...new Set([req.user.id, ...await affectedAccounts(tx, [created])])];
  }));
  if ((data.nodes?.length ?? 0) > 0 || (data.routes?.length ?? 0) > 0) {
    tileManager.scheduleProjectSync(id, data, undefined, tileOptions(req.user.id));
  }
  notify(targets);
  res.json({ id });
});
app.get('/api/projects/:id', async (req, res) => {
  const account = req.user.id;
  const doc = await load(db, req.params.id, account);
  const visible = await loadVisible(db, account, { full: false });
  const meta = await metadataFor(db, doc, account, visible);
  const payload = {
    id: doc.id, shared: doc.shared, revision: doc.revision, data: doc.data,
    role: meta.role, links: await buildLinks(db, doc, account, visible),
    members: doc.role === 'owner' ? await directMembersOf(db, doc.id) : [],
    parentId: meta.parentId, collaborative: meta.collaborative,
    anchorNodeId: meta.anchorNodeId,
    inheritedRole: meta.inheritedRole, referenceIds: meta.referenceIds,
    ...(doc.shared ? {} : {
      phase: doc.phase ?? null,
      startDate: doc.start_date ?? null,
      endDate: doc.end_date ?? null,
    }),
  };
  if (doc.role === 'owner') payload.inheritedMembers = await inheritedMembersOf(db, doc);
  res.json(payload);
});

function requireVisitProject(doc, write = false) {
  requireThat(!doc.shared, 400, '旧共享路段不支持日程');
  if (write) requireThat(doc.role === 'owner' || doc.role === 'editor', 403, '没有编辑权限');
}
function validateVisitNode(doc, nodeId, existingNodeId = null) {
  if (nodeId === null) return;
  const nodes = Array.isArray(doc.data?.nodes) ? doc.data.nodes : [];
  if (nodes.some(node => node && node.id === nodeId)) return;
  requireThat(existingNodeId !== null && nodeId === existingNodeId, 400, '关联地点不存在');
}

app.get('/api/projects/:id/visits', async (req, res) => {
  const doc = await load(db, req.params.id, req.user.id);
  requireVisitProject(doc);
  const { rows } = await db.query(`SELECT ${visitColumns} FROM visits vs
    WHERE vs.project=$1
    ORDER BY (vs.date IS NULL),vs.date,(vs.start_time IS NULL),vs.start_time,vs.created_at,vs.id`,
    [doc.id]);
  res.json({ visits: rows.map(visitFromRow) });
});

app.post('/api/projects/:id/visits', async (req, res) => {
  const account = req.user.id;
  const input = visitCreateInput.parse(req.body);
  const outcome = await withStorageLock(() => db.transaction(async tx => {
    const doc = await load(tx, req.params.id, account, true);
    requireVisitProject(doc, true);
    validateVisitNode(doc, input.nodeId);
    const { count } = await one(tx,
      'SELECT COUNT(*)::int AS count FROM visits WHERE project=$1', [doc.id]);
    requireThat(count < MAX_VISITS_PER_PROJECT, 409, '日程活动数量已达上限');
    const visit = {
      id: randomUUID(),
      revision: 1,
      nodeId: input.nodeId,
      title: input.title,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      note: input.note,
      done: input.done,
    };
    await checkQuota(tx, doc.owner, await visitRecordBytes(tx, visit));
    await tx.query(`INSERT INTO visits
      (id,project,revision,node_id,title,date,start_time,end_time,note,done)
      VALUES ($1,$2,1,$3,$4,$5::date,$6,$7,$8,$9)`, [
      visit.id, doc.id, visit.nodeId, visit.title, visit.date,
      visit.startTime, visit.endTime, visit.note, visit.done,
    ]);
    return { visit, targets: await affectedAccounts(tx, [doc]) };
  }));
  notify(outcome.targets);
  res.json({ visit: outcome.visit });
});

app.post('/api/projects/:id/visits/:visitId', async (req, res) => {
  const account = req.user.id;
  const visitId = z.uuid().parse(req.params.visitId);
  const input = visitUpdateInput.parse(req.body);
  const outcome = await withStorageLock(() => db.transaction(async tx => {
    const doc = await load(tx, req.params.id, account, true);
    requireVisitProject(doc, true);
    const existingRow = await one(tx,
      `SELECT ${visitColumns} FROM visits vs WHERE vs.id=$1 AND vs.project=$2 FOR UPDATE`,
      [visitId, doc.id]);
    requireThat(existingRow, 404, '活动不存在');
    const existing = visitFromRow(existingRow);
    requireThat(existing.revision === input.revision, 409, '活动已在其他窗口更新');
    validateVisitNode(doc, input.nodeId, existing.nodeId);
    const visit = {
      id: existing.id,
      revision: existing.revision + 1,
      nodeId: input.nodeId,
      title: input.title,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      note: input.note,
      done: input.done,
    };
    const bytes = await visitRecordBytes(tx, visit);
    const previousBytes = await visitRecordBytes(tx, existing);
    await checkQuota(tx, doc.owner, Math.max(0, bytes - previousBytes));
    await tx.query(`UPDATE visits SET revision=$3,node_id=$4,title=$5,date=$6::date,
      start_time=$7,end_time=$8,note=$9,done=$10,updated_at=now()
      WHERE id=$1 AND project=$2`, [
      visit.id, doc.id, visit.revision, visit.nodeId, visit.title, visit.date,
      visit.startTime, visit.endTime, visit.note, visit.done,
    ]);
    return { visit, targets: await affectedAccounts(tx, [doc]) };
  }));
  notify(outcome.targets);
  res.json({ visit: outcome.visit });
});

app.delete('/api/projects/:id/visits/:visitId', async (req, res) => {
  const account = req.user.id;
  const visitId = z.uuid().parse(req.params.visitId);
  const { revision: expected } = z.object({ revision }).parse(req.body);
  const targets = await withStorageLock(() => db.transaction(async tx => {
    const doc = await load(tx, req.params.id, account, true);
    requireVisitProject(doc, true);
    const existing = await one(tx,
      'SELECT id,revision FROM visits WHERE id=$1 AND project=$2 FOR UPDATE',
      [visitId, doc.id]);
    requireThat(existing, 404, '活动不存在');
    requireThat(Number(existing.revision) === expected, 409, '活动已在其他窗口更新');
    await tx.query('DELETE FROM visits WHERE id=$1 AND project=$2', [visitId, doc.id]);
    return affectedAccounts(tx, [doc]);
  }));
  notify(targets);
  res.json({ ok: true });
});

const footprintInput = z.object({
  revision: z.int().positive(),
  nodeIds: z.array(z.string().min(1).max(140)).max(5000),
  routeIds: z.array(z.string().min(1).max(140)).max(5000),
});

// Footprints are private confirmations. List only the caller's own valid
// sources after a batch permission check, then load document data for those
// sources only instead of scanning every visible project body.
app.get('/api/footprints', async (req, res) => {
  const account = req.user.id;
  const projects = await db.transaction(async tx => {
    const visible = await loadVisible(tx, account, { full: false });
    const { rows: selections } = await tx.query(`SELECT doc,node_ids,route_ids FROM footprints
      WHERE account=$1 ORDER BY updated_at DESC,doc`, [account]);
    const accessible = selections.filter(row => visible.info.get(row.doc)?.role);
    if (!accessible.length) return [];
    const ids = [...new Set(accessible.map(row => row.doc))];
    const { rows: docs } = await tx.query(`SELECT id,revision,data->>'title' AS title,
        data->'nodes' AS nodes,data->'routes' AS routes
      FROM documents WHERE id=ANY($1::uuid[])`, [ids]);
    const byId = new Map(docs.map(row => [row.id, row]));
    const projects = [];
    for (const selection of accessible) {
      const doc = byId.get(selection.doc);
      if (!doc) continue;
      const project = buildFootprintProject(selection, doc);
      if (project) projects.push(project);
    }
    return projects;
  });
  res.json({ projects });
});

// Every role, including viewer, may record a private footprint. Lock the
// source row so permission, revision and entity validation share one atomic
// transaction; selecting a source never changes the source document itself.
app.post('/api/footprints/:id', async (req, res) => {
  const account = req.user.id;
  const docId = z.uuid().parse(req.params.id);
  const input = footprintInput.parse(req.body);
  const nodeIds = dedupeIds(input.nodeIds);
  const routeIds = dedupeIds(input.routeIds);
  await db.transaction(async tx => {
    const doc = await load(tx, docId, account, true);
    requireThat(doc.revision === input.revision, 409, '行程已在其他窗口更新');
    const data = doc.data ?? {};
    const validNodeIds = new Set((Array.isArray(data.nodes) ? data.nodes : [])
      .map(node => node && typeof node.id === 'string' ? node.id : null).filter(Boolean));
    const validRouteIds = new Set((Array.isArray(data.routes) ? data.routes : [])
      .map(route => route && typeof route.id === 'string' ? route.id : null).filter(Boolean));
    requireThat(nodeIds.every(id => validNodeIds.has(id)), 400, '选择的站点已不存在');
    requireThat(routeIds.every(id => validRouteIds.has(id)), 400, '选择的路线已不存在');
    if (!nodeIds.length && !routeIds.length) {
      await tx.query('DELETE FROM footprints WHERE account=$1 AND doc=$2', [account, doc.id]);
      return;
    }
    await tx.query(`INSERT INTO footprints (account,doc,node_ids,route_ids,updated_at)
      VALUES ($1,$2,$3::text[],$4::text[],now())
      ON CONFLICT (account,doc) DO UPDATE SET node_ids=EXCLUDED.node_ids,
        route_ids=EXCLUDED.route_ids,updated_at=now()`,
      [account, doc.id, nodeIds, routeIds]);
  });
  res.json({ ok: true });
});

// Serialize a document's modifications, including permission changes, on the same row.
function mutate(path, operation) {
  app.post('/api/projects/:id' + path, async (req, res) => {
    const account = req.user.id;
    const outcome = await withStorageLock(() => db.transaction(async tx => {
      const doc = await load(tx, req.params.id, account, true);
      requireThat(doc.role === 'owner' || (doc.role === 'editor' && path === '/save'), 403, '没有编辑权限');
      const targets = [];
      const syncs = [];
      const beforeAffected = path === '/members' ? await affectedAccounts(tx, [doc]) : [];
      const response = await operation(tx, doc, req.body, targets, syncs);
      const affected = await affectedAccounts(tx, [doc]);
      return {
        targets: [...new Set([...targets, ...beforeAffected, ...affected])],
        response, syncs, owner: doc.owner,
      };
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
async function update(tx, doc, data, clocks = doc.clocks) {
  await tx.query(`UPDATE documents SET revision=revision+1,data=$2,clocks=$3,updated_at=now()
    WHERE id=$1`, [doc.id, JSON.stringify(data), JSON.stringify(clocks)]);
  return { revision: doc.revision + 1 };
}
async function updateWithQuota(tx, doc, data, clocks = doc.clocks) {
  const bytes = await documentBytes(tx, data, clocks);
  await checkQuota(tx, doc.owner, Math.max(0, bytes - doc.data_bytes));
  return update(tx, doc, data, clocks);
}
mutate('/save', async (tx, doc, body, _targets, syncs) => {
  if (doc.shared) {
    const next = applyEdits(doc, body);
    const result = await updateWithQuota(tx, doc, next.data, next.clocks);
    syncs.push({ id: doc.id, data: next.data });
    // Include the canonical graph when another edit landed while this tab was editing.
    if (body.base !== doc.revision) return { ...result, merged: next.data };
    return result;
  }
  const input = body && typeof body === 'object' ? body : {};
  const chainIds = [doc.id, ...doc.ancestors.map(item => item.id)];
  const { has_members } = await one(tx,
    'SELECT EXISTS(SELECT 1 FROM members WHERE doc=ANY($1::uuid[])) AS has_members', [chainIds]);
  const collaborative = Boolean(has_members);
  const hasData = Object.prototype.hasOwnProperty.call(input, 'data');
  const hasPatch = Object.prototype.hasOwnProperty.call(input, 'changes')
    || Object.prototype.hasOwnProperty.call(input, 'style')
    || Object.prototype.hasOwnProperty.call(input, 'viewport');
  requireThat(!(hasData && hasPatch), 400, '请选择一种保存方式');
  if (hasData) {
    requireThat(doc.role === 'owner', 403, '仅所有者可使用完整数据保存');
    requireThat(!collaborative, 400, '协作项目请使用实体级合并保存');
    checkVersion(doc, body);
    const saved = validateGraph(project.parse(body.data));
    const nextRevision = doc.revision + 1;
    const clocks = {
      ...doc.clocks, 'title/title': nextRevision, [projectBaselineClock]: nextRevision,
    };
    const result = await updateWithQuota(tx, doc, saved, clocks);
    syncs.push({ id: doc.id, data: saved });
    return result;
  }
  if (input.style !== undefined || input.viewport !== undefined) {
    requireThat(doc.role === 'owner', 403, '仅所有者可修改样式或视口');
  }
  const next = applyProjectPatch(doc, body);
  const result = await updateWithQuota(tx, doc, next.data, next.clocks);
  syncs.push({ id: doc.id, data: next.data });
  return { ...result, merged: next.data };
});
mutate('/rename', async (tx, doc, body) => {
  const { title } = z.object({ title: z.string().trim().min(1).max(120) }).parse(body);
  const clocks = { ...doc.clocks, 'title/title': doc.revision + 1 };
  await updateWithQuota(tx, doc, { ...doc.data, title }, clocks);
  return { id: doc.id, title };
});
mutate('/schedule', async (tx, doc, body) => {
  requireThat(!doc.shared, 400, '仅完整项目可设置日程');
  const input = scheduleInput.parse(body);
  requireThat(!(input.endDate && !input.startDate), 400, '设置结束日期前需要先设置开始日期');
  requireThat(!(input.startDate && input.endDate && input.endDate < input.startDate),
    400, '结束日期不能早于开始日期');
  await tx.query('UPDATE documents SET phase=$2,start_date=$3,end_date=$4 WHERE id=$1',
    [doc.id, input.phase, input.startDate, input.endDate]);
  return { ok: true };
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
  const nextRevision = doc.revision + 1;
  const clocks = {
    ...doc.clocks, 'title/title': nextRevision, [projectBaselineClock]: nextRevision,
  };
  await update(tx, doc, personal, clocks);
  syncs.push({ id, data: segment }, { id: doc.id, data: personal });
  return { id };
});
mutate('/members', async (tx, doc, body, targets) => {
  const input = z.object({ username, role: z.enum(['editor','viewer']).nullable() }).parse(body);
  const member = await one(tx, 'SELECT id FROM accounts WHERE username=$1', [input.username]);
  requireThat(member && member.id !== doc.owner, 400, '请输入其他已注册用户的用户名');
  const subtree = await lockSubtree(tx, doc.id);
  targets.push(member.id);
  if (input.role) {
    await tx.query(`INSERT INTO members VALUES ($1,$2,$3) ON CONFLICT(doc,account)
      DO UPDATE SET role=EXCLUDED.role`, [doc.id, member.id, input.role]);
  } else {
    await tx.query('DELETE FROM members WHERE doc=$1 AND account=$2', [doc.id, member.id]);
    await removeGhostReferences(tx, member.id);
    await tx.query(`DELETE FROM links WHERE segment=$1 AND project IN
      (SELECT id FROM documents WHERE owner=$2)`, [doc.id, member.id]);
  }
  await tx.query('DELETE FROM invitations WHERE invitee=$1 AND project=ANY($2::uuid[])',
    [member.id, subtree]);
  return {};
});
mutate('/anchor', async (tx, doc, body) => {
  requireThat(!doc.shared, 400, '旧共享路段不支持关联地点');
  const { anchorNodeId } = z.object({
    anchorNodeId: z.string().min(1).max(140).regex(/^[\w.:-]+$/)
      .refine(value => !value.startsWith('link:')).nullable(),
  }).parse(body);
  if (anchorNodeId !== null) {
    requireThat(doc.parent_id, 400, '仅子项目可关联父项目地点');
    const parent = await one(tx,
      'SELECT id,owner,shared,data FROM documents WHERE id=$1 FOR UPDATE', [doc.parent_id]);
    requireThat(parent, 404, '父项目不存在');
    requireThat(parent.owner === doc.owner, 403, '仅所有者可关联父项目地点');
    requireThat(!parent.shared, 400, '仅完整项目可关联父项目地点');
    const nodes = Array.isArray(parent.data?.nodes) ? parent.data.nodes : [];
    requireThat(nodes.some(node => node && node.id === anchorNodeId), 400, '关联地点不存在');
  }
  await tx.query('UPDATE documents SET anchor_node_id=$2 WHERE id=$1', [doc.id, anchorNodeId]);
  return { ok: true };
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
mutate('/references', async (tx, doc, body) => {
  requireThat(!doc.shared, 400, '仅完整项目可引用其他项目');
  const input = z.object({ id: z.uuid(), remove: z.boolean().optional() }).parse(body);
  if (input.remove) {
    await tx.query('DELETE FROM project_references WHERE project=$1 AND source=$2', [doc.id, input.id]);
    return { ok: true };
  }
  requireThat(input.id !== doc.id, 409, '不能引用项目自身');
  const source = await load(tx, input.id, doc.owner);
  requireThat(!source.shared, 400, '仅可引用完整项目');
  const docRoot = doc.ancestors.length ? doc.ancestors[doc.ancestors.length - 1].id : doc.id;
  const sourceRoot = source.ancestors.length ? source.ancestors[source.ancestors.length - 1].id : source.id;
  requireThat(docRoot !== sourceRoot, 409, '不能引用同一项目树中的项目');
  const { rows: cycle } = await tx.query(`WITH RECURSIVE edges AS (
      SELECT parent_id AS src,id AS dst FROM documents WHERE parent_id IS NOT NULL
      UNION ALL
      SELECT project AS src,source AS dst FROM project_references
    ), reach(id) AS (
      SELECT $1::uuid
      UNION
      SELECT e.dst FROM edges e JOIN reach r ON e.src=r.id
    )
    SELECT 1 AS found FROM reach WHERE id=$2 LIMIT 1`, [source.id, doc.id]);
  requireThat(!cycle.length, 409, '不能形成循环引用');
  const existing = await one(tx,
    'SELECT 1 AS found FROM project_references WHERE project=$1 AND source=$2', [doc.id, source.id]);
  requireThat(!existing, 409, '已引用该项目');
  await tx.query('INSERT INTO project_references (project,source) VALUES ($1,$2)', [doc.id, source.id]);
  return { ok: true };
});

app.delete('/api/projects/:id', async (req, res) => {
  const account = req.user.id;
  const { targets } = await withStorageLock(async () => {
    const outcome = await db.transaction(async tx => {
      const doc = await load(tx, req.params.id, account, true);
      requireThat(doc.role === 'owner', 403, '仅所有者可删除行程');
      const children = await one(tx, 'SELECT id FROM documents WHERE parent_id=$1 LIMIT 1', [doc.id]);
      requireThat(!children, 409, '请先删除子项目');
      const targets = new Set(await affectedAccounts(tx, [doc]));
      const { rows: pendingInvitees } = await tx.query(
        'SELECT DISTINCT invitee FROM invitations WHERE project=$1', [doc.id]);
      for (const row of pendingInvitees) targets.add(row.invitee);
      if (doc.shared) {
        const linkers = await tx.query(
          'SELECT DISTINCT d.owner FROM links l JOIN documents d ON d.id=l.project WHERE l.segment=$1',
          [doc.id]
        );
        for (const row of linkers.rows) targets.add(row.owner);
      }
      const tileKeys = await tileManager.releaseProjectTiles(doc.id, tx);
      await tx.query('DELETE FROM members WHERE doc=$1', [doc.id]);
      await tx.query('DELETE FROM links WHERE project=$1 OR segment=$1', [doc.id]);
      await tx.query('DELETE FROM project_references WHERE project=$1 OR source=$1', [doc.id]);
      await tx.query('DELETE FROM documents WHERE id=$1', [doc.id]);
      return { targets: [...targets], tileKeys };
    });
    await tileManager.gcOrphanTiles(outcome.tileKeys);
    return outcome;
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
  res.set('Cache-Control', 'no-store').type('html').send(html.replace('<body ', openRegistration ? '<body data-cloud data-open-registration ' : '<body data-cloud '));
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
