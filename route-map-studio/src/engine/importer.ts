import type { LngLat, MapNode, NodeIcon, ProjectData, RouteEdge, RouteMode } from '../types';
import { DEFAULT_HUD, DEFAULT_STYLE } from '../presets/samples';
import { decodeEncodedPolyline, encodeEncodedPolyline, haversineKm, polylineLengthKm } from './distance';

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Hydrate a saved RouteEdge (decoding v2.3 compact `encodedCoords` if present,
 * while remaining 100% compatible with legacy `rawCoords` arrays).
 */
export function hydrateSerializedRoutes(rawRoutes: any[]): RouteEdge[] {
  if (!Array.isArray(rawRoutes)) return [];
  return rawRoutes.map((r) => {
    let rawCoords: LngLat[] = Array.isArray(r.rawCoords) ? r.rawCoords : [];
    if (rawCoords.length < 2 && typeof r.encodedCoords === 'string' && r.encodedCoords.length > 0) {
      rawCoords = decodeEncodedPolyline(r.encodedCoords, 6);
    }
    return {
      ...r,
      viaPoints: Array.isArray(r.viaPoints) ? r.viaPoints : [],
      rawCoords,
      encodedCoords: undefined,
      loading: false,
      error: undefined,
    } as RouteEdge;
  });
}

/**
 * Serialize ProjectData compactly using precision-6 polyline encoding for rawCoords,
 * shrinking multi-day road trip JSONs by ~20x while preserving full visual fidelity.
 */
export function serializeProjectCompact(data: ProjectData): ProjectData {
  return {
    version: 2,
    title: data.title,
    viewport: data.viewport,
    nodes: data.nodes,
    routes: data.routes.map((r) => {
      const { loading, error, transitOptions, selectedTransitOptionId, rawCoords, ...rest } = r;
      if (rawCoords.length >= 2) {
        return {
          ...rest,
          rawCoords: [],
          encodedCoords: encodeEncodedPolyline(rawCoords, 6),
        };
      }
      return {
        ...rest,
        rawCoords: [],
      };
    }),
    style: { ...data.style, mapboxToken: '' },
  };
}

/**
 * Parse a .json project file (supports both legacy rawCoords and v2.3 encodedCoords).
 */
export function parseProjectJsonText(text: string, fallbackName: string): ProjectData {
  const parsed = JSON.parse(text);
  if (!parsed || !Array.isArray(parsed.nodes)) {
    throw new Error('无效的工程文件格式');
  }
  return {
    version: 2,
    title: parsed.title || fallbackName.replace(/\.json$/i, ''),
    viewport: parsed.viewport ?? { center: [114.5, 29.0], zoom: 4.1 },
    nodes: parsed.nodes,
    routes: hydrateSerializedRoutes(parsed.routes || []),
    style: {
      ...DEFAULT_STYLE,
      ...(parsed.style ?? {}),
      hud: {
        ...DEFAULT_HUD,
        ...(parsed.style?.hud ?? {}),
      },
    },
  };
}

/**
 * Merge one or more incoming ProjectData objects into the existing nodes & routes,
 * re-keying IDs to avoid collisions and optionally offsetting trip days sequentially.
 */
export function mergeProjectData(
  existingNodes: MapNode[],
  existingRoutes: RouteEdge[],
  incomingList: ProjectData[],
  options: { appendDays: boolean; dedupeNearbyStops: boolean }
): { nodes: MapNode[]; routes: RouteEdge[]; addedNodes: number; addedRoutes: number } {
  const mergedNodes = [...existingNodes];
  const mergedRoutes = [...existingRoutes];
  let addedNodes = 0;
  let addedRoutes = 0;

  let currentMaxDay = 0;
  for (const n of mergedNodes) if (n.day && n.day > currentMaxDay) currentMaxDay = n.day;
  for (const r of mergedRoutes) if (r.day && r.day > currentMaxDay) currentMaxDay = r.day;

  for (const proj of incomingList) {
    const dayShift = options.appendDays ? currentMaxDay : 0;
    const idMap = new Map<string, string>();
    let projMaxDay = 0;

    for (const node of proj.nodes) {
      if (node.day && node.day > projMaxDay) projMaxDay = node.day;

      if (options.dedupeNearbyStops) {
        const dup = mergedNodes.find(
          (ex) =>
            haversineKm([ex.lng, ex.lat], [node.lng, node.lat]) < 0.12 &&
            ex.name.trim().toLowerCase() === node.name.trim().toLowerCase()
        );
        if (dup) {
          idMap.set(node.id, dup.id);
          continue;
        }
      }

      const newId = uid('n');
      idMap.set(node.id, newId);
      mergedNodes.push({
        ...node,
        id: newId,
        day: node.day ? Math.min(20, node.day + dayShift) : undefined,
      });
      addedNodes++;
    }

    for (const edge of proj.routes) {
      if (edge.day && edge.day > projMaxDay) projMaxDay = edge.day;
      const newFrom = idMap.get(edge.fromId);
      const newTo = idMap.get(edge.toId);
      if (!newFrom || !newTo || newFrom === newTo) continue;
      mergedRoutes.push({
        ...edge,
        id: uid('r'),
        fromId: newFrom,
        toId: newTo,
        day: edge.day ? Math.min(20, edge.day + dayShift) : undefined,
        loading: false,
        error: undefined,
      });
      addedRoutes++;
    }

    if (options.appendDays && projMaxDay > 0) {
      currentMaxDay += projMaxDay;
    }
  }

  return { nodes: mergedNodes, routes: mergedRoutes, addedNodes, addedRoutes };
}

/**
 * Infer a subtle NodeIcon from place name or category when importing/searching.
 */
export function inferNodeIcon(name: string, category?: string): NodeIcon {
  const s = `${name} ${category || ''}`.toLowerCase();
  if (
    category === '机场' ||
    s.includes('机场') ||
    s.includes('機場') ||
    s.includes('空港') ||
    s.includes('airport')
  ) {
    return 'airport';
  }
  if (
    category === '码头/渡轮' ||
    s.includes('码头') ||
    s.includes('碼頭') ||
    s.includes('ferry terminal') ||
    s.includes('pier')
  ) {
    return 'port';
  }
  return 'dot';
}

/**
 * Downsample a dense GPS track (> 800 points) uniformly to keep rendering snappy while preserving shape.
 */
function downsampleTrackCoords(coords: LngLat[], maxPts = 900): LngLat[] {
  if (coords.length <= maxPts) return coords;
  const step = (coords.length - 1) / (maxPts - 1);
  const out: LngLat[] = [];
  for (let i = 0; i < maxPts - 1; i++) {
    out.push(coords[Math.round(i * step)]);
  }
  out.push(coords[coords.length - 1]);
  return out;
}

/**
 * Parse GPX, KML, or GeoJSON track/waypoint files directly into MapNode[] & RouteEdge[].
 */
export function parseExternalTrackFile(
  text: string,
  filename: string,
  defaultMode: RouteMode = 'road'
): { nodes: MapNode[]; routes: RouteEdge[] } {
  const lower = filename.toLowerCase();
  const nodes: MapNode[] = [];
  const routes: RouteEdge[] = [];

  const addTrackLine = (coords: LngLat[], label?: string) => {
    const clean = coords.filter(
      (c) => Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[1]) <= 90 && Math.abs(c[0]) <= 180
    );
    if (clean.length < 2) return;
    const sampled = downsampleTrackCoords(clean);
    const start = sampled[0];
    const end = sampled[sampled.length - 1];

    const findOrCreateNode = (coord: LngLat, fallbackName: string, icon: NodeIcon): MapNode => {
      const existing = nodes.find((n) => haversineKm([n.lng, n.lat], coord) < 0.15);
      if (existing) return existing;
      const created: MapNode = {
        id: uid('n'),
        name: fallbackName,
        lng: coord[0],
        lat: coord[1],
        tier: 'minor',
        icon,
        labelOffset: [12, 2],
        labelAnchor: 'start',
      };
      nodes.push(created);
      return created;
    };

    const baseTitle = label?.trim() || filename.replace(/\.(gpx|kml|geojson|json)$/i, '');
    const fromNode = findOrCreateNode(start, `${baseTitle} 起点`, 'start');
    const toNode = findOrCreateNode(end, `${baseTitle} 终点`, 'end');

    if (fromNode.id === toNode.id) {
      // Closed loop track: create an explicit end node slightly paired
      const loopEnd: MapNode = {
        id: uid('n'),
        name: `${baseTitle} 终点`,
        lng: end[0],
        lat: end[1],
        tier: 'minor',
        icon: 'end',
        hideLabel: true,
        labelOffset: [-12, 2],
        labelAnchor: 'end',
      };
      nodes.push(loopEnd);
      routes.push({
        id: uid('r'),
        fromId: fromNode.id,
        toId: loopEnd.id,
        mode: defaultMode === 'free-curve' || defaultMode === 'flight' ? 'road' : defaultMode,
        viaPoints: [],
        rawCoords: sampled,
        distanceKm: polylineLengthKm(sampled),
      });
      return;
    }

    routes.push({
      id: uid('r'),
      fromId: fromNode.id,
      toId: toNode.id,
      mode: defaultMode === 'free-curve' || defaultMode === 'flight' ? 'road' : defaultMode,
      viaPoints: [],
      rawCoords: sampled,
      distanceKm: polylineLengthKm(sampled),
    });
  };

  if (lower.endsWith('.gpx')) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    // Waypoints
    doc.querySelectorAll('wpt').forEach((wpt, idx) => {
      const lat = parseFloat(wpt.getAttribute('lat') || '');
      const lon = parseFloat(wpt.getAttribute('lon') || '');
      if (Number.isNaN(lat) || Number.isNaN(lon)) return;
      const name = wpt.querySelector('name')?.textContent?.trim() || `航点 ${idx + 1}`;
      nodes.push({
        id: uid('n'),
        name,
        lng: lon,
        lat,
        tier: 'minor',
        icon: inferNodeIcon(name),
        labelOffset: [12, 2],
        labelAnchor: 'start',
      });
    });

    // Tracks
    doc.querySelectorAll('trk').forEach((trk, tIdx) => {
      const trkName = trk.querySelector('name')?.textContent?.trim() || `轨迹 ${tIdx + 1}`;
      trk.querySelectorAll('trkseg').forEach((seg) => {
        const coords: LngLat[] = [];
        seg.querySelectorAll('trkpt').forEach((pt) => {
          const lat = parseFloat(pt.getAttribute('lat') || '');
          const lon = parseFloat(pt.getAttribute('lon') || '');
          if (!Number.isNaN(lat) && !Number.isNaN(lon)) coords.push([lon, lat]);
        });
        addTrackLine(coords, trkName);
      });
    });

    // Routes (<rte>)
    doc.querySelectorAll('rte').forEach((rte, rIdx) => {
      const rteName = rte.querySelector('name')?.textContent?.trim() || `路线 ${rIdx + 1}`;
      const coords: LngLat[] = [];
      rte.querySelectorAll('rtept').forEach((pt) => {
        const lat = parseFloat(pt.getAttribute('lat') || '');
        const lon = parseFloat(pt.getAttribute('lon') || '');
        if (!Number.isNaN(lat) && !Number.isNaN(lon)) coords.push([lon, lat]);
      });
      addTrackLine(coords, rteName);
    });
  } else if (lower.endsWith('.kml')) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    doc.querySelectorAll('Placemark').forEach((pm, idx) => {
      const name = pm.querySelector('name')?.textContent?.trim() || `地标 ${idx + 1}`;
      const pointCoords = pm.querySelector('Point > coordinates')?.textContent?.trim();
      if (pointCoords) {
        const [lonStr, latStr] = pointCoords.split(',');
        const lon = parseFloat(lonStr);
        const lat = parseFloat(latStr);
        if (!Number.isNaN(lon) && !Number.isNaN(lat)) {
          nodes.push({
            id: uid('n'),
            name,
            lng: lon,
            lat,
            tier: 'minor',
            icon: inferNodeIcon(name),
            labelOffset: [12, 2],
            labelAnchor: 'start',
          });
        }
      }

      pm.querySelectorAll('LineString > coordinates').forEach((ls) => {
        const raw = (ls.textContent || '').trim().split(/\s+/);
        const coords: LngLat[] = [];
        for (const token of raw) {
          const [lonStr, latStr] = token.split(',');
          const lon = parseFloat(lonStr);
          const lat = parseFloat(latStr);
          if (!Number.isNaN(lon) && !Number.isNaN(lat)) coords.push([lon, lat]);
        }
        addTrackLine(coords, name);
      });
    });
  } else {
    // GeoJSON
    const geo = JSON.parse(text);
    const features =
      geo?.type === 'FeatureCollection'
        ? geo.features || []
        : geo?.type === 'Feature'
          ? [geo]
          : geo?.type
            ? [{ type: 'Feature', geometry: geo, properties: {} }]
            : [];

    features.forEach((f: any, idx: number) => {
      const geom = f?.geometry;
      if (!geom) return;
      const name = f?.properties?.name || f?.properties?.title || `要素 ${idx + 1}`;
      if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
        const [lon, lat] = geom.coordinates;
        if (typeof lon === 'number' && typeof lat === 'number') {
          nodes.push({
            id: uid('n'),
            name: String(name),
            lng: lon,
            lat,
            tier: 'minor',
            icon: inferNodeIcon(String(name)),
            labelOffset: [12, 2],
            labelAnchor: 'start',
          });
        }
      } else if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
        addTrackLine(
          geom.coordinates.map((c: any) => [Number(c[0]), Number(c[1])] as LngLat),
          String(name)
        );
      } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
        geom.coordinates.forEach((line: any[], lIdx: number) => {
          addTrackLine(
            line.map((c: any) => [Number(c[0]), Number(c[1])] as LngLat),
            `${name} ${lIdx + 1}`
          );
        });
      }
    });
  }

  return { nodes, routes };
}

export interface BatchPlaceItem {
  name: string;
  day?: number;
}

/**
 * Parse user-pasted itinerary lines such as:
 *   D1: 首尔 -> 大邱 -> 釜山
 *   Day 2: 海云台, 金海机场
 *   京都
 */
export function parseBatchPlaceText(rawText: string): BatchPlaceItem[] {
  const items: BatchPlaceItem[] = [];
  let activeDay: number | undefined;

  for (const rawLine of rawText.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;

    // Detect leading Day prefix: "D1:", "Day 2：", "第3天:"
    const dayMatch = line.match(/^(?:day\s*|d|第\s*)(\d{1,2})\s*(?:天|日)?\s*[:：\-—\s]+(.*)$/i);
    if (dayMatch) {
      const parsedDay = parseInt(dayMatch[1], 10);
      if (parsedDay >= 1 && parsedDay <= 20) activeDay = parsedDay;
      line = dayMatch[2].trim();
      if (!line) continue;
    }

    // Split multiple places on one line by -> / → / 、 / , / ，
    const parts = line
      .split(/\s*(?:->|→|—>|,|，|、|\|)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const name of parts) {
      items.push({ name, day: activeDay });
    }
  }

  return items;
}
