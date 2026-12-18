export type LngLat = [number, number]; // [lng, lat]
export type Point2D = [number, number]; // [x, y] in pixels

export type NodeTier = 'major' | 'minor';

export type NodeIcon = 'dot' | 'airport' | 'station' | 'port' | 'start' | 'end';

export type LabelDirection =
  | 'right'
  | 'left'
  | 'top'
  | 'bottom'
  | 'top-right'
  | 'top-left'
  | 'bottom-right'
  | 'bottom-left';

export interface MapNode {
  id: string;
  name: string;
  lng: number;
  lat: number;
  tier: NodeTier;
  /** Optional subtle semantic marker style (default 'dot') */
  icon?: NodeIcon;
  /** Hide label on map while keeping the marker */
  hideLabel?: boolean;
  /** Optional trip day number (1..20) */
  day?: number;
  /** Pixel offset from node dot center to label anchor point */
  labelOffset: [number, number];
  /** SVG text-anchor */
  labelAnchor: 'start' | 'middle' | 'end';
}

export type RouteMode = 'road' | 'transit' | 'rail' | 'walking' | 'free-curve' | 'flight';
export type TransitPreference = 'all' | 'rail' | 'bus' | 'ferry';

export interface TransitOption {
  id: string;
  /** Concise route badge summary e.g. "260", "TWL", "6X · HKI-40" */
  summary: string;
  /** Transit leg modes involved e.g. ["SUBWAY"], ["BUS"], ["FERRY"] */
  modes: string[];
  /** Total trip duration in minutes */
  durationMin: number;
  /** Number of transfers */
  transfers: number;
  /** Polyline distance in km */
  distanceKm: number;
  /** Full decoded polyline coordinates */
  coords: LngLat[];
}

export interface RouteEdge {
  id: string;
  fromId: string;
  toId: string;
  mode: RouteMode;
  /** Optional trip day number (1..20) */
  day?: number;
  /** User-added intermediate bend points / routing waypoints */
  viaPoints: LngLat[];
  /** Cached geometry from Transitous / BRouter / OSRM / Mapbox */
  rawCoords: LngLat[];
  /** Compact encoded polyline used in saved JSON (precision 6) */
  encodedCoords?: string;
  /** Real routed length in kilometers */
  distanceKm?: number;
  /** Transit line summary e.g. "AEL", "TWL", "Bus 6X" */
  transitSummary?: string;
  /** Preferred transit sub-mode when mode === 'transit' */
  transitPreference?: TransitPreference;
  /** Optional per-route smoothness override (0..1). Undefined uses global style.smoothness */
  smoothness?: number;
  /** Arch amount for 2-point free-curve / flight mode (-0.6..0.6) */
  curveArch?: number;
  /** Runtime UI state (not persisted) */
  loading?: boolean;
  error?: string;
  transitOptions?: TransitOption[];
  selectedTransitOptionId?: string;
}

export type AspectRatio = '1:1' | '4:5' | '3:4' | '16:9' | 'free';
export type BasemapProvider = 'openfreemap' | 'mapbox';
export type ToolMode = 'select' | 'add-node' | 'connect';
export type HudCorner = 'top-left' | 'bottom-left' | 'top-right' | 'bottom-right';
export type HudLanguage = 'zh' | 'en';
export type HudFontPreference = 'auto' | 'map' | 'LXGW WenKai' | 'Irohamaru' | 'Fraunces Soft';

export interface MapHudConfig {
  /** Show poster title & stats card inside the export frame */
  showPosterHud: boolean;
  corner: HudCorner;
  language: HudLanguage;
  /** Independent font override for Poster HUD ('auto' avoids Japanese glyph fallback on Chinese text) */
  hudFont?: HudFontPreference;
  /** Poster title size in px (default 22) */
  titleFontSize?: number;
  subtitle: string;
  /** Optional date range text e.g. "2026.05.01 — 05.03" */
  dateRange: string;
  /** Manual override for total days (undefined = auto from max day across routes/nodes) */
  daysOverride?: number;
  showStats: boolean;
  showLegend: boolean;
  /** Show subtle distance badges along each route on the map */
  showRouteDistances: boolean;
  /** Show subtle direction chevrons along each route */
  showDirectionArrows?: boolean;
  /** Show minimalist metric scale bar inside the crop frame */
  showScaleBar?: boolean;
  /** Show subtle viewport center coordinates inside the HUD */
  showCoordinates?: boolean;
  /** Differentiate transit modes with distinct stroke patterns */
  differentiateModes: boolean;
  /** Tint routes subtly by Day number */
  colorByDay: boolean;
}

export interface StyleConfig {
  themeId: string;
  routeColor: string;
  routeGlowColor: string;
  routeWidth: number;
  routeGlowStrength: number; // 0..1.5
  smoothness: number; // 0..1
  nodeCoreColor: string;
  nodeGlowColor: string;
  majorDotRadius: number;
  minorDotRadius: number;
  labelColor: string;
  majorFontSize: number;
  minorFontSize: number;
  fontFamily: string;
  basemapLandColor: string;
  basemapWaterColor: string;
  basemapRoadOpacity: number; // 0..1.5
  basemapRailOpacity: number; // 0..1.5
  basemapBoundaryOpacity: number; // 0..1
  basemapCoastlineOpacity?: number; // 0..1
  showReferenceLabels: boolean;
  aspectRatio: AspectRatio;
  basemapProvider: BasemapProvider;
  mapboxToken: string;
  hud: MapHudConfig;
}

export interface CustomThemePreset {
  id: string;
  name: string;
  createdAt: number;
  patch: Partial<StyleConfig>;
}

export interface ProjectData {
  version: 2;
  title: string;
  viewport: {
    center: LngLat;
    zoom: number;
  };
  nodes: MapNode[];
  routes: RouteEdge[];
  style: StyleConfig;
}

export interface SearchResult {
  id: string;
  name: string;
  displayName: string;
  category?: string;
  lng: number;
  lat: number;
  source: 'photon' | 'nominatim' | 'mapbox' | 'coords';
}
