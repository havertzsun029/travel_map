import { z } from 'zod';

export function requireThat(ok, status, message) {
  if (!ok) throw Object.assign(new Error(message), { status });
}

const id = z.string().min(1).max(140).regex(/^[\w.:-]+$/);
const day = z.int().min(1).max(365).optional();
const lng = z.number().min(-540).max(540);
const lat = z.number().min(-90).max(90);
const coords = z.tuple([lng, lat]);
const node = z.object({
  id, name: z.string().max(512), lng, lat,
  tier: z.enum(['major','minor']), day,
  icon: z.enum(['dot', 'airport', 'station', 'port', 'start', 'end']).optional(),
  hideLabel: z.boolean().optional(),
  labelOffset: z.tuple([z.number(),z.number()]), labelAnchor: z.enum(['start','middle','end']),
});
const route = z.object({
  id, fromId: id, toId: id, day,
  mode: z.enum(['transit','rail','road','walking','free-curve','flight']),
  viaPoints: z.array(coords).max(500), rawCoords: z.array(coords).max(100000),
  distanceKm: z.number().nonnegative().optional(), transitSummary: z.string().max(512).optional(),
  transitPreference: z.enum(['all', 'rail', 'bus', 'ferry']).optional(),
  smoothness: z.number().optional(), curveArch: z.number().optional(),
});
const title = z.string().max(256);
const graph = z.object({ title, nodes: z.array(node).max(2000), routes: z.array(route).max(3000) });
const viewport = z.object({ center: coords, zoom: z.number() });
const style = z.object({
  themeId: z.string(), fontFamily: z.string(), hud: z.object({}).passthrough(),
  basemapProvider: z.enum(['openfreemap','mapbox']), mapboxToken: z.literal('').default(''),
}).passthrough();
export const project = graph.extend({
  version: z.literal(2),
  viewport,
  style,
});
const changes = z.array(z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('nodes'), id, value: node.nullable() }),
  z.object({ kind: z.literal('routes'), id, value: route.nullable() }),
  z.object({ kind: z.literal('title'), id: z.literal('title'), value: title }),
  z.object({ kind: z.literal('order'), target: z.enum(['nodes', 'routes']), ids: z.array(id).max(1000) }),
])).max(5001);
export const edits = z.object({
  base: z.int().positive(),
  changes: changes.min(1),
});
const projectPatchSchema = z.object({
  base: z.int().positive(),
  changes: changes,
  style: style.optional(),
  viewport: viewport.optional(),
});
export const projectBaselineClock = 'project/baseline';

export function validateGraph(data) {
  const nodes = new Set(data.nodes.map(n => n.id));
  const routes = new Set(data.routes.map(r => r.id));
  const legs = new Set();
  requireThat(nodes.size === data.nodes.length && routes.size === data.routes.length, 400, '站点或路段 ID 重复');
  for (const edge of data.routes) {
    const key = JSON.stringify([edge.fromId, edge.toId, edge.mode, edge.day]);
    requireThat(nodes.has(edge.fromId) && nodes.has(edge.toId) && edge.fromId !== edge.toId,
      409, '站点已变动，请重新选择路线');
    requireThat(!legs.has(key), 409, '当天已存在相同方向和交通方式的路线');
    legs.add(key);
  }
  requireThat(Buffer.byteLength(JSON.stringify(data)) <= 8 * 1024 * 1024, 413, '行程超过 8 MB');
  return data;
}

function applyChanges(doc, base, changes, clocks, next) {
  for (const change of changes) {
    if (change.kind === 'order') {
      const key = 'order/' + change.target;
      requireThat((clocks[key] ?? 1) <= base, 409, '排序刚被其他人修改');
      clocks[key] = doc.revision + 1;
      const rank = new Map(change.ids.map((itemId, idx) => [itemId, idx]));
      const list = next[change.target];
      next[change.target] = [
        ...list.filter(item => rank.has(item.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id)),
        ...list.filter(item => !rank.has(item.id)),
      ];
      continue;
    }
    const { kind, id, value } = change;
    const key = kind + '/' + id;
    requireThat((clocks[key] ?? 1) <= base, 409, '同一站点或路段刚被其他人修改');
    clocks[key] = doc.revision + 1;
    if (kind === 'title') {
      next.title = value;
      continue;
    }
    const list = next[kind];
    const index = list.findIndex(item => item.id === id);
    if (!value) {
      requireThat(index >= 0, 409, '条目已删除');
      list.splice(index, 1);
    } else {
      requireThat(id === value.id, 400, '操作目标与数据不一致');
      if (index === -1) list.push(value);
      else list[index] = value;
    }
  }
}

function reconcileMovedNodes(doc, base, clocks, next) {
  // A cached path depends on both endpoints as well as its own waypoints.
  const moved = new Set();
  const before = new Map(doc.data.nodes.map(n => [n.id, n]));
  for (const n of next.nodes) {
    const old = before.get(n.id);
    if (old && (old.lat !== n.lat || old.lng !== n.lng)) moved.add(n.id);
  }
  for (const edge of next.routes) {
    const key = 'routes/' + edge.id;
    if (clocks[key] === doc.revision + 1) {
      for (const endpoint of [edge.fromId, edge.toId]) {
        requireThat((doc.clocks['position/' + endpoint] ?? 1) <= base, 409, '路线端点已移动');
      }
    } else if (moved.has(edge.fromId) || moved.has(edge.toId)) {
      edge.rawCoords = [];
      delete edge.distanceKm;
      delete edge.transitSummary;
      clocks[key] = doc.revision + 1;
    }
  }
  for (const id of moved) clocks['position/' + id] = doc.revision + 1;
}

export function applyEdits(doc, input) {
  const { base, changes } = edits.parse(input);
  const clocks = { ...doc.clocks };
  const next = structuredClone(doc.data);
  requireThat(base <= doc.revision, 409, '版本不匹配');
  requireThat((clocks[projectBaselineClock] ?? 1) <= base, 409, '项目已被整体保存，请刷新后重试');
  applyChanges(doc, base, changes, clocks, next);
  reconcileMovedNodes(doc, base, clocks, next);
  return { data: validateGraph(graph.parse(next)), clocks };
}

export function applyProjectPatch(doc, input) {
  const parsed = projectPatchSchema.parse(input);
  const { base, changes } = parsed;
  requireThat(base <= doc.revision, 409, '版本不匹配');
  const clocks = { ...doc.clocks };
  requireThat((clocks[projectBaselineClock] ?? 1) <= base, 409, '项目已被整体保存，请刷新后重试');
  requireThat(changes.length > 0 || parsed.style !== undefined || parsed.viewport !== undefined,
    400, '没有要保存的改动');
  const next = structuredClone(doc.data);
  applyChanges(doc, base, changes, clocks, next);
  if (parsed.style !== undefined) {
    const key = 'style/style';
    requireThat((clocks[key] ?? 1) <= base, 409, '样式刚被其他人修改');
    clocks[key] = doc.revision + 1;
    next.style = parsed.style;
  }
  if (parsed.viewport !== undefined) {
    const key = 'viewport/viewport';
    requireThat((clocks[key] ?? 1) <= base, 409, '视口刚被其他人修改');
    clocks[key] = doc.revision + 1;
    next.viewport = parsed.viewport;
  }
  reconcileMovedNodes(doc, base, clocks, next);
  return { data: validateGraph(project.parse(next)), clocks };
}

export function extractSegment(data, input) {
  const { ids, name } = z.object({
    ids: z.array(id).min(1).max(3000), name: title.trim().min(1),
  }).parse(input);
  const selected = new Set(ids);
  const routes = data.routes.filter(r => selected.has(r.id));
  requireThat(routes.length === selected.size, 409, '路段已变动');
  const endpoints = new Set(routes.flatMap(r => [r.fromId, r.toId]));
  const nodes = data.nodes.filter(n => endpoints.has(n.id));
  const remaining = data.routes.filter(r => !selected.has(r.id));
  const junctions = new Set(remaining.flatMap(r => [r.fromId, r.toId]));
  const personal = {
    ...data, routes: remaining,
    nodes: data.nodes.filter(n => !endpoints.has(n.id) || junctions.has(n.id)),
  };
  return { personal, segment: graph.parse({ title: name, nodes, routes }) };
}
