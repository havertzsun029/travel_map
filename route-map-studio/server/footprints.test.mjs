import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import {
  buildFootprintProject, decodeEncodedCoords, dedupeIds, routeOverviewCoords,
  safeCoord, simplifyRouteCoords,
} from './footprints.mjs';

function encodeCoords(coords, precision = 6) {
  const factor = 10 ** precision;
  let lastLat = 0n;
  let lastLng = 0n;
  const out = [];
  const encodeSigned = value => {
    let v = value < 0n ? ~(value << 1n) : value << 1n;
    while (v >= 0x20n) {
      out.push(String.fromCharCode(Number((0x20n | (v & 0x1fn)) + 63n)));
      v >>= 5n;
    }
    out.push(String.fromCharCode(Number(v + 63n)));
  };
  for (const [lngNumber, latNumber] of coords) {
    const lat = BigInt(Math.round(latNumber * factor));
    const lng = BigInt(Math.round(lngNumber * factor));
    encodeSigned(lat - lastLat);
    encodeSigned(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return out.join('');
}

test('footprint route decoding, coordinate safety, simplification and selection building', () => {
  const decodedSource = [[-122.4194, 37.7749], [139.6917, 35.6895], [135.5, 35.25]];
  const decoded = decodeEncodedCoords(encodeCoords(decodedSource));
  assert.equal(decoded.length, decodedSource.length);
  decoded.forEach(([lng, lat], index) => {
    assert.ok(Math.abs(lng - decodedSource[index][0]) < 1e-9);
    assert.ok(Math.abs(lat - decodedSource[index][1]) < 1e-9);
  });
  assert.deepEqual(decodeEncodedCoords(''), []);
  assert.deepEqual(decodeEncodedCoords('\u0001bad'), []);
  assert.deepEqual(decodeEncodedCoords('abc\u0000'), []);
  assert.deepEqual(decodeEncodedCoords(123), []);

  assert.deepEqual(safeCoord([190, 95]), [-170, 90]);
  assert.deepEqual(safeCoord([-190, -95]), [170, -90]);
  assert.equal(safeCoord([NaN, 0]), null);
  assert.equal(safeCoord([Infinity, 0]), null);
  assert.equal(safeCoord(['135', 35]), null);
  assert.equal(safeCoord(null), null);

  const collinear = Array.from({ length: 500 }, (_, i) => [135 + i / 499, 35]);
  const straight = simplifyRouteCoords(collinear);
  assert.deepEqual(straight, [[135, 35], [136, 35]]);
  const wavy = Array.from({ length: 1000 }, (_, i) => [135 + i / 999, 35 + Math.sin(i / 5) * 0.2]);
  const overview = simplifyRouteCoords(wavy);
  assert.ok(overview.length >= 2 && overview.length <= 32);
  assert.deepEqual(overview[0], wavy[0]);
  assert.deepEqual(overview[overview.length - 1], wavy[wavy.length - 1]);
  assert.equal(collinear.length, 500, 'input coordinates are not mutated');

  const nodes = new Map([['a', [135, 35]], ['b', [136, 35]], ['c', [137, 35]]]);
  const encodedRoute = { fromId: 'b', toId: 'c', rawCoords: [], encodedCoords: encodeCoords([[136, 35], [136.5, 35.4], [137, 35]]) };
  assert.equal(routeOverviewCoords(encodedRoute, nodes).length, 3);
  const rawRoute = {
    fromId: 'a', toId: 'b', rawCoords: [[135, 35], [135.5, 35.2], [136, 35]],
    encodedCoords: encodeCoords([[0, 0], [1, 1]]),
  };
  assert.deepEqual(routeOverviewCoords(rawRoute, nodes), [[135, 35], [135.5, 35.2], [136, 35]]);
  assert.deepEqual(routeOverviewCoords({ fromId: 'a', toId: 'c', rawCoords: [], viaPoints: [[135.5, 35.5]] }, nodes),
    [[135, 35], [135.5, 35.5], [137, 35]]);
  assert.deepEqual(routeOverviewCoords({ fromId: 'b', toId: 'c', rawCoords: [], viaPoints: [] }, nodes),
    [[136, 35], [137, 35]]);
  assert.deepEqual(routeOverviewCoords({ fromId: 'missing', toId: 'missing2', rawCoords: [], encodedCoords: 'bad\u0000' }, nodes), []);

  assert.deepEqual(dedupeIds(['a', 'a', '', 2, 'b', 'b']), ['a', 'b']);
  const doc = {
    id: 'doc-1',
    title: '足迹源',
    revision: 3,
    nodes: [
      { id: 'a', name: 'A', lng: 135, lat: 35 },
      { id: 'b', name: 'B', lng: 136, lat: 35 },
      { id: 'c', name: 'C', lng: 137, lat: 35 },
    ],
    routes: [
      { id: 'r1', fromId: 'a', toId: 'b', rawCoords: [[135, 35], [135.5, 35.2], [136, 35]] },
      { id: 'r2', fromId: 'b', toId: 'c', rawCoords: [], viaPoints: [[136.5, 35.1]] },
      { id: 'r3', fromId: 'c', toId: 'a', rawCoords: [], viaPoints: [] },
      { id: 'r4', fromId: 'a', toId: 'c', rawCoords: [], encodedCoords: encodeCoords([[135, 35], [136, 35], [137, 35]]) },
    ],
  };
  const built = buildFootprintProject({
    node_ids: ['a', 'a', 'missing'],
    route_ids: ['r1', 'r1', 'r2', 'r4', 'missing'],
  }, doc);
  assert.deepEqual(Object.keys(built).sort(), ['id', 'nodeIds', 'nodes', 'revision', 'routeIds', 'routes', 'title']);
  assert.equal(built.id, 'doc-1');
  assert.equal(built.title, '足迹源');
  assert.equal(built.revision, 3);
  assert.deepEqual(built.nodeIds, ['a']);
  assert.deepEqual(built.routeIds, ['r1', 'r2', 'r4']);
  assert.deepEqual(built.nodes.map(node => node.id), ['a', 'b', 'c']);
  assert.deepEqual(Object.keys(built.nodes[0]).sort(), ['id', 'lat', 'lng', 'name']);
  assert.deepEqual(built.routes.map(route => route.id), ['r1', 'r2', 'r4']);
  for (const route of built.routes) {
    assert.deepEqual(Object.keys(route).sort(), ['coords', 'fromId', 'id', 'toId']);
    assert.ok(Array.isArray(route.coords));
  }
  assert.equal(buildFootprintProject({ node_ids: ['missing'], route_ids: ['missing'] }, doc), null);
  assert.equal(buildFootprintProject({ node_ids: [], route_ids: [] }, doc), null);
});

const point = (id, lng, extra = {}) => ({
  id, lng, lat: 35, name: id, tier: 'major', labelOffset: [1, 2], labelAnchor: 'start', ...extra,
});
const edge = (id, fromId, toId, extra = {}) => ({
  id, fromId, toId, mode: 'walking', viaPoints: [], rawCoords: [[135, 35], [136, 35]], ...extra,
});

test('footprints: private selection, revision checks, new routes, invalidation, revocation and cascade', { timeout: 90000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'routemap-footprints-'));
  let child;
  let origin;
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
  child = fork(new URL('./main.mjs', import.meta.url), [], {
    env: {
      ...process.env, DATABASE_URL: '', ROUTEMAP_REGISTRATION: 'open', ROUTEMAP_DATA: dir, PORT: '0',
      OPENFREEMAP_ORIGIN: 'http://127.0.0.1:1', ROUTEMAP_SKIP_COVER_WARM: '1',
    },
  });
  const [port] = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => { throw new Error('Server stopped before startup'); }),
  ]);
  origin = 'http://127.0.0.1:' + port;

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
  const owner = await register('foot_owner');
  const viewer = await register('foot_viewer');
  const outsider = await register('foot_outsider');

  const longCoords = Array.from({ length: 400 }, (_, i) => [
    135 + i / 399, 35 + Math.sin(i / 10) * 0.05,
  ]);
  const sourceData = {
    version: 2,
    title: '足迹来源',
    nodes: [point('a', 135), point('b', 136), point('c', 137)],
    routes: [
      edge('r-ab', 'a', 'b', { rawCoords: [[135, 35], [135.5, 35.1], [136, 35]] }),
      edge('r-bc', 'b', 'c', { rawCoords: [], viaPoints: [[136.5, 35.2]] }),
      edge('r-ca', 'c', 'a', { rawCoords: [] }),
      edge('r-long', 'a', 'c', { rawCoords: longCoords }),
    ],
    viewport: { center: [136, 35], zoom: 8 },
    style: {
      themeId: 'gold', fontFamily: 'serif', hud: { subtitle: '足迹来源' },
      basemapProvider: 'openfreemap', mapboxToken: '',
    },
  };
  const sourceId = (await request(owner.token, '/projects', sourceData)).id;
  const privateId = (await request(owner.token, '/projects', {
    version: 2, title: '私有项目', nodes: [], routes: [], viewport: { center: [0, 0], zoom: 1 },
    style: sourceData.style,
  })).id;
  await request(owner.token, `/projects/${sourceId}/members`, { username: viewer.username, role: 'viewer' });

  assert.deepEqual(await request(viewer.token, '/footprints'), { projects: [] });
  assert.deepEqual(await request(owner.token, '/footprints'), { projects: [] });
  await request(viewer.token, `/footprints/${sourceId}`, { revision: 1, nodeIds: ['a'], routeIds: ['missing'] }, 400);
  await request(viewer.token, `/footprints/${sourceId}`, { revision: 1, nodeIds: ['missing'], routeIds: [] }, 400);
  await request(viewer.token, `/footprints/${sourceId}`, { revision: 1, nodeIds: ['a'] }, 400);
  await request(viewer.token, `/footprints/${privateId}`, { revision: 1, nodeIds: [], routeIds: [] }, 404);
  await request(viewer.token, '/footprints/not-a-uuid', { revision: 1, nodeIds: [], routeIds: [] }, 400);

  const socket = new WebSocket(origin.replace('http:', 'ws:') + '/live');
  t.after(() => socket.terminate());
  await once(socket, 'open');
  const connected = once(socket, 'message', { signal: AbortSignal.timeout(6000) });
  socket.send(viewer.token);
  await connected;
  let unexpectedBroadcast = false;
  socket.on('message', () => { unexpectedBroadcast = true; });

  // All roles, including viewer, can save a private duplicate-free selection.
  assert.deepEqual(await request(viewer.token, `/footprints/${sourceId}`, {
    revision: 1, nodeIds: ['a', 'a'], routeIds: ['r-ab', 'r-bc', 'r-long', 'r-ab'],
  }), { ok: true });
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(unexpectedBroadcast, false, 'personal footprint changes are not broadcast');
  assert.equal((await request(owner.token, `/projects/${sourceId}`)).revision, 1);

  let listed = await request(viewer.token, '/footprints');
  assert.equal(listed.projects.length, 1);
  let project = listed.projects[0];
  assert.deepEqual(Object.keys(project).sort(), ['id', 'nodeIds', 'nodes', 'revision', 'routeIds', 'routes', 'title']);
  assert.equal(project.id, sourceId);
  assert.equal(project.title, '足迹来源');
  assert.equal(project.revision, 1);
  assert.deepEqual(project.nodeIds, ['a']);
  assert.deepEqual(project.routeIds, ['r-ab', 'r-bc', 'r-long']);
  assert.deepEqual(project.nodes, [
    { id: 'a', name: 'a', lng: 135, lat: 35 },
    { id: 'b', name: 'b', lng: 136, lat: 35 },
    { id: 'c', name: 'c', lng: 137, lat: 35 },
  ]);
  assert.deepEqual(project.routes.map(route => route.id), ['r-ab', 'r-bc', 'r-long']);
  assert.deepEqual(project.routes[1].coords, [[136, 35], [136.5, 35.2], [137, 35]]);
  assert.ok(project.routes[2].coords.length >= 2 && project.routes[2].coords.length <= 32);
  assert.deepEqual(project.routes[2].coords[0], [135, 35]);
  assert.ok(Math.abs(project.routes[2].coords.at(-1)[0] - 136) < 1e-9);
  for (const item of project.routes) {
    assert.deepEqual(Object.keys(item).sort(), ['coords', 'fromId', 'id', 'toId']);
  }
  assert.deepEqual(await request(owner.token, '/footprints'), { projects: [] });
  assert.deepEqual(await request(outsider.token, '/footprints'), { projects: [] });

  // New routes/nodes added later are not auto-included; stale revisions conflict.
  const added = await request(owner.token, `/projects/${sourceId}/save`, {
    base: 1,
    changes: [
      { kind: 'nodes', id: 'd', value: point('d', 138) },
      { kind: 'routes', id: 'r-new', value: edge('r-new', 'a', 'd') },
    ],
  });
  assert.equal(added.revision, 2);
  listed = await request(viewer.token, '/footprints');
  project = listed.projects[0];
  assert.equal(project.revision, 2);
  assert.deepEqual(project.nodeIds, ['a']);
  assert.deepEqual(project.routeIds, ['r-ab', 'r-bc', 'r-long']);
  assert.ok(!project.routes.some(route => route.id === 'r-new'));
  await request(viewer.token, `/footprints/${sourceId}`, {
    revision: 1, nodeIds: ['d'], routeIds: ['r-new'],
  }, 409);
  assert.deepEqual(await request(viewer.token, `/footprints/${sourceId}`, {
    revision: 2, nodeIds: ['d', 'd'], routeIds: ['r-new', 'r-new'],
  }), { ok: true });
  listed = await request(viewer.token, '/footprints');
  project = listed.projects[0];
  assert.deepEqual(project.nodeIds, ['d']);
  assert.deepEqual(project.routeIds, ['r-new']);
  assert.deepEqual(project.nodes.map(node => node.id), ['d', 'a']);
  assert.deepEqual(project.routes.map(route => route.id), ['r-new']);

  // Removing every selected entity hides the source until a valid selection exists.
  await request(owner.token, `/projects/${sourceId}/save`, {
    base: 2,
    changes: [
      { kind: 'routes', id: 'r-new', value: null },
      { kind: 'nodes', id: 'd', value: null },
    ],
  });
  assert.deepEqual(await request(viewer.token, '/footprints'), { projects: [] });
  assert.deepEqual(await request(viewer.token, `/footprints/${sourceId}`, {
    revision: 3, nodeIds: ['a'], routeIds: ['r-ca'],
  }), { ok: true });
  listed = await request(viewer.token, '/footprints');
  assert.equal(listed.projects.length, 1);
  assert.deepEqual(listed.projects[0].routes[0].coords, [[137, 35], [135, 35]]);

  // A second user keeps a separate selection; clearing both arrays removes it.
  assert.deepEqual(await request(owner.token, `/footprints/${sourceId}`, {
    revision: 3, nodeIds: ['b'], routeIds: [],
  }), { ok: true });
  listed = await request(viewer.token, '/footprints');
  assert.deepEqual(listed.projects[0].nodeIds, ['a']);
  assert.deepEqual((await request(owner.token, '/footprints')).projects[0].nodeIds, ['b']);
  assert.deepEqual(await request(viewer.token, `/footprints/${sourceId}`, {
    revision: 3, nodeIds: [], routeIds: [],
  }), { ok: true });
  assert.deepEqual(await request(viewer.token, '/footprints'), { projects: [] });

  // Losing permission hides the footprint and blocks forged direct reads/writes.
  assert.deepEqual(await request(viewer.token, `/footprints/${sourceId}`, {
    revision: 3, nodeIds: ['a'], routeIds: ['r-ab'],
  }), { ok: true });
  await request(owner.token, `/projects/${sourceId}/members`, { username: viewer.username, role: null });
  assert.deepEqual(await request(viewer.token, '/footprints'), { projects: [] });
  await request(viewer.token, `/footprints/${sourceId}`, {
    revision: 3, nodeIds: ['a'], routeIds: ['r-ab'],
  }, 404);
  assert.deepEqual((await request(owner.token, '/footprints')).projects.map(item => item.id), [sourceId]);

  // Legacy standalone shared segments are valid footprint sources too, and
  // deleting the source cascades away private footprint rows cleanly.
  const shareOwnerData = {
    ...sourceData,
    title: '可共享项目',
    nodes: [point('sa', 120), point('sb', 121)],
    routes: [edge('sr', 'sa', 'sb')],
  };
  const shareOwnerId = (await request(owner.token, '/projects', shareOwnerData)).id;
  const { id: segmentId } = await request(owner.token, `/projects/${shareOwnerId}/share`, {
    base: 1, ids: ['sr'], name: '共享路段',
  });
  await request(owner.token, `/projects/${segmentId}/members`, { username: viewer.username, role: 'viewer' });
  assert.deepEqual(await request(viewer.token, `/footprints/${segmentId}`, {
    revision: 1, nodeIds: ['sa'], routeIds: ['sr'],
  }), { ok: true });
  listed = await request(viewer.token, '/footprints');
  assert.equal(listed.projects.length, 1);
  assert.equal(listed.projects[0].id, segmentId);
  assert.equal(listed.projects[0].title, '共享路段');
  assert.deepEqual(listed.projects[0].nodeIds, ['sa']);
  assert.deepEqual(listed.projects[0].routeIds, ['sr']);
  assert.deepEqual(listed.projects[0].nodes.map(node => node.id), ['sa', 'sb']);
  assert.equal((await request(viewer.token, `/projects/${segmentId}`)).data.title, '共享路段');
  await request(owner.token, `/projects/${segmentId}`, undefined, 200, 'DELETE');
  assert.deepEqual(await request(viewer.token, '/footprints'), { projects: [] });

  // Parent/child projects may reuse local node/route ids. Footprints stay
  // scoped to the chosen source, ignore project references, and respect both
  // inherited and independent grants when permission changes.
  const parentData = {
    ...sourceData,
    title: '父项目',
    nodes: [point('n1', 10, { name: 'parent-node' }), point('n2', 11, { name: 'parent-other' })],
    routes: [edge('r1', 'n1', 'n2', { rawCoords: [[10, 35], [11, 35]] })],
  };
  const childData = {
    ...sourceData,
    title: '子项目',
    nodes: [point('n1', 20, { name: 'child-node' }), point('n2', 21, { name: 'child-other' })],
    routes: [edge('r1', 'n1', 'n2', { rawCoords: [[20, 35], [21, 35]] })],
  };
  const parentId = (await request(owner.token, '/projects', parentData)).id;
  const childId = (await request(owner.token, '/projects', { ...childData, parentId })).id;
  await request(owner.token, `/projects/${parentId}/members`, { username: viewer.username, role: 'viewer' });
  const referenceProjectId = (await request(viewer.token, '/projects', {
    version: 2, title: '引用项目', nodes: [], routes: [], viewport: { center: [0, 0], zoom: 1 },
    style: sourceData.style,
  })).id;
  assert.deepEqual(await request(viewer.token, `/projects/${referenceProjectId}/references`, { id: childId }),
    { ok: true });

  assert.deepEqual(await request(viewer.token, `/footprints/${parentId}`, {
    revision: 1, nodeIds: ['n1'], routeIds: ['r1'],
  }), { ok: true });
  listed = await request(viewer.token, '/footprints');
  assert.deepEqual(listed.projects.map(item => item.id), [parentId]);
  assert.equal(listed.projects[0].title, '父项目');
  assert.deepEqual(listed.projects[0].nodes.map(node => [node.id, node.name, node.lng]),
    [['n1', 'parent-node', 10], ['n2', 'parent-other', 11]]);
  assert.deepEqual(listed.projects[0].routes[0].coords, [[10, 35], [11, 35]]);

  assert.deepEqual(await request(viewer.token, `/footprints/${childId}`, {
    revision: 1, nodeIds: ['n1'], routeIds: ['r1'],
  }), { ok: true });
  listed = await request(viewer.token, '/footprints');
  assert.deepEqual(listed.projects.map(item => item.id).sort(), [parentId, childId].sort());
  const parentFootprint = listed.projects.find(item => item.id === parentId);
  const childFootprint = listed.projects.find(item => item.id === childId);
  assert.equal(parentFootprint.title, '父项目');
  assert.equal(childFootprint.title, '子项目');
  assert.deepEqual(parentFootprint.nodes.map(node => [node.id, node.name, node.lng]),
    [['n1', 'parent-node', 10], ['n2', 'parent-other', 11]]);
  assert.deepEqual(childFootprint.nodes.map(node => [node.id, node.name, node.lng]),
    [['n1', 'child-node', 20], ['n2', 'child-other', 21]]);
  assert.deepEqual(parentFootprint.routes[0].coords, [[10, 35], [11, 35]]);
  assert.deepEqual(childFootprint.routes[0].coords, [[20, 35], [21, 35]]);
  assert.ok(!listed.projects.some(item => item.id === referenceProjectId));

  // Revoking the ancestor grant hides both parent and inherited child.
  await request(owner.token, `/projects/${parentId}/members`, { username: viewer.username, role: null });
  assert.deepEqual(await request(viewer.token, '/footprints'), { projects: [] });
  await request(viewer.token, `/projects/${parentId}`, undefined, 404);
  await request(viewer.token, `/projects/${childId}`, undefined, 404);

  // A direct grant on the child is independent of the revoked ancestor grant.
  await request(owner.token, `/projects/${childId}/members`, { username: viewer.username, role: 'viewer' });
  await request(viewer.token, `/footprints/${parentId}`, {
    revision: 1, nodeIds: ['n1'], routeIds: ['r1'],
  }, 404);
  assert.deepEqual(await request(viewer.token, `/footprints/${childId}`, {
    revision: 1, nodeIds: ['n1'], routeIds: ['r1'],
  }), { ok: true });
  listed = await request(viewer.token, '/footprints');
  assert.deepEqual(listed.projects.map(item => item.id), [childId]);
  assert.equal(listed.projects[0].title, '子项目');
  assert.deepEqual(listed.projects[0].nodes.map(node => [node.id, node.name, node.lng]),
    [['n1', 'child-node', 20], ['n2', 'child-other', 21]]);
  assert.deepEqual(listed.projects[0].routes[0].coords, [[20, 35], [21, 35]]);
});
