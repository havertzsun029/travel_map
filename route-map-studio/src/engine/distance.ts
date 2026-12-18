import type { LngLat, MapNode, RouteEdge } from '../types';

const EARTH_RADIUS_KM = 6371.0088;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers between two [lng, lat] points.
 */
export function haversineKm(a: LngLat, b: LngLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Compute total polyline length in kilometers.
 */
export function polylineLengthKm(coords: LngLat[]): number {
  if (coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineKm(coords[i - 1], coords[i]);
  }
  return total;
}

/**
 * Compute reliable distance (km) for a RouteEdge, falling back to waypoint chain
 * if rawCoords are not yet populated.
 */
export function getEdgeDistanceKm(
  edge: RouteEdge,
  nodeMap: Map<string, MapNode>
): number {
  if (typeof edge.distanceKm === 'number' && edge.distanceKm > 0) {
    return edge.distanceKm;
  }
  if (edge.rawCoords.length >= 2) {
    return polylineLengthKm(edge.rawCoords);
  }
  const from = nodeMap.get(edge.fromId);
  const to = nodeMap.get(edge.toId);
  if (!from || !to) return 0;
  return polylineLengthKm([[from.lng, from.lat], ...edge.viaPoints, [to.lng, to.lat]]);
}

export function formatDistance(km: number, lang: 'zh' | 'en' = 'zh'): string {
  if (km <= 0) return lang === 'zh' ? '0 公里' : '0 KM';
  if (km < 1) {
    const m = Math.round(km * 1000);
    return lang === 'zh' ? `${m} 米` : `${m} M`;
  }
  if (km < 20) {
    return lang === 'zh' ? `${km.toFixed(1)} 公里` : `${km.toFixed(1)} KM`;
  }
  return lang === 'zh' ? `${Math.round(km)} 公里` : `${Math.round(km)} KM`;
}

export function formatDistanceCompact(km: number): string {
  if (km <= 0) return '';
  if (km < 1) return `${Math.round(km * 1000)}m`;
  if (km < 20) return `${km.toFixed(1)}km`;
  return `${Math.round(km)}km`;
}

/**
 * Format center coordinates into restrained editorial DMS string, e.g. "30°08'N · 120°43'E"
 */
export function formatEditorialCoords(lng: number, lat: number): string {
  const fmt = (val: number, pos: string, neg: string) => {
    const dir = val >= 0 ? pos : neg;
    const abs = Math.abs(val);
    const deg = Math.floor(abs);
    const min = Math.floor((abs - deg) * 60);
    return `${deg}°${String(min).padStart(2, '0')}'${dir}`;
  };
  return `${fmt(lat, 'N', 'S')} · ${fmt(lng, 'E', 'W')}`;
}

/**
 * Compute minimalist metric scale bar width (px) and clean label at a given latitude & zoom.
 */
export function computeScaleBar(
  lat: number,
  zoom: number,
  maxWidthPx = 86
): { widthPx: number; label: string } {
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const metersPerPx =
    (156543.03392 * Math.cos((clampedLat * Math.PI) / 180)) / Math.pow(2, zoom);
  const maxMeters = metersPerPx * maxWidthPx;

  const niceSteps = [
    20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000,
    1000000, 2000000,
  ];
  let chosen = niceSteps[0];
  for (const step of niceSteps) {
    if (step <= maxMeters) chosen = step;
    else break;
  }

  const widthPx = Math.max(24, Math.min(maxWidthPx, chosen / Math.max(1e-6, metersPerPx)));
  const label = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
  return { widthPx: Math.round(widthPx), label };
}

/**
 * Encode [lng, lat][] into compact Google/MOTIS polyline string (BigInt-safe for precision 6..7).
 */
export function encodeEncodedPolyline(coords: LngLat[], precision = 6): string {
  if (coords.length === 0) return '';
  const factor = Math.pow(10, precision);
  let lastLat = 0n;
  let lastLng = 0n;
  const out: string[] = [];

  const encodeSigned = (val: bigint) => {
    let v = val < 0n ? ~(val << 1n) : val << 1n;
    while (v >= 0x20n) {
      out.push(String.fromCharCode(Number((0x20n | (v & 0x1fn)) + 63n)));
      v >>= 5n;
    }
    out.push(String.fromCharCode(Number(v + 63n)));
  };

  for (const [lngNum, latNum] of coords) {
    const lat = BigInt(Math.round(latNum * factor));
    const lng = BigInt(Math.round(lngNum * factor));
    encodeSigned(lat - lastLat);
    encodeSigned(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return out.join('');
}

/**
 * Decode Google / MOTIS encoded polyline with configurable precision (default 7, saved JSON uses 6).
 * Uses BigInt to avoid 32-bit signed bitwise overflow for precision >= 7 at high longitudes.
 */
export function decodeEncodedPolyline(encoded: string, precision = 7): LngLat[] {
  if (!encoded) return [];
  const factor = Math.pow(10, precision);
  const coords: LngLat[] = [];
  let index = 0;
  let lat = 0n;
  let lng = 0n;

  while (index < encoded.length) {
    let shift = 0n;
    let result = 0n;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= BigInt(byte & 0x1f) << shift;
      shift += 5n;
    } while (byte >= 0x20 && index < encoded.length);
    const dlat = (result & 1n) !== 0n ? ~(result >> 1n) : result >> 1n;
    lat += dlat;

    shift = 0n;
    result = 0n;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= BigInt(byte & 0x1f) << shift;
      shift += 5n;
    } while (byte >= 0x20 && index < encoded.length);
    const dlng = (result & 1n) !== 0n ? ~(result >> 1n) : result >> 1n;
    lng += dlng;

    coords.push([Number(lng) / factor, Number(lat) / factor]);
  }
  return coords;
}

export interface TripSummaryStats {
  totalDistanceKm: number;
  totalDays: number;
  stopCount: number;
  dayBreakdown: Array<{ day: number; distanceKm: number; routeCount: number }>;
}

export function computeTripStats(
  nodes: MapNode[],
  routes: RouteEdge[],
  daysOverride?: number
): TripSummaryStats {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  let totalDistanceKm = 0;
  const dayMap = new Map<number, { distanceKm: number; routeCount: number }>();
  let maxDay = 0;

  for (const n of nodes) {
    if (n.day && n.day > maxDay) maxDay = n.day;
  }

  for (const r of routes) {
    const km = getEdgeDistanceKm(r, nodeMap);
    totalDistanceKm += km;
    if (r.day && r.day > 0) {
      if (r.day > maxDay) maxDay = r.day;
      const entry = dayMap.get(r.day) ?? { distanceKm: 0, routeCount: 0 };
      entry.distanceKm += km;
      entry.routeCount += 1;
      dayMap.set(r.day, entry);
    }
  }

  const dayBreakdown = Array.from(dayMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([day, val]) => ({ day, ...val }));

  const totalDays =
    typeof daysOverride === 'number' && daysOverride > 0
      ? daysOverride
      : maxDay > 0
        ? maxDay
        : routes.length > 0 || nodes.length > 0
          ? 1
          : 0;

  return {
    totalDistanceKm,
    totalDays,
    stopCount: nodes.length,
    dayBreakdown,
  };
}

/**
 * Chain connected routes within a single day group (A->B, B->C, C->D)
 * while preserving original relative order for branches or disconnected legs.
 */
function chainEdgesInGroup(group: RouteEdge[]): RouteEdge[] {
  if (group.length <= 1) return group;

  const remaining = [...group];
  const result: RouteEdge[] = [];

  while (remaining.length > 0) {
    const toIds = new Set(remaining.map((e) => e.toId));
    let startIdx = remaining.findIndex((e) => !toIds.has(e.fromId));
    if (startIdx === -1) startIdx = 0;

    let current = remaining.splice(startIdx, 1)[0];
    result.push(current);

    while (true) {
      const nextIdx = remaining.findIndex((e) => e.fromId === current.toId);
      if (nextIdx === -1) break;
      current = remaining.splice(nextIdx, 1)[0];
      result.push(current);
    }
  }

  return result;
}

/**
 * Sort routes by trip day ascending (Day 1..20, unassigned at end).
 */
export function sortRoutesByDay(routes: RouteEdge[], chainWithinDay = false): RouteEdge[] {
  if (routes.length <= 1) return routes;

  const dayOf = (r: RouteEdge) =>
    typeof r.day === 'number' && r.day > 0 ? r.day : Number.MAX_SAFE_INTEGER;
  const stableSorted = [...routes].sort((a, b) => dayOf(a) - dayOf(b));

  if (!chainWithinDay) return stableSorted;

  const groups = new Map<number, RouteEdge[]>();
  for (const r of stableSorted) {
    const key = dayOf(r);
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }

  const out: RouteEdge[] = [];
  for (const key of Array.from(groups.keys()).sort((a, b) => a - b)) {
    const group = groups.get(key)!;
    out.push(...(key === Number.MAX_SAFE_INTEGER ? group : chainEdgesInGroup(group)));
  }
  return out;
}

/**
 * Stably sort destination nodes by trip day ascending (Day 1..20, unassigned at end).
 */
export function sortNodesByDay(nodes: MapNode[]): MapNode[] {
  if (nodes.length <= 1) return nodes;
  const dayOf = (n: MapNode) =>
    typeof n.day === 'number' && n.day > 0 ? n.day : Number.MAX_SAFE_INTEGER;
  return [...nodes].sort((a, b) => dayOf(a) - dayOf(b));
}
