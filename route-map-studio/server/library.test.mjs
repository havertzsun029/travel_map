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

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-library-'));
  let child;
  let origin;
  async function start(mode = 'open') {
    child = fork(new URL('./main.mjs', import.meta.url), [], {
      env: {
        ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: mode, ROUTEMAP_DATA: dir, PORT: '0',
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

test('invite-only registration rejects bypasses and consumes links atomically', async t => {
  const f = await fixture(t);
  const credentials = { username: 'creator', password: randomUUID() };
  const admin = await f.request('', '/register', credentials);
  await f.stop();
  await f.start('invite');
  const guest = { username: 'guest', password: randomUUID() };
  await f.request('', '/login', credentials);
  await f.request('', '/register', guest, 403);
  await f.request('', '/REGISTER/', guest, 403);
  await f.request('', '/register', { ...guest, invite: 'a'.repeat(64) }, 403);
  await f.request('', '/admin/signup-invites', {}, 401);
  const { invite } = await f.request(admin, '/admin/signup-invites', {});
  await f.request('', '/register', { ...credentials, invite }, 409);
  const results = await Promise.all(['guest', 'guest2'].map(username =>
    f.request('', '/register', { ...guest, username, invite }, [200, 403])));
  const users = results.filter(result => result.token);
  assert.equal(users.length, 1);
  assert.equal(users[0].role, 'user');
  await f.request(users[0], '/admin/signup-invites', {}, 403);
});

test('admin provisions ordinary users and deletes only confirmed accounts without owned projects', async t => {
  const f = await fixture(t);
  const admin = await f.register('owner');
  const path = '/admin/users';
  const data = { username: 'guest', password: randomUUID() };
  const guest = await f.request(admin, path, { ...data, role: 'admin' });
  assert.equal(guest.role, 'user');
  assert.equal(guest.token, undefined);
  await f.request(admin, path, data, 409);
  const session = await f.request('', '/login', data);
  await f.request(session, path, data, 403);
  const remove = (actor, target, expected, username = target.username) =>
    f.request(actor, path + '/' + target.id, { username }, expected, 'DELETE');
  const owner = (await f.request(admin, path)).users.find(u => u.username === 'owner');
  await remove(admin, owner, 403);
  await remove(session, guest, 403);
  await remove(admin, guest, 400, 'wrong');
  const author = await f.request(admin, path, { ...data, username: 'author' });
  const login = await f.request('', '/login', { ...data, username: 'author' });
  await f.request(login, '/projects', projectData('Keep'));
  await remove(admin, author, 409);
  await remove(admin, guest, 200);
  await f.request(session, '/projects', undefined, 401);
  await f.request('', '/login', data, 401);
  assert.equal((await f.request(login, '/projects')).projects.length, 1);
});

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

test('project schedules: defaults, validation, ownership, independence, WS and save isolation', { timeout: 120000 }, async t => {
  const f = await fixture(t);
  const alice = await f.register('alice_s');
  const bob = await f.register('bob_s');
  const carol = await f.register('carol_s');

  const created = await f.request(alice, '/projects', projectData('Schedule Trip', 's'));
  const projectId = created.id;
  const projectPath = '/projects/' + projectId;
  let summary = (await f.request(alice, '/projects')).projects.find(row => row.id === projectId);
  assert.equal(summary.phase, 'planning');
  assert.equal(summary.startDate, null);
  assert.equal(summary.endDate, null);

  await f.request(alice, projectPath + '/members', { username: bob.username, role: 'editor' });
  const schedule = (user, body, expected = 200) =>
    f.request(user, projectPath + '/schedule', body, expected);

  assert.deepEqual(await schedule(alice, {
    phase: 'traveling', startDate: '2026-05-01', endDate: null,
  }), { ok: true });
  summary = (await f.request(alice, '/projects')).projects.find(row => row.id === projectId);
  assert.equal(summary.phase, 'traveling');
  assert.equal(summary.startDate, '2026-05-01');
  assert.equal(summary.endDate, null);
  let doc = await f.request(alice, projectPath);
  assert.equal(doc.revision, 1);
  assert.equal(doc.data.title, 'Schedule Trip');
  assert.equal(doc.phase, 'traveling');
  assert.equal(doc.startDate, '2026-05-01');
  assert.equal((await f.request(alice, '/footprints')).projects.length, 0);

  await schedule(alice, { phase: 'exploring', startDate: null, endDate: null }, 400);
  await schedule(alice, { phase: 'traveling', startDate: '2026-02-30', endDate: null }, 400);
  await schedule(alice, { phase: 'traveling', startDate: '2023-02-29', endDate: null }, 400);
  await schedule(alice, { phase: 'traveling', startDate: '0000-01-01', endDate: null }, 400);
  await schedule(alice, { phase: 'traveling', startDate: '2026-5-1', endDate: null }, 400);
  await schedule(alice, { phase: 'completed', startDate: null, endDate: '2026-05-01' }, 400);
  await schedule(alice, { phase: 'completed', startDate: '2026-05-02', endDate: '2026-05-01' }, 400);
  await schedule(alice, { phase: 'completed', startDate: '2026-05-01' }, 400);
  // Role checks: shared editor is refused, unrelated accounts get 404.
  await schedule(bob, { phase: 'completed', startDate: '2026-05-01', endDate: null }, 403);
  await schedule(carol, { phase: 'completed', startDate: '2026-05-01', endDate: null }, 404);
  // All fields may explicitly be null.
  assert.deepEqual(await schedule(alice, { phase: null, startDate: null, endDate: null }), { ok: true });
  summary = (await f.request(alice, '/projects')).projects.find(row => row.id === projectId);
  assert.deepEqual([summary.phase, summary.startDate, summary.endDate], [null, null, null]);
  assert.deepEqual(await schedule(alice, {
    phase: 'completed', startDate: '2026-05-01', endDate: '2026-05-03',
  }), { ok: true });
  assert.equal((await f.request(alice, projectPath)).revision, 1);

  // Child projects keep their own schedule and never inherit the parent's.
  const childId = (await f.request(alice, '/projects', {
    ...projectData('Child Trip', 'c'), parentId: projectId,
  })).id;
  summary = (await f.request(alice, '/projects')).projects.find(row => row.id === childId);
  assert.equal(summary.phase, 'planning');
  assert.equal(summary.startDate, null);
  assert.equal(summary.endDate, null);
  const childPath = '/projects/' + childId + '/schedule';
  await f.request(alice, childPath, {
    phase: 'traveling', startDate: '2026-06-01', endDate: null,
  });
  summary = (await f.request(alice, '/projects')).projects.find(row => row.id === projectId);
  assert.deepEqual([summary.phase, summary.startDate, summary.endDate],
    ['completed', '2026-05-01', '2026-05-03']);
  const childSummary = (await f.request(alice, '/projects')).projects.find(row => row.id === childId);
  assert.deepEqual([childSummary.phase, childSummary.startDate, childSummary.endDate],
    ['traveling', '2026-06-01', null]);
  await f.request(bob, childPath, {
    phase: 'planning', startDate: null, endDate: null,
  }, 403);

  // Legacy shared segments keep their old summary path and cannot carry a schedule.
  const { id: segmentId } = await f.request(alice, projectPath + '/share', {
    base: 1, ids: ['sr'], name: 'Legacy segment',
  });
  const legacy = (await f.request(alice, '/projects')).projects.find(row => row.id === segmentId);
  assert.equal(legacy.shared, true);
  assert.ok(!('phase' in legacy));
  await f.request(alice, '/projects/' + segmentId + '/schedule', {
    phase: 'completed', startDate: null, endDate: null,
  }, 400);

  // Schedule changes notify a shared collaborator over WebSocket.
  const bobSocket = await connectSocket(t, f.ws(), bob.token);
  const refresh = nextRefresh(bobSocket);
  await f.request(alice, '/projects/' + childId + '/schedule', {
    phase: 'completed', startDate: '2026-06-01', endDate: '2026-06-08',
  });
  await refresh;
  bobSocket.terminate();

  // Concurrent schedule and map save never overwrite each other or the map revision.
  const raceId = (await f.request(alice, '/projects', projectData('Race Trip', 'r'))).id;
  const racePath = '/projects/' + raceId;
  await Promise.all([
    f.request(alice, racePath + '/schedule', {
      phase: 'traveling', startDate: '2026-07-01', endDate: '2026-07-05',
    }),
    f.request(alice, racePath + '/save', {
      base: 1, data: { ...projectData('Race Trip saved', 'r'), title: 'Race Trip saved' },
    }),
  ]);
  const raced = await f.request(alice, racePath);
  assert.equal(raced.revision, 2);
  assert.equal(raced.data.title, 'Race Trip saved');
  assert.equal(raced.phase, 'traveling');
  assert.equal(raced.startDate, '2026-07-01');
  assert.equal(raced.endDate, '2026-07-05');
  const racedSummary = (await f.request(alice, '/projects')).projects.find(row => row.id === raceId);
  assert.deepEqual([racedSummary.phase, racedSummary.startDate, racedSummary.endDate],
    ['traveling', '2026-07-01', '2026-07-05']);

  // Simulate an old database without the v2.6 columns/tables, then restart to verify migration.
  const oldId = (await f.request(alice, '/projects', projectData('Old Trip', 'o'))).id;
  await f.stop();
  const raw = new PGlite(f.dir);
  await raw.exec(`
    ALTER TABLE documents DROP COLUMN IF EXISTS phase;
    ALTER TABLE documents DROP COLUMN IF EXISTS start_date;
    ALTER TABLE documents DROP COLUMN IF EXISTS end_date;
    DROP TABLE IF EXISTS invitations;
    DROP TABLE IF EXISTS wishes;
  `);
  await raw.close();
  await f.start();
  const oldSummary = (await f.request(alice, '/projects')).projects.find(row => row.id === oldId);
  assert.equal(oldSummary.phase, null);
  assert.equal(oldSummary.startDate, null);
  assert.equal(oldSummary.endDate, null);
  assert.deepEqual(await f.request(alice, '/wishes'), { wishes: [] });
  assert.deepEqual(await f.request(alice, '/invitations'), { incoming: [], outgoing: [] });
  const newId = (await f.request(alice, '/projects', projectData('Migrated New', 'm'))).id;
  const newSummary = (await f.request(alice, '/projects')).projects.find(row => row.id === newId);
  assert.equal(newSummary.phase, 'planning');
});

test('wishes: private CRUD, validation, isolation and concurrency-safe limit', { timeout: 120000 }, async t => {
  const f = await fixture(t);
  const alice = await f.register('wish_alice');
  const bob = await f.register('wish_bob');
  const maxUser = await f.register('wish_max');

  assert.deepEqual(await f.request(alice, '/wishes'), { wishes: [] });
  assert.deepEqual(await f.request(alice, '/wishes', { name: ' 看极光 ', note: '去冰岛' }), { ok: true });
  assert.deepEqual(await f.request(alice, '/wishes', { name: '吃拉面', note: '' }), { ok: true });
  let wishes = (await f.request(alice, '/wishes')).wishes;
  assert.equal(wishes.length, 2);
  const aurora = wishes.find(row => row.name === '看极光');
  assert.ok(aurora?.id);
  assert.equal(aurora.note, '去冰岛');
  assert.deepEqual(Object.keys(aurora).sort(), ['id', 'name', 'note']);
  assert.equal(wishes.find(row => row.name === '吃拉面').note, '');

  await f.request(alice, '/wishes', { name: '   ', note: '' }, 400);
  await f.request(alice, '/wishes', { name: '', note: '' }, 400);
  await f.request(alice, '/wishes', { name: 'a'.repeat(101), note: '' }, 400);
  await f.request(alice, '/wishes', { name: '合法', note: 'b'.repeat(501) }, 400);
  await f.request(alice, '/wishes', { name: '缺备注' }, 400);
  await f.request(alice, '/wishes/not-a-uuid', { name: '修改', note: '' }, 400);

  assert.deepEqual(await f.request(alice, '/wishes/' + aurora.id, {
    name: '看极光 2', note: '冰岛与挪威',
  }), { ok: true });
  wishes = (await f.request(alice, '/wishes')).wishes;
  assert.equal(wishes.find(row => row.id === aurora.id).name, '看极光 2');
  assert.equal(wishes.find(row => row.id === aurora.id).note, '冰岛与挪威');

  // Other users cannot list, update or delete private wishes.
  assert.deepEqual(await f.request(bob, '/wishes'), { wishes: [] });
  assert.deepEqual(await f.request(bob, '/wishes', { name: 'Bob 愿望', note: '私人' }), { ok: true });
  assert.equal((await f.request(bob, '/wishes')).wishes.length, 1);
  assert.equal((await f.request(alice, '/wishes')).wishes.length, 2);
  await f.request(bob, '/wishes/' + aurora.id, { name: '被篡改', note: '' }, 404);
  await f.request(bob, '/wishes/' + aurora.id, undefined, 404, 'DELETE');
  assert.equal((await f.request(alice, '/wishes')).wishes.find(row => row.id === aurora.id).name, '看极光 2');

  assert.deepEqual(await f.request(alice, '/wishes/' + aurora.id, undefined, 200, 'DELETE'), { ok: true });
  await f.request(alice, '/wishes/' + aurora.id, undefined, 404, 'DELETE');
  assert.equal((await f.request(alice, '/wishes')).wishes.length, 1);

  // Count limit is enforced atomically: 99 existing, two concurrent creates allow only one.
  for (let i = 0; i < 99; i++) {
    await f.request(maxUser, '/wishes', { name: '愿望 ' + i, note: '' });
  }
  const concurrent = await Promise.all([
    f.request(maxUser, '/wishes', { name: '并发 A', note: '' }, [200, 409]),
    f.request(maxUser, '/wishes', { name: '并发 B', note: '' }, [200, 409]),
  ]);
  assert.equal(concurrent.filter(row => row.ok).length, 1);
  assert.equal((await f.request(maxUser, '/wishes')).wishes.length, 100);
  await f.request(maxUser, '/wishes', { name: '超过上限', note: '' }, 409);
});

test('invitations: privacy, permissions, dedupe, revocation, cleanup, deletion and concurrency', { timeout: 180000 }, async t => {
  const f = await fixture(t);
  const alice = await f.register('inv_alice');
  const bob = await f.register('inv_bob');
  const carol = await f.register('inv_carol');
  const dave = await f.register('inv_dave');
  const erin = await f.register('inv_erin');
  const ownerMax = await f.register('inv_owner_max');
  const targetMax = await f.register('inv_target_max');

  const parentId = (await f.request(alice, '/projects', projectData('Invite Trip', 'p'))).id;
  const childId = (await f.request(alice, '/projects', {
    ...projectData('Kyoto Child', 'k'), parentId,
  })).id;
  const parentPath = '/projects/' + parentId;
  const childPath = '/projects/' + childId;

  // Owner sends a pending invitation with the exact public shape.
  assert.deepEqual(await f.request(alice, '/invitations', {
    projectId: parentId, username: ' INV_BOB ', role: 'editor',
  }), { ok: true });
  let aliceInvites = await f.request(alice, '/invitations');
  assert.deepEqual(aliceInvites.incoming, []);
  assert.equal(aliceInvites.outgoing.length, 1);
  const bobInvite = aliceInvites.outgoing[0];
  assert.deepEqual(Object.keys(bobInvite).sort(), ['from', 'id', 'projectId', 'role', 'title', 'to']);
  assert.equal(bobInvite.projectId, parentId);
  assert.equal(bobInvite.title, 'Invite Trip');
  assert.equal(bobInvite.from, alice.username);
  assert.equal(bobInvite.to, bob.username);
  assert.equal(bobInvite.role, 'editor');
  let bobInvites = await f.request(bob, '/invitations');
  assert.equal(bobInvites.outgoing.length, 0);
  assert.deepEqual(bobInvites.incoming, [bobInvite]);
  assert.deepEqual(await f.request(carol, '/invitations'), { incoming: [], outgoing: [] });
  // Pending invitations do not grant access or expose project data.
  await f.request(bob, parentPath, undefined, 404);
  assert.ok((await f.request(bob, '/projects')).projects.every(row => row.id !== parentId));

  // Duplicate, self, missing-user, invalid, unauthorized and shared-segment invitations are rejected.
  await f.request(alice, '/invitations', {
    projectId: parentId, username: bob.username, role: 'editor',
  }, 409);
  await f.request(alice, '/invitations', {
    projectId: parentId, username: alice.username, role: 'viewer',
  }, 400);
  await f.request(alice, '/invitations', {
    projectId: parentId, username: 'missing_user', role: 'viewer',
  }, 404);
  await f.request(alice, '/invitations', {
    projectId: parentId, username: carol.username, role: 'admin',
  }, 400);
  await f.request(alice, '/invitations', {
    projectId: parentId, username: carol.username, role: 'viewer',
    extra: true,
  });
  await f.request(bob, '/invitations', {
    projectId: parentId, username: carol.username, role: 'viewer',
  }, 404);
  await f.request(carol, '/invitations', {
    projectId: parentId, username: bob.username, role: 'viewer',
  }, 404);
  const segment = (await f.request(alice, parentPath + '/share', {
    base: 1, ids: ['pr'], name: 'Shared bit',
  })).id;
  await f.request(alice, '/invitations', {
    projectId: segment, username: carol.username, role: 'viewer',
  }, 400);

  // Invitation actions enforce actors and do not leak invitations to third parties.
  const carolInvite = (await f.request(alice, '/invitations')).outgoing
    .find(row => row.to === carol.username);
  assert.ok(carolInvite);
  await f.request(dave, '/invitations/' + carolInvite.id, { action: 'accept' }, 404);
  await f.request(carol, '/invitations/' + carolInvite.id, { action: 'cancel' }, 403);
  await f.request(alice, '/invitations/' + carolInvite.id, { action: 'accept' }, 403);
  assert.deepEqual(await f.request(alice, '/invitations/' + carolInvite.id, { action: 'cancel' }), { ok: true });
  await f.request(carol, '/invitations/' + carolInvite.id, { action: 'accept' }, 404);
  assert.ok((await f.request(carol, '/invitations')).incoming.every(row => row.id !== carolInvite.id));

  // Decline consumes an invitation without granting access.
  await f.request(alice, '/invitations', {
    projectId: childId, username: dave.username, role: 'viewer',
  });
  const daveChildInvite = (await f.request(dave, '/invitations')).incoming
    .find(row => row.projectId === childId);
  assert.ok(daveChildInvite);
  assert.deepEqual(await f.request(dave, '/invitations/' + daveChildInvite.id, { action: 'decline' }), { ok: true });
  await f.request(dave, childPath, undefined, 404);
  await f.request(dave, '/invitations/' + daveChildInvite.id, { action: 'accept' }, 404);
  assert.deepEqual((await f.request(dave, '/invitations')).incoming, []);

  // Accepting a parent invite grants inherited child access, clears child invites and notifies WS.
  await f.request(alice, '/invitations', {
    projectId: childId, username: bob.username, role: 'viewer',
  });
  bobInvites = await f.request(bob, '/invitations');
  assert.equal(bobInvites.incoming.length, 2);
  const childInviteForBob = bobInvites.incoming.find(row => row.projectId === childId);
  assert.ok(childInviteForBob);
  const aliceSocket = await connectSocket(t, f.ws(), alice.token);
  const bobSocket = await connectSocket(t, f.ws(), bob.token);
  const aliceRefresh = nextRefresh(aliceSocket);
  const bobRefresh = nextRefresh(bobSocket);
  assert.deepEqual(await f.request(bob, '/invitations/' + bobInvite.id, { action: 'accept' }), { ok: true });
  await Promise.all([aliceRefresh, bobRefresh]);
  bobSocket.terminate();
  aliceSocket.terminate();

  const parentDoc = await f.request(bob, parentPath);
  assert.equal(parentDoc.role, 'editor');
  assert.equal(parentDoc.revision, 2);
  assert.deepEqual(parentDoc.members, []);
  assert.ok(!('inheritedMembers' in parentDoc));
  const parentOwnerDoc = await f.request(alice, parentPath);
  assert.deepEqual(parentOwnerDoc.members, [{ username: bob.username, role: 'editor' }]);
  assert.deepEqual(parentOwnerDoc.inheritedMembers, []);
  const childDoc = await f.request(bob, childPath);
  assert.equal(childDoc.role, 'editor');
  assert.equal(childDoc.inheritedRole, 'editor');
  assert.equal(childDoc.revision, 1);
  assert.deepEqual(childDoc.members, []);
  const childOwnerDoc = await f.request(alice, childPath);
  assert.deepEqual(childOwnerDoc.inheritedMembers, [{ username: bob.username, role: 'editor' }]);
  assert.ok((await f.request(bob, '/projects')).projects.some(row => row.id === parentId));
  assert.ok((await f.request(bob, '/projects')).projects.some(row => row.id === childId));
  assert.deepEqual(await f.request(bob, '/invitations'), { incoming: [], outgoing: [] });
  await f.request(bob, '/invitations/' + childInviteForBob.id, { action: 'accept' }, 404);

  // Accepted role semantics and owner-only invitation management remain intact.
  const savedByBob = await f.request(bob, parentPath + '/save', {
    base: 2, changes: [{ kind: 'title', id: 'title', value: 'Invite Trip Edited' }],
  });
  assert.equal(savedByBob.revision, 3);
  await f.request(bob, '/invitations', {
    projectId: parentId, username: carol.username, role: 'viewer',
  }, 403);
  await f.request(bob, parentPath + '/schedule', {
    phase: 'planning', startDate: null, endDate: null,
  }, 403);
  await f.request(alice, '/invitations', {
    projectId: parentId, username: bob.username, role: 'viewer',
  }, 409);
  await f.request(alice, '/invitations', {
    projectId: childId, username: bob.username, role: 'viewer',
  }, 409);
  await f.request(alice, '/invitations', {
    projectId: parentId, username: dave.username, role: 'viewer',
  });
  const daveParentInvite = (await f.request(dave, '/invitations')).incoming.find(row => row.projectId === parentId);
  await f.request(dave, '/invitations/' + daveParentInvite.id, { action: 'accept' });
  const viewerDoc = await f.request(dave, parentPath);
  assert.equal(viewerDoc.role, 'viewer');
  assert.equal(viewerDoc.revision, 3);
  await f.request(dave, parentPath + '/save', {
    base: 3, changes: [{ kind: 'title', id: 'title', value: 'nope' }],
  }, 403);

  // Direct member changes remove conflicting pending invitations on the project and descendants.
  await f.request(alice, '/invitations', {
    projectId: childId, username: carol.username, role: 'editor',
  });
  const carolChildInvite = (await f.request(carol, '/invitations')).incoming
    .find(row => row.projectId === childId);
  assert.ok(carolChildInvite);
  await f.request(alice, childPath + '/members', { username: carol.username, role: 'viewer' });
  assert.deepEqual((await f.request(carol, '/invitations')).incoming, []);
  await f.request(carol, '/invitations/' + carolChildInvite.id, { action: 'accept' }, 404);
  assert.equal((await f.request(carol, childPath)).role, 'viewer');

  // Granting an ancestor member also removes descendant invitations for that account.
  await f.request(alice, '/invitations', {
    projectId: childId, username: erin.username, role: 'editor',
  });
  const erinChildInvite = (await f.request(erin, '/invitations')).incoming
    .find(row => row.projectId === childId);
  assert.ok(erinChildInvite);
  await f.request(alice, parentPath + '/members', { username: erin.username, role: 'viewer' });
  assert.deepEqual((await f.request(erin, '/invitations')).incoming, []);
  await f.request(erin, '/invitations/' + erinChildInvite.id, { action: 'accept' }, 404);
  const erinChild = await f.request(erin, childPath);
  assert.equal(erinChild.role, 'viewer');
  assert.equal(erinChild.inheritedRole, 'viewer');

  // Concurrent duplicate invitations and concurrent accepts remain atomic.
  const raceId = (await f.request(alice, '/projects', projectData('Invite Race', 'q'))).id;
  const duplicates = await Promise.all([
    f.request(alice, '/invitations', { projectId: raceId, username: dave.username, role: 'viewer' }, [200, 409]),
    f.request(alice, '/invitations', { projectId: raceId, username: dave.username, role: 'editor' }, [200, 409]),
  ]);
  assert.equal(duplicates.filter(row => row.ok).length, 1);
  const raceInvite = (await f.request(dave, '/invitations')).incoming.find(row => row.projectId === raceId);
  assert.ok(raceInvite);
  const accepts = await Promise.all([
    f.request(dave, '/invitations/' + raceInvite.id, { action: 'accept' }, [200, 404]),
    f.request(dave, '/invitations/' + raceInvite.id, { action: 'accept' }, [200, 404]),
  ]);
  assert.equal(accepts.filter(row => row.ok).length, 1);
  assert.equal((await f.request(dave, '/projects/' + raceId)).role, 'viewer');

  // Deleting a project cascades its pending invitations; later accept fails cleanly.
  const deletedId = (await f.request(alice, '/projects', projectData('Delete Invite', 'd'))).id;
  await f.request(alice, '/invitations', { projectId: deletedId, username: carol.username, role: 'viewer' });
  const deleteInvite = (await f.request(carol, '/invitations')).incoming.find(row => row.projectId === deletedId);
  assert.ok(deleteInvite);
  assert.deepEqual(await f.request(alice, '/projects/' + deletedId, undefined, 200, 'DELETE'), {});
  assert.ok((await f.request(carol, '/invitations')).incoming.every(row => row.projectId !== deletedId));
  await f.request(carol, '/invitations/' + deleteInvite.id, { action: 'accept' }, 404);
  await f.request(carol, '/projects/' + deletedId, undefined, 404);

  // Pending invitation cap is enforced atomically across concurrent sends.
  const maxProjects = [];
  for (let i = 0; i < 51; i++) {
    maxProjects.push((await f.request(ownerMax, '/projects', {
      ...projectData('Invite Cap ' + i, 'x' + i),
      nodes: [], routes: [],
    })).id);
  }
  for (let i = 0; i < 49; i++) {
    await f.request(ownerMax, '/invitations', {
      projectId: maxProjects[i], username: targetMax.username, role: 'viewer',
    });
  }
  const capped = await Promise.all([
    f.request(ownerMax, '/invitations', {
      projectId: maxProjects[49], username: targetMax.username, role: 'viewer',
    }, [200, 409]),
    f.request(ownerMax, '/invitations', {
      projectId: maxProjects[50], username: targetMax.username, role: 'viewer',
    }, [200, 409]),
  ]);
  assert.equal(capped.filter(row => row.ok).length, 1);
  assert.equal((await f.request(ownerMax, '/invitations')).outgoing.length, 50);
  await f.request(ownerMax, '/invitations', {
    projectId: maxProjects[49], username: targetMax.username, role: 'viewer',
  }, 409);
});
