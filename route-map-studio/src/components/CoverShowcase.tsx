import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Moon, Sun } from 'lucide-react';
import maplibregl, { type LayerSpecification, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { api, fetchCover, setToken, type CoverMode, type CoverResource } from '../cloud';
import { useUiTheme, type UiTheme } from '../theme';

const FALLBACK_COVER: CoverResource = {
  slug: 'hakodate-bay',
  title: '函馆 · 双湾与星城漫游',
  subtitle: 'HAKODATE · RAIL, TRAM & SLOPE WALK',
  location: '日本 · 北海道函馆',
  coords_label: '41°46′N 140°43′E',
  camera: { center: [140.7285, 41.7735], zoom: 12.6, pitch: 56, bearing: -24 },
  tile_base: '/api/cover/tiles',
  data: {
    nodes: [
      { id: 'goryokaku-st', name: '五棱郭站', lng: 140.7336, lat: 41.8034, major: false },
      { id: 'goryokaku-park', name: '五棱郭公园', lng: 140.7568, lat: 41.7969, major: true },
      { id: 'yunokawa', name: '汤之川温泉', lng: 140.7852, lat: 41.7782, major: true },
      { id: 'hakodate-st', name: '函馆站', lng: 140.7269, lat: 41.7737, major: true },
      { id: 'kanemori', name: '金森红砖仓库', lng: 140.7166, lat: 41.7662, major: true },
      { id: 'hachimanzaka', name: '八幡坂', lng: 140.7115, lat: 41.7627, major: false },
      { id: 'mt-hakodate', name: '函馆山展望台', lng: 140.7042, lat: 41.7591, major: true },
      { id: 'tachimachi', name: '立待岬', lng: 140.7219, lat: 41.7445, major: false },
    ],
    routes: [
      { id: 'r-rail-1', from: 'goryokaku-st', to: 'hakodate-st', mode: 'rail', label: 'JR 函馆本线', coordinates: [
        [140.7336, 41.8034], [140.7343, 41.8019], [140.7348, 41.8002], [140.7349, 41.7984],
        [140.7345, 41.7963], [140.7335, 41.7937], [140.7323, 41.7908], [140.7312, 41.7879],
        [140.7297, 41.7842], [140.7283, 41.7808], [140.7272, 41.7779], [140.7267, 41.7754],
        [140.7269, 41.7737],
      ] },
      { id: 'r-rail-2', from: 'hakodate-st', to: 'goryokaku-park', mode: 'rail', label: '市电 2 / 5 号线 · 松风町、本町', coordinates: [
        [140.7269, 41.7737], [140.728, 41.7728], [140.7288, 41.7723], [140.7313, 41.7716],
        [140.7331, 41.7712], [140.7341, 41.772], [140.7364, 41.775], [140.7384, 41.7773],
        [140.7411, 41.7805], [140.7435, 41.7837], [140.7473, 41.7874], [140.7512, 41.7891],
        [140.7521, 41.7913], [140.7535, 41.7943], [140.7568, 41.7969],
      ] },
      { id: 'r-bus-1', from: 'goryokaku-park', to: 'yunokawa', mode: 'transit', label: '本町 · 杉并町 · 汤之川', coordinates: [
        [140.7568, 41.7969], [140.7535, 41.7943], [140.7521, 41.7913], [140.7512, 41.7891],
        [140.7549, 41.7892], [140.7591, 41.789], [140.7637, 41.7883], [140.7668, 41.7872],
        [140.7703, 41.7871], [140.7731, 41.7866], [140.7785, 41.7853], [140.7821, 41.7848],
        [140.7843, 41.7831], [140.7852, 41.7782],
      ] },
      { id: 'r-bus-2', from: 'hakodate-st', to: 'kanemori', mode: 'transit', label: '函馆湾 · 港区环线', coordinates: [
        [140.7269, 41.7737], [140.7277, 41.7727], [140.7267, 41.772], [140.7252, 41.772],
        [140.7239, 41.772], [140.7222, 41.771], [140.7203, 41.7699], [140.7181, 41.7687],
        [140.7168, 41.7679], [140.7163, 41.7669], [140.7166, 41.7662],
      ] },
      { id: 'r-bus-3', from: 'kanemori', to: 'tachimachi', mode: 'transit', label: '元町 · 谷地头 · 立待岬', coordinates: [
        [140.7166, 41.7662], [140.7164, 41.7655], [140.7152, 41.7647], [140.7156, 41.7636],
        [140.7165, 41.7623], [140.7175, 41.7606], [140.7183, 41.7588], [140.7187, 41.7572],
        [140.7192, 41.7554], [140.7188, 41.7534], [140.7179, 41.7517], [140.7184, 41.75],
        [140.7195, 41.749], [140.7204, 41.7471], [140.7206, 41.7455], [140.7219, 41.7445],
      ] },
      { id: 'r-walk-1', from: 'kanemori', to: 'mt-hakodate', mode: 'walk', label: '八幡坂 · 元町 · 函馆山步道', coordinates: [
        [140.7166, 41.7662], [140.7154, 41.7668], [140.7143, 41.7661], [140.7131, 41.7647],
        [140.7115, 41.7627], [140.7127, 41.762], [140.7136, 41.7611], [140.713, 41.7598],
        [140.7122, 41.7587], [140.711, 41.7578], [140.7099, 41.7574], [140.7091, 41.758],
        [140.708, 41.7579], [140.7072, 41.7574], [140.7061, 41.758], [140.7042, 41.7591],
      ] },
    ],
  },
};

const palettes = {
  dark: {
    land: '#0C0F14', water: '#06090F', shore: '#1C2738', park: '#101F22', green: '#111A20',
    building: '#151B26', minor: '#1A2332', major: '#253247', track: '#2E3F59',
    ink: '#E0F2FE', halo: '#0C0F14', shadow: 'rgba(2, 6, 14, 0.72)',
  },
  light: {
    land: '#EEF1F6', water: '#D8E2EE', shore: '#B8C7DA', park: '#DCEBE8', green: '#E3EBED',
    building: '#E2E7F0', minor: '#CBD4E1', major: '#B4C1D4', track: '#98AEC5',
    ink: '#233C52', halo: '#F2F6FA', shadow: 'rgba(31, 56, 80, 0.28)',
  },
};

const lineStyles = {
  dark: {
    rail: { color: '#38BDF8', glow: 'rgba(56,189,248,0.42)', width: 3.2, core: '#E0F2FE', coreWidth: 1.2 },
    transit: { color: '#2DD4BF', glow: 'rgba(45,212,191,0.38)', width: 2.8, core: '#CCFBF1', coreWidth: 1 },
    walk: { color: '#E2E8F0', glow: 'rgba(226,232,240,0.3)', width: 2.2, core: '', coreWidth: 0 },
  },
  light: {
    rail: { color: '#0284C7', glow: 'rgba(2,132,199,0.23)', width: 3, core: '#E0F2FE', coreWidth: 0.7 },
    transit: { color: '#0D9488', glow: 'rgba(13,148,136,0.22)', width: 2.8, core: '#CCFBF1', coreWidth: 0.7 },
    walk: { color: '#475569', glow: 'rgba(71,85,105,0.18)', width: 2.2, core: '', coreWidth: 0 },
  },
};

const legend: Array<{ mode: CoverMode; label: string }> = [
  { mode: 'rail', label: '铁路' }, { mode: 'transit', label: '公交' }, { mode: 'walk', label: '步行' },
];

function buildCoverMapStyle(theme: UiTheme, tileBase: string): StyleSpecification {
  const p = palettes[theme];
  const base = new URL(tileBase.replace(/\/+$/, ''), window.location.origin).href;
  const source = 'openmaptiles';
  const roads = (
    id: string, classes: string[], color: string, width: number, minzoom: number,
  ): LayerSpecification => ({
    id, type: 'line', source, 'source-layer': 'transportation', minzoom,
    filter: ['in', ['get', 'class'], ['literal', classes]],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, width * 0.55, 15, width * 1.6] },
  });

  return {
    version: 8,
    sources: { openmaptiles: { type: 'vector', url: `${base}/planet` } },
    glyphs: `${base}/fonts/{fontstack}/{range}.pbf`,
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': p.land } },
      { id: 'landcover', type: 'fill', source, 'source-layer': 'landcover',
        paint: { 'fill-color': p.green, 'fill-opacity': 0.8 } },
      { id: 'parks', type: 'fill', source, 'source-layer': 'park',
        paint: { 'fill-color': p.park, 'fill-opacity': 0.72 } },
      { id: 'water', type: 'fill', source, 'source-layer': 'water',
        paint: { 'fill-color': p.water, 'fill-outline-color': p.shore } },
      { id: 'waterways', type: 'line', source, 'source-layer': 'waterway',
        paint: { 'line-color': p.shore, 'line-width': 1 } },
      { id: 'boundaries', type: 'line', source, 'source-layer': 'boundary',
        filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': p.minor, 'line-width': 0.6, 'line-dasharray': [2, 4] } },
      roads('minor-roads', ['minor', 'service', 'track', 'path'], p.minor, 0.85, 11),
      roads('major-roads', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], p.major, 1.6, 9),
      roads('tracks', ['rail', 'transit'], p.track, 1.1, 10),
      { id: 'buildings', type: 'fill-extrusion', source, 'source-layer': 'building', minzoom: 12,
        paint: {
          'fill-extrusion-color': p.building, 'fill-extrusion-opacity': 0.7,
          'fill-extrusion-height': ['min', 42, ['coalesce', ['get', 'render_height'], 5]],
          'fill-extrusion-base': ['min', 42, ['coalesce', ['get', 'render_min_height'], 0]],
        } },
    ],
  };
}

type Coordinate = [number, number];
type Point = { x: number; y: number };
type Project = (coordinate: Coordinate) => Point;

function mercator([lng, lat]: Coordinate): Point {
  return { x: (lng + 180) / 360, y: 0.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI) };
}

function fallbackProject(
  center: Coordinate, zoom: number, bearing: number, pitch: number, focal: Point, height: number,
): Project {
  const origin = mercator(center);
  const scale = 512 * 2 ** zoom;
  const angle = bearing * Math.PI / 180;
  const tilt = pitch * Math.PI / 180;
  const distance = height * 1.5;
  return coordinate => {
    const point = mercator(coordinate);
    const dx = (point.x - origin.x) * scale;
    const dy = (point.y - origin.y) * scale;
    const x = dx * Math.cos(angle) + dy * Math.sin(angle);
    const y = -dx * Math.sin(angle) + dy * Math.cos(angle);
    const perspective = distance / Math.max(distance * 0.25, distance - y * Math.sin(tilt));
    return { x: focal.x + x * perspective, y: focal.y + y * Math.cos(tilt) * perspective };
  };
}

function contours(project: Project) {
  const path = new Path2D();
  for (let ring = 1; ring <= 13; ring++) {
    for (let step = 0; step <= 64; step++) {
      const angle = step * Math.PI / 32;
      const radius = ring * (1 + 0.12 * Math.sin(angle * 3) + 0.08 * Math.cos(angle * 5));
      const { x, y } = project([140.703 + Math.cos(angle) * radius * 0.002, 41.757 + Math.sin(angle) * radius * 0.0012]);
      if (step === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
  }
  return path;
}

function projectRoute(mode: CoverMode, points: Point[]) {
  const path = new Path2D();
  const lengths = [0];
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    const { x, y } = points[i];
    path.lineTo(x, y);
    lengths.push(lengths[i - 1] + Math.hypot(x - points[i - 1].x, y - points[i - 1].y));
  }
  return { mode, path, points, lengths, length: lengths[lengths.length - 1] };
}

type ProjectedRoute = ReturnType<typeof projectRoute>;

function sampleRoute(route: ProjectedRoute, distance: number) {
  let i = 1;
  while (i < route.points.length - 1 && route.lengths[i] <= distance) i++;
  const start = route.points[i - 1];
  const end = route.points[i];
  const span = route.lengths[i] - route.lengths[i - 1] || 1;
  const t = (distance - route.lengths[i - 1]) / span;
  return { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t,
    nx: (end.y - start.y) / span, ny: -(end.x - start.x) / span };
}

function drawRoutes(ctx: CanvasRenderingContext2D, routes: ProjectedRoute[], theme: UiTheme, time: number, animate: boolean) {
  const styles = lineStyles[theme];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.save();
  ctx.translate(5, 11);
  ctx.strokeStyle = palettes[theme].shadow;
  ctx.shadowColor = ctx.strokeStyle;
  ctx.shadowBlur = 8;
  ctx.lineWidth = 4;
  for (const route of routes) {
    ctx.setLineDash(route.mode === 'walk' ? [2.5, 5.5] : []);
    ctx.stroke(route.path);
  }
  ctx.restore();

  for (const route of routes) {
    const { mode, path, length } = route;
    const style = styles[mode];
    ctx.save();
    ctx.setLineDash(mode === 'walk' ? [2.5, 5.5] : []);
    ctx.strokeStyle = style.color;
    ctx.shadowColor = style.glow;
    ctx.shadowBlur = mode === 'walk' ? 7 : 13;
    ctx.globalAlpha = mode === 'walk' && animate ? 0.84 + 0.16 * Math.cos(time * 1.8) : 1;
    ctx.lineWidth = style.width;
    ctx.stroke(path);
    ctx.shadowBlur = 0;

    if (mode === 'rail') {
      ctx.beginPath();
      for (let d = 7; d < length - 3; d += 9) {
        const { x, y, nx, ny } = sampleRoute(route, d);
        ctx.moveTo(x - nx * 3.4, y - ny * 3.4);
        ctx.lineTo(x + nx * 3.4, y + ny * 3.4);
      }
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 0.95;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (style.coreWidth) {
      ctx.strokeStyle = style.core;
      ctx.lineWidth = style.coreWidth;
      ctx.stroke(path);
    }
    ctx.restore();
  }

  if (!animate) return;
  for (const route of routes) {
    if (route.mode === 'walk' || route.length < 2) continue;
    const style = styles[route.mode];
    const speed = route.mode === 'rail' ? 77 : 42;
    const tail = route.mode === 'rail' ? 47 : 29;
    const head = (time * speed) % (route.length + tail);
    ctx.save();
    ctx.strokeStyle = style.core;
    ctx.lineWidth = style.width + 0.75;
    ctx.shadowColor = style.color;
    ctx.shadowBlur = 11;
    for (let i = 12; i >= 0; i--) {
      const distance = head - i * tail / 13;
      if (distance < 0 || distance > route.length) continue;
      const a = sampleRoute(route, Math.max(0, distance - tail / 13));
      const b = sampleRoute(route, distance);
      ctx.globalAlpha = (1 - i / 13) ** 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    if (head <= route.length) {
      const { x, y } = sampleRoute(route, head);
      ctx.globalAlpha = 1;
      ctx.fillStyle = style.core;
      ctx.beginPath();
      ctx.arc(x, y, 2.25, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  }
}

const chineseFont = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", system-ui, sans-serif';

type ProjectedNode = CoverResource['data']['nodes'][number] & Point;

function drawBeacons(
  ctx: CanvasRenderingContext2D, nodes: ProjectedNode[], theme: UiTheme,
  time: number, animate: boolean, width: number, pitch: number,
) {
  const p = palettes[theme];
  const color = lineStyles[theme].rail.color;
  const ellipsePitch = Math.cos(pitch * Math.PI / 180);
  const labelBounds: Array<{ left: number; right: number; y: number }> = [];
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  nodes.forEach(({ x, y, name, major }, index) => {
    const height = major ? 30 + index % 3 * 3 : 16;
    const tip = y - height;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    for (let ring = 0; ring < (animate ? 2 : 1); ring++) {
      const phase = animate ? (time / 2.8 + index * 0.17 + ring / 2) % 1 : 0.35;
      const radius = 4 + phase * (major ? 15 : 9);
      ctx.globalAlpha = 0.72 * (1 - phase);
      ctx.beginPath();
      ctx.ellipse(x, y, radius, radius * ellipsePitch, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const stem = ctx.createLinearGradient(x, y, x, tip);
    stem.addColorStop(0, lineStyles[theme].rail.glow);
    stem.addColorStop(1, color);
    ctx.strokeStyle = stem;
    ctx.lineWidth = major ? 1.6 : 1.1;
    ctx.shadowColor = color;
    ctx.shadowBlur = 9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, tip);
    ctx.stroke();
    ctx.fillStyle = theme === 'dark' ? '#E0F2FE' : color;
    ctx.beginPath();
    ctx.arc(x, tip, major ? 2.6 : 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (!major && width < 900 && name !== '立待岬') return;
    ctx.font = `${major ? 600 : 500} ${major ? 13 : 11}px ${chineseFont}`;
    const textWidth = ctx.measureText(name).width;
    const right = x + 9;
    const left = x - 9 - textWidth;
    const candidates = [right, left].flatMap(labelX =>
      [tip, tip - 15, tip + 15].map(labelY => ({ left: labelX, right: labelX + textWidth, y: labelY })));
    const label = candidates.find(candidate => candidate.left >= 6 && candidate.right <= width - 6
      && labelBounds.every(bounds => Math.abs(bounds.y - candidate.y) >= 15
        || bounds.right + 5 < candidate.left || bounds.left - 5 > candidate.right));
    if (!label) return;
    labelBounds.push(label);
    ctx.strokeStyle = p.halo;
    ctx.lineWidth = 4;
    ctx.strokeText(name, label.left, label.y);
    ctx.fillStyle = p.ink;
    ctx.fillText(name, label.left, label.y);
  });
  ctx.restore();
}

function CoverMap({ cover, theme }: { cover: CoverResource; theme: UiTheme }) {
  const container = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const update = useRef<(resource: CoverResource, uiTheme: UiTheme) => void>();

  useLayoutEffect(() => {
    const host = container.current;
    const canvas = overlay.current;
    const ctx = canvas?.getContext('2d');
    if (!host || !canvas || !ctx) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let resource = FALLBACK_COVER;
    let uiTheme: UiTheme = 'dark';
    let map: maplibregl.Map | undefined;
    let mapAttempted = false;
    let hasTiles = false;
    let contextLost = false;
    let width = 1;
    let height = 1;
    let dpr = 1;
    let padding = { left: 0, top: 24, right: 36, bottom: 24 };
    let zoom = resource.camera.zoom;
    let mx = 0;
    let my = 0;
    let bearing = resource.camera.bearing;
    let pitch = resource.camera.pitch;
    let frame = 0;
    let lastTime = 0;
    let geometryDirty = true;
    let routes: ProjectedRoute[] = [];
    let nodes: ProjectedNode[] = [];
    let topography = new Path2D();

    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw);
    }

    function invalidate() {
      geometryDirty = true;
      schedule();
    }

    function checkTiles() {
      if (!map || contextLost || !map.getLayer('water')) return;
      const visible = map.queryRenderedFeatures(undefined, {
        layers: ['water', 'parks', 'major-roads'],
      }).length > 0;
      if (visible !== hasTiles) {
        hasTiles = visible;
        invalidate();
      }
    }

    function loseContext() {
      contextLost = true;
      hasTiles = false;
      invalidate();
    }

    function restoreContext() {
      contextLost = false;
      resize();
    }

    function resize() {
      if (!host || !canvas || !ctx) return;
      width = Math.max(1, host.clientWidth);
      height = Math.max(1, host.clientHeight);
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      padding = { left: Math.round(width * 0.34), top: 24, right: 36, bottom: 24 };
      // Keep the full bay-to-bay itinerary on screen when the available map area narrows.
      zoom = resource.camera.zoom + Math.min(0, Math.log2(Math.min(width / 1100, height / 560)));
      if (!contextLost) map?.resize().jumpTo({ center: resource.camera.center, zoom, pitch, bearing, padding });
      invalidate();
    }

    function draw(now: number) {
      if (!ctx) return;
      if ((window.devicePixelRatio || 1) !== dpr) resize();
      const animate = !motion.matches;
      const dt = lastTime ? Math.min(50, now - lastTime) : 16.7;
      lastTime = now;
      const damping = animate ? 1 - Math.exp(-dt / 120) : 1;
      const targetBearing = resource.camera.bearing + (animate ? mx * 4.5 : 0);
      const targetPitch = Math.max(0, Math.min(60, resource.camera.pitch - (animate ? my * 3 : 0)));
      const nextBearing = Math.abs(targetBearing - bearing) < 0.015
        ? targetBearing : bearing + (targetBearing - bearing) * damping;
      const nextPitch = Math.abs(targetPitch - pitch) < 0.015
        ? targetPitch : pitch + (targetPitch - pitch) * damping;
      if (bearing !== nextBearing || pitch !== nextPitch) {
        bearing = nextBearing;
        pitch = nextPitch;
        if (!contextLost) map?.jumpTo({ bearing, pitch }).redraw();
        geometryDirty = true;
      }

      if (geometryDirty) {
        const project = map && !contextLost
          ? (coordinate: Coordinate) => map!.project(coordinate)
          : fallbackProject(resource.camera.center, zoom, bearing, pitch,
            { x: (width + padding.left - padding.right) / 2, y: height / 2 }, height);
        routes = resource.data.routes.filter(route => route.coordinates.length > 1)
          .map(route => projectRoute(route.mode, route.coordinates.map(project)));
        nodes = resource.data.nodes.map(node => ({ ...node, ...project([node.lng, node.lat]) }));
        nodes.sort((a, b) => Number(b.major) - Number(a.major));
        if (!hasTiles) topography = contours(project);
        geometryDirty = false;
      }

      ctx.clearRect(0, 0, width, height);
      if (!hasTiles) {
        const p = palettes[uiTheme];
        const backdrop = ctx.createLinearGradient(0, 0, width, height);
        backdrop.addColorStop(0, p.water);
        backdrop.addColorStop(1, p.land);
        ctx.fillStyle = backdrop;
        ctx.fillRect(0, 0, width, height);
        ctx.strokeStyle = p.shore;
        ctx.lineWidth = 0.9;
        ctx.stroke(topography);
      }
      drawRoutes(ctx, routes, uiTheme, now / 1000, animate);
      drawBeacons(ctx, nodes, uiTheme, now / 1000, animate, width, pitch);
      frame = 0;
      if (animate) schedule();
    }

    function pointerMove(event: PointerEvent) {
      if (!host || motion.matches || event.pointerType === 'touch') return;
      const bounds = host.getBoundingClientRect();
      mx = Math.max(-1, Math.min(1, (event.clientX - bounds.left) / width * 2 - 1));
      my = Math.max(-1, Math.min(1, (event.clientY - bounds.top) / height * 2 - 1));
    }

    function resetPointer() {
      mx = 0;
      my = 0;
      schedule();
    }

    update.current = (next, nextTheme) => {
      const cameraChanged = resource.camera !== next.camera;
      const sourceChanged = resource.tile_base !== next.tile_base;
      const styleChanged = sourceChanged || uiTheme !== nextTheme;
      resource = next;
      uiTheme = nextTheme;
      if (cameraChanged) {
        bearing = resource.camera.bearing;
        pitch = resource.camera.pitch;
      }
      if (!mapAttempted) {
        mapAttempted = true;
        try {
          map = new maplibregl.Map({
            container: host,
            style: buildCoverMapStyle(uiTheme, resource.tile_base),
            center: resource.camera.center, zoom: resource.camera.zoom, pitch, bearing,
            interactive: false, trackResize: false, attributionControl: false,
          });
          map.on('move', invalidate);
          map.on('resize', invalidate);
          map.on('load', checkTiles);
          map.on('idle', checkTiles);
          map.on('webglcontextlost', loseContext);
          map.on('webglcontextrestored', restoreContext);
        } catch {
          // A failed constructor can leave a partial canvas inside the dedicated host.
          host.replaceChildren();
        }
        resize();
      } else {
        if (map && styleChanged) {
          if (sourceChanged) hasTiles = false;
          map.setStyle(buildCoverMapStyle(uiTheme, resource.tile_base));
        }
        if (cameraChanged) resize();
        invalidate();
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(host);
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', pointerMove, { passive: true });
    window.addEventListener('blur', resetPointer);
    document.documentElement.addEventListener('pointerleave', resetPointer);
    motion.addEventListener('change', resetPointer);
    return () => {
      update.current = undefined;
      observer.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', pointerMove);
      window.removeEventListener('blur', resetPointer);
      document.documentElement.removeEventListener('pointerleave', resetPointer);
      motion.removeEventListener('change', resetPointer);
      map?.off('move', invalidate).off('resize', invalidate);
      map?.remove();
      cancelAnimationFrame(frame);
    };
  }, []);

  useLayoutEffect(() => {
    update.current?.(cover, theme);
  }, [cover, theme]);

  return <div aria-hidden="true" className="pointer-events-none absolute inset-0"
    style={{ background: palettes[theme].land }}>
    <div ref={container} className="absolute inset-0" />
    <canvas ref={overlay} className="pointer-events-none absolute inset-0 h-full w-full" />
  </div>;
}

type SeedNode = { id: string; label: string; coordinates: Coordinate; major: boolean };

function normalizeCoverNodes(resource: CoverResource): CoverResource {
  // The initial database seed stores labels and positions together with its GeoJSON-style coordinates.
  const nodes: Array<CoverResource['data']['nodes'][number] | SeedNode> = resource.data.nodes;
  return {
    ...resource,
    data: {
      ...resource.data,
      nodes: nodes.map(node => 'coordinates' in node
        ? { id: node.id, name: node.label, lng: node.coordinates[0], lat: node.coordinates[1], major: node.major }
        : node),
    },
  };
}

export default function CoverShowcase({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [theme, , toggleTheme] = useUiTheme();
  const [cover, setCover] = useState(FALLBACK_COVER);
  const invite = new URLSearchParams(location.hash.slice(1)).get('invite');
  const canSignup = !!invite || document.body.hasAttribute('data-open-registration');
  const [signup, setSignup] = useState(!!invite);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dark = theme === 'dark';
  const inputClass = 'mt-2 h-[42px] w-full min-w-0 rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-surface-2)] px-3 text-sm leading-5 text-[var(--ui-text)] outline-none transition-colors duration-150 placeholder:text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-3)] focus:border-[var(--ui-primary)] focus:bg-[var(--ui-surface)] focus:ring-2 focus:ring-[var(--ui-accent-soft)] motion-reduce:transition-none';

  useEffect(() => {
    let active = true;
    fetchCover().then(resource => {
      if (active) setCover(normalizeCoverNodes(resource));
    }).catch(() => {
      // Keep the bundled itinerary available when the cover endpoint is offline.
    });
    return () => { active = false; };
  }, []);

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      const { token } = await api<{ token: string }>(signup ? '/register' : '/login', {
        username: String(data.get('username')).trim(), password: data.get('password'), invite: signup ? invite : undefined,
      });
      if (invite) history.replaceState(null, '', location.pathname + location.search);
      setToken(token);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录请求失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return <main lang="zh-CN" className="relative h-[100dvh] w-full overflow-hidden bg-[var(--ui-bg)] font-ui text-[var(--ui-text)]">
    <CoverMap cover={cover} theme={theme} />
    <div className="relative flex h-full w-full flex-col overflow-x-hidden overflow-y-auto border-[var(--ui-border)] bg-[var(--ui-glass)] backdrop-blur-sm md:w-[36vw] md:min-w-[320px] md:max-w-[440px] md:border-r md:bg-[var(--ui-surface)] md:backdrop-blur-none">
      <header className="flex shrink-0 items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--ui-text)] text-[var(--ui-bg)]">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
              <path d="M3.25 11.25 6.25 8.5l2.5 1.5 4-4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="3.25" cy="11.25" r="1.4" fill="currentColor" />
              <circle cx="12.75" cy="5.5" r="1.4" fill="currentColor" />
            </svg>
          </span>
          <span className="truncate text-[15px] font-semibold leading-5 tracking-[-0.01em]">RouteMap Studio</span>
        </div>
        <button type="button"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ui-text-muted)] transition-colors duration-150 hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-primary)] motion-reduce:transition-none"
          onClick={toggleTheme} aria-label={dark ? '切换日间主题' : '切换夜间主题'}>
          {dark ? <Sun size={16} strokeWidth={1.7} aria-hidden="true" /> : <Moon size={16} strokeWidth={1.7} aria-hidden="true" />}
        </button>
      </header>

      <section className="flex w-full flex-1 flex-col justify-center px-5 py-8 sm:px-8">
        <div className="w-full max-w-[400px]">
          <div className="mb-6">
            <h1 className="text-lg font-semibold leading-6 tracking-[-0.01em]">{signup ? '开始使用' : '欢迎回来'}</h1>
            <p className="mt-1 text-[13px] leading-[18px] text-[var(--ui-text-muted)]">
              {signup ? '保存并同步你的地图项目。' : '继续你的地图项目。'}
            </p>
          </div>

          {canSignup && <div className="mb-5 grid grid-cols-2 gap-1 rounded-md bg-[var(--ui-surface-2)] p-1" aria-label="账号操作">
            {[false, true].map(mode => <button key={String(mode)} type="button" aria-pressed={signup === mode}
              disabled={busy} onClick={() => { setSignup(mode); setError(''); }}
              className={`inline-flex h-9 items-center justify-center rounded-md px-3 text-sm font-medium leading-5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-primary)] disabled:opacity-50 motion-reduce:transition-none ${signup === mode
                ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'}`}>
              {mode ? '创建账号' : '登录工作台'}
            </button>)}
          </div>}

          <form onSubmit={authenticate} className="grid gap-4">
            <label className="block text-sm font-medium leading-5">用户名
              <input className={inputClass} name="username" autoComplete="username" required
                minLength={2} maxLength={32} placeholder="输入用户名" />
            </label>
            <label className="block text-sm font-medium leading-5">密码
              <input key={String(signup)} className={inputClass} name="password" type="password" required
                autoComplete={signup ? 'new-password' : 'current-password'}
                minLength={8} maxLength={128} placeholder="至少 8 位" />
            </label>
            {error && <p role="alert" className="border-l-2 border-[var(--ui-danger)] bg-[var(--ui-danger-soft)] px-3 py-2 text-[13px] font-medium leading-[18px] text-[var(--ui-text)]">{error}</p>}
            <button disabled={busy}
              className="mt-1 inline-flex h-[42px] w-full items-center justify-center gap-2 rounded-md bg-[var(--ui-primary)] px-4 text-sm font-medium leading-5 text-[var(--ui-primary-fg)] transition-colors duration-150 hover:bg-[var(--ui-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ui-surface)] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none">
              {busy ? '正在提交…' : signup ? '创建账号并进入' : '进入工作台'}
              <ArrowRight size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </form>
          {!canSignup && <p className="mt-4 text-[13px] leading-[18px] tabular-nums text-[var(--ui-text-muted)]">新用户请使用管理员发来的邀请链接注册。</p>}
        </div>
      </section>

      <footer className="shrink-0 border-t border-[var(--ui-border)] px-5 py-4 sm:px-8">
        <div className="flex flex-col gap-2 text-[13px] leading-[18px]">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="min-w-0 font-medium text-[var(--ui-text)]">{cover.title}</p>
            <div aria-label="路线图例" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--ui-text-muted)]">
              {legend.map(({ mode, label }) => <span key={mode} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span aria-hidden="true" className={`w-4 border-t-2 ${mode === 'walk' ? 'border-dashed' : 'border-solid'}`}
                  style={{ borderColor: lineStyles[theme][mode].color }} />{label}
              </span>)}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[var(--ui-text-muted)]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <a className="rounded-sm transition-colors duration-150 hover:text-[var(--ui-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-primary)] motion-reduce:transition-none"
                href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>
              <a className="rounded-sm transition-colors duration-150 hover:text-[var(--ui-text)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-primary)] motion-reduce:transition-none"
                href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
            </div>
            <span className="whitespace-nowrap tabular-nums">{cover.coords_label}</span>
          </div>
        </div>
        {location.hostname === 'map.hzsun.top' && <a href="https://beian.miit.gov.cn/" target="_blank"
          rel="noreferrer" className="mt-2 block text-center text-xs text-[var(--ui-text-muted)] hover:underline">
          陕ICP备2026039227号-1
        </a>}
      </footer>
    </div>
  </main>;
}
