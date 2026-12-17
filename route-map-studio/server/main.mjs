import express from 'express';
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { openDatabase } from './database.mjs';
import { applyEdits, extractSegment, project, requireThat, validateGraph } from './graph.mjs';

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
let db;

async function one(conn, sql, values) {
  return (await conn.query(sql, values)).rows[0];
}

async function authenticate(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return;
  return one(db, `SELECT id, username, expires_at FROM sessions JOIN accounts ON id=account
    WHERE digest=$1 AND expires_at>now()`, [digest(token)]);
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
  await db.transaction(async tx => {
    if (register) {
      requireThat(!account, 409, '用户名已被使用');
      await tx.query('INSERT INTO accounts VALUES ($1,$2,$3)',
        [id, input.username, salt + ':' + hash.toString('hex')]);
    } else {
      requireThat(account && timingSafeEqual(hash, Buffer.from(account.password_hash.split(':')[1], 'hex')),
        401, '用户名或密码错误');
    }
    await tx.query('DELETE FROM sessions WHERE expires_at<=now()');
    await tx.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '7 days')", [digest(token), id]);
  });
  res.json({ token, username: input.username });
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

const access = `SELECT d.*, CASE WHEN owner=$2 THEN 'owner' ELSE m.role END AS role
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
app.get('/api/projects', async (req, res) => {
  const rows = await db.query(`SELECT d.id,shared,data->>'title' AS title,updated_at,
      CASE WHEN owner=$1 THEN 'owner' ELSE m.role END AS role,
      jsonb_array_length(data->'routes') AS count, a.username AS creator
    FROM documents d JOIN accounts a ON a.id=d.owner
    LEFT JOIN members m ON m.doc=d.id AND m.account=$1
    WHERE owner=$1 OR m.role IS NOT NULL ORDER BY updated_at DESC`, [req.user.id]);
  res.json({ username: req.user.username, projects: rows.rows });
});
app.post('/api/projects', async (req, res) => {
  const data = validateGraph(project.parse(req.body));
  const id = randomUUID();
  await db.query('INSERT INTO documents (id,owner,shared,data) VALUES ($1,$2,false,$3)',
    [id, req.user.id, JSON.stringify(data)]);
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
    ? (await db.query(`SELECT username,role FROM members JOIN accounts ON account=id
      WHERE doc=$1 ORDER BY username`, [doc.id])).rows : [];
  res.json({ id: doc.id, shared: doc.shared, revision: doc.revision, data: doc.data,
    role: doc.role, links: links.rows, members });
});

// Serialize a document's modifications, including permission changes, on the same row.
function mutate(path, operation) {
  app.post('/api/projects/:id' + path, async (req, res) => {
    const account = req.user.id;
    const outcome = await db.transaction(async tx => {
      const doc = await load(tx, req.params.id, account, true);
      requireThat(doc.role === 'owner' || (doc.role === 'editor' && path === '/save'), 403, '没有编辑权限');
      const targets = await audience(tx, doc);
      const response = await operation(tx, doc, req.body, targets);
      return { targets, response };
    });
    notify(outcome.targets);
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
mutate('/save', async (tx, doc, body) => {
  if (!doc.shared) {
    checkVersion(doc, body);
    return update(tx, doc, validateGraph(project.parse(body.data)));
  }
  const next = applyEdits(doc, body);
  const result = await update(tx, doc, next.data, next.clocks);
  // Include the canonical graph when another edit landed while this tab was editing.
  if (body.base !== doc.revision) return { ...result, merged: next.data };
  return result;
});
mutate('/share', async (tx, doc, body) => {
  requireThat(!doc.shared, 400, '请从个人行程中选择路段');
  checkVersion(doc, body);
  const { personal, segment } = extractSegment(doc.data, body);
  const id = randomUUID();
  await tx.query('INSERT INTO documents (id,owner,shared,data) VALUES ($1,$2,true,$3)',
    [id, doc.owner, JSON.stringify(segment)]);
  await tx.query('INSERT INTO links(project,segment) VALUES ($1,$2)', [doc.id, id]);
  await update(tx, doc, personal);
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

app.use((err, req, res, next) => {
  if (err instanceof z.ZodError) return res.status(400).json({ error: '请检查输入或工程数据格式' });
  if (err.code === '23505') return res.status(409).json({ error: '记录已存在' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: '无效的 JSON' });
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
  console.error('Request failed', err.code, err.name);
  res.status(500).json({ error: '服务器暂时无法保存，请重试' });
});
app.get(['/', '/index.html'], async (req, res) => {
  const html = await readFile(dist + 'index.html', 'utf8');
  res.set('Cache-Control', 'no-store').type('html').send(html.replace('<body ', '<body data-cloud '));
});
app.use(express.static(dist));

server.listen(port, '127.0.0.1', async () => {
  try {
    db = await openDatabase();
    const address = server.address();
    process.send?.(address.port);
    console.log('RouteMap Studio ready on 127.0.0.1:' + address.port);
  } catch (error) {
    console.error('Database initialization failed:', error.message);
    process.exit(1);
  }
});
async function shutdown() {
  server.close();
  for (const socket of sockets.clients) socket.terminate();
  await db?.close();
  process.exit(0);
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
