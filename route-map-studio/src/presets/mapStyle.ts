import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { NodeIcon, RouteMode, StyleConfig } from '../types';

export interface FontPreset {
  id: string;
  family: string;
  label: string;
  langTag: string;
  preview: string;
  description: string;
}

export const FONT_PRESETS: FontPreset[] = [
  {
    id: 'irohamaru',
    family: 'Irohamaru',
    label: 'いろはマル',
    langTag: '日文',
    preview: '金沢 · 高山',
    description: '温柔圆角明朝（日文原图风）',
  },
  {
    id: 'lxgw-wenkai',
    family: 'LXGW WenKai',
    label: '霞鹜文楷',
    langTag: '中文',
    preview: '香港 · 尖沙咀',
    description: '温润书卷柔楷（简繁全覆盖）',
  },
  {
    id: 'fraunces-soft',
    family: 'Fraunces Soft',
    label: 'Fraunces Soft',
    langTag: '英文',
    preview: 'Victoria · Alps',
    description: '柔角复古衬线（Soft Serif）',
  },
];

/**
 * Map label font stack.
 * Note: For Fraunces Soft and custom fonts, ALWAYS fall back to LXGW WenKai (full CJK)
 * rather than Japanese Irohamaru to prevent missing Simplified Chinese glyphs.
 */
export function buildFontStack(primaryFamily: string): string {
  const clean = primaryFamily.replace(/"/g, '').trim() || 'LXGW WenKai';
  if (clean === 'LXGW WenKai') {
    return `"LXGW WenKai", "Fraunces Soft", "Hiragino Mincho ProN", serif`;
  }
  if (clean === 'Fraunces Soft') {
    return `"Fraunces Soft", "LXGW WenKai", Georgia, serif`;
  }
  if (clean === 'Irohamaru') {
    return `"Irohamaru", "LXGW WenKai", "Fraunces Soft", "Hiragino Mincho ProN", serif`;
  }
  return `"${clean}", "LXGW WenKai", "Fraunces Soft", serif`;
}

/**
 * Poster HUD font stack (Title vs Stats/Legend).
 * In 'auto' mode:
 * - Stats & Legend follow HUD language (zh -> LXGW WenKai so Chinese labels never mix with Japanese glyphs; en -> Fraunces Soft).
 * - Title uses the map font stack (where Fraunces Soft cleanly falls back to LXGW WenKai for Chinese).
 */
export function buildHudFontStack(
  style: StyleConfig,
  role: 'title' | 'meta' = 'title'
): string {
  const pref = style.hud.hudFont ?? 'auto';
  if (pref === 'LXGW WenKai' || pref === 'Irohamaru' || pref === 'Fraunces Soft') {
    return buildFontStack(pref);
  }
  if (pref === 'map') {
    return buildFontStack(style.fontFamily);
  }
  // 'auto'
  if (role === 'meta') {
    return style.hud.language === 'zh'
      ? buildFontStack('LXGW WenKai')
      : buildFontStack('Fraunces Soft');
  }
  return buildFontStack(style.fontFamily);
}

/**
 * Subtitle font stack: Fraunces Soft for Latin/numbers + LXGW WenKai for Chinese (no harsh sans-serif fallback).
 */
export function buildSubtitleFontStack(): string {
  return `"Fraunces Soft", "LXGW WenKai", Georgia, serif`;
}

export const MAX_TRIP_DAYS = 20;
export const DAY_OPTIONS = Array.from({ length: MAX_TRIP_DAYS }, (_, i) => i + 1);

/**
 * Restrained 20-day editorial palette when "按天数微调路线色阶" is enabled
 */
export const DAY_PALETTE: Array<{ stroke: string; glow: string }> = [
  { stroke: '#F5EBC8', glow: '#F0A63E' }, // Day 1: Champagne Gold
  { stroke: '#FAD3B2', glow: '#E97D45' }, // Day 2: Warm Apricot
  { stroke: '#CBE4FA', glow: '#5AA9F0' }, // Day 3: Mist Harbour Blue
  { stroke: '#F5CEE0', glow: '#E66E9E' }, // Day 4: Soft Dusk Rose
  { stroke: '#C9EBDA', glow: '#49B889' }, // Day 5: Pine Mist Mint
  { stroke: '#DDD3FA', glow: '#997DF2' }, // Day 6: Twilight Lavender
  { stroke: '#F2E0A8', glow: '#D9A726' }, // Day 7: Warm Ochre
  { stroke: '#C4ECEE', glow: '#38B2AC' }, // Day 8: Glacier Teal
  { stroke: '#F7C9C4', glow: '#E06B63' }, // Day 9: Coral Clay
  { stroke: '#DCEBBF', glow: '#84B84A' }, // Day 10: Olive Moss
  { stroke: '#CFD6FA', glow: '#6B82F0' }, // Day 11: Periwinkle Dusk
  { stroke: '#F2D2EB', glow: '#CE72BA' }, // Day 12: Plum Mist
  { stroke: '#F6DFC4', glow: '#D98A4E' }, // Day 13: Sandstone Amber
  { stroke: '#C6E5F5', glow: '#3E9CD6' }, // Day 14: Fjord Azure
  { stroke: '#D3EDCE', glow: '#5CA85E' }, // Day 15: Cedar Sage
  { stroke: '#F6D1D8', glow: '#D96682' }, // Day 16: Camellia Blush
  { stroke: '#E5DCFA', glow: '#8A6BE0' }, // Day 17: Wisteria Glow
  { stroke: '#D4ECE8', glow: '#47A89E' }, // Day 18: Seafoam Jade
  { stroke: '#F3E5B5', glow: '#C99B30' }, // Day 19: Honey Brass
  { stroke: '#D7DDF2', glow: '#7A8CE0' }, // Day 20: Nordic Slate
];

export function getRouteVisualColors(
  style: StyleConfig,
  day?: number
): { stroke: string; glow: string } {
  if (style.hud.colorByDay && day && day >= 1) {
    return DAY_PALETTE[(day - 1) % DAY_PALETTE.length];
  }
  return { stroke: style.routeColor, glow: style.routeGlowColor };
}

/**
 * Distinct, restrained editorial dash patterns for all 6 transport modes:
 * - road: continuous solid line
 * - transit: sleek dash-dot
 * - rail: crisp railway dashes
 * - walking: fine dotted line
 * - free-curve (ferry/arc): airy medium-short dash
 * - flight: long sweeping sky dash
 */
export function getRouteDashArray(
  mode: RouteMode,
  differentiateModes: boolean
): number[] | undefined {
  if (!differentiateModes) return undefined;
  switch (mode) {
    case 'road':
      return undefined;
    case 'transit':
      return [12, 3.5, 2, 3.5];
    case 'rail':
      return [7.5, 3.5];
    case 'walking':
      return [1.6, 4.2];
    case 'free-curve':
      return [4.5, 4.8];
    case 'flight':
      return [14, 6];
    default:
      return undefined;
  }
}

export const ROUTE_MODE_ORDER: RouteMode[] = [
  'transit',
  'rail',
  'walking',
  'road',
  'free-curve',
  'flight',
];

export const ROUTE_MODE_META: Record<
  RouteMode,
  { label: string; shortLabel: string; enLabel: string; description: string }
> = {
  transit: {
    label: '公共交通',
    shortLabel: '公交/地铁',
    enLabel: 'Transit',
    description: '地铁 / 巴士 / 电车（点划线区分，香港/东京等城市首选）',
  },
  rail: {
    label: '铁路轨道',
    shortLabel: '铁路',
    enLabel: 'Rail',
    description: '严格沿真实铁轨 / 高铁 / 新干线 / 地铁轨道生成',
  },
  walking: {
    label: '城市步行',
    shortLabel: '步行',
    enLabel: 'Walk',
    description: '人行道 / 步道 / 海滨长廊（细圆点虚线）',
  },
  road: {
    label: '自驾公路',
    shortLabel: '公路',
    enLabel: 'Drive',
    description: '沿高速与干道平滑贴合（连续实线）',
  },
  'free-curve': {
    label: '渡轮/弧线',
    shortLabel: '渡轮',
    enLabel: 'Ferry',
    description: '跨海渡轮、游船或自由手绘贝塞尔弧线',
  },
  flight: {
    label: '航班航线',
    shortLabel: '航班',
    enLabel: 'Flight',
    description: '跨城/跨国大圆航线弧线（长虚线高拱弧）',
  },
};

export const NODE_ICON_META: Record<
  NodeIcon,
  { label: string; shortLabel: string; description: string }
> = {
  dot: { label: '光点', shortLabel: '光点', description: '经典柔和光点（默认）' },
  airport: { label: '机场', shortLabel: '机场', description: '极简飞机标识' },
  station: { label: '车站', shortLabel: '车站', description: '高铁/关键枢纽站双框标识' },
  port: { label: '码头', shortLabel: '码头', description: '渡轮码头菱形标识' },
  start: { label: '起点', shortLabel: '起点', description: '行程起点（空心光环）' },
  end: { label: '终点', shortLabel: '终点', description: '行程终点（星芒靶环）' },
};

export const NODE_ICON_ORDER: NodeIcon[] = ['dot', 'airport', 'station', 'port', 'start', 'end'];

export interface ThemePreset {
  id: string;
  name: string;
  subtitle: string;
  patch: Partial<StyleConfig>;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'hokuriku-gold',
    name: '北陆暖金',
    subtitle: '暗黑底图 · 香槟金曲线',
    patch: {
      themeId: 'hokuriku-gold',
      routeColor: '#F5EBC8',
      routeGlowColor: '#F0A63E',
      routeWidth: 1.85,
      routeGlowStrength: 0.68,
      nodeCoreColor: '#FFFDF5',
      nodeGlowColor: '#F3A845',
      labelColor: '#F0EFEA',
      basemapLandColor: '#191919',
      basemapWaterColor: '#070707',
      basemapRoadOpacity: 0.9,
      basemapRailOpacity: 0.65,
      basemapBoundaryOpacity: 0.55,
      basemapCoastlineOpacity: 0.45,
    },
  },
  {
    id: 'kyoto-amber',
    name: '古都琥珀',
    subtitle: '暖炭黑底图 · 焦糖橙光',
    patch: {
      themeId: 'kyoto-amber',
      routeColor: '#FFE0B5',
      routeGlowColor: '#E8742E',
      routeWidth: 2.0,
      routeGlowStrength: 0.85,
      nodeCoreColor: '#FFF8EE',
      nodeGlowColor: '#F08334',
      labelColor: '#F5EFE6',
      basemapLandColor: '#1C1A18',
      basemapWaterColor: '#090807',
      basemapRoadOpacity: 0.85,
      basemapRailOpacity: 0.6,
      basemapBoundaryOpacity: 0.5,
      basemapCoastlineOpacity: 0.45,
    },
  },
  {
    id: 'hokkaido-frost',
    name: '冬日冰蓝',
    subtitle: '深靛夜色 · 冰白星光',
    patch: {
      themeId: 'hokkaido-frost',
      routeColor: '#E3F2FF',
      routeGlowColor: '#5EB4FF',
      routeWidth: 1.9,
      routeGlowStrength: 0.8,
      nodeCoreColor: '#FFFFFF',
      nodeGlowColor: '#69BCFF',
      labelColor: '#EEF5FC',
      basemapLandColor: '#141920',
      basemapWaterColor: '#06090D',
      basemapRoadOpacity: 0.85,
      basemapRailOpacity: 0.65,
      basemapBoundaryOpacity: 0.55,
      basemapCoastlineOpacity: 0.5,
    },
  },
  {
    id: 'sakura-dusk',
    name: '樱吹夜樱',
    subtitle: '深绯夜幕 · 淡樱流光',
    patch: {
      themeId: 'sakura-dusk',
      routeColor: '#FCE4EC',
      routeGlowColor: '#F0759D',
      routeWidth: 1.9,
      routeGlowStrength: 0.8,
      nodeCoreColor: '#FFF8FA',
      nodeGlowColor: '#F27FA5',
      labelColor: '#F5EFF1',
      basemapLandColor: '#1B171A',
      basemapWaterColor: '#080608',
      basemapRoadOpacity: 0.82,
      basemapRailOpacity: 0.6,
      basemapBoundaryOpacity: 0.5,
      basemapCoastlineOpacity: 0.45,
    },
  },
  {
    id: 'paper-ink',
    name: '和纸墨迹',
    subtitle: '暖白宣纸 · 深墨轨迹',
    patch: {
      themeId: 'paper-ink',
      routeColor: '#2E2A26',
      routeGlowColor: '#8C7B6B',
      routeWidth: 2.0,
      routeGlowStrength: 0.22,
      nodeCoreColor: '#1F1C19',
      nodeGlowColor: '#B55239',
      labelColor: '#1F1C19',
      basemapLandColor: '#EFECE6',
      basemapWaterColor: '#DDD8CE',
      basemapRoadOpacity: 0.75,
      basemapRailOpacity: 0.6,
      basemapBoundaryOpacity: 0.45,
      basemapCoastlineOpacity: 0.4,
    },
  },
];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [25, 25, 25];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function isLightColor(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 140;
}

/**
 * Custom dark/light monochrome basemap enhanced with subtle coastline contour,
 * urban rail/subway network, and fine city streets.
 */
export function authorizeTileRequest(url: string, cloudTileBase?: string, token?: string) {
  return cloudTileBase && token && url.startsWith(`${cloudTileBase}/`)
    ? { url, headers: { Authorization: `Bearer ${token}` } }
    : { url };
}

export function createBasemapStyle(style: StyleConfig, cloudTileBase?: string): StyleSpecification {
  const light = isLightColor(style.basemapLandColor);
  const roadOp = Math.max(0, Math.min(1.5, style.basemapRoadOpacity));
  const railOp = Math.max(0, Math.min(1.5, style.basemapRailOpacity ?? 0.65));
  const bndOp = Math.max(0, Math.min(1, style.basemapBoundaryOpacity));
  const coastOp = Math.max(0, Math.min(1, style.basemapCoastlineOpacity ?? 0.45));

  const useMapbox =
    style.basemapProvider === 'mapbox' && style.mapboxToken.trim().startsWith('pk.');

  const colCoastline = light ? '#BEB6A8' : '#3A3D44';
  const colMotorway = light ? '#B8B1A5' : '#4E4E4E';
  const colTrunk = light ? '#C4BEB2' : '#434343';
  const colPrimary = light ? '#CCC7BC' : '#3B3B3B';
  const colSecondary = light ? '#D6D1C7' : '#333333';
  const colMinor = light ? '#DFDBD2' : '#292929';
  const colRail = light ? '#B5AEA3' : '#52525A';
  const colBoundaryState = light ? '#AEA79A' : '#4A4A4A';
  const colBoundaryCountry = light ? '#948D80' : '#585858';
  const colRefLabel = light ? 'rgba(40,36,32,0.62)' : 'rgba(220,220,225,0.52)';
  const colRefHalo = light ? 'rgba(239,236,230,0.9)' : 'rgba(12,12,14,0.88)';

  const clampOp = (v: number) => Math.max(0, Math.min(1, v));

  if (useMapbox) {
    const token = encodeURIComponent(style.mapboxToken.trim());
    return {
      version: 8,
      name: 'RouteMap Studio v2.3 Mapbox Dark',
      sources: {
        composite: {
          type: 'vector',
          url: `https://api.mapbox.com/v4/mapbox.mapbox-streets-v8.json?secure&access_token=${token}`,
        },
      },
      glyphs: `https://api.mapbox.com/fonts/v1/mapbox/{fontstack}/{range}.pbf?access_token=${token}`,
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': style.basemapLandColor },
        },
        {
          id: 'water',
          type: 'fill',
          source: 'composite',
          'source-layer': 'water',
          paint: { 'fill-color': style.basemapWaterColor },
        },
        {
          id: 'water-coastline',
          type: 'line',
          source: 'composite',
          'source-layer': 'water',
          paint: {
            'line-color': colCoastline,
            'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.55, 10, 0.95],
            'line-opacity': clampOp(coastOp * 0.8),
          },
        },
        {
          id: 'waterway',
          type: 'line',
          source: 'composite',
          'source-layer': 'waterway',
          paint: {
            'line-color': style.basemapWaterColor,
            'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.4, 12, 1.4],
            'line-opacity': 0.7,
          },
        },
        {
          id: 'road-minor',
          type: 'line',
          source: 'composite',
          'source-layer': 'road',
          minzoom: 9,
          filter: ['in', 'class', 'street', 'street_limited', 'service', 'pedestrian'],
          paint: {
            'line-color': colMinor,
            'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.35, 14, 1.1],
            'line-opacity': clampOp(0.55 * roadOp),
          },
        },
        {
          id: 'road-secondary',
          type: 'line',
          source: 'composite',
          'source-layer': 'road',
          filter: ['in', 'class', 'secondary', 'tertiary', 'secondary_link', 'tertiary_link'],
          paint: {
            'line-color': colSecondary,
            'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.45, 9, 0.85, 13, 1.4],
            'line-opacity': clampOp(0.72 * roadOp),
          },
        },
        {
          id: 'road-primary',
          type: 'line',
          source: 'composite',
          'source-layer': 'road',
          filter: ['in', 'class', 'primary', 'primary_link'],
          paint: {
            'line-color': colPrimary,
            'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 9, 1.05, 13, 1.7],
            'line-opacity': clampOp(0.82 * roadOp),
          },
        },
        {
          id: 'road-trunk',
          type: 'line',
          source: 'composite',
          'source-layer': 'road',
          filter: ['in', 'class', 'trunk', 'trunk_link'],
          paint: {
            'line-color': colTrunk,
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 8, 1.15, 13, 1.9],
            'line-opacity': clampOp(0.88 * roadOp),
          },
        },
        {
          id: 'road-motorway',
          type: 'line',
          source: 'composite',
          'source-layer': 'road',
          filter: ['in', 'class', 'motorway', 'motorway_link'],
          paint: {
            'line-color': colMotorway,
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.75, 8, 1.35, 13, 2.2],
            'line-opacity': clampOp(0.92 * roadOp),
          },
        },
        {
          id: 'road-rail',
          type: 'line',
          source: 'composite',
          'source-layer': 'road',
          filter: ['in', 'class', 'major_rail', 'minor_rail', 'transit'],
          paint: {
            'line-color': colRail,
            'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.5, 12, 1.2],
            'line-dasharray': [2.5, 2],
            'line-opacity': clampOp(0.65 * railOp),
          },
        },
        {
          id: 'admin-state',
          type: 'line',
          source: 'composite',
          'source-layer': 'admin',
          filter: ['==', 'admin_level', 1],
          paint: {
            'line-color': colBoundaryState,
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.7, 10, 1.1],
            'line-dasharray': [3, 3],
            'line-opacity': bndOp,
          },
        },
        {
          id: 'admin-country',
          type: 'line',
          source: 'composite',
          'source-layer': 'admin',
          filter: ['==', 'admin_level', 0],
          paint: {
            'line-color': colBoundaryCountry,
            'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.8, 10, 1.4],
            'line-dasharray': [4, 2.5],
            'line-opacity': clampOp(bndOp * 1.15),
          },
        },
        {
          id: 'ref-place-labels',
          type: 'symbol',
          source: 'composite',
          'source-layer': 'place_label',
          layout: {
            visibility: style.showReferenceLabels ? 'visible' : 'none',
            'text-field': [
              'coalesce',
              ['get', 'name_zh-Hans'],
              ['get', 'name_ja'],
              ['get', 'name'],
            ],
            'text-font': ['DIN Pro Regular', 'Arial Unicode MS Regular'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 12, 12.5],
          },
          paint: {
            'text-color': colRefLabel,
            'text-halo-color': colRefHalo,
            'text-halo-width': 1.2,
          },
        },
        {
          id: 'ref-transit-labels',
          type: 'symbol',
          source: 'composite',
          'source-layer': 'transit_stop_label',
          minzoom: 11,
          layout: {
            visibility: style.showReferenceLabels ? 'visible' : 'none',
            'text-field': [
              'coalesce',
              ['get', 'name_zh-Hans'],
              ['get', 'name_ja'],
              ['get', 'name'],
            ],
            'text-font': ['DIN Pro Regular', 'Arial Unicode MS Regular'],
            'text-size': 10.5,
          },
          paint: {
            'text-color': 'rgba(251, 191, 36, 0.65)',
            'text-halo-color': colRefHalo,
            'text-halo-width': 1.2,
          },
        },
      ] as LayerSpecification[],
    };
  }

  const tileBase = cloudTileBase ? cloudTileBase.replace(/\/+$/, '') : '';

  // Default: Free OpenFreeMap Planet vector tiles
  return {
    version: 8,
    name: 'RouteMap Studio v2.3 OpenFreeMap Dark',
    sources: {
      openmaptiles: {
        type: 'vector',
        url: tileBase ? `${tileBase}/planet` : 'https://tiles.openfreemap.org/planet',
      },
    },
    glyphs: tileBase
      ? `${tileBase}/fonts/{fontstack}/{range}.pbf`
      : 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: {
          'background-color': style.basemapLandColor,
        },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: {
          'fill-color': style.basemapWaterColor,
        },
      },
      {
        id: 'water-coastline',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: {
          'line-color': colCoastline,
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.55, 10, 0.95],
          'line-opacity': clampOp(coastOp * 0.8),
        },
      },
      {
        id: 'waterway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        paint: {
          'line-color': style.basemapWaterColor,
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.4, 12, 1.4],
          'line-opacity': 0.75,
        },
      },
      {
        id: 'road-minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 10,
        filter: ['in', 'class', 'minor', 'service', 'track', 'path'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colMinor,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.35, 14, 1.1],
          'line-opacity': clampOp(0.55 * roadOp),
        },
      },
      {
        id: 'road-tertiary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', 'class', 'tertiary'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colSecondary,
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.45, 10, 0.85, 14, 1.5],
          'line-opacity': clampOp(0.65 * roadOp),
        },
      },
      {
        id: 'road-secondary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', 'class', 'secondary'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colSecondary,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.5, 9, 0.9, 13, 1.6],
          'line-opacity': clampOp(0.76 * roadOp),
        },
      },
      {
        id: 'road-primary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', 'class', 'primary'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colPrimary,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 9, 1.05, 13, 1.8],
          'line-opacity': clampOp(0.84 * roadOp),
        },
      },
      {
        id: 'road-trunk',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', 'class', 'trunk'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colTrunk,
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.65, 8, 1.15, 13, 2.0],
          'line-opacity': clampOp(0.9 * roadOp),
        },
      },
      {
        id: 'road-motorway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', 'class', 'motorway'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': colMotorway,
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.75, 8, 1.35, 13, 2.2],
          'line-opacity': clampOp(0.95 * roadOp),
        },
      },
      {
        id: 'road-rail',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 6,
        filter: ['in', 'class', 'rail', 'transit'],
        paint: {
          'line-color': colRail,
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.45, 11, 1.05, 14, 1.5],
          'line-dasharray': [2.5, 2],
          'line-opacity': clampOp(0.65 * railOp),
        },
      },
      {
        id: 'boundary-state',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: ['all', ['==', 'admin_level', 4], ['!=', 'maritime', 1]],
        paint: {
          'line-color': colBoundaryState,
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.75, 10, 1.1],
          'line-dasharray': [3, 3],
          'line-opacity': bndOp,
        },
      },
      {
        id: 'boundary-country',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: ['all', ['==', 'admin_level', 2], ['!=', 'maritime', 1]],
        paint: {
          'line-color': colBoundaryCountry,
          'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.85, 10, 1.4],
          'line-dasharray': [4, 2.5],
          'line-opacity': clampOp(bndOp * 1.15),
        },
      },
      {
        id: 'ref-place-labels',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: [
          'in',
          'class',
          'city',
          'town',
          'village',
          'suburb',
          'quarter',
          'neighbourhood',
        ],
        layout: {
          visibility: style.showReferenceLabels ? 'visible' : 'none',
          'text-field': [
            'coalesce',
            ['get', 'name:zh'],
            ['get', 'name:ja'],
            ['get', 'name'],
          ],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 12, 12],
        },
        paint: {
          'text-color': colRefLabel,
          'text-halo-color': colRefHalo,
          'text-halo-width': 1.2,
        },
      },
      {
        id: 'ref-poi-transit',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'poi',
        minzoom: 11,
        filter: ['in', 'class', 'railway', 'ferry_terminal', 'bus'],
        layout: {
          visibility: style.showReferenceLabels ? 'visible' : 'none',
          'text-field': [
            'coalesce',
            ['get', 'name:zh'],
            ['get', 'name:ja'],
            ['get', 'name'],
          ],
          'text-font': ['Noto Sans Regular'],
          'text-size': 10.5,
        },
        paint: {
          'text-color': 'rgba(251, 191, 36, 0.7)',
          'text-halo-color': colRefHalo,
          'text-halo-width': 1.2,
        },
      },
    ] as LayerSpecification[],
  };
}
