import { api, type CloudDoc } from './cloud';

export type FootprintNode = {
  id: string;
  name: string;
  lng: number;
  lat: number;
};

export type FootprintRoute = {
  id: string;
  fromId: string;
  toId: string;
  coords: [number, number][];
};

export type FootprintProject = {
  id: string;
  title: string;
  revision: number;
  nodeIds: string[];
  routeIds: string[];
  nodes: FootprintNode[];
  routes: FootprintRoute[];
};

export type FootprintsPayload = { projects: FootprintProject[] };

export type FootprintSaveBody = {
  revision: number;
  nodeIds: string[];
  routeIds: string[];
};

export type FootprintSourceNode = { id: string; name: string };
export type FootprintSourceRoute = { id: string; fromId: string; toId: string };
export type FootprintSourceDetail = {
  id: string;
  title: string;
  revision: number;
  nodes: FootprintSourceNode[];
  routes: FootprintSourceRoute[];
};

export type FootprintFocus =
  | { seq: number; kind: 'all' }
  | { seq: number; kind: 'project'; projectId: string }
  | { seq: number; kind: 'node'; projectId: string; nodeId: string }
  | { seq: number; kind: 'route'; projectId: string; routeId: string };

export async function fetchFootprints(): Promise<FootprintsPayload> {
  const payload = await api<FootprintsPayload | null>('/footprints');
  return {
    projects: payload && Array.isArray(payload.projects) ? payload.projects : [],
  };
}

export function saveFootprint(id: string, body: FootprintSaveBody): Promise<{ ok: true }> {
  return api<{ ok: true }>(`/footprints/${encodeURIComponent(id)}`, body);
}

export function fetchFootprintSource(id: string): Promise<CloudDoc> {
  return api<CloudDoc>(`/projects/${encodeURIComponent(id)}`);
}

// Only the project's own data body is used. Overlay links (children, references or
// legacy shared segments) are intentionally ignored to avoid duplicate entities.
export function footprintSourceDetail(doc: CloudDoc): FootprintSourceDetail {
  const data = doc.data;
  const rawNodes = Array.isArray(data.nodes) ? data.nodes : [];
  const rawRoutes = Array.isArray(data.routes) ? data.routes : [];
  const nodes: FootprintSourceNode[] = [];
  const nodeIds = new Set<string>();
  for (const node of rawNodes) {
    if (!node || typeof node.id !== 'string' || nodeIds.has(node.id)) continue;
    nodeIds.add(node.id);
    nodes.push({ id: node.id, name: node.name || '未命名地点' });
  }
  const routes: FootprintSourceRoute[] = [];
  const routeIds = new Set<string>();
  for (const route of rawRoutes) {
    if (!route || typeof route.id !== 'string' || routeIds.has(route.id)) continue;
    routeIds.add(route.id);
    routes.push({ id: route.id, fromId: route.fromId, toId: route.toId });
  }
  return {
    id: doc.id,
    title: data.title || '未命名项目',
    revision: doc.revision,
    nodes,
    routes,
  };
}

export function footprintStats(projects: FootprintProject[]) {
  const places = new Set<string>();
  let routeCount = 0;
  for (const project of projects) {
    for (const node of project.nodes) places.add(`${project.id}:${node.id}`);
    routeCount += project.routes.length;
  }
  return {
    projectCount: projects.length,
    placeCount: places.size,
    routeCount,
  };
}

export function wrapLongitude(lng: number): number {
  if (!Number.isFinite(lng)) return 0;
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

export function clampLatitude(lat: number): number {
  if (!Number.isFinite(lat)) return 0;
  return Math.max(-85, Math.min(85, lat));
}

// Split a route wherever consecutive points jump across the ±180° meridian.
// Each part stays inside [-180, 180] so MapLibre never draws a line across the
// whole world, while the two boundary points meet at the antimeridian.
export function splitRouteAtAntimeridian(coords: [number, number][]): [number, number][][] {
  const points: [number, number][] = [];
  for (const coord of coords) {
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const lng = Number(coord[0]);
    const lat = Number(coord[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    points.push([wrapLongitude(lng), clampLatitude(lat)]);
  }
  if (points.length < 2) return [];

  const parts: [number, number][][] = [];
  let current: [number, number][] = [points[0]];
  let previous = points[0];
  for (let i = 1; i < points.length; i++) {
    const point = points[i];
    const delta = point[0] - previous[0];
    if (Math.abs(delta) > 180) {
      const eastward = delta < 0;
      const unwrappedNext = point[0] + (eastward ? 360 : -360);
      const boundary = eastward ? 180 : -180;
      const denominator = unwrappedNext - previous[0];
      const ratio = denominator === 0 ? 0.5 : (boundary - previous[0]) / denominator;
      const crossLat = clampLatitude(previous[1] + (point[1] - previous[1]) * ratio);
      current.push([boundary, crossLat]);
      if (current.length >= 2) parts.push(current);
      current = [[-boundary, crossLat], point];
    } else {
      current.push(point);
    }
    previous = point;
  }
  if (current.length >= 2) parts.push(current);
  return parts;
}

// Minimal covering longitude arc: avoids fitting a worldwide span when the
// points sit on both sides of the antimeridian.
export function longitudeBounds(longitudes: number[]) {
  const values = longitudes
    .filter((lng) => Number.isFinite(lng))
    .map(wrapLongitude)
    .sort((a, b) => a - b);
  if (!values.length) return { center: 0, min: 0, max: 0, span: 0 };
  if (values.length === 1) {
    return { center: values[0], min: values[0], max: values[0], span: 0 };
  }
  let largestGap = -1;
  let gapIndex = 0;
  for (let i = 0; i < values.length - 1; i++) {
    const gap = values[i + 1] - values[i];
    if (gap > largestGap) {
      largestGap = gap;
      gapIndex = i;
    }
  }
  const wrapGap = values[0] + 360 - values[values.length - 1];
  let start: number;
  if (wrapGap > largestGap) {
    largestGap = wrapGap;
    start = values[0];
  } else {
    start = values[gapIndex + 1];
  }
  const span = 360 - largestGap;
  const center = wrapLongitude(start + span / 2);
  let min = Infinity;
  let max = -Infinity;
  for (const lng of values) {
    let delta = lng - center;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    const unwrapped = center + delta;
    if (unwrapped < min) min = unwrapped;
    if (unwrapped > max) max = unwrapped;
  }
  return { center, min, max, span: Math.max(0, max - min) };
}
