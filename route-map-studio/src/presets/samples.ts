import type { LabelDirection, MapHudConfig, ProjectData, StyleConfig } from '../types';

export const DEFAULT_HUD: MapHudConfig = {
  showPosterHud: true,
  corner: 'bottom-left',
  language: 'zh',
  hudFont: 'auto',
  titleFontSize: 22,
  subtitle: '',
  dateRange: '',
  showStats: true,
  showLegend: true,
  showRouteDistances: false,
  showDirectionArrows: false,
  showScaleBar: false,
  showCoordinates: false,
  differentiateModes: true,
  colorByDay: false,
};

export const DEFAULT_STYLE: StyleConfig = {
  themeId: 'hokuriku-gold',
  routeColor: '#F5EBC8',
  routeGlowColor: '#F0A63E',
  routeWidth: 1.85,
  routeGlowStrength: 0.68,
  smoothness: 0.68,
  nodeCoreColor: '#FFFDF5',
  nodeGlowColor: '#F3A845',
  majorDotRadius: 4.6,
  minorDotRadius: 3.6,
  labelColor: '#F0EFEA',
  majorFontSize: 19,
  minorFontSize: 13,
  fontFamily: 'LXGW WenKai',
  basemapLandColor: '#191919',
  basemapWaterColor: '#070707',
  basemapRoadOpacity: 0.9,
  basemapRailOpacity: 0.65,
  basemapBoundaryOpacity: 0.55,
  basemapCoastlineOpacity: 0.45,
  showReferenceLabels: false,
  aspectRatio: '1:1',
  basemapProvider: 'openfreemap',
  mapboxToken: '',
  hud: { ...DEFAULT_HUD },
};

export function directionToOffset(
  dir: LabelDirection,
  isMajor: boolean,
  hasBadgeIcon = false
): { offset: [number, number]; anchor: 'start' | 'middle' | 'end' } {
  const pad = hasBadgeIcon ? 4 : 0;
  const dx = (isMajor ? 13 : 11) + pad;
  const dy = (isMajor ? 18 : 14) + pad;
  switch (dir) {
    case 'right':
      return { offset: [dx, 1], anchor: 'start' };
    case 'left':
      return { offset: [-dx, 1], anchor: 'end' };
    case 'top':
      return { offset: [0, -dy], anchor: 'middle' };
    case 'bottom':
      return { offset: [0, dy + 4], anchor: 'middle' };
    case 'top-right':
      return { offset: [Math.round(dx * 0.85), Math.round(-dy * 0.75)], anchor: 'start' };
    case 'top-left':
      return { offset: [Math.round(-dx * 0.85), Math.round(-dy * 0.75)], anchor: 'end' };
    case 'bottom-right':
      return { offset: [Math.round(dx * 0.85), Math.round(dy * 0.95)], anchor: 'start' };
    case 'bottom-left':
      return { offset: [Math.round(-dx * 0.85), Math.round(dy * 0.95)], anchor: 'end' };
  }
}

/**
 * Clean blank project opened on startup or when clicking "新建"
 */
export function createBlankProject(): ProjectData {
  return {
    version: 2,
    title: '未命名旅行路线',
    viewport: {
      center: [114.5, 29.0],
      zoom: 4.1,
    },
    style: {
      ...DEFAULT_STYLE,
      hud: { ...DEFAULT_HUD },
    },
    nodes: [],
    routes: [],
  };
}

/**
 * Curated 3-Day Hong Kong Multi-Modal Sample (Airport Express, MTR Island/Tsuen Wan Line,
 * Star Ferry, Citywalk, Double-decker Bus 260) demonstrating city-friendly transit routing.
 */
export function createHongKongSample(): ProjectData {
  return {
    version: 2,
    title: '香港 · 维港三日漫游',
    viewport: {
      center: [114.075, 22.275],
      zoom: 10.35,
    },
    style: {
      ...DEFAULT_STYLE,
      fontFamily: 'LXGW WenKai',
      smoothness: 0.58,
      hud: {
        ...DEFAULT_HUD,
        showPosterHud: true,
        corner: 'top-left',
        language: 'zh',
        subtitle: 'HONG KONG · MTR, FERRY & WALK',
        dateRange: 'Day 1 — Day 3',
        showStats: true,
        showLegend: true,
        showRouteDistances: false,
        showDirectionArrows: true,
        showScaleBar: true,
        showCoordinates: false,
        differentiateModes: true,
        colorByDay: false,
      },
    },
    nodes: [
      {
        id: 'hk-airport',
        name: '香港国际机场',
        lng: 113.9365,
        lat: 22.316,
        tier: 'minor',
        icon: 'airport',
        day: 1,
        labelOffset: [0, -16],
        labelAnchor: 'middle',
      },
      {
        id: 'hk-central',
        name: '中环',
        lng: 114.1581,
        lat: 22.2849,
        tier: 'major',
        day: 1,
        labelOffset: [13, 2],
        labelAnchor: 'start',
      },
      {
        id: 'hk-kennedy',
        name: '坚尼地城',
        lng: 114.1288,
        lat: 22.2812,
        tier: 'minor',
        day: 1,
        labelOffset: [-11, 2],
        labelAnchor: 'end',
      },
      {
        id: 'hk-peak',
        name: '太平山顶',
        lng: 114.1499,
        lat: 22.2759,
        tier: 'minor',
        day: 1,
        labelOffset: [-11, 10],
        labelAnchor: 'end',
      },
      {
        id: 'hk-tst',
        name: '尖沙咀',
        lng: 114.1722,
        lat: 22.2972,
        tier: 'major',
        day: 2,
        labelOffset: [13, 2],
        labelAnchor: 'start',
      },
      {
        id: 'hk-wk',
        name: '西九龙',
        lng: 114.156,
        lat: 22.3016,
        tier: 'minor',
        icon: 'station',
        day: 2,
        labelOffset: [-11, -6],
        labelAnchor: 'end',
      },
      {
        id: 'hk-mk',
        name: '旺角',
        lng: 114.1694,
        lat: 22.3193,
        tier: 'major',
        day: 2,
        labelOffset: [13, 0],
        labelAnchor: 'start',
      },
      {
        id: 'hk-stanley',
        name: '赤柱',
        lng: 114.2121,
        lat: 22.2194,
        tier: 'minor',
        day: 3,
        labelOffset: [11, 4],
        labelAnchor: 'start',
      },
    ],
    routes: [
      {
        id: 'r-hk-ael',
        fromId: 'hk-airport',
        toId: 'hk-central',
        mode: 'rail',
        day: 1,
        viaPoints: [],
        rawCoords: [],
      },
      {
        id: 'r-hk-isl',
        fromId: 'hk-central',
        toId: 'hk-kennedy',
        mode: 'transit',
        day: 1,
        viaPoints: [],
        rawCoords: [],
      },
      {
        id: 'r-hk-peak',
        fromId: 'hk-central',
        toId: 'hk-peak',
        mode: 'walking',
        day: 1,
        viaPoints: [],
        rawCoords: [],
      },
      {
        id: 'r-hk-ferry',
        fromId: 'hk-central',
        toId: 'hk-tst',
        mode: 'free-curve',
        day: 2,
        curveArch: 0.22,
        viaPoints: [],
        rawCoords: [],
      },
      {
        id: 'r-hk-wk',
        fromId: 'hk-tst',
        toId: 'hk-wk',
        mode: 'walking',
        day: 2,
        viaPoints: [],
        rawCoords: [],
      },
      {
        id: 'r-hk-twl',
        fromId: 'hk-tst',
        toId: 'hk-mk',
        mode: 'transit',
        day: 2,
        viaPoints: [],
        rawCoords: [],
      },
      {
        id: 'r-hk-bus',
        fromId: 'hk-central',
        toId: 'hk-stanley',
        mode: 'transit',
        day: 3,
        viaPoints: [],
        rawCoords: [],
      },
    ],
  };
}
