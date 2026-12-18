import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { authorizeTileRequest, createBasemapStyle } from '../presets/mapStyle';
import { DEFAULT_STYLE } from '../presets/samples';
import { getAuthToken } from '../cloud';
import {
  clampLatitude,
  longitudeBounds,
  splitRouteAtAntimeridian,
  wrapLongitude,
  type FootprintFocus,
  type FootprintProject,
} from '../footprints';

type MapFeatureProperties = Record<string, string | boolean>;

type LineFeature = {
  type: 'Feature';
  id: string;
  properties: MapFeatureProperties;
  geometry: { type: 'LineString'; coordinates: [number, number][] };
};

type PointFeature = {
  type: 'Feature';
  id: string;
  properties: MapFeatureProperties;
  geometry: { type: 'Point'; coordinates: [number, number] };
};

type FootprintGeo = {
  routes: { type: 'FeatureCollection'; features: LineFeature[] };
  nodes: { type: 'FeatureCollection'; features: PointFeature[] };
};

type HoverInfo = {
  x: number;
  y: number;
  kind: 'node' | 'route';
  heading: string;
  subtitle: string;
};

const ROUTE_SOURCE = 'fp-routes';
const NODE_SOURCE = 'fp-nodes';
const ROUTE_GLOW_LAYER = 'fp-route-glow';
const ROUTE_LINE_LAYER = 'fp-route-line';
const ROUTE_HIT_LAYER = 'fp-route-hit';
const NODE_GLOW_LAYER = 'fp-node-glow';
const NODE_CORE_LAYER = 'fp-node-core';
const NODE_HIT_LAYER = 'fp-node-hit';

const DEFAULT_CENTER: [number, number] = [104.5, 32];
const DEFAULT_ZOOM = 2.2;

function buildFootprintGeo(
  projects: FootprintProject[],
  selectedProjectId: string | null,
  selectedNodeId: string | null,
  selectedRouteId: string | null,
): FootprintGeo {
  const routeFeatures: LineFeature[] = [];
  const nodeFeatures: PointFeature[] = [];

  for (const project of projects) {
    if (!project || typeof project.id !== 'string') continue;
    const projectSelected = project.id === selectedProjectId;
    const focusNode = projectSelected ? selectedNodeId : null;
    const focusRoute = projectSelected ? selectedRouteId : null;
    const names = new Map<string, string>();

    for (const node of project.nodes) {
      if (!node || typeof node.id !== 'string') continue;
      const name = node.name || '未命名地点';
      names.set(node.id, name);
      if (!Number.isFinite(node.lng) || !Number.isFinite(node.lat)) continue;
      const active = projectSelected && (
        focusNode ? node.id === focusNode : focusRoute ? false : true
      );
      nodeFeatures.push({
        type: 'Feature',
        id: `node:${project.id}:${node.id}`,
        properties: {
          kind: 'node',
          projectId: project.id,
          nodeId: node.id,
          name,
          projectTitle: project.title || '未命名项目',
          active,
          projectSelected,
        },
        geometry: {
          type: 'Point',
          coordinates: [wrapLongitude(node.lng), clampLatitude(node.lat)],
        },
      });
    }

    for (const route of project.routes) {
      if (!route || typeof route.id !== 'string') continue;
      const coords = Array.isArray(route.coords) ? route.coords : [];
      const parts = splitRouteAtAntimeridian(coords);
      if (!parts.length) continue;
      const fromName = names.get(route.fromId) ?? '未知地点';
      const toName = names.get(route.toId) ?? '未知地点';
      const active = projectSelected && (
        focusRoute ? route.id === focusRoute : focusNode ? false : true
      );
      parts.forEach((line, index) => {
        routeFeatures.push({
          type: 'Feature',
          id: `route:${project.id}:${route.id}:${index}`,
          properties: {
            kind: 'route',
            projectId: project.id,
            routeId: route.id,
            fromName,
            toName,
            projectTitle: project.title || '未命名项目',
            active,
            projectSelected,
          },
          geometry: { type: 'LineString', coordinates: line },
        });
      });
    }
  }

  return {
    routes: { type: 'FeatureCollection', features: routeFeatures },
    nodes: { type: 'FeatureCollection', features: nodeFeatures },
  };
}

function addOverlayLayers(map: maplibregl.Map) {
  if (!map.getSource(ROUTE_SOURCE)) {
    map.addSource(ROUTE_SOURCE, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    } as any);
  }
  if (!map.getSource(NODE_SOURCE)) {
    map.addSource(NODE_SOURCE, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    } as any);
  }

  if (!map.getLayer(ROUTE_GLOW_LAYER)) {
    map.addLayer({
      id: ROUTE_GLOW_LAYER,
      type: 'line',
      source: ROUTE_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['case', ['boolean', ['get', 'active'], false], '#60A5FA', DEFAULT_STYLE.routeGlowColor],
        'line-width': [
          'case',
          ['boolean', ['get', 'active'], false], 12,
          ['boolean', ['get', 'projectSelected'], false], 10,
          8,
        ],
        'line-opacity': [
          'case',
          ['boolean', ['get', 'active'], false], 0.36,
          ['boolean', ['get', 'projectSelected'], false], 0.26,
          0.17,
        ],
        'line-blur': 3.2,
      },
    } as any);
  }
  if (!map.getLayer(ROUTE_LINE_LAYER)) {
    map.addLayer({
      id: ROUTE_LINE_LAYER,
      type: 'line',
      source: ROUTE_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['case', ['boolean', ['get', 'active'], false], '#93C5FD', DEFAULT_STYLE.routeColor],
        'line-width': [
          'case',
          ['boolean', ['get', 'active'], false], 3.1,
          ['boolean', ['get', 'projectSelected'], false], 2.4,
          1.9,
        ],
        'line-opacity': [
          'case',
          ['boolean', ['get', 'active'], false], 1,
          ['boolean', ['get', 'projectSelected'], false], 0.92,
          0.7,
        ],
      },
    } as any);
  }
  if (!map.getLayer(ROUTE_HIT_LAYER)) {
    map.addLayer({
      id: ROUTE_HIT_LAYER,
      type: 'line',
      source: ROUTE_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#000000',
        'line-width': 20,
        'line-opacity': 0.001,
      },
    } as any);
  }

  if (!map.getLayer(NODE_GLOW_LAYER)) {
    map.addLayer({
      id: NODE_GLOW_LAYER,
      type: 'circle',
      source: NODE_SOURCE,
      paint: {
        'circle-color': ['case', ['boolean', ['get', 'active'], false], '#60A5FA', DEFAULT_STYLE.nodeGlowColor],
        'circle-radius': [
          'case',
          ['boolean', ['get', 'active'], false], 11,
          ['boolean', ['get', 'projectSelected'], false], 9,
          7,
        ],
        'circle-opacity': [
          'case',
          ['boolean', ['get', 'active'], false], 0.34,
          ['boolean', ['get', 'projectSelected'], false], 0.22,
          0.16,
        ],
        'circle-blur': 0.85,
      },
    } as any);
  }
  if (!map.getLayer(NODE_CORE_LAYER)) {
    map.addLayer({
      id: NODE_CORE_LAYER,
      type: 'circle',
      source: NODE_SOURCE,
      paint: {
        'circle-color': ['case', ['boolean', ['get', 'active'], false], '#FFFFFF', DEFAULT_STYLE.nodeCoreColor],
        'circle-radius': [
          'case',
          ['boolean', ['get', 'active'], false], 4.8,
          ['boolean', ['get', 'projectSelected'], false], 3.6,
          2.8,
        ],
        'circle-stroke-color': 'rgba(10, 10, 12, 0.9)',
        'circle-stroke-width': 1.2,
        'circle-opacity': [
          'case',
          ['boolean', ['get', 'active'], false], 1,
          ['boolean', ['get', 'projectSelected'], false], 1,
          0.9,
        ],
      },
    } as any);
  }
  if (!map.getLayer(NODE_HIT_LAYER)) {
    map.addLayer({
      id: NODE_HIT_LAYER,
      type: 'circle',
      source: NODE_SOURCE,
      paint: {
        'circle-color': '#000000',
        'circle-radius': 14,
        'circle-opacity': 0.001,
      },
    } as any);
  }
}

function applyGeo(map: maplibregl.Map, geo: FootprintGeo) {
  addOverlayLayers(map);
  const routeSource = map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined;
  const nodeSource = map.getSource(NODE_SOURCE) as GeoJSONSource | undefined;
  if (routeSource) routeSource.setData(geo.routes as any);
  if (nodeSource) nodeSource.setData(geo.nodes as any);
}

function mercatorY(lat: number) {
  const rad = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / Math.PI) / 2;
}

function inverseMercatorY(y: number) {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
}

function validPoint(lng: number, lat: number): [number, number] | null {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return [wrapLongitude(lng), clampLatitude(lat)];
}

function projectPoints(project: FootprintProject): [number, number][] {
  const points: [number, number][] = [];
  for (const node of project.nodes) {
    const point = validPoint(node.lng, node.lat);
    if (point) points.push(point);
  }
  for (const route of project.routes) {
    for (const coord of route.coords) {
      if (!Array.isArray(coord) || coord.length < 2) continue;
      const point = validPoint(Number(coord[0]), Number(coord[1]));
      if (point) points.push(point);
    }
  }
  return points;
}

function routePoints(project: FootprintProject, routeId: string): [number, number][] {
  const route = project.routes.find((item) => item.id === routeId);
  if (!route) return [];
  const points: [number, number][] = [];
  for (const coord of route.coords) {
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const point = validPoint(Number(coord[0]), Number(coord[1]));
    if (point) points.push(point);
  }
  if (points.length) return points;
  const from = project.nodes.find((node) => node.id === route.fromId);
  const to = project.nodes.find((node) => node.id === route.toId);
  for (const node of [from, to]) {
    if (!node) continue;
    const point = validPoint(node.lng, node.lat);
    if (point) points.push(point);
  }
  return points;
}

function focusPoints(map: maplibregl.Map, rawPoints: [number, number][]) {
  const points: [number, number][] = [];
  for (const coord of rawPoints) {
    const point = validPoint(coord[0], coord[1]);
    if (point) points.push(point);
  }
  if (!points.length) return;

  let duration = 480;
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) duration = 0;
  } catch {
    // Keep default duration when media query is unavailable.
  }

  if (points.length === 1) {
    const currentZoom = map.getZoom();
    const zoom = Math.max(10.5, Math.min(14, currentZoom < 9 ? 11.5 : currentZoom));
    map.easeTo({ center: points[0], zoom, duration });
    return;
  }

  const container = map.getContainer();
  const width = container.clientWidth || 800;
  const height = container.clientHeight || 600;
  const bounds = longitudeBounds(points.map((point) => point[0]));
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const point of points) {
    if (point[1] < minLat) minLat = point[1];
    if (point[1] > maxLat) maxLat = point[1];
  }
  const yTop = mercatorY(maxLat);
  const yBottom = mercatorY(minLat);
  const xFraction = Math.max(bounds.span, 0.0008) / 360;
  const yFraction = Math.max(Math.abs(yBottom - yTop), 0.0004);
  const padding = Math.min(72, Math.max(24, Math.min(width, height) * 0.08));
  const availableWidth = Math.max(80, width - padding * 2);
  const availableHeight = Math.max(80, height - padding * 2);
  const zoomX = Math.log2(availableWidth / (512 * xFraction));
  const zoomY = Math.log2(availableHeight / (512 * yFraction));
  const zoom = Math.max(1, Math.min(15, Math.min(zoomX, zoomY) * 0.96));
  const centerLat = inverseMercatorY((yTop + yBottom) / 2);
  map.easeTo({ center: [bounds.center, centerLat] as [number, number], zoom, duration });
}

function applyFocus(map: maplibregl.Map, projects: FootprintProject[], focus: FootprintFocus) {
  if (focus.kind === 'all') {
    focusPoints(map, projects.flatMap(projectPoints));
    return;
  }
  const project = projects.find((item) => item.id === focus.projectId);
  if (!project) return;
  if (focus.kind === 'project') {
    focusPoints(map, projectPoints(project));
    return;
  }
  if (focus.kind === 'node') {
    const node = project.nodes.find((item) => item.id === focus.nodeId);
    if (node) focusPoints(map, [[node.lng, node.lat]]);
    return;
  }
  focusPoints(map, routePoints(project, focus.routeId));
}

function featureText(properties: unknown, key: string, fallback = ''): string {
  if (!properties || typeof properties !== 'object') return fallback;
  const value = (properties as Record<string, unknown>)[key];
  return typeof value === 'string' && value ? value : fallback;
}

export default function FootprintsMap({
  projects,
  selectedProjectId,
  selectedNodeId,
  selectedRouteId,
  focus,
  onSelectProject,
}: {
  projects: FootprintProject[];
  selectedProjectId: string | null;
  selectedNodeId: string | null;
  selectedRouteId: string | null;
  focus: FootprintFocus | null;
  onSelectProject: (projectId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const onSelectProjectRef = useRef(onSelectProject);
  onSelectProjectRef.current = onSelectProject;
  const lastFocusSeq = useRef(-1);
  const autoFit = useRef(false);

  const geo = useMemo(
    () => buildFootprintGeo(projects, selectedProjectId, selectedNodeId, selectedRouteId),
    [projects, selectedProjectId, selectedNodeId, selectedRouteId],
  );
  const geoRef = useRef(geo);
  geoRef.current = geo;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setReady(false);
    let disposed = false;
    const cloudTileBase = `${location.origin}/api/tiles`;
    const cloudToken = getAuthToken() ?? undefined;
    const styleConfig = { ...DEFAULT_STYLE, showReferenceLabels: true };

    const map = new maplibregl.Map({
      container,
      style: createBasemapStyle(styleConfig, cloudTileBase),
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      minZoom: 1,
      maxZoom: 17,
      pitchWithRotate: false,
      dragRotate: false,
      attributionControl: false,
      transformRequest: (url: string) =>
        authorizeTileRequest(url, cloudTileBase, cloudToken),
    } as any);
    mapRef.current = map;

    const handleStyleReady = () => {
      if (disposed) return;
      setReady(true);
      try {
        applyGeo(map, geoRef.current);
      } catch {
        // Style is still settling; the sync effect retries after ready.
      }
    };
    map.on('styledata', handleStyleReady);
    map.on('load', handleStyleReady);
    map.on('error', () => {
      // Tile/network failures should leave the cached/offline surface usable.
    });

    const hitTest = (point: { x: number; y: number }) => {
      const query = (layer: string) => {
        if (!map.getLayer(layer)) return null;
        try {
          return map.queryRenderedFeatures(point as any, { layers: [layer] })[0] ?? null;
        } catch {
          return null;
        }
      };
      return query(NODE_HIT_LAYER) ?? query(ROUTE_HIT_LAYER);
    };

    let pendingPoint: { x: number; y: number } | null = null;
    let hoverFrame = 0;
    const applyHover = () => {
      hoverFrame = 0;
      if (disposed || !pendingPoint) return;
      const feature = hitTest(pendingPoint);
      if (!feature) {
        map.getCanvas().style.cursor = '';
        setHover(null);
        return;
      }
      const kind = featureText(feature.properties, 'kind') === 'route' ? 'route' : 'node';
      const projectTitle = featureText(feature.properties, 'projectTitle', '未命名项目');
      const heading = kind === 'route'
        ? `${featureText(feature.properties, 'fromName', '未知地点')} → ${featureText(feature.properties, 'toName', '未知地点')}`
        : featureText(feature.properties, 'name', '未命名地点');
      map.getCanvas().style.cursor = 'pointer';
      const width = container.clientWidth || 0;
      const height = container.clientHeight || 0;
      const x = pendingPoint.x > width - 248
        ? Math.max(8, pendingPoint.x - 240)
        : pendingPoint.x + 14;
      const y = Math.max(42, Math.min(Math.max(42, height - 42), pendingPoint.y));
      setHover({ x, y, kind, heading, subtitle: projectTitle });
    };
    const handleMouseMove = (event: maplibregl.MapMouseEvent) => {
      pendingPoint = { x: event.point.x, y: event.point.y };
      if (!hoverFrame) hoverFrame = window.requestAnimationFrame(applyHover);
    };
    const handleMouseLeave = () => {
      pendingPoint = null;
      if (hoverFrame) {
        window.cancelAnimationFrame(hoverFrame);
        hoverFrame = 0;
      }
      map.getCanvas().style.cursor = '';
      setHover(null);
    };
    const handleClick = (event: maplibregl.MapMouseEvent) => {
      const feature = hitTest(event.point);
      if (!feature) return;
      const projectId = featureText(feature.properties, 'projectId');
      if (projectId) onSelectProjectRef.current(projectId);
    };
    map.on('mousemove', handleMouseMove);
    map.on('mouseout', handleMouseLeave);
    map.on('click', handleClick);

    const resize = () => {
      if (disposed || mapRef.current !== map) return;
      map.resize();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    window.addEventListener('resize', resize);
    const frame = window.requestAnimationFrame(resize);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      if (hoverFrame) window.cancelAnimationFrame(hoverFrame);
      window.removeEventListener('resize', resize);
      observer.disconnect();
      map.off('styledata', handleStyleReady);
      map.off('load', handleStyleReady);
      map.off('mousemove', handleMouseMove);
      map.off('mouseout', handleMouseLeave);
      map.off('click', handleClick);
      if (mapRef.current === map) mapRef.current = null;
      try {
        map.remove();
      } catch {
        // Ignore teardown errors on unmounted containers.
      }
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;
    try {
      applyGeo(map, geo);
    } catch {
      // Ignore transient style updates; the next data or style event retries.
    }
  }, [ready, geo]);

  useEffect(() => {
    if (!projects.length) {
      autoFit.current = false;
      return;
    }
    if (!ready || autoFit.current) return;
    const map = mapRef.current;
    if (!map) return;
    const pendingFocus = focusRef.current;
    if (pendingFocus && pendingFocus.seq !== lastFocusSeq.current) return;
    autoFit.current = true;
    applyFocus(map, projects, { seq: 0, kind: 'all' });
  }, [ready, projects]);

  useEffect(() => {
    if (!ready || !focus) return;
    if (lastFocusSeq.current === focus.seq) return;
    const map = mapRef.current;
    if (!map) return;
    lastFocusSeq.current = focus.seq;
    autoFit.current = true;
    applyFocus(map, projectsRef.current, focus);
  }, [ready, focus]);

  useEffect(() => {
    setHover(null);
  }, [projects, selectedProjectId, selectedNodeId, selectedRouteId]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#070707]">
      <div ref={containerRef} className="h-full w-full" />
      {hover && (
        <div
          className="fp-map-tooltip"
          style={{ left: hover.x, top: hover.y }}
          aria-hidden="true"
        >
          <div className="fp-tooltip-kicker">{hover.kind === 'node' ? '地点' : '路线'}</div>
          <div className="fp-tooltip-title">{hover.heading}</div>
          <div className="fp-tooltip-sub">{hover.subtitle}</div>
        </div>
      )}
      <div className="fp-attribution">
        <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>
        <span aria-hidden="true">·</span>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
      </div>
    </div>
  );
}
