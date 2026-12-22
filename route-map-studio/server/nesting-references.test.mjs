import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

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

test('cloud nesting, inheritance, references, owner-only management and delete guards', { timeout: 120000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-nesting-'));
  const child = fork(new URL('./main.mjs', import.meta.url), [], {
    env: {
      ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, PORT: '0', OPENFREEMAP_ORIGIN: 'http://127.0.0.1:1',
      ROUTEMAP_SKIP_COVER_WARM: '1',
    },
  });
  const exit = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    await exit;
    await rm(dir, { recursive: true, force: true });
  });
  const [port] = await Promise.race([
    once(child, 'message'),
    exit.then(() => { throw new Error('Server stopped before startup'); }),
  ]);
  assert.ok(port > 0);
  const origin = 'http://127.0.0.1:' + port;
  const wsOrigin = 'ws://127.0.0.1:' + port + '/live';

  async function request(token, path, body, expected = 200, method = body === undefined ? 'GET' : 'POST') {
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
  const register = async username => request('', '/register', { username, password: randomUUID() });
  const alice = await register('alice_n');
  const bob = await register('bob_n');
  const carol = await register('carol_n');

  // Alice owns a tree and a sibling; Bob owns his own tree; Carol owns one project.
  const root = (await request(alice.token, '/projects', projectData('Root', 'a'))).id;
  const childId = (await request(alice.token, '/projects', { ...projectData('Child', 'b'), parentId: root })).id;
  const grand = (await request(alice.token, '/projects', { ...projectData('Grand', 'c'), parentId: childId })).id;
  const sibling = (await request(alice.token, '/projects', { ...projectData('Sibling', 'd'), parentId: root })).id;
  const bobRoot = (await request(bob.token, '/projects', projectData('BobRoot', 'e'))).id;
  const bobChild = (await request(bob.token, '/projects', { ...projectData('BobChild', 'f'), parentId: bobRoot })).id;
  const carolRoot = (await request(carol.token, '/projects', projectData('CarolRoot', 'g'))).id;
  // Regression: an owner's own projects must not disappear from the flat list.
  const aliceInitialList = await request(alice.token, '/projects');
  assert.deepEqual(aliceInitialList.projects.map(row => row.id).sort(), [root, childId, grand, sibling].sort());
  assert.ok(aliceInitialList.projects.every(row => row.role === 'owner' && row.parentId !== undefined));

  // Direct grants: Carol directly on Grand; Bob directly editor on Child.
  await request(alice.token, `/projects/${grand}/members`, { username: carol.username, role: 'viewer' });
  await request(alice.token, `/projects/${childId}/members`, { username: bob.username, role: 'editor' });

  // Inherited/direct permissions and ancestor leak prevention.
  const initialCarolGrand = await request(carol.token, `/projects/${grand}`);
  assert.equal(initialCarolGrand.role, 'viewer');
  assert.equal(initialCarolGrand.parentId, null);
  assert.equal(initialCarolGrand.inheritedRole, null);
  assert.equal(initialCarolGrand.collaborative, true);
  assert.deepEqual(initialCarolGrand.members, []);
  assert.ok(!('inheritedMembers' in initialCarolGrand));
  const carolInitialList = await request(carol.token, '/projects');
  assert.deepEqual(carolInitialList.projects.map(row => row.id).sort(), [carolRoot, grand].sort());
  const carolGrandSummary = carolInitialList.projects.find(row => row.id === grand);
  assert.equal(carolGrandSummary.role, 'viewer');
  assert.equal(carolGrandSummary.parentId, null);
  assert.equal(carolGrandSummary.inheritedRole, null);
  assert.equal(carolGrandSummary.collaborative, true);
  await request(carol.token, `/projects/${childId}`, undefined, 404);
  await request(carol.token, `/projects/${root}`, undefined, 404);
  await request(carol.token, `/projects/${grand}/save`, {
    base: 1, changes: [{ kind: 'title', id: 'title', value: 'nope' }],
  }, 403);
  await request(carol.token, `/projects/${grand}/members`, { username: bob.username, role: 'viewer' }, 403);
  await request(carol.token, `/projects/${grand}`, undefined, 403, 'DELETE');

  const bobChildDoc = await request(bob.token, `/projects/${childId}`);
  assert.equal(bobChildDoc.role, 'editor');
  assert.equal(bobChildDoc.parentId, null);
  assert.equal(bobChildDoc.inheritedRole, null);
  assert.equal(bobChildDoc.collaborative, true);
  const bobGrandDoc = await request(bob.token, `/projects/${grand}`);
  assert.equal(bobGrandDoc.role, 'editor');
  assert.equal(bobGrandDoc.parentId, childId);
  assert.equal(bobGrandDoc.inheritedRole, 'editor');
  assert.deepEqual(bobGrandDoc.members, []);
  await request(bob.token, `/projects/${root}`, undefined, 404);
  await request(bob.token, `/projects/${sibling}`, undefined, 404);

  const bobList = await request(bob.token, '/projects');
  assert.deepEqual(bobList.projects.map(row => row.id).sort(), [childId, grand, bobRoot, bobChild].sort());
  const bobGrandSummary = bobList.projects.find(row => row.id === grand);
  assert.equal(bobGrandSummary.role, 'editor');
  assert.equal(bobGrandSummary.inheritedRole, 'editor');
  assert.equal(bobGrandSummary.parentId, childId);
  assert.equal(bobGrandSummary.collaborative, true);
  const bobChildSummary = bobList.projects.find(row => row.id === childId);
  assert.equal(bobChildSummary.parentId, null);

  // Owner sees direct members and inherited members separately.
  const ownerGrand = await request(alice.token, `/projects/${grand}`);
  assert.deepEqual(ownerGrand.members, [{ username: carol.username, role: 'viewer' }]);
  assert.ok(ownerGrand.inheritedMembers.some(row => row.username === bob.username && row.role === 'editor'));
  assert.equal(ownerGrand.inheritedMembers.length, 1);

  // Bob cannot create a child under a project he only edits, nor a non-owner management action.
  await request(bob.token, '/projects', { ...projectData('BadChild', 'h'), parentId: childId }, 403);
  await request(bob.token, `/projects/${childId}/rename`, { title: 'nope' }, 403);

  // Editor can change graph data through entity merge, not style/viewport or old full data.
  const savedChild = await request(bob.token, `/projects/${childId}/save`, {
    base: 1, changes: [{ kind: 'title', id: 'title', value: 'Child edited' }],
  });
  assert.equal(savedChild.revision, 2);
  assert.equal(savedChild.merged.title, 'Child edited');
  assert.equal(savedChild.merged.style.hud.subtitle, 'Child');
  await request(bob.token, `/projects/${childId}/save`, {
    base: 2, changes: [], style: projectData('x').style,
  }, 403);
  await request(bob.token, `/projects/${childId}/save`, {
    base: 2, changes: [], viewport: { center: [135, 35], zoom: 9 },
  }, 403);
  // Only the owner may attempt the legacy full-data write, and collaborative projects reject it.
  await request(bob.token, `/projects/${childId}/save`, { base: 2, data: projectData('hack') }, 403);
  await request(alice.token, `/projects/${childId}/save`, { base: 2, data: projectData('hack') }, 400);

  // Alice has viewer access to Bob's tree so she can reference it without transitive grants.
  await request(bob.token, `/projects/${bobRoot}/members`, { username: alice.username, role: 'viewer' });
  assert.deepEqual(await request(alice.token, `/projects/${root}/references`, { id: bobRoot }), { ok: true });
  assert.deepEqual(await request(alice.token, `/projects/${childId}/references`, { id: bobRoot }), { ok: true });
  // Cross-tree reference from sibling directly to Bob's descendant.
  assert.deepEqual(await request(alice.token, `/projects/${sibling}/references`, { id: bobChild }), { ok: true });

  const rootDoc = await request(alice.token, `/projects/${root}`);
  assert.equal(rootDoc.revision, 1);
  assert.deepEqual(rootDoc.referenceIds, [bobRoot]);
  const rootLinks = rootDoc.links;
  assert.equal(rootLinks.filter(link => link.id === bobRoot).length, 1);
  assert.equal(rootLinks.filter(link => link.id === bobChild).length, 1);
  assert.equal(new Set(rootLinks.map(link => link.id)).size, rootLinks.length);
  for (const [id, kind] of [[childId, 'child'], [grand, 'child'], [sibling, 'child'],
    [bobRoot, 'reference'], [bobChild, 'reference']]) {
    assert.ok(rootLinks.some(link => link.id === id && link.kind === kind), `${id} ${kind}`);
  }
  for (const link of rootLinks) {
    assert.deepEqual(Object.keys(link.data).sort(), ['nodes', 'routes', 'title']);
    if (link.kind !== 'segment') assert.equal(link.day, null);
  }
  const rootSummary = (await request(alice.token, '/projects')).projects.find(row => row.id === root);
  assert.deepEqual(rootSummary.referenceIds, [bobRoot]);
  assert.equal(rootSummary.parentId, null);
  assert.equal(rootSummary.collaborative, false);

  // Duplicate, self, same-tree and cyclic references are rejected.
  await request(alice.token, `/projects/${root}/references`, { id: bobRoot }, 409);
  await request(alice.token, `/projects/${root}/references`, { id: root }, 409);
  await request(alice.token, `/projects/${root}/references`, { id: childId }, 409);
  await request(alice.token, `/projects/${childId}/references`, { id: sibling }, 409);
  // Bob has no access to Alice's root yet, so the source is invisible.
  await request(bob.token, `/projects/${bobRoot}/references`, { id: root }, 404);
  // Grant Bob viewer on Alice's root; the source is now visible, but references would form a cycle.
  await request(alice.token, `/projects/${root}/members`, { username: bob.username, role: 'viewer' });
  const bobRootView = await request(bob.token, `/projects/${root}`);
  assert.equal(bobRootView.role, 'viewer');
  await request(bob.token, `/projects/${bobRoot}/references`, { id: root }, 409);
  await request(bob.token, `/projects/${bobChild}/references`, { id: root }, 409);
  // Cycle detection must walk both parent->child and target->source/reference edges:
  // root -> bobRoot (ref), bobRoot -> bobChild (parent), bobChild -> carolRoot (ref)
  // means carolRoot must not be able to reference root back.
  await request(carol.token, `/projects/${carolRoot}/members`, { username: bob.username, role: 'viewer' });
  assert.deepEqual(await request(bob.token, `/projects/${bobChild}/references`, { id: carolRoot }), { ok: true });
  await request(alice.token, `/projects/${root}/members`, { username: carol.username, role: 'viewer' });
  await request(carol.token, `/projects/${carolRoot}/references`, { id: root }, 409);
  await request(alice.token, `/projects/${root}/members`, { username: carol.username, role: null });
  await request(bob.token, `/projects/${bobChild}/references`, { id: carolRoot, remove: true });
  await request(carol.token, `/projects/${carolRoot}/members`, { username: bob.username, role: null });

  // Non-owner direct editor cannot manage members/references/delete or link old segments.
  await request(bob.token, `/projects/${childId}/members`, { username: carol.username, role: 'viewer' }, 403);
  await request(bob.token, `/projects/${childId}/references`, { id: bobRoot, remove: true }, 403);
  await request(bob.token, `/projects/${childId}`, undefined, 403, 'DELETE');

  // Reference is not a transitive grant: Carol can reference Bob's tree only with independent access.
  await request(bob.token, `/projects/${bobRoot}/members`, { username: carol.username, role: 'viewer' });
  assert.deepEqual(await request(carol.token, `/projects/${carolRoot}/references`, { id: bobRoot }), { ok: true });
  let carolDoc = await request(carol.token, `/projects/${carolRoot}`);
  assert.equal(carolDoc.revision, 1);
  assert.deepEqual(carolDoc.referenceIds, [bobRoot]);
  assert.ok(carolDoc.links.some(link => link.id === bobRoot && link.kind === 'reference'));
  assert.ok(carolDoc.links.some(link => link.id === bobChild && link.kind === 'reference'));
  // Revoking Carol's source permission hides all traces and keeps the reference row unrevisioned.
  await request(bob.token, `/projects/${bobRoot}/members`, { username: carol.username, role: null });
  carolDoc = await request(carol.token, `/projects/${carolRoot}`);
  assert.equal(carolDoc.revision, 1);
  assert.deepEqual(carolDoc.referenceIds, []);
  assert.deepEqual(carolDoc.links, []);
  // Re-granting source access must not resurrect the revoked (ghost) reference.
  await request(bob.token, `/projects/${bobRoot}/members`, { username: carol.username, role: 'viewer' });
  carolDoc = await request(carol.token, `/projects/${carolRoot}`);
  assert.equal(carolDoc.revision, 1);
  assert.deepEqual(carolDoc.referenceIds, []);
  assert.deepEqual(carolDoc.links, []);
  await request(bob.token, `/projects/${bobRoot}/members`, { username: carol.username, role: null });
  // Alice's independent viewer permission still sees Bob's tree in overlay.
  assert.ok((await request(alice.token, `/projects/${root}`)).links.some(link => link.id === bobRoot));

  // Removing a direct reference leaves source untouched; child references still contribute to the overlay.
  await request(alice.token, `/projects/${root}/references`, { id: bobRoot, remove: true });
  let afterRemove = await request(alice.token, `/projects/${root}`);
  assert.equal(afterRemove.revision, 1);
  assert.deepEqual(afterRemove.referenceIds, []);
  assert.ok(afterRemove.links.some(link => link.id === bobRoot));
  await request(alice.token, `/projects/${childId}/references`, { id: bobRoot, remove: true });
  await request(alice.token, `/projects/${sibling}/references`, { id: bobChild, remove: true });
  afterRemove = await request(alice.token, `/projects/${root}`);
  assert.ok(!afterRemove.links.some(link => link.id === bobRoot || link.id === bobChild));
  assert.equal((await request(bob.token, `/projects/${bobRoot}`)).data.title, 'BobRoot');
  // Removing an absent reference is idempotent.
  assert.deepEqual(await request(alice.token, `/projects/${root}/references`, { id: bobRoot, remove: true }), { ok: true });

  // Highest role wins, and revoking an ancestor grant preserves a direct grant.
  // Carol keeps a direct viewer grant on Grand, so a reference to Grand survives
  // revoking Carol's inherited editor grant from Root.
  assert.deepEqual(await request(carol.token, `/projects/${carolRoot}/references`, { id: grand }), { ok: true });
  await request(alice.token, `/projects/${root}/members`, { username: carol.username, role: 'editor' });
  let carolGrand = await request(carol.token, `/projects/${grand}`);
  assert.equal(carolGrand.role, 'editor');
  assert.equal(carolGrand.inheritedRole, 'editor');
  assert.equal(carolGrand.parentId, childId);
  let carolChild = await request(carol.token, `/projects/${childId}`);
  assert.equal(carolChild.role, 'editor');
  assert.equal(carolChild.inheritedRole, 'editor');
  await request(alice.token, `/projects/${root}/members`, { username: carol.username, role: null });
  await request(carol.token, `/projects/${childId}`, undefined, 404);
  carolGrand = await request(carol.token, `/projects/${grand}`);
  assert.equal(carolGrand.role, 'viewer');
  assert.equal(carolGrand.inheritedRole, null);
  assert.equal(carolGrand.parentId, null);
  const carolRootAfterRevoke = await request(carol.token, `/projects/${carolRoot}`);
  assert.ok(carolRootAfterRevoke.referenceIds.includes(grand));
  assert.ok(carolRootAfterRevoke.links.some(link => link.id === grand && link.kind === 'reference'));
  await request(carol.token, `/projects/${carolRoot}/references`, { id: grand, remove: true });

  // Bob has both direct editor on Child and inherited viewer from Root: effective role is editor,
  // while inheritedRole reports the ancestor role.
  let bobChildAfter = await request(bob.token, `/projects/${childId}`);
  assert.equal(bobChildAfter.role, 'editor');
  assert.equal(bobChildAfter.inheritedRole, 'viewer');
  assert.equal(bobChildAfter.parentId, root);

  // Non-empty parent deletion is rejected; leaf deletion succeeds.
  await request(alice.token, `/projects/${root}`, undefined, 409, 'DELETE');
  await request(alice.token, `/projects/${childId}`, undefined, 409, 'DELETE');
  await request(alice.token, `/projects/${sibling}`, undefined, 200, 'DELETE');

  // Old shared-segment path remains intact, including /links day and segment kind.
  const trip = (await request(alice.token, '/projects', projectData('Trip', 't'))).id;
  const { id: segment } = await request(alice.token, `/projects/${trip}/share`, {
    base: 1, ids: ['tr'], name: 'Old segment',
  });
  let tripDoc = await request(alice.token, `/projects/${trip}`);
  assert.equal(tripDoc.links.length, 1);
  assert.equal(tripDoc.links[0].id, segment);
  assert.equal(tripDoc.links[0].kind, 'segment');
  assert.equal(tripDoc.links[0].day, null);
  assert.deepEqual(Object.keys(tripDoc.links[0].data).sort(), ['nodes', 'routes', 'title']);
  await request(alice.token, `/projects/${trip}/links`, { base: 2, id: segment, day: 4 });
  tripDoc = await request(alice.token, `/projects/${trip}`);
  assert.equal(tripDoc.links[0].day, 4);
  await request(alice.token, `/projects/${segment}/references`, { id: root }, 400);
  await request(alice.token, `/projects/${trip}/references`, { id: segment }, 400);
  await request(bob.token, `/projects/${trip}/references`, { id: segment }, 404);
  await request(alice.token, `/projects/${segment}/members`, { username: bob.username, role: 'editor' });
  const segmentSave = await request(bob.token, `/projects/${segment}/save`, {
    base: 1, changes: [{ kind: 'title', id: 'title', value: 'Segment edited' }],
  });
  assert.equal(segmentSave.revision, 2);
  assert.ok(!('merged' in segmentSave));

  // Notifications: member changes, reference add/remove and revocations refresh affected viewers.
  const notifTarget = (await request(alice.token, '/projects', projectData('NotifTarget', 'n'))).id;
  const notifSource = (await request(alice.token, '/projects', projectData('NotifSource', 's'))).id;
  await request(alice.token, `/projects/${notifTarget}/members`, { username: carol.username, role: 'viewer' });
  const socket = new WebSocket(wsOrigin);
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const nextRefresh = () => once(socket, 'message', { signal: AbortSignal.timeout(6000) })
    .then(([data]) => assert.equal(data.toString(), 'refresh'));
  let refresh = nextRefresh();
  socket.send(carol.token);
  await refresh;
  refresh = nextRefresh();
  await request(alice.token, `/projects/${notifTarget}/references`, { id: notifSource });
  await refresh;
  assert.equal((await request(alice.token, `/projects/${notifTarget}`)).revision, 1);
  let carolNotif = await request(carol.token, `/projects/${notifTarget}`);
  assert.equal(carolNotif.revision, 1);
  assert.deepEqual(carolNotif.referenceIds, []);
  assert.ok(!carolNotif.links.some(link => link.id === notifSource));
  refresh = nextRefresh();
  await request(alice.token, `/projects/${notifSource}/members`, { username: carol.username, role: 'viewer' });
  await refresh;
  carolNotif = await request(carol.token, `/projects/${notifTarget}`);
  assert.deepEqual(carolNotif.referenceIds, [notifSource]);
  assert.ok(carolNotif.links.some(link => link.id === notifSource && link.kind === 'reference'));
  assert.equal(carolNotif.revision, 1);
  refresh = nextRefresh();
  await request(alice.token, `/projects/${notifSource}/members`, { username: carol.username, role: null });
  await refresh;
  carolNotif = await request(carol.token, `/projects/${notifTarget}`);
  assert.deepEqual(carolNotif.referenceIds, []);
  assert.ok(!carolNotif.links.some(link => link.id === notifSource));
  refresh = nextRefresh();
  await request(alice.token, `/projects/${notifSource}/members`, { username: carol.username, role: 'viewer' });
  await refresh;
  refresh = nextRefresh();
  await request(alice.token, `/projects/${notifTarget}/references`, { id: notifSource, remove: true });
  await refresh;
  refresh = nextRefresh();
  await request(alice.token, `/projects/${notifSource}/members`, { username: carol.username, role: null });
  await refresh;
  refresh = nextRefresh();
  await request(alice.token, `/projects/${notifTarget}/members`, { username: carol.username, role: null });
  await refresh;
  await request(carol.token, `/projects/${notifTarget}`, undefined, 404);
});

test('complete project save modes, clocks, style/viewport ownership and legacy compatibility', { timeout: 120000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-save-'));
  const child = fork(new URL('./main.mjs', import.meta.url), [], {
    env: {
      ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, PORT: '0', OPENFREEMAP_ORIGIN: 'http://127.0.0.1:1',
      ROUTEMAP_SKIP_COVER_WARM: '1',
    },
  });
  const exit = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    await exit;
    await rm(dir, { recursive: true, force: true });
  });
  const [port] = await Promise.race([
    once(child, 'message'),
    exit.then(() => { throw new Error('Server stopped before startup'); }),
  ]);
  assert.ok(port > 0);
  const origin = 'http://127.0.0.1:' + port;

  async function request(token, path, body, expected = 200, method = body === undefined ? 'GET' : 'POST') {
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
  const register = async username => request('', '/register', { username, password: randomUUID() });
  const owner = await register('save_owner');
  const editor = await register('save_editor');
  const viewer = await register('save_viewer');
  const id = (await request(owner.token, '/projects', projectData('SaveTrip', 's'))).id;
  const path = '/projects/' + id;

  // Non-collaborative complete project: strict full-data writes, then entity-level merge.
  const dataV2 = { ...projectData('SaveTrip', 's'), title: 'Data v2' };
  await request(owner.token, path + '/save', { base: 1, data: dataV2 });
  await request(owner.token, path + '/save', { base: 1, data: projectData('stale', 's') }, 409);
  let saved = await request(owner.token, path + '/save', {
    base: 2, changes: [{ kind: 'nodes', id: 'sa', value: point('sa', 135, { name: 'Node A v2' }) }],
  });
  assert.equal(saved.revision, 3);
  assert.deepEqual(Object.keys(saved.merged).sort(), ['nodes', 'routes', 'style', 'title', 'version', 'viewport']);
  assert.equal(saved.merged.style.hud.subtitle, 'SaveTrip');
  assert.equal(saved.merged.nodes[0].name, 'Node A v2');
  await request(owner.token, path + '/save', {
    base: 2, changes: [{ kind: 'nodes', id: 'sa', value: point('sa', 135, { name: 'stale' }) }],
  }, 409);

  // Editable collaborative project: editors use changes, only owner may send style/viewport.
  await request(owner.token, `${path}/members`, { username: editor.username, role: 'editor' });
  await request(owner.token, `${path}/members`, { username: viewer.username, role: 'viewer' });
  await request(editor.token, path + '/save', { base: 3, data: dataV2 }, 403);
  await request(owner.token, path + '/save', { base: 3, data: dataV2 }, 400);
  saved = await request(editor.token, path + '/save', {
    base: 3, changes: [{ kind: 'nodes', id: 'sb', value: point('sb', 136, { name: 'Node B v2' }) }],
  });
  assert.equal(saved.revision, 4);
  assert.equal(saved.merged.nodes[1].name, 'Node B v2');
  await request(editor.token, path + '/save', { base: 4, changes: [], style: dataV2.style }, 403);
  await request(editor.token, path + '/save', {
    base: 4, changes: [], viewport: { center: [135, 35], zoom: 9 },
  }, 403);
  await request(viewer.token, path + '/save', {
    base: 4, changes: [{ kind: 'title', id: 'title', value: 'viewer edit' }],
  }, 403);

  const changedStyle = {
    ...dataV2.style, hud: { subtitle: 'full style kept', daysOverride: 3, extra: { theme: 'x' } },
    extraStyleKey: 'preserved',
  };
  saved = await request(owner.token, path + '/save', {
    base: 4, changes: [], style: changedStyle, viewport: { center: [136, 36], zoom: 10 },
  });
  assert.equal(saved.revision, 5);
  assert.deepEqual(saved.merged.style, changedStyle);
  assert.deepEqual(saved.merged.viewport, { center: [136, 36], zoom: 10 });
  // Subsequent graph changes keep the complete style and viewport intact.
  saved = await request(owner.token, path + '/save', {
    base: 5, changes: [{ kind: 'title', id: 'title', value: 'After style' }],
  });
  assert.deepEqual(saved.merged.style, changedStyle);
  assert.deepEqual(saved.merged.viewport, { center: [136, 36], zoom: 10 });

  // Concurrent edits on different entities merge from the same base.
  const concurrent = await Promise.all([
    request(owner.token, path + '/save', {
      base: 6, changes: [{ kind: 'nodes', id: 'sa', value: point('sa', 135, { name: 'Concurrent A' }) }],
    }),
    request(editor.token, path + '/save', {
      base: 6, changes: [{ kind: 'nodes', id: 'sb', value: point('sb', 136, { name: 'Concurrent B' }) }],
    }),
  ]);
  assert.equal(Math.max(...concurrent.map(item => item.revision)), 8);
  const mergedConcurrent = await request(editor.token, path);
  assert.deepEqual(mergedConcurrent.data.nodes.map(node => node.name), ['Concurrent A', 'Concurrent B']);
  assert.equal(mergedConcurrent.revision, 8);

  // Old full-data writes preserve collaboration clocks after members are removed.
  saved = await request(owner.token, path + '/save', {
    base: 8, changes: [{ kind: 'nodes', id: 'sa', value: point('sa', 135, { name: 'Clocked A' }) }],
  });
  assert.equal(saved.revision, 9);
  await request(owner.token, `${path}/members`, { username: editor.username, role: null });
  await request(owner.token, `${path}/members`, { username: viewer.username, role: null });
  await request(owner.token, path + '/save', {
    base: 9, data: { ...projectData('SaveTrip', 's'), title: 'Old data write' },
  });
  assert.equal((await request(owner.token, path)).revision, 10);
  await request(owner.token, path + '/save', {
    base: 1, changes: [{ kind: 'nodes', id: 'sa', value: point('sa', 135, { name: 'stale clock' }) }],
  }, 409);
  // Stale entity patches from before the full write are blocked by the full-write clock baseline.
  await request(owner.token, path + '/save', {
    base: 9, changes: [{ kind: 'nodes', id: 'sb', value: point('sb', 136, { name: 'stale before full' }) }],
  }, 409);
  await request(owner.token, path + '/save', {
    base: 9, changes: [{ kind: 'title', id: 'title', value: 'stale full title' }],
  }, 409);

  // /share also preserves collaboration clocks on the original project.
  saved = await request(owner.token, path + '/save', {
    base: 10, changes: [{ kind: 'nodes', id: 'sa', value: point('sa', 135, { name: 'Before share' }) }],
  });
  assert.equal(saved.revision, 11);
  const { id: segment } = await request(owner.token, path + '/share', {
    base: 11, ids: ['sr'], name: 'Shared segment',
  });
  assert.equal((await request(owner.token, path)).revision, 12);
  await request(owner.token, path + '/save', {
    base: 11, changes: [{ kind: 'nodes', id: 'sa', value: point('sa', 135, { name: 'stale share clock' }) }],
  }, 409);

  // Legacy shared segment save remains unchanged and /rename stays compatible.
  const segmentPath = '/projects/' + segment;
  await request(owner.token, `${segmentPath}/members`, { username: editor.username, role: 'editor' });
  const segmentSaved = await request(editor.token, segmentPath + '/save', {
    base: 1, changes: [{ kind: 'title', id: 'title', value: 'Shared edited' }],
  });
  assert.equal(segmentSaved.revision, 2);
  assert.ok(!('merged' in segmentSaved));
  const renamed = await request(owner.token, path + '/rename', { title: '  Renamed Trip  ' });
  assert.equal(renamed.title, 'Renamed Trip');
  const afterRename = await request(owner.token, path);
  assert.equal(afterRename.data.title, 'Renamed Trip');
  // Rename updates title/title so a stale title patch from the prior revision is rejected.
  await request(owner.token, path + '/save', {
    base: afterRename.revision - 1,
    changes: [{ kind: 'title', id: 'title', value: 'stale rename' }],
  }, 409);
  await request(editor.token, segmentPath + '/rename', { title: 'nope' }, 403);
});

test('anchored child projects: direct-parent nodes, owner-only updates, dangling anchors and hidden parents', { timeout: 120000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-anchor-'));
  const child = fork(new URL('./main.mjs', import.meta.url), [], {
    env: {
      ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, PORT: '0', OPENFREEMAP_ORIGIN: 'http://127.0.0.1:1',
      ROUTEMAP_SKIP_COVER_WARM: '1',
    },
  });
  const exit = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    await exit;
    await rm(dir, { recursive: true, force: true });
  });
  const [port] = await Promise.race([
    once(child, 'message'),
    exit.then(() => { throw new Error('Server stopped before startup'); }),
  ]);
  assert.ok(port > 0);
  const origin = 'http://127.0.0.1:' + port;

  async function request(token, path, body, expected = 200, method = body === undefined ? 'GET' : 'POST') {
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
  const register = async username => request('', '/register', { username, password: randomUUID() });
  const alice = await register('anchor_alice');
  const bob = await register('anchor_bob');
  const carol = await register('anchor_carol');

  // Old root/unanchored projects stay valid with null anchors.
  const root = (await request(alice.token, '/projects', projectData('Anchor Root', 'p'))).id;
  const oldChild = (await request(alice.token, '/projects', {
    ...projectData('Old Child', 'o'), parentId: root,
  })).id;
  let rootDoc = await request(alice.token, `/projects/${root}`);
  assert.equal(rootDoc.parentId, null);
  assert.equal(rootDoc.anchorNodeId, null);
  let oldChildDoc = await request(alice.token, `/projects/${oldChild}`);
  assert.equal(oldChildDoc.parentId, root);
  assert.equal(oldChildDoc.anchorNodeId, null);
  let list = await request(alice.token, '/projects');
  assert.equal(list.projects.find(item => item.id === root).anchorNodeId, null);
  const oldSummary = list.projects.find(item => item.id === oldChild);
  assert.equal(oldSummary.parentId, root);
  assert.equal(oldSummary.anchorNodeId, null);

  // Multiple children may anchor to the same place, and nested children anchor to their direct parent only.
  const childA = (await request(alice.token, '/projects', {
    ...projectData('Anchor Child A', 'a'), parentId: root, anchorNodeId: 'pa',
  })).id;
  const childB = (await request(alice.token, '/projects', {
    ...projectData('Anchor Child B', 'b'), parentId: root, anchorNodeId: 'pa',
  })).id;
  const childC = (await request(alice.token, '/projects', {
    ...projectData('Anchor Child C', 'c'), parentId: root, anchorNodeId: 'pb',
  })).id;
  const grand = (await request(alice.token, '/projects', {
    ...projectData('Anchor Grand', 'g'), parentId: childA, anchorNodeId: 'aa',
  })).id;
  for (const [id, anchorNodeId] of [[childA, 'pa'], [childB, 'pa'], [childC, 'pb']]) {
    const doc = await request(alice.token, `/projects/${id}`);
    assert.equal(doc.parentId, root);
    assert.equal(doc.anchorNodeId, anchorNodeId);
  }
  const grandDoc = await request(alice.token, `/projects/${grand}`);
  assert.equal(grandDoc.parentId, childA);
  assert.equal(grandDoc.anchorNodeId, 'aa');
  list = await request(alice.token, '/projects');
  assert.equal(list.projects.find(item => item.id === childA).anchorNodeId, 'pa');
  assert.equal(list.projects.find(item => item.id === childB).anchorNodeId, 'pa');
  assert.equal(list.projects.find(item => item.id === childC).anchorNodeId, 'pb');
  assert.equal(list.projects.find(item => item.id === grand).anchorNodeId, 'aa');

  // Anchors must name a current node of the direct parent, never another project's node or a link:* id.
  await request(alice.token, '/projects', {
    ...projectData('Bad Cross Root', 'x'), parentId: root, anchorNodeId: 'aa',
  }, 400);
  await request(alice.token, '/projects', {
    ...projectData('Bad Cross Grand', 'y'), parentId: grand, anchorNodeId: 'pa',
  }, 400);
  await request(alice.token, '/projects', {
    ...projectData('Bad Missing', 'z'), parentId: root, anchorNodeId: 'missing',
  }, 400);
  await request(alice.token, '/projects', {
    ...projectData('Bad Root Anchor', 'q'), anchorNodeId: 'pa',
  }, 400);
  await request(alice.token, '/projects', {
    ...projectData('Bad Link', 'k'), parentId: root, anchorNodeId: 'link:pa',
  }, 400);
  await request(alice.token, '/projects', {
    ...projectData('Bad Empty', 'e'), parentId: root, anchorNodeId: '',
  }, 400);
  const linkRoot = (await request(alice.token, '/projects', {
    ...projectData('Link Root', 'l'),
    nodes: [point('link:l', 135), point('lb', 136)],
    routes: [edge('lr', 'link:l', 'lb')],
  })).id;
  await request(alice.token, '/projects', {
    ...projectData('Link Child', 'm'), parentId: linkRoot, anchorNodeId: 'link:l',
  }, 400);

  // Legacy shared segments never accept anchors as parent or child.
  const segmentTrip = (await request(alice.token, '/projects', projectData('Segment Trip', 't'))).id;
  const { id: segment } = await request(alice.token, `/projects/${segmentTrip}/share`, {
    base: 1, ids: ['tr'], name: 'Legacy segment',
  });
  await request(alice.token, '/projects', {
    ...projectData('Segment Child', 's'), parentId: segment, anchorNodeId: 'ta',
  }, 400);
  await request(alice.token, `/projects/${segment}/anchor`, { anchorNodeId: 'ta' }, 400);
  await request(alice.token, `/projects/${segmentTrip}/anchor`, { anchorNodeId: 'ta' }, 400);
  await request(alice.token, `/projects/${root}/anchor`, { anchorNodeId: 'pa' }, 400);

  // An independently shared child hides the anchor whenever the direct parent is inaccessible.
  await request(alice.token, `/projects/${grand}/members`, { username: carol.username, role: 'viewer' });
  let carolGrand = await request(carol.token, `/projects/${grand}`);
  assert.equal(carolGrand.role, 'viewer');
  assert.equal(carolGrand.parentId, null);
  assert.equal(carolGrand.anchorNodeId, null);
  let carolList = await request(carol.token, '/projects');
  let carolGrandSummary = carolList.projects.find(item => item.id === grand);
  assert.ok(carolGrandSummary);
  assert.equal(carolGrandSummary.parentId, null);
  assert.equal(carolGrandSummary.anchorNodeId, null);
  await request(carol.token, `/projects/${childA}`, undefined, 404);
  await request(carol.token, `/projects/${root}`, undefined, 404);

  await request(alice.token, `/projects/${grand}/members`, { username: carol.username, role: null });
  await request(alice.token, `/projects/${childA}/members`, { username: carol.username, role: 'viewer' });
  const carolChildA = await request(carol.token, `/projects/${childA}`);
  assert.equal(carolChildA.role, 'viewer');
  assert.equal(carolChildA.parentId, null);
  assert.equal(carolChildA.anchorNodeId, null);
  const carolGrandViaChild = await request(carol.token, `/projects/${grand}`);
  assert.equal(carolGrandViaChild.parentId, childA);
  assert.equal(carolGrandViaChild.anchorNodeId, 'aa');
  carolList = await request(carol.token, '/projects');
  assert.ok(!carolList.projects.some(item => item.id === root));
  const carolChildSummary = carolList.projects.find(item => item.id === childA);
  assert.equal(carolChildSummary.parentId, null);
  assert.equal(carolChildSummary.anchorNodeId, null);
  const carolGrandChildSummary = carolList.projects.find(item => item.id === grand);
  assert.equal(carolGrandChildSummary.parentId, childA);
  assert.equal(carolGrandChildSummary.anchorNodeId, 'aa');

  // Denied roles cannot create, reassociate or unlink.
  await request(carol.token, `/projects/${childA}/anchor`, { anchorNodeId: 'aa' }, 403);
  await request(carol.token, `/projects/${childA}/anchor`, { anchorNodeId: null }, 403);
  await request(alice.token, `/projects/${root}/members`, { username: bob.username, role: 'editor' });
  await request(bob.token, '/projects', {
    ...projectData('Bob Anchor Child', 'u'), parentId: root, anchorNodeId: 'pa',
  }, 403);
  await request(bob.token, `/projects/${childA}/anchor`, { anchorNodeId: 'pb' }, 403);
  await request(bob.token, `/projects/${childA}/anchor`, { anchorNodeId: null }, 403);
  assert.equal((await request(alice.token, `/projects/${childA}`)).anchorNodeId, 'pa');

  // Owner reassociation, validation and unlink keep parentId intact without revising map data.
  await request(alice.token, `/projects/${childA}/anchor`, { anchorNodeId: 'pb' });
  let childADoc = await request(alice.token, `/projects/${childA}`);
  assert.equal(childADoc.parentId, root);
  assert.equal(childADoc.anchorNodeId, 'pb');
  assert.equal(childADoc.revision, 1);
  await request(alice.token, `/projects/${childA}/anchor`, { anchorNodeId: 'aa' }, 400);
  await request(alice.token, `/projects/${childA}/anchor`, { anchorNodeId: 'missing' }, 400);
  await request(alice.token, `/projects/${childA}/anchor`, { anchorNodeId: 'link:pa' }, 400);
  await request(alice.token, `/projects/${childA}/anchor`, { anchorNodeId: '' }, 400);
  await request(alice.token, `/projects/${childA}/anchor`, {}, 400);
  assert.equal((await request(alice.token, `/projects/${childA}`)).anchorNodeId, 'pb');
  await request(alice.token, `/projects/${childA}/anchor`, { anchorNodeId: null });
  childADoc = await request(alice.token, `/projects/${childA}`);
  assert.equal(childADoc.anchorNodeId, null);
  assert.equal(childADoc.parentId, root);
  await request(alice.token, `/projects/${childA}/anchor`, { anchorNodeId: 'pa' });
  assert.equal((await request(alice.token, `/projects/${childA}`)).anchorNodeId, 'pa');
  await request(alice.token, `/projects/${childB}/anchor`, { anchorNodeId: 'pb' });

  // Deleting a parent place keeps the child, its parentId and a dangling anchor id (like visits).
  rootDoc = await request(alice.token, `/projects/${root}`);
  await request(alice.token, `/projects/${root}/save`, {
    base: rootDoc.revision,
    changes: [
      { kind: 'routes', id: 'pr', value: null },
      { kind: 'nodes', id: 'pb', value: null },
    ],
  });
  rootDoc = await request(alice.token, `/projects/${root}`);
  assert.ok(!rootDoc.data.nodes.some(node => node.id === 'pb'));
  let childBDoc = await request(alice.token, `/projects/${childB}`);
  assert.equal(childBDoc.parentId, root);
  assert.equal(childBDoc.anchorNodeId, 'pb');
  let childCDoc = await request(alice.token, `/projects/${childC}`);
  assert.equal(childCDoc.parentId, root);
  assert.equal(childCDoc.anchorNodeId, 'pb');
  list = await request(alice.token, '/projects');
  assert.equal(list.projects.find(item => item.id === childB).parentId, root);
  assert.equal(list.projects.find(item => item.id === childB).anchorNodeId, 'pb');
  await request(alice.token, '/projects', {
    ...projectData('Deleted Place New', 'v'), parentId: root, anchorNodeId: 'pb',
  }, 400);
  await request(alice.token, `/projects/${childC}/anchor`, { anchorNodeId: 'pb' }, 400);

  // A dangling child can be relinked to a current place or unlinked while keeping parentId.
  await request(alice.token, `/projects/${childC}/anchor`, { anchorNodeId: 'pa' });
  childCDoc = await request(alice.token, `/projects/${childC}`);
  assert.equal(childCDoc.parentId, root);
  assert.equal(childCDoc.anchorNodeId, 'pa');
  await request(alice.token, `/projects/${childC}/anchor`, { anchorNodeId: null });
  childCDoc = await request(alice.token, `/projects/${childC}`);
  assert.equal(childCDoc.parentId, root);
  assert.equal(childCDoc.anchorNodeId, null);
  await request(alice.token, `/projects/${root}`, undefined, 409, 'DELETE');

  // Restoring the deleted place validates the retained dangling id again.
  rootDoc = await request(alice.token, `/projects/${root}`);
  await request(alice.token, `/projects/${root}/save`, {
    base: rootDoc.revision,
    changes: [
      { kind: 'nodes', id: 'pb', value: point('pb', 136) },
      { kind: 'routes', id: 'pr', value: edge('pr', 'pa', 'pb') },
    ],
  });
  rootDoc = await request(alice.token, `/projects/${root}`);
  assert.ok(rootDoc.data.nodes.some(node => node.id === 'pb'));
  childBDoc = await request(alice.token, `/projects/${childB}`);
  assert.equal(childBDoc.parentId, root);
  assert.equal(childBDoc.anchorNodeId, 'pb');
  const restoredChild = (await request(alice.token, '/projects', {
    ...projectData('Restored Place Child', 'w'), parentId: root, anchorNodeId: 'pb',
  })).id;
  assert.equal((await request(alice.token, `/projects/${restoredChild}`)).anchorNodeId, 'pb');
  childCDoc = await request(alice.token, `/projects/${childC}`);
  assert.equal(childCDoc.parentId, root);
  assert.equal(childCDoc.anchorNodeId, null);
});
