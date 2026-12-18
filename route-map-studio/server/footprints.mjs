const MAX_ENCODED_LENGTH = 2_000_000;
const MAX_DECODED_POINTS = 100_000;
const MAX_SIMPLIFY_INPUT = 4096;
export const MAX_OVERVIEW_POINTS = 32;
const DEFAULT_TOLERANCE = 0.0005;

export function normalizeLng(lng) {
  return lng < -180 || lng > 180 ? ((lng + 180) % 360 + 360) % 360 - 180 : lng;
}

export function safeCoord(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  const [lng, lat] = value;
  if (typeof lng !== 'number' || typeof lat !== 'number') return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return [normalizeLng(lng), Math.max(-90, Math.min(90, lat))];
}

export function sanitizeCoords(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const coord = safeCoord(item);
    if (coord) out.push(coord);
  }
  return out;
}

// Decode precision-6 compact polylines with strict bounds so malformed input
// cannot allocate unbounded memory or run away on giant strings.
export function decodeEncodedCoords(encoded, precision = 6) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > MAX_ENCODED_LENGTH) return [];
  if (!Number.isInteger(precision) || precision < 1 || precision > 7) return [];
  const factor = 10 ** precision;
  const coords = [];
  let index = 0;
  let lat = 0n;
  let lng = 0n;
  const readSigned = () => {
    let shift = 0n;
    let result = 0n;
    let byte;
    do {
      if (index >= encoded.length) return null;
      const code = encoded.charCodeAt(index++);
      if (code < 63 || code > 126) return null;
      byte = code - 63;
      result |= BigInt(byte & 0x1f) << shift;
      shift += 5n;
      if (shift > 60n) return null;
    } while (byte >= 0x20);
    return (result & 1n) !== 0n ? ~(result >> 1n) : result >> 1n;
  };
  while (index < encoded.length) {
    if (coords.length >= MAX_DECODED_POINTS) return coords;
    const dlat = readSigned();
    if (dlat === null) return [];
    const dlng = readSigned();
    if (dlng === null) return [];
    lat += dlat;
    lng += dlng;
    const coord = safeCoord([Number(lng) / factor, Number(lat) / factor]);
    if (coord) coords.push(coord);
  }
  return coords;
}

function samplePoints(points, max) {
  if (points.length <= max) return points;
  const out = [];
  const last = points.length - 1;
  for (let i = 0; i < max; i++) {
    const index = max === 1 ? 0 : Math.round(i * last / (max - 1));
    if (!out.length || out[out.length - 1] !== points[index]) out.push(points[index]);
  }
  return out;
}

function simplifyIndices(points, tolerance) {
  const count = points.length;
  if (count <= 2) return points;
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack = [[0, count - 1]];
  const toleranceSq = tolerance * tolerance;
  while (stack.length) {
    const [start, end] = stack.pop();
    if (end <= start + 1) continue;
    const a = points[start];
    const b = points[end];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSq = dx * dx + dy * dy;
    let maxDistance = -1;
    let maxIndex = -1;
    for (let i = start + 1; i < end; i++) {
      const p = points[i];
      let distance;
      if (lengthSq === 0) {
        const px = p[0] - a[0];
        const py = p[1] - a[1];
        distance = px * px + py * py;
      } else {
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq));
        const px = p[0] - (a[0] + t * dx);
        const py = p[1] - (a[1] + t * dy);
        distance = px * px + py * py;
      }
      if (distance > maxDistance) {
        maxDistance = distance;
        maxIndex = i;
      }
    }
    if (maxDistance > toleranceSq && maxIndex > start) {
      keep[maxIndex] = 1;
      stack.push([start, maxIndex], [maxIndex, end]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

export function simplifyRouteCoords(input, options = {}) {
  const coords = sanitizeCoords(input);
  if (coords.length <= 2) return coords;
  const requested = Number.isFinite(options.maxPoints) ? Math.trunc(options.maxPoints) : MAX_OVERVIEW_POINTS;
  const maxPoints = Math.max(2, Math.min(512, requested));
  const tolerance = Number.isFinite(options.tolerance) && options.tolerance >= 0
    ? options.tolerance : DEFAULT_TOLERANCE;
  let work = coords;
  if (work.length > MAX_SIMPLIFY_INPUT) work = samplePoints(work, MAX_SIMPLIFY_INPUT);
  const simplified = simplifyIndices(work, tolerance);
  return simplified.length > maxPoints ? samplePoints(simplified, maxPoints) : simplified;
}

// rawCoords/encodedCoords describe the routed polyline; viaPoints and node
// endpoints are the fallback when no routed geometry is available.
export function routeOverviewCoords(route, nodeMap) {
  if (!route || typeof route !== 'object') return [];
  let coords = sanitizeCoords(route.rawCoords);
  if (coords.length < 2) {
    const encoded = decodeEncodedCoords(route.encodedCoords, 6);
    if (encoded.length >= 2) coords = encoded;
  }
  if (coords.length < 2) {
    const fallback = [];
    const from = nodeMap.get(route.fromId);
    if (from) fallback.push(from);
    for (const viaPoint of sanitizeCoords(route.viaPoints)) fallback.push(viaPoint);
    const to = nodeMap.get(route.toId);
    if (to) fallback.push(to);
    if (fallback.length >= 2 || coords.length === 0) coords = fallback;
  }
  return simplifyRouteCoords(coords);
}

export function dedupeIds(values) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  const out = [];
  for (const value of values) {
    if (typeof value !== 'string' || !value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

export function buildFootprintProject(selection, doc) {
  if (!doc || typeof doc.id !== 'string') return null;
  const rawNodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  const rawRoutes = Array.isArray(doc.routes) ? doc.routes : [];
  const nodeMap = new Map();
  for (const node of rawNodes) {
    if (!node || typeof node.id !== 'string' || nodeMap.has(node.id)) continue;
    const coord = safeCoord([node.lng, node.lat]);
    if (!coord) continue;
    nodeMap.set(node.id, {
      id: node.id,
      name: typeof node.name === 'string' ? node.name : '',
      lng: coord[0],
      lat: coord[1],
    });
  }
  const routeMap = new Map();
  for (const route of rawRoutes) {
    if (!route || typeof route.id !== 'string' || routeMap.has(route.id)) continue;
    routeMap.set(route.id, route);
  }
  const requestedNodeIds = dedupeIds(selection?.node_ids);
  const requestedRouteIds = dedupeIds(selection?.route_ids);
  const nodeIds = requestedNodeIds.filter(id => nodeMap.has(id));
  const routeIds = requestedRouteIds.filter(id => routeMap.has(id));
  if (!nodeIds.length && !routeIds.length) return null;

  const selectedNodes = [];
  const included = new Set();
  const addNode = id => {
    if (included.has(id)) return;
    const node = nodeMap.get(id);
    if (!node) return;
    included.add(id);
    selectedNodes.push(node);
  };
  for (const id of nodeIds) addNode(id);

  const coordMap = new Map();
  for (const [id, node] of nodeMap) coordMap.set(id, [node.lng, node.lat]);
  const routes = [];
  for (const id of routeIds) {
    const route = routeMap.get(id);
    addNode(route.fromId);
    addNode(route.toId);
    routes.push({
      id,
      fromId: typeof route.fromId === 'string' ? route.fromId : '',
      toId: typeof route.toId === 'string' ? route.toId : '',
      coords: routeOverviewCoords(route, coordMap),
    });
  }

  const title = typeof doc.title === 'string'
    ? doc.title
    : typeof doc.data?.title === 'string' ? doc.data.title : '';
  return {
    id: doc.id,
    title,
    revision: Number(doc.revision) || 0,
    nodeIds,
    routeIds,
    nodes: selectedNodes,
    routes,
  };
}
