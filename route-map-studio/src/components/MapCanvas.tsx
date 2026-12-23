import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  MousePointer2,
  MapPinPlus,
  Spline,
  Route,
  Sparkles,
  Crosshair,
  TrainFront,
  BusFront,
  Footprints,
  Plane,
} from 'lucide-react';
import type {
  LngLat,
  MapNode,
  Point2D,
  RouteEdge,
  RouteMode,
  SearchResult,
  StyleConfig,
  ToolMode,
} from '../types';
import {
  authorizeTileRequest,
  buildFontStack,
  buildHudFontStack,
  buildSubtitleFontStack,
  createBasemapStyle,
  DAY_PALETTE,
  getRouteDashArray,
  getRouteVisualColors,
  isLightColor,
  ROUTE_MODE_META,
  ROUTE_MODE_ORDER,
} from '../presets/mapStyle';
import {
  AIRPORT_SVG_PATH,
  END_STAR_SVG_PATH,
  getMarkerOuterRadius,
  PORT_ANCHOR_ARC_PATH,
  PORT_ANCHOR_FLUKES_PATH,
} from '../presets/nodeMarkers';
import {
  buildOrganicRoutePath,
  computeRouteParallelOffsets,
  findInsertIndexForViaPoint,
  type RouteArrowSample,
} from '../engine/smoothing';
import { computeCropRect, type CropRect } from '../engine/exporter';
import { computeHiddenOverlayLabelIds } from '../engine/overlayLabels';
import {
  computeScaleBar,
  computeTripStats,
  formatDistance,
  formatDistanceCompact,
  formatEditorialCoords,
  getEdgeDistanceKm,
} from '../engine/distance';
import { FloatingSearchBar } from './FloatingSearchBar';
import { PlaceContextToolbar } from './PlaceChildrenPopover';
import type { PlaceChildProject, PlaceChildren } from './placeChildren';
import { SpatialHoverPreview, SpatialOverlay } from './SpatialPreview';

interface MapCanvasProps {
  zenMode?: boolean;
  movingPoint?: boolean;
  mobileReadOnly?: boolean;
  mobileMode?: 'edit' | 'design' | 'export';
  mobileBottom?: number;
  mobileAction?: { type: 'fit' | 'search' | 'labels' | 'point' | 'connect'; seq: number };
  onMobileCancel?: () => void;
  title: string;
  nodes: MapNode[];
  routes: RouteEdge[];
  styleConfig: StyleConfig;
  initialViewport: { center: LngLat; zoom: number };
  currentCenter: LngLat;
  currentZoom: number;
  toolMode: ToolMode;
  setToolMode: (m: ToolMode) => void;
  defaultRouteMode: RouteMode;
  setDefaultRouteMode: (m: RouteMode) => void;
  selectedNodeId: string | null;
  selectedRouteId: string | null;
  connectFromId: string | null;
  highlightDay: number | null;
  onSelectNode: (id: string | null) => void;
  onSelectRoute: (id: string | null) => void;
  onMapClickAddNode: (lng: number, lat: number) => void;
  onAddNodeFromSearch: (result: SearchResult, tier: 'major' | 'minor') => void;
  onToggleReferenceLabels: () => void;
  onNodeClickInConnectMode: (nodeId: string) => void;
  onBeforeDrag: () => void;
  onUpdateNodePos: (nodeId: string, lng: number, lat: number, commit: boolean) => void;
  onUpdateNodeLabelOffset: (
    nodeId: string,
    offset: [number, number],
    anchor: 'start' | 'middle' | 'end'
  ) => void;
  onInsertViaPoint: (routeId: string, insertIndex: number, lngLat: LngLat) => void;
  onMoveViaPoint: (routeId: string, viaIndex: number, lngLat: LngLat, commit: boolean) => void;
  onRemoveViaPoint: (routeId: string, viaIndex: number) => void;
  onViewportChange: (center: LngLat, zoom: number) => void;
  onMapReady: (map: maplibregl.Map | null) => void;
  onCropRectChange: (rect: CropRect) => void;
  cloudTileBase?: string;
  cloudToken?: string;
  placeChildren?: PlaceChildren;
}

type DragState =
  | { type: 'label'; nodeId: string; startX: number; startY: number; origOffset: [number, number]; pushed: boolean }
  | { type: 'node'; nodeId: string; moved: boolean; pushed: boolean }
  | { type: 'via'; routeId: string; viaIndex: number; moved: boolean; pushed: boolean }
  | null;

const EMPTY_PLACE_CHILDREN: readonly PlaceChildProject[] = [];

const MODE_BUTTONS: Array<{ id: RouteMode; label: string; icon: React.ReactNode }> = [
  { id: 'transit', label: '公交/地铁', icon: <BusFront className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'rail', label: '铁路', icon: <TrainFront className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'walking', label: '步行', icon: <Footprints className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'road', label: '公路', icon: <Route className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'free-curve', label: '渡轮/弧线', icon: <Sparkles className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'flight', label: '航班', icon: <Plane className="w-3.5 h-3.5 shrink-0" /> },
];

export const MapCanvas: React.FC<MapCanvasProps> = ({
  zenMode = false,
  movingPoint,
  mobileReadOnly,
  mobileMode,
  mobileBottom = 0,
  mobileAction,
  onMobileCancel,
  title,
  nodes,
  routes,
  styleConfig,
  initialViewport,
  currentCenter,
  currentZoom,
  toolMode,
  setToolMode,
  defaultRouteMode,
  setDefaultRouteMode,
  selectedNodeId,
  selectedRouteId,
  connectFromId,
  highlightDay,
  onSelectNode,
  onSelectRoute,
  onMapClickAddNode,
  onAddNodeFromSearch,
  onToggleReferenceLabels,
  onNodeClickInConnectMode,
  onBeforeDrag,
  onUpdateNodePos,
  onUpdateNodeLabelOffset,
  onInsertViaPoint,
  onMoveViaPoint,
  onRemoveViaPoint,
  onViewportChange,
  onMapReady,
  onCropRectChange,
  cloudTileBase,
  cloudToken,
  placeChildren,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapTick, setMapTick] = useState(0);
  const [viewportSize, setViewportSize] = useState({ width: 800, height: 800 });
  const [mobileSearchSequence, setMobileSearchSequence] = useState<number>();
  const [mousePos, setMousePos] = useState<Point2D | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredRouteId, setHoveredRouteId] = useState<string | null>(null);
  const [previewSearchResult, setPreviewSearchResult] = useState<SearchResult | null>(null);
  const [placePickerNodeId, setPlacePickerNodeId] = useState<string | null>(null);
  const [spatialPreviewNodeId, setSpatialPreviewNodeId] = useState<string | null>(null);
  const dragRef = useRef<DragState>(null);
  const spatialHoverTimerRef = useRef<number | null>(null);
  const initialMobileFitRef = useRef(false);
  const initialPosterFitRef = useRef(false);
  const measuredRef = useRef(false);
  const lastMobileActionRef = useRef<number>();
  const routeTapRef = useRef<{ id: string; coord: LngLat }>();
  const longPressRef = useRef<{ timer: number; pointer: number; x: number; y: number }>();
  const mobileEditing = mobileMode === 'edit';
  const mobileInteractive = mobileEditing && !zenMode;
  const mobileToolActive = mobileInteractive && toolMode !== 'select';

  const cloudTokenRef = useRef(cloudToken);
  cloudTokenRef.current = cloudToken;
  const cloudTileBaseRef = useRef(cloudTileBase);
  cloudTileBaseRef.current = cloudTileBase;
  const styleConfigRef = useRef(styleConfig);
  styleConfigRef.current = styleConfig;

  const styleStructureKey = `${styleConfig.basemapProvider}|${styleConfig.mapboxToken}|${cloudTileBase ?? ''}`;
  const basemapPaintKey = [
    styleConfig.basemapProvider,
    styleConfig.mapboxToken,
    styleConfig.showReferenceLabels ? '1' : '0',
    styleConfig.basemapLandColor,
    styleConfig.basemapWaterColor,
    styleConfig.basemapRoadOpacity,
    styleConfig.basemapRailOpacity,
    styleConfig.basemapBoundaryOpacity,
    styleConfig.basemapCoastlineOpacity,
  ].join('|');

  const connectActiveRef = useRef(false);
  connectActiveRef.current = !mobileMode && toolMode === 'connect' && Boolean(connectFromId);

  const prevStructureKeyRef = useRef<string>(styleStructureKey);

  const clearSpatialPreview = useCallback(() => {
    if (spatialHoverTimerRef.current !== null) {
      window.clearTimeout(spatialHoverTimerRef.current);
      spatialHoverTimerRef.current = null;
    }
    setSpatialPreviewNodeId(null);
  }, []);

  const handleNodeHoverEnter = (nodeId: string) => {
    if (mobileMode) return;
    setHoveredNodeId(nodeId);
  };

  const handleNodeHoverLeave = (nodeId: string, event: React.MouseEvent) => {
    const related = event.relatedTarget as Element | null;
    if (
      related &&
      typeof related.closest === 'function' &&
      related.closest('[data-hover-node]')?.getAttribute('data-hover-node') === nodeId
    ) {
      return;
    }
    setHoveredNodeId(current => (current === nodeId ? null : current));
  };

  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: createBasemapStyle(styleConfigRef.current, cloudTileBaseRef.current),
      center: initialViewport.center,
      zoom: initialViewport.zoom,
      ...(mobileMode ? { touchPitch: false } : {}),
      pitchWithRotate: false,
      dragRotate: false,
      attributionControl: false,
      preserveDrawingBuffer: true,
      antialias: true,
      maxTileCacheSize: 256,
      transformRequest: (url: string) => authorizeTileRequest(url, cloudTileBaseRef.current, cloudTokenRef.current),
    } as any);

    mapRef.current = map;
    onMapReady(map);

    const handleMove = () => setMapTick((t) => t + 1);
    const handleMoveEnd = () => {
      const c = map.getCenter();
      onViewportChange([c.lng, c.lat], map.getZoom());
    };

    map.on('move', handleMove);
    map.on('zoom', handleMove);
    map.on('resize', handleMove);
    map.on('load', handleMove);
    map.on('moveend', handleMoveEnd);
    map.on('movestart', clearSpatialPreview);
    map.on('zoomstart', clearSpatialPreview);
    map.on('dragstart', clearSpatialPreview);

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      measuredRef.current = width > 0 && height > 0;
      setViewportSize({ width, height });
      map.resize();
      setMapTick((t) => t + 1);
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      onMapReady(null);
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Only update basemap layers when actual basemap paint/structure settings change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const latestStyle = styleConfigRef.current;
    const latestCloudBase = cloudTileBaseRef.current;

    if (prevStructureKeyRef.current !== styleStructureKey) {
      prevStructureKeyRef.current = styleStructureKey;
      map.setStyle(createBasemapStyle(latestStyle, latestCloudBase));
      return;
    }

    if (!map.isStyleLoaded()) return;

    const fullStyle = createBasemapStyle(latestStyle, latestCloudBase);
    for (const layer of fullStyle.layers) {
      if (!map.getLayer(layer.id) || !('paint' in layer) || !layer.paint) continue;
      for (const [prop, val] of Object.entries(layer.paint)) {
        try {
          map.setPaintProperty(layer.id, prop, val as any);
        } catch {
          // ignore
        }
      }
    }

    const refVisibility = latestStyle.showReferenceLabels ? 'visible' : 'none';
    for (const id of ['ref-place-labels', 'ref-poi-transit', 'ref-transit-labels']) {
      if (map.getLayer(id)) {
        try {
          map.setLayoutProperty(id, 'visibility', refVisibility);
        } catch {
          // ignore
        }
      }
    }
  }, [styleStructureKey, basemapPaintKey]);

  const cropRect = useMemo(
    () => computeCropRect(viewportSize.width, viewportSize.height, styleConfig.aspectRatio),
    [viewportSize.width, viewportSize.height, styleConfig.aspectRatio]
  );

  useEffect(() => {
    onCropRectChange(cropRect);
  }, [cropRect, onCropRectChange]);

  const project = useCallback(
    (coord: LngLat): Point2D => {
      const map = mapRef.current;
      if (!map) return [0, 0];
      const p = map.project(coord);
      return [p.x, p.y];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mapTick]
  );

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const nodePositions = useMemo(() => {
    const m = new Map<string, Point2D>();
    for (const n of nodes) {
      m.set(n.id, project([n.lng, n.lat]));
    }
    return m;
  }, [nodes, project]);

  const hiddenOverlayLabelIds = useMemo(
    () =>
      computeHiddenOverlayLabelIds({
        nodes,
        project: (coord) => project(coord),
        majorFontSize: styleConfig.majorFontSize,
        minorFontSize: styleConfig.minorFontSize,
      }),
    [nodes, project, styleConfig.majorFontSize, styleConfig.minorFontSize]
  );

  const parallelOffsets = useMemo(() => computeRouteParallelOffsets(routes), [routes]);

  // Narrowed deps so unrelated HUD edits never re-run Douglas-Peucker on 60k points
  const builtRoutes = useMemo(() => {
    const style = styleConfigRef.current;
    return routes
      .map((edge) => {
        const from = nodeMap.get(edge.fromId);
        const to = nodeMap.get(edge.toId);
        if (!from || !to) return null;
        const built = buildOrganicRoutePath(
          edge,
          [from.lng, from.lat],
          [to.lng, to.lat],
          style.smoothness,
          project,
          parallelOffsets.get(edge.id) ?? 0
        );
        const colors = getRouteVisualColors(style, edge.day);
        const dashArr = getRouteDashArray(edge.mode, style.hud.differentiateModes);
        const distKm = getEdgeDistanceKm(edge, nodeMap);
        return {
          edge,
          from,
          to,
          colors,
          dash: dashArr ? dashArr.join(' ') : undefined,
          distText: formatDistanceCompact(distKm),
          ...built,
        };
      })
      .filter(Boolean) as Array<{
      edge: RouteEdge;
      from: MapNode;
      to: MapNode;
      colors: { stroke: string; glow: string };
      dash?: string;
      distText: string;
      svgPath: string;
      controlPoints: Point2D[];
      midpoint: Point2D;
      arrows: RouteArrowSample[];
      pixelLength: number;
    }>;
  }, [
    routes,
    nodeMap,
    parallelOffsets,
    styleConfig.smoothness,
    styleConfig.routeColor,
    styleConfig.routeGlowColor,
    styleConfig.hud.colorByDay,
    styleConfig.hud.differentiateModes,
    project,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: maplibregl.MapMouseEvent) => {
      if (mobileMode && (!mobileInteractive || toolMode !== 'select')) return;
      if (toolMode === 'add-node') {
        onMapClickAddNode(e.lngLat.lng, e.lngLat.lat);
      } else if (toolMode === 'select') {
        setPlacePickerNodeId(null);
        onSelectNode(null);
        onSelectRoute(null);
        if (mobileInteractive) onMobileCancel?.();
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [toolMode, onMapClickAddNode, onSelectNode, onSelectRoute, mobileMode, mobileInteractive, onMobileCancel]);

  // Clear rubber-band mouse position when leaving connect mode
  useEffect(() => {
    if (!(toolMode === 'connect' && connectFromId)) {
      setMousePos(null);
    }
  }, [toolMode, connectFromId]);

  useEffect(() => {
    if (toolMode !== 'select' || zenMode) setPlacePickerNodeId(null);
  }, [toolMode, zenMode]);

  useEffect(() => {
    if (placePickerNodeId && placePickerNodeId !== selectedNodeId) {
      setPlacePickerNodeId(null);
    }
  }, [placePickerNodeId, selectedNodeId]);

  const hoveredHasPlaceChildren = Boolean(
    hoveredNodeId &&
    !hoveredNodeId.startsWith('link:') &&
    (placeChildren?.byNode.get(hoveredNodeId)?.length ?? 0) > 0
  );

  useEffect(() => {
    if (spatialHoverTimerRef.current !== null) {
      window.clearTimeout(spatialHoverTimerRef.current);
      spatialHoverTimerRef.current = null;
    }
    if (
      dragRef.current ||
      !hoveredNodeId ||
      !hoveredHasPlaceChildren ||
      toolMode !== 'select' ||
      mobileMode ||
      zenMode ||
      selectedNodeId ||
      placePickerNodeId
    ) {
      setSpatialPreviewNodeId(null);
      return;
    }
    const previewNodeId = hoveredNodeId;
    setSpatialPreviewNodeId(current => (current === previewNodeId ? current : null));
    spatialHoverTimerRef.current = window.setTimeout(() => {
      spatialHoverTimerRef.current = null;
      if (dragRef.current) return;
      setSpatialPreviewNodeId(previewNodeId);
    }, 300);
    return () => {
      if (spatialHoverTimerRef.current !== null) {
        window.clearTimeout(spatialHoverTimerRef.current);
        spatialHoverTimerRef.current = null;
      }
    };
  }, [hoveredNodeId, hoveredHasPlaceChildren, toolMode, zenMode, selectedNodeId, placePickerNodeId, mobileMode]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const container = containerRef.current;
      const map = mapRef.current;
      if (!container || !map) return;

      const drag = dragRef.current;
      const needsRubberBand = connectActiveRef.current;
      if (!drag && !needsRubberBand) return;

      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (needsRubberBand) {
        setMousePos([x, y]);
      }

      if (!drag) return;

      if (drag.type === 'label') {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (!drag.pushed && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) {
          drag.pushed = true;
          onBeforeDrag();
        }
        const nx = Math.round(drag.origOffset[0] + dx);
        const ny = Math.round(drag.origOffset[1] + dy);
        const anchor: 'start' | 'middle' | 'end' =
          nx > 6 ? 'start' : nx < -6 ? 'end' : 'middle';
        onUpdateNodeLabelOffset(drag.nodeId, [nx, ny], anchor);
      } else if (drag.type === 'node') {
        if (!drag.pushed) {
          drag.pushed = true;
          onBeforeDrag();
        }
        drag.moved = true;
        const lngLat = map.unproject([x, y]);
        onUpdateNodePos(drag.nodeId, lngLat.lng, lngLat.lat, false);
      } else if (drag.type === 'via') {
        if (!drag.pushed) {
          drag.pushed = true;
          onBeforeDrag();
        }
        drag.moved = true;
        const lngLat = map.unproject([x, y]);
        onMoveViaPoint(drag.routeId, drag.viaIndex, [lngLat.lng, lngLat.lat], false);
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;

      const container = containerRef.current;
      const map = mapRef.current;
      if (map) map.dragPan.enable();

      if (!container || !map) return;
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (drag.type === 'node' && drag.moved) {
        const lngLat = map.unproject([x, y]);
        onUpdateNodePos(drag.nodeId, lngLat.lng, lngLat.lat, true);
      } else if (drag.type === 'via' && drag.moved) {
        const lngLat = map.unproject([x, y]);
        onMoveViaPoint(drag.routeId, drag.viaIndex, [lngLat.lng, lngLat.lat], true);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [onBeforeDrag, onUpdateNodeLabelOffset, onUpdateNodePos, onMoveViaPoint]);

  const lightBg = isLightColor(styleConfig.basemapLandColor);
  const labelHaloColor = lightBg ? 'rgba(239,236,230,0.9)' : 'rgba(10,10,12,0.84)';

  const sortedNodes = useMemo(
    () =>
      [...nodes].sort((a, b) => (a.tier === 'major' ? 1 : -1) - (b.tier === 'major' ? 1 : -1)),
    [nodes]
  );

  // Determine which nodes belong to the highlighted/focused day (either directly or via a day route)
  const highlightedNodeIds = useMemo(() => {
    if (highlightDay === null) return null;
    const set = new Set<string>();
    for (const n of nodes) {
      if (n.day === highlightDay) set.add(n.id);
    }
    for (const r of routes) {
      if (r.day === highlightDay) {
        set.add(r.fromId);
        set.add(r.toId);
      }
    }
    return set;
  }, [highlightDay, nodes, routes]);

  const connectOriginPx = connectFromId ? nodePositions.get(connectFromId) : null;
  const previewPx = previewSearchResult
    ? project([previewSearchResult.lng, previewSearchResult.lat])
    : null;
  const selectedLocalNode = useMemo(() => {
    if (!selectedNodeId || selectedNodeId.startsWith('link:')) return null;
    return nodeMap.get(selectedNodeId) ?? null;
  }, [selectedNodeId, nodeMap]);
  const selectedLocalNodePos = selectedLocalNode
    ? nodePositions.get(selectedLocalNode.id) ?? null
    : null;
  const placeChildProjects = useMemo<readonly PlaceChildProject[]>(() => {
    if (!placeChildren) return EMPTY_PLACE_CHILDREN;
    const items: PlaceChildProject[] = [];
    for (const list of placeChildren.byNode.values()) {
      for (const item of list) items.push(item);
    }
    return items;
  }, [placeChildren]);
  const hoverPreviewNode = spatialPreviewNodeId
    ? nodeMap.get(spatialPreviewNodeId) ?? null
    : null;
  const hoverPreviewPos = hoverPreviewNode
    ? nodePositions.get(hoverPreviewNode.id) ?? null
    : null;
  const hoverPreviewChildren = spatialPreviewNodeId
    ? placeChildren?.byNode.get(spatialPreviewNodeId) ?? EMPTY_PLACE_CHILDREN
    : EMPTY_PLACE_CHILDREN;
  const showSpatialOverlay = Boolean(
    placeChildren &&
    placeChildren.showOverlays !== false &&
    !zenMode &&
    toolMode === 'select'
  );

  const mobileVisibleHeight = Math.max(0, viewportSize.height - mobileBottom);
  const mobilePointTarget: Point2D = [
    viewportSize.width / 2,
    Math.max(0, mobileVisibleHeight - 56) / 2,
  ];
  const clearLongPress = useCallback(() => {
    if (!longPressRef.current) return;
    window.clearTimeout(longPressRef.current.timer);
    longPressRef.current = undefined;
  }, []);

  useEffect(() => {
    if (!mobileInteractive || toolMode !== 'select') clearLongPress();
    return clearLongPress;
  }, [mobileInteractive, toolMode, clearLongPress]);

  const keepPointVisible = (coord: LngLat) => {
    const map = mapRef.current;
    if (!map) return;
    const point = map.project(coord);
    const top = Math.min(64, mobileVisibleHeight / 2);
    const bottom = Math.max(top, mobileVisibleHeight - (mobileToolActive ? 82 : 36));
    const x = Math.min(viewportSize.width - 30, Math.max(30, point.x));
    const y = Math.min(bottom, Math.max(top, point.y));
    if (Math.abs(x - point.x) > 1 || Math.abs(y - point.y) > 1) {
      // Preserve the zoom across property sheet changes.
      map.panBy([point.x - x, point.y - y], { duration: 220 });
    }
  };

  const markerRadiusForNode = (node: MapNode) => {
    const base = node.tier === 'major' ? styleConfig.majorDotRadius : styleConfig.minorDotRadius;
    return Math.max(base, getMarkerOuterRadius(base, node.icon));
  };

  const handleNodeContextMenu = (e: React.MouseEvent, nodeId: string) => {
    if (zenMode || toolMode !== 'select' || nodeId.startsWith('link:')) return;
    e.preventDefault();
    e.stopPropagation();
    onSelectNode(nodeId);
    onSelectRoute(null);
    setPlacePickerNodeId(null);
  };

  const handleNodeClick = (e: React.MouseEvent, nodeId: string) => {
    if (mobileMode) {
      e.stopPropagation();
      if (!mobileInteractive || toolMode === 'add-node') return;
      if (toolMode === 'connect') {
        onNodeClickInConnectMode(nodeId);
        return;
      }
      onSelectNode(nodeId);
      onSelectRoute(null);
      return;
    }
    if (zenMode || toolMode !== 'select' || nodeId.startsWith('link:')) return;
    e.stopPropagation();
    onSelectNode(nodeId);
    onSelectRoute(null);
    setPlacePickerNodeId(null);
  };

  const handleNodeDoubleClick = (e: React.MouseEvent, nodeId: string) => {
    if (zenMode || toolMode !== 'select' || nodeId.startsWith('link:')) return;
    e.preventDefault();
    e.stopPropagation();
    const nodeChildren = placeChildren?.byNode.get(nodeId) ?? [];
    onSelectNode(nodeId);
    onSelectRoute(null);
    if (nodeChildren.length === 1) {
      setPlacePickerNodeId(null);
      placeChildren?.onOpen(nodeChildren[0].id);
    } else if (nodeChildren.length > 1) {
      setPlacePickerNodeId(nodeId);
    } else {
      setPlacePickerNodeId(null);
    }
  };

  const handleRouteDoubleClick = (
    e: React.MouseEvent,
    edge: RouteEdge,
    from: MapNode,
    to: MapNode
  ) => {
    e.stopPropagation();
    const container = containerRef.current;
    const map = mapRef.current;
    if (!container || !map) return;
    const rect = container.getBoundingClientRect();
    const clickPx: Point2D = [e.clientX - rect.left, e.clientY - rect.top];
    const fromPx = project([from.lng, from.lat]);
    const toPx = project([to.lng, to.lat]);
    const viaPxs = edge.viaPoints.map(project);
    const insertIdx = findInsertIndexForViaPoint(clickPx, fromPx, viaPxs, toPx);
    const lngLat = map.unproject(clickPx);
    onInsertViaPoint(edge.id, insertIdx, [lngLat.lng, lngLat.lat]);
  };

  // Fit all nodes cleanly INSIDE the active crop frame (respects 1:1 / 4:5 / 3:4 / 16:9!)
  const fitAllNodes = () => {
    const map = mapRef.current;
    if (!map || nodes.length === 0) return;
    if (nodes.length === 1) {
      map.flyTo({ center: [nodes[0].lng, nodes[0].lat], zoom: 11, duration: 700 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const n of nodes) bounds.extend([n.lng, n.lat]);
    const innerPad = Math.min(72, Math.round(Math.min(cropRect.width, cropRect.height) * 0.14));
    map.fitBounds(bounds, {
      padding: {
        top: Math.max(40, cropRect.y + innerPad),
        left: Math.max(40, cropRect.x + innerPad),
        right: Math.max(40, viewportSize.width - (cropRect.x + cropRect.width) + innerPad),
        bottom: Math.max(60, viewportSize.height - (cropRect.y + cropRect.height) + innerPad),
      },
      duration: 700,
    });
  };

  const fitMobileRoute = useCallback((duration = 460) => {
    const map = mapRef.current;
    if (!map || !measuredRef.current || nodes.length === 0) return false;
    const container = map.getContainer();
    if (Math.abs(container.clientHeight - viewportSize.height) > 1 ||
      Math.abs(container.clientWidth - viewportSize.width) > 1) return false;
    const poster = mobileMode !== 'edit';
    const padding = poster
      ? {
          top: cropRect.y + 22,
          bottom: viewportSize.height - cropRect.y - cropRect.height + 22,
          left: cropRect.x + 22,
          right: viewportSize.width - cropRect.x - cropRect.width + 22,
        }
      : {
          top: Math.min(66, mobileVisibleHeight / 4),
          bottom: mobileBottom + Math.min(40, mobileVisibleHeight / 4),
          left: 26,
          right: 26,
        };
    const bounds = new maplibregl.LngLatBounds();
    for (const node of nodes) bounds.extend([node.lng, node.lat]);
    for (const route of routes) {
      for (const coord of route.viaPoints) bounds.extend(coord);
      for (const coord of route.rawCoords) bounds.extend(coord);
    }
    const camera = map.cameraForBounds(bounds, { padding, maxZoom: 11 });
    if (!camera) return false;
    map.easeTo({ ...camera, duration });
    return true;
  }, [nodes, routes, mobileMode, mobileVisibleHeight, mobileBottom, cropRect, viewportSize]);

  useEffect(() => {
    if (!mobileMode) { initialMobileFitRef.current = false; return; }
    if (zenMode) return;
    const fitted = mobileEditing ? initialMobileFitRef : initialPosterFitRef;
    if (!fitted.current) fitted.current = fitMobileRoute(0);
  }, [mobileMode, mobileEditing, zenMode, fitMobileRoute]);

  useEffect(() => {
    if (!mobileInteractive || !mobileAction || mobileAction.seq === lastMobileActionRef.current) return;
    lastMobileActionRef.current = mobileAction.seq;
    switch (mobileAction.type) {
      case 'fit':
        fitMobileRoute();
        break;
      case 'search':
        setMobileSearchSequence(mobileAction.seq);
        break;
      case 'labels':
        onToggleReferenceLabels();
        break;
      case 'point':
        setToolMode('add-node');
        break;
      case 'connect':
        setToolMode('connect');
        break;
    }
  }, [mobileAction, mobileInteractive, fitMobileRoute, onToggleReferenceLabels, setToolMode]);

  useEffect(() => {
    if (!mobileInteractive || toolMode === 'add-node') return;
    const node = selectedNodeId ? nodeMap.get(selectedNodeId) : undefined;
    if (node) {
      keepPointVisible([node.lng, node.lat]);
      return;
    }
    if (!selectedRouteId) return;
    const tap = routeTapRef.current;
    if (tap?.id === selectedRouteId) {
      keepPointVisible(tap.coord);
      return;
    }
    const route = builtRoutes.find(({ edge }) => edge.id === selectedRouteId);
    const map = mapRef.current;
    if (!route || !map) return;
    const { lng, lat } = map.unproject(route.midpoint);
    keepPointVisible([lng, lat]);
    // Reposition the selection on sheet or selection changes, not during map gestures.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobileInteractive, selectedNodeId, selectedRouteId, mobileBottom, toolMode]);

  const finishMobileTool = () => {
    setToolMode('select');
    onMobileCancel?.();
  };

  // Poster HUD data
  const tripStats = useMemo(
    () => computeTripStats(nodes, routes, styleConfig.hud.daysOverride),
    [nodes, routes, styleConfig.hud.daysOverride]
  );

  const hudStatsLine = useMemo(() => {
    const lang = styleConfig.hud.language;
    const parts: string[] = [];
    if (tripStats.totalDays > 0) {
      parts.push(lang === 'zh' ? `${tripStats.totalDays} 天` : `${tripStats.totalDays} DAYS`);
    }
    if (tripStats.totalDistanceKm > 0.05) {
      parts.push(formatDistance(tripStats.totalDistanceKm, lang));
    }
    if (tripStats.stopCount > 0) {
      parts.push(lang === 'zh' ? `${tripStats.stopCount} 站` : `${tripStats.stopCount} STOPS`);
    }
    return parts.join('  ·  ');
  }, [tripStats, styleConfig.hud.language]);

  const activeLegendItems = useMemo(() => {
    const hud = styleConfig.hud;
    if (!hud.showLegend) return [];
    if (hud.colorByDay) {
      const days = Array.from(
        new Set(routes.map((r) => r.day).filter((d): d is number => Boolean(d && d > 0)))
      ).sort((a, b) => a - b);
      return days.map((d) => ({
        key: `d-${d}`,
        label: hud.language === 'zh' ? `第${d}天` : `Day ${d}`,
        color: DAY_PALETTE[(d - 1) % DAY_PALETTE.length].stroke,
        dash: undefined as string | undefined,
      }));
    }
    if (hud.differentiateModes) {
      const present = new Set(routes.map((r) => r.mode));
      return ROUTE_MODE_ORDER.filter((m) => present.has(m)).map((m) => {
        const d = getRouteDashArray(m, true);
        return {
          key: `m-${m}`,
          label:
            hud.language === 'zh'
              ? ROUTE_MODE_META[m].shortLabel
              : ROUTE_MODE_META[m].enLabel,
          color: styleConfig.routeColor,
          dash: d ? d.join(' ') : undefined,
        };
      });
    }
    return [];
  }, [routes, styleConfig.hud, styleConfig.routeColor]);

  const hudCornerClass = (() => {
    switch (styleConfig.hud.corner) {
      case 'top-left':
        return 'items-start text-left';
      case 'top-right':
        return 'items-end text-right';
      case 'bottom-right':
        return 'items-end text-right';
      case 'bottom-left':
      default:
        return 'items-start text-left';
    }
  })();

  const hudPositionStyle: React.CSSProperties = {
    left:
      styleConfig.hud.corner === 'top-left' || styleConfig.hud.corner === 'bottom-left'
        ? cropRect.x + 26
        : undefined,
    right:
      styleConfig.hud.corner === 'top-right' || styleConfig.hud.corner === 'bottom-right'
        ? viewportSize.width - (cropRect.x + cropRect.width) + 26
        : undefined,
    top:
      styleConfig.hud.corner === 'top-left' || styleConfig.hud.corner === 'top-right'
        ? cropRect.y + 24
        : undefined,
    bottom:
      styleConfig.hud.corner === 'bottom-left' || styleConfig.hud.corner === 'bottom-right'
        ? viewportSize.height - (cropRect.y + cropRect.height) + 24
        : undefined,
  };

  const liveCenter = mapRef.current ? mapRef.current.getCenter() : { lng: currentCenter[0], lat: currentCenter[1] };
  const liveZoom = mapRef.current ? mapRef.current.getZoom() : currentZoom;
  const scaleBarInfo = useMemo(
    () => (styleConfig.hud.showScaleBar ? computeScaleBar(liveCenter.lat, liveZoom, 84) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [styleConfig.hud.showScaleBar, mapTick, liveCenter.lat, liveZoom]
  );

  const hudTitleFont = buildHudFontStack(styleConfig, 'title');
  const hudMetaFont = buildHudFontStack(styleConfig, 'meta');
  const subFont = buildSubtitleFontStack();
  const titleFontSize = styleConfig.hud.titleFontSize ?? 22;

  const arrowSize = Math.max(3.6, styleConfig.routeWidth * 2.05);
  const arrowPath = `M ${(-arrowSize * 0.72).toFixed(2)} ${(-arrowSize * 0.62).toFixed(2)} L ${(
    arrowSize * 0.35
  ).toFixed(2)} 0 L ${(-arrowSize * 0.72).toFixed(2)} ${(arrowSize * 0.62).toFixed(2)}`;

  const scaleBarPlaceLeft =
    styleConfig.hud.showPosterHud && styleConfig.hud.corner === 'bottom-right';
  const scaleBarPosStyle: React.CSSProperties = {
    left: scaleBarPlaceLeft ? cropRect.x + 26 : undefined,
    right: !scaleBarPlaceLeft
      ? viewportSize.width - (cropRect.x + cropRect.width) + 26
      : undefined,
    bottom: viewportSize.height - (cropRect.y + cropRect.height) + 24,
  };

  return (
    <div
      className="map-editor relative flex-1 h-full overflow-hidden bg-[#070707]"
      onPointerDownCapture={clearSpatialPreview}
      onMouseLeave={clearSpatialPreview}
    >
      {/* MapLibre GL Canvas */}
      <div
        ref={containerRef}
        className={`w-full h-full ${
          toolMode === 'add-node' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
        onPointerDown={(event) => {
          clearLongPress();
          if (mobileReadOnly || mobileBottom > 120 || !mobileInteractive || toolMode !== 'select' || event.pointerType !== 'touch' || !event.isPrimary) return;
          const { pointerId, clientX, clientY } = event;
          const timer = window.setTimeout(() => {
            clearLongPress();
            const map = mapRef.current;
            const rect = containerRef.current?.getBoundingClientRect();
            if (!map || !rect) return;
            const point: Point2D = [clientX - rect.left, clientY - rect.top];
            map.panBy([point[0] - mobilePointTarget[0], point[1] - Math.max(0, viewportSize.height - 56) / 2], { duration: 0 });
            setToolMode('add-node');
          }, 540);
          longPressRef.current = { timer, pointer: pointerId, x: clientX, y: clientY };
        }}
        onPointerMove={(event) => {
          const press = longPressRef.current;
          if (press && press.pointer === event.pointerId &&
            Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) clearLongPress();
        }}
        onPointerUp={clearLongPress}
        onPointerCancel={clearLongPress}
        onPointerLeave={clearLongPress}
        onContextMenu={mobileInteractive ? (event) => event.preventDefault() : undefined}
      />

      {/* Direct child project spatial overlay (outside main SVG / exports, pointer-events none) */}
      <SpatialOverlay
        projects={placeChildProjects}
        project={project}
        viewportWidth={viewportSize.width}
        viewportHeight={viewportSize.height}
        zoom={liveZoom}
        visible={showSpatialOverlay}
      />

      {/* Floating Top-Center Live POI Search Bar */}
      <div className="search-tools" hidden={zenMode || Boolean(mobileMode && !mobileEditing)}>
        <FloatingSearchBar
          hidden={zenMode || Boolean(mobileMode && !mobileEditing)}
          mobile={mobileEditing}
          focusSequence={mobileSearchSequence}
          onFitRoute={mobileEditing ? () => fitMobileRoute() : undefined}
          biasCenter={currentCenter}
          mapboxToken={styleConfig.mapboxToken}
          showReferenceLabels={styleConfig.showReferenceLabels}
          onToggleReferenceLabels={onToggleReferenceLabels}
          onPreviewResult={(r) => {
            setPreviewSearchResult(r);
            if (r && mapRef.current && !mobileMode) {
              const bounds = mapRef.current.getBounds();
              if (!bounds.contains([r.lng, r.lat])) {
                mapRef.current.panTo([r.lng, r.lat], { duration: 400 });
              }
            }
          }}
          onFlyToResult={(r) => {
            setPreviewSearchResult(r);
            const map = mapRef.current;
            if (!map) return;
            map.flyTo({
              center: [r.lng, r.lat],
              zoom: Math.max(map.getZoom(), 13),
              offset: mobileEditing ? [0, -mobileBottom / 2] : undefined,
              duration: 650,
            });
          }}
          onAddNodeFromSearch={onAddNodeFromSearch}
        />
      </div>

      {/* Synchronized Interactive Vector Overlay */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
        width={viewportSize.width}
        height={viewportSize.height}
      >
        <defs>
          <filter id="canvas-route-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur
              stdDeviation={Math.max(0.8, 3.6 * styleConfig.routeGlowStrength)}
              result="blur"
            />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* 1. Route Ambient Glow Pass */}
        {styleConfig.routeGlowStrength > 0.02 && (
          <g
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            filter="url(#canvas-route-glow)"
          >
            {builtRoutes.map(({ edge, svgPath, colors, dash }) => {
              const dimmed = highlightDay !== null && edge.day !== highlightDay;
              return (
                <path
                  key={`glow-${edge.id}`}
                  d={svgPath}
                  stroke={colors.glow}
                  strokeWidth={styleConfig.routeWidth * 2.25}
                  strokeDasharray={dash}
                  opacity={
                    Math.min(0.68, 0.44 * styleConfig.routeGlowStrength) * (dimmed ? 0.14 : 1)
                  }
                />
              );
            })}
          </g>
        )}

        {/* 2. Route Core Strokes + Interactive Hit Targets */}
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {builtRoutes.map(({ edge, from, to, svgPath, colors, dash }) => {
            const isSelected = (!mobileMode || mobileEditing) && edge.id === selectedRouteId;
            const isHovered = !mobileMode && edge.id === hoveredRouteId;
            const dimmed = highlightDay !== null && edge.day !== highlightDay;
            const isLink = edge.id.startsWith('link:');
            return (
              <g key={edge.id}>
                {(isSelected || isHovered) && (
                  <path
                    d={svgPath}
                    stroke={isSelected ? '#38bdf8' : colors.glow}
                    strokeWidth={styleConfig.routeWidth + 5}
                    opacity={isSelected ? 0.35 : 0.25}
                  />
                )}
                <path
                  d={svgPath}
                  stroke={colors.stroke}
                  strokeWidth={styleConfig.routeWidth}
                  strokeDasharray={edge.loading ? '6 5' : dash}
                  opacity={(edge.loading ? 0.65 : 1) * (dimmed ? 0.16 : 1)}
                />
                <path
                  d={svgPath}
                  stroke="transparent"
                  strokeWidth={mobileEditing ? 22 : 16}
                  className={`${!mobileMode || (mobileInteractive && toolMode === 'select') ? 'pointer-events-auto' : ''} cursor-pointer`}
                  onMouseEnter={() => { if (!mobileMode) setHoveredRouteId(edge.id); }}
                  onMouseLeave={() => setHoveredRouteId(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (mobileEditing && mapRef.current && containerRef.current) {
                      const rect = containerRef.current.getBoundingClientRect();
                      const { lng, lat } = mapRef.current.unproject([e.clientX - rect.left, e.clientY - rect.top]);
                      routeTapRef.current = { id: edge.id, coord: [lng, lat] };
                    }
                    onSelectRoute(edge.id);
                    onSelectNode(null);
                  }}
                  onDoubleClick={(e) => {
                    if (isLink || mobileMode) {
                      e.preventDefault();
                      e.stopPropagation();
                      return;
                    }
                    handleRouteDoubleClick(e, edge, from, to);
                  }}
                />
              </g>
            );
          })}
        </g>

        {/* 2b. Optional subtle direction chevrons */}
        {styleConfig.hud.showDirectionArrows && (
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            {builtRoutes.map(({ edge, arrows, colors }) => {
              const dimmed = highlightDay !== null && edge.day !== highlightDay;
              return arrows.map((a, idx) => (
                <g
                  key={`arr-${edge.id}-${idx}`}
                  transform={`translate(${a.x}, ${a.y}) rotate(${a.angleDeg})`}
                  opacity={dimmed ? 0.14 : 0.92}
                >
                  <path
                    d={arrowPath}
                    stroke={labelHaloColor}
                    strokeWidth={Math.max(3.2, styleConfig.routeWidth * 1.9)}
                  />
                  <path
                    d={arrowPath}
                    stroke={colors.stroke}
                    strokeWidth={Math.max(1.35, styleConfig.routeWidth * 0.78)}
                  />
                </g>
              ));
            })}
          </g>
        )}

        {/* Optional per-route distance tags */}
        {styleConfig.hud.showRouteDistances && (
          <g>
            {builtRoutes.map(({ edge, midpoint, distText, colors }) => {
              if (!distText) return null;
              const dimmed = highlightDay !== null && edge.day !== highlightDay;
              return (
                <text
                  key={`dist-${edge.id}`}
                  x={midpoint[0]}
                  y={midpoint[1] - 8}
                  fill={colors.stroke}
                  fontSize={10}
                  fontFamily={subFont}
                  textAnchor="middle"
                  dominantBaseline="central"
                  paintOrder="stroke"
                  stroke={labelHaloColor}
                  strokeWidth={3.2}
                  opacity={dimmed ? 0.14 : 0.86}
                >
                  {distText}
                </text>
              );
            })}
          </g>
        )}

        {/* 3. Rubber-band connect preview line */}
        {toolMode === 'connect' && connectOriginPx && mousePos && (
          <line
            x1={connectOriginPx[0]}
            y1={connectOriginPx[1]}
            x2={mousePos[0]}
            y2={mousePos[1]}
            stroke={styleConfig.routeColor}
            strokeWidth={1.8}
            strokeDasharray="5 5"
            opacity={0.75}
          />
        )}

        {/* 4. Search Preview Crosshair Beacon */}
        {previewPx && (!mobileMode || mobileEditing) && (
          <g transform={`translate(${previewPx[0]}, ${previewPx[1]})`}>
            <circle r={18} fill="rgba(56, 189, 248, 0.16)" stroke="#38bdf8" strokeWidth={1.5} />
            <circle r={4.5} fill="#38bdf8" />
            <line x1={-24} y1={0} x2={-9} y2={0} stroke="#38bdf8" strokeWidth={1.2} />
            <line x1={9} y1={0} x2={24} y2={0} stroke="#38bdf8" strokeWidth={1.2} />
            <line x1={0} y1={-24} x2={0} y2={-9} stroke="#38bdf8" strokeWidth={1.2} />
            <line x1={0} y1={9} x2={0} y2={24} stroke="#38bdf8" strokeWidth={1.2} />
          </g>
        )}

        {/* 5. Draggable Via-Point Handles */}
        {(!mobileMode || (mobileInteractive && toolMode === 'select')) && selectedRouteId &&
          builtRoutes
            .filter((r) => r.edge.id === selectedRouteId && !r.edge.id.startsWith('link:'))
            .map(({ edge }) =>
              edge.viaPoints.map((vp, idx) => {
                const [vx, vy] = project(vp);
                return (
                  <g
                    key={`via-${edge.id}-${idx}`}
                    transform={`translate(${vx}, ${vy})`}
                    className="pointer-events-auto cursor-move"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (e.altKey || e.button === 2) {
                        onRemoveViaPoint(edge.id, idx);
                        return;
                      }
                      mapRef.current?.dragPan.disable();
                      dragRef.current = {
                        type: 'via',
                        routeId: edge.id,
                        viaIndex: idx,
                        moved: false,
                        pushed: false,
                      };
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onRemoveViaPoint(edge.id, idx);
                    }}
                  >
                    <circle r={9} fill="rgba(56, 189, 248, 0.22)" />
                    <circle r={4.5} fill="#0b0b0d" stroke="#38bdf8" strokeWidth={2} />
                  </g>
                );
              })
            )}

        {/* 6. Destination Glowing Nodes (dot / airport / station / port / start / end) */}
        <g>
          {sortedNodes.map((node) => {
            const pos = nodePositions.get(node.id);
            if (!pos) return null;
            const [x, y] = pos;
            const isLink = node.id.startsWith('link:');
            const isMajor = node.tier === 'major';
            const r = isMajor ? styleConfig.majorDotRadius : styleConfig.minorDotRadius;
            const kind = node.icon ?? 'dot';
            const outerR = getMarkerOuterRadius(r, kind);
            const haloR = kind === 'dot' ? r * (isMajor ? 3.2 : 2.7) : outerR * 1.95;
            const isSelected = (!mobileMode || mobileEditing) && node.id === selectedNodeId;
            const isConnectOrigin = (!mobileMode || mobileEditing) && node.id === connectFromId;
            const isHovered = !mobileMode && node.id === hoveredNodeId;
            const dimmed = highlightedNodeIds !== null && !highlightedNodeIds.has(node.id);
            const nodeColors = getRouteVisualColors(styleConfig, node.day);
            const glowHex =
              styleConfig.hud.colorByDay && node.day
                ? nodeColors.glow
                : styleConfig.nodeGlowColor;

            return (
              <g
                key={node.id}
                transform={`translate(${x}, ${y})`}
                opacity={dimmed ? 0.2 : 1}
                data-hover-node={node.id}
                className={`${!mobileMode || (mobileInteractive && toolMode !== 'add-node') ? 'pointer-events-auto' : ''} ${
                  isLink || toolMode === 'connect'
                    ? 'cursor-pointer'
                    : 'cursor-grab active:cursor-grabbing'
                }`}
                onMouseEnter={() => handleNodeHoverEnter(node.id)}
                onMouseLeave={(e) => handleNodeHoverLeave(node.id, e)}
                onClick={(e) => handleNodeClick(e, node.id)}
                onPointerDown={(e) => {
                  if (mobileMode) return;
                  if (toolMode === 'select' && !isLink && e.button !== 0) return;
                  e.stopPropagation();
                  if (isLink) {
                    onSelectNode(node.id);
                    onSelectRoute(null);
                    return;
                  }
                  if (toolMode === 'connect') {
                    onNodeClickInConnectMode(node.id);
                    return;
                  }
                  onSelectNode(node.id);
                  onSelectRoute(null);
                  if (toolMode === 'select') setPlacePickerNodeId(null);
                  mapRef.current?.dragPan.disable();
                  dragRef.current = { type: 'node', nodeId: node.id, moved: false, pushed: false };
                }}
                onContextMenu={(e) => !mobileMode && handleNodeContextMenu(e, node.id)}
                onDoubleClick={(e) => !mobileMode && handleNodeDoubleClick(e, node.id)}
              >
                <circle r={Math.max(mobileEditing ? 20 : 15, haloR)} fill="transparent" />

                {(isSelected || isConnectOrigin || isHovered) && (
                  <circle
                    r={Math.max(r * 2.35, outerR + 4.5)}
                    fill="none"
                    stroke={isConnectOrigin ? '#f59e0b' : '#38bdf8'}
                    strokeWidth={1.6}
                    strokeDasharray={isConnectOrigin ? '3 2' : undefined}
                    opacity={isSelected || isConnectOrigin ? 0.95 : 0.5}
                  />
                )}

                <circle
                  r={haloR}
                  fill={glowHex}
                  opacity={Math.min(0.42, 0.28 * styleConfig.routeGlowStrength + 0.08)}
                  filter="url(#canvas-route-glow)"
                />

                {kind === 'airport' || kind === 'station' || kind === 'port' ? (
                  <>
                    <circle
                      r={outerR}
                      fill={styleConfig.basemapLandColor}
                      stroke={glowHex}
                      strokeWidth={1.3}
                    />
                    <circle
                      r={outerR - 1.15}
                      fill="none"
                      stroke={styleConfig.nodeCoreColor}
                      strokeWidth={0.5}
                      opacity={0.22}
                    />
                    {kind === 'airport' && (
                      <path
                        d={AIRPORT_SVG_PATH}
                        transform={`scale(${outerR / 8.8}) rotate(42)`}
                        fill={styleConfig.nodeCoreColor}
                      />
                    )}
                    {kind === 'station' && (
                      <g transform={`scale(${outerR / 8.8})`}>
                        <rect
                          x={-3.1}
                          y={-4.3}
                          width={6.2}
                          height={6.5}
                          rx={1.65}
                          fill={styleConfig.nodeCoreColor}
                        />
                        <rect
                          x={-2.05}
                          y={-3.15}
                          width={4.1}
                          height={2.35}
                          rx={0.65}
                          fill={styleConfig.basemapLandColor}
                        />
                        <circle cx={-1.45} cy={0.85} r={0.56} fill={styleConfig.basemapLandColor} />
                        <circle cx={1.45} cy={0.85} r={0.56} fill={styleConfig.basemapLandColor} />
                        <path
                          d="M -1.85 2.75 L -2.85 4.55 M 1.85 2.75 L 2.85 4.55 M -2.25 3.85 L 2.25 3.85"
                          fill="none"
                          stroke={styleConfig.nodeCoreColor}
                          strokeWidth={0.95}
                          strokeLinecap="round"
                        />
                      </g>
                    )}
                    {kind === 'port' && (
                      <g
                        transform={`scale(${outerR / 8.8})`}
                        fill="none"
                        stroke={styleConfig.nodeCoreColor}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx={0} cy={-3.45} r={0.95} strokeWidth={1.05} />
                        <path d="M -1.9 -1.65 L 1.9 -1.65 M 0 -2.45 L 0 4.0" strokeWidth={1.1} />
                        <path d={PORT_ANCHOR_ARC_PATH} strokeWidth={1.12} />
                        <path d={PORT_ANCHOR_FLUKES_PATH} strokeWidth={0.95} />
                      </g>
                    )}
                  </>
                ) : kind === 'start' ? (
                  <>
                    <circle
                      r={outerR + 2.4}
                      fill="none"
                      stroke={glowHex}
                      strokeWidth={0.85}
                      opacity={0.45}
                    />
                    <circle
                      r={outerR}
                      fill={styleConfig.basemapLandColor}
                      stroke={styleConfig.nodeCoreColor}
                      strokeWidth={1.6}
                    />
                    <circle r={outerR * 0.44} fill={glowHex} />
                  </>
                ) : kind === 'end' ? (
                  <>
                    <circle
                      r={outerR + 2.1}
                      fill="none"
                      stroke={glowHex}
                      strokeWidth={0.85}
                      opacity={0.45}
                    />
                    <circle
                      r={outerR}
                      fill={styleConfig.basemapLandColor}
                      stroke={glowHex}
                      strokeWidth={1.3}
                    />
                    <path
                      d={END_STAR_SVG_PATH}
                      transform={`scale(${outerR / 7.8})`}
                      fill={styleConfig.nodeCoreColor}
                    />
                  </>
                ) : (
                  <>
                    <circle r={r * 1.12} fill={glowHex} />
                    <circle r={r * 0.72} fill={styleConfig.nodeCoreColor} />
                  </>
                )}
              </g>
            );
          })}
        </g>

        {/* 7. Draggable Typography Labels */}
        <g>
          {sortedNodes.map((node) => {
            if (node.hideLabel || hiddenOverlayLabelIds.has(node.id)) return null;
            const pos = nodePositions.get(node.id);
            if (!pos) return null;
            const [x, y] = pos;
            const isLink = node.id.startsWith('link:');
            const isMajor = node.tier === 'major';
            const fontSize = isMajor ? styleConfig.majorFontSize : styleConfig.minorFontSize;
            const lx = x + node.labelOffset[0];
            const ly = y + node.labelOffset[1];
            // Keep edge labels on screen during editing without changing the artwork.
            const labelWidth = Math.min(node.name.length * fontSize, viewportSize.width - 20);
            const left = node.labelAnchor === 'end' ? lx - labelWidth : node.labelAnchor === 'middle' ? lx - labelWidth / 2 : lx;
            const clampLabel = mobileEditing && x >= 0 && x <= viewportSize.width &&
              (left < 6 || left + labelWidth > viewportSize.width - 6);
            const isSelected = (!mobileMode || mobileEditing) && node.id === selectedNodeId;
            const dimmed = highlightedNodeIds !== null && !highlightedNodeIds.has(node.id);

            return (
              <text
                key={`label-${node.id}`}
                x={clampLabel ? Math.max(10, Math.min(viewportSize.width - labelWidth - 10, x - labelWidth / 2)) : lx}
                y={clampLabel ? y - fontSize - 5 : ly}
                data-hover-node={node.id}
                fill={styleConfig.labelColor}
                fontSize={fontSize}
                fontFamily={buildFontStack(styleConfig.fontFamily)}
                textAnchor={clampLabel ? 'start' : node.labelAnchor}
                dominantBaseline="central"
                paintOrder="stroke"
                stroke={labelHaloColor}
                strokeWidth={isMajor ? 4 : 3.2}
                strokeLinejoin="round"
                opacity={dimmed ? 0.18 : 1}
                className={`${!mobileMode || (mobileInteractive && toolMode !== 'add-node') ? 'pointer-events-auto' : ''} select-none ${
                  isLink ? 'cursor-pointer' : 'cursor-move'
                }`}
                style={{
                  filter: isSelected ? 'drop-shadow(0 0 6px rgba(56,189,248,0.55))' : undefined,
                }}
                onMouseEnter={() => handleNodeHoverEnter(node.id)}
                onMouseLeave={(e) => handleNodeHoverLeave(node.id, e)}
                onClick={(e) => handleNodeClick(e, node.id)}
                onPointerDown={(e) => {
                  if (mobileMode) return;
                  if (toolMode === 'select' && !isLink && e.button !== 0) return;
                  e.stopPropagation();
                  if (isLink) {
                    onSelectNode(node.id);
                    onSelectRoute(null);
                    return;
                  }
                  if (toolMode === 'connect') {
                    onNodeClickInConnectMode(node.id);
                    return;
                  }
                  onSelectNode(node.id);
                  onSelectRoute(null);
                  if (toolMode === 'select') setPlacePickerNodeId(null);
                  mapRef.current?.dragPan.disable();
                  dragRef.current = {
                    type: 'label',
                    nodeId: node.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    origOffset: [...node.labelOffset],
                    pushed: false,
                  };
                }}
                onContextMenu={(e) => !mobileMode && handleNodeContextMenu(e, node.id)}
                onDoubleClick={(e) => !mobileMode && handleNodeDoubleClick(e, node.id)}
              >
                {node.name}
              </text>
            );
          })}
        </g>
      </svg>

      {/* Hover preview for nodes with child projects (non-interactive, outside exports) */}
      {!zenMode &&
        toolMode === 'select' &&
        !selectedNodeId &&
        !placePickerNodeId &&
        spatialPreviewNodeId &&
        hoverPreviewNode &&
        hoverPreviewPos &&
        hoverPreviewChildren.length > 0 && (
          <SpatialHoverPreview
            key={hoverPreviewNode.id}
            nodeId={hoverPreviewNode.id}
            anchor={hoverPreviewPos}
            anchorRadius={markerRadiusForNode(hoverPreviewNode)}
            projects={hoverPreviewChildren}
            viewportWidth={viewportSize.width}
            viewportHeight={viewportSize.height}
            preferBelow={selectedNodeId === hoverPreviewNode.id}
          />
        )}

      {/* 8. Linked-child cue + contextual place toolbar (HTML overlay, outside exports) */}
      {!zenMode &&
        sortedNodes.map((node) => {
          if (node.id.startsWith('link:')) return null;
          const nodeChildren = placeChildren?.byNode.get(node.id);
          if (!nodeChildren || nodeChildren.length === 0) return null;
          const pos = nodePositions.get(node.id);
          if (!pos) return null;
          const offset = markerRadiusForNode(node) + 4;
          return (
            <span
              key={`place-cue-${node.id}`}
              className="rms-place-cue"
              aria-hidden="true"
              style={{
                transform: `translate(${pos[0] + offset}px, ${pos[1] - offset}px) translate(-50%, -50%)`,
              }}
            />
          );
        })}

      {!mobileMode && !zenMode && toolMode === 'select' && selectedLocalNode && selectedLocalNodePos && (
        <PlaceContextToolbar
          nodeId={selectedLocalNode.id}
          nodeName={selectedLocalNode.name}
          anchor={selectedLocalNodePos}
          anchorRadius={markerRadiusForNode(selectedLocalNode)}
          viewportWidth={viewportSize.width}
          viewportHeight={viewportSize.height}
          childProjects={placeChildren?.byNode.get(selectedLocalNode.id) ?? []}
          canCreate={Boolean(placeChildren?.canCreate)}
          pickerOpen={placePickerNodeId === selectedLocalNode.id}
          onPickerOpenChange={(open) =>
            setPlacePickerNodeId(open ? selectedLocalNode.id : null)
          }
          onCreate={(nodeId) => {
            setPlacePickerNodeId(null);
            placeChildren?.onCreate(nodeId);
          }}
          onOpen={(childId) => {
            setPlacePickerNodeId(null);
            placeChildren?.onOpen(childId);
          }}
          onDismiss={() => {
            setPlacePickerNodeId(null);
            onSelectNode(null);
            onSelectRoute(null);
          }}
        />
      )}

      {/* Live Editorial Poster HUD Overlay (WYSIWYG inside crop frame) */}
      {!mobileEditing && styleConfig.hud.showPosterHud && (
        <div
          style={hudPositionStyle}
          className={`absolute pointer-events-none z-10 flex flex-col gap-0.5 ${hudCornerClass}`}
        >
          <div
            className="leading-tight font-medium tracking-wide"
            style={{
              fontSize: `${titleFontSize}px`,
              fontFamily: hudTitleFont,
              color: styleConfig.labelColor,
              textShadow: lightBg
                ? '0 0 8px rgba(239,236,230,0.95)'
                : '0 2px 10px rgba(0,0,0,0.85)',
            }}
          >
            {title || '旅行路线'}
          </div>

          {(styleConfig.hud.subtitle.trim() || styleConfig.hud.dateRange.trim()) && (
            <div
              className="text-[10.5px] tracking-widest uppercase opacity-65"
              style={{
                fontFamily: subFont,
                color: styleConfig.labelColor,
                textShadow: lightBg
                  ? '0 0 6px rgba(239,236,230,0.9)'
                  : '0 1px 6px rgba(0,0,0,0.9)',
              }}
            >
              {[styleConfig.hud.subtitle.trim(), styleConfig.hud.dateRange.trim()]
                .filter(Boolean)
                .join('  ·  ')}
            </div>
          )}

          {styleConfig.hud.showCoordinates && (
            <div
              className="text-[9.5px] tracking-wider opacity-55"
              style={{
                fontFamily: subFont,
                color: styleConfig.labelColor,
                textShadow: lightBg
                  ? '0 0 5px rgba(239,236,230,0.9)'
                  : '0 1px 5px rgba(0,0,0,0.9)',
              }}
            >
              {formatEditorialCoords(liveCenter.lng, liveCenter.lat)}
            </div>
          )}

          {styleConfig.hud.showStats && hudStatsLine && (
            <div
              className="text-[12.5px] mt-0.5"
              style={{
                fontFamily: hudMetaFont,
                color: styleConfig.routeColor,
                textShadow: lightBg
                  ? '0 0 6px rgba(239,236,230,0.9)'
                  : '0 1px 8px rgba(0,0,0,0.9)',
              }}
            >
              {hudStatsLine}
            </div>
          )}

          {activeLegendItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 mt-1.5 opacity-75 max-w-[360px]">
              {activeLegendItems.map((it) => (
                <div key={it.key} className="flex items-center gap-1.5">
                  <svg width="18" height="6" className="overflow-visible">
                    <line
                      x1="0"
                      y1="3"
                      x2="18"
                      y2="3"
                      stroke={it.color}
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeDasharray={it.dash}
                    />
                  </svg>
                  <span
                    className="text-[11px]"
                    style={{
                      fontFamily: hudMetaFont,
                      color: styleConfig.labelColor,
                      textShadow: lightBg
                        ? '0 0 5px rgba(239,236,230,0.9)'
                        : '0 1px 5px rgba(0,0,0,0.9)',
                    }}
                  >
                    {it.label}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Minimalist Cartographic Scale Bar */}
      {!mobileEditing && scaleBarInfo && (
        <div
          style={scaleBarPosStyle}
          className={`absolute pointer-events-none z-10 flex flex-col gap-1 ${
            scaleBarPlaceLeft ? 'items-start' : 'items-end'
          }`}
        >
          <span
            className="text-[9.5px] tracking-wider opacity-65"
            style={{
              fontFamily: subFont,
              color: styleConfig.labelColor,
              textShadow: lightBg
                ? '0 0 5px rgba(239,236,230,0.9)'
                : '0 1px 5px rgba(0,0,0,0.9)',
            }}
          >
            {scaleBarInfo.label}
          </span>
          <div
            className="h-1.5 border-b border-x opacity-65"
            style={{
              width: `${scaleBarInfo.widthPx}px`,
              borderColor: styleConfig.labelColor,
              filter: lightBg
                ? 'drop-shadow(0 0 2px rgba(239,236,230,0.9))'
                : 'drop-shadow(0 1px 3px rgba(0,0,0,0.9))',
            }}
          />
        </div>
      )}

      {/* Crop Frame Viewfinder Mask */}
      {!mobileEditing && styleConfig.aspectRatio !== 'free' && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          width={viewportSize.width}
          height={viewportSize.height}
        >
          <defs>
            <mask id="crop-cutout">
              <rect width={viewportSize.width} height={viewportSize.height} fill="white" />
              <rect
                x={cropRect.x}
                y={cropRect.y}
                width={cropRect.width}
                height={cropRect.height}
                fill="black"
              />
            </mask>
          </defs>
          <rect
            width={viewportSize.width}
            height={viewportSize.height}
            fill="rgba(0,0,0,0.48)"
            mask="url(#crop-cutout)"
          />
          <rect
            x={cropRect.x}
            y={cropRect.y}
            width={cropRect.width}
            height={cropRect.height}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={1}
          />
          <g stroke="rgba(245, 235, 200, 0.7)" strokeWidth={1.5} fill="none">
            <path
              d={`M ${cropRect.x} ${cropRect.y + 14} L ${cropRect.x} ${cropRect.y} L ${cropRect.x + 14} ${cropRect.y}`}
            />
            <path
              d={`M ${cropRect.x + cropRect.width - 14} ${cropRect.y} L ${cropRect.x + cropRect.width} ${cropRect.y} L ${cropRect.x + cropRect.width} ${cropRect.y + 14}`}
            />
            <path
              d={`M ${cropRect.x} ${cropRect.y + cropRect.height - 14} L ${cropRect.x} ${cropRect.y + cropRect.height} L ${cropRect.x + 14} ${cropRect.y + cropRect.height}`}
            />
            <path
              d={`M ${cropRect.x + cropRect.width - 14} ${cropRect.y + cropRect.height} L ${cropRect.x + cropRect.width} ${cropRect.y + cropRect.height} L ${cropRect.x + cropRect.width} ${cropRect.y + cropRect.height - 14}`}
            />
          </g>
        </svg>
      )}

      {/* Floating Bottom Interaction Toolbar */}
      {mobileToolActive && toolMode === 'add-node' && (
        <Crosshair
          aria-hidden="true"
          className="pointer-events-none absolute z-20 size-9 -translate-x-1/2 -translate-y-1/2 text-sky-400 drop-shadow-[0_1px_3px_#000]"
          style={{ left: mobilePointTarget[0], top: mobilePointTarget[1] }}
        />
      )}
      {mobileToolActive && (
        <div
          className="absolute inset-x-3 z-20 rounded-lg border border-[var(--ui-border-strong)] bg-[var(--ui-glass)] px-3 py-2 text-sm text-[var(--ui-text)] shadow-[var(--ui-shadow)] backdrop-blur-md"
          style={{ bottom: mobileBottom + 10 }}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <p role="status" className="text-xs">
              {toolMode === 'add-node' ? '移动地图，将准星对准地点' :
                connectFromId ? '点击地图上的下一站' : '点击地图上的起点'}
            </p>
            <div className="flex items-center gap-2">
              {toolMode === 'connect' && (
                <select
                  aria-label="交通方式"
                  className="min-h-10 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2 text-sm"
                  value={defaultRouteMode}
                  onChange={(event) => setDefaultRouteMode(event.target.value as RouteMode)}
                >
                  {MODE_BUTTONS.map((mode) => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
                </select>
              )}
              <button type="button" className="min-h-10 px-2" onClick={finishMobileTool}>取消</button>
              {toolMode === 'add-node' && (
                <button
                  type="button"
                  className="min-h-10 rounded-md bg-[var(--ui-primary)] px-3 font-medium text-[var(--ui-primary-fg)]"
                  onClick={() => {
                    const point = mapRef.current?.unproject(mobilePointTarget);
                    if (!point) return;
                    finishMobileTool();
                    onMapClickAddNode(point.lng, point.lat);
                  }}
                >
                  {movingPoint ? '确认移动' : '添加地点'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {!mobileMode && !zenMode && (
        <div className="edit-tools absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 z-20 max-w-[calc(100%-24px)]">
          <div className="map-actions flex items-center gap-0.5 bg-[var(--ui-glass)] backdrop-blur-md border border-[var(--ui-border-strong)] rounded-lg p-1 shadow-[var(--ui-shadow)] whitespace-nowrap overflow-x-auto max-w-full">
            <button
              onClick={() => setToolMode('select')}
              aria-pressed={toolMode === 'select'}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition ${
                toolMode === 'select'
                  ? 'bg-[var(--ui-primary)] text-[var(--ui-primary-fg)]'
                  : 'text-[var(--ui-text)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-3)]'
              }`}
              title="选择、拖动文字或点位 (快捷键 V)"
            >
              <MousePointer2 className="w-3.5 h-3.5 shrink-0" />
              <span>选择</span>
            </button>

            <button
              onClick={() => setToolMode('add-node')}
              aria-pressed={toolMode === 'add-node'}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition ${
                toolMode === 'add-node'
                  ? 'bg-[var(--ui-primary)] text-[var(--ui-primary-fg)]'
                  : 'text-[var(--ui-text)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-3)]'
              }`}
              title="点击地图添加目的地并自动识别地名 (快捷键 P)"
            >
              <MapPinPlus className="w-3.5 h-3.5 shrink-0" />
              <span>打点</span>
            </button>

            <button
              onClick={() => setToolMode('connect')}
              aria-pressed={toolMode === 'connect'}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition ${
                toolMode === 'connect'
                  ? 'bg-[var(--ui-primary)] text-[var(--ui-primary-fg)]'
                  : 'text-[var(--ui-text)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-3)]'
              }`}
              title="依次点击两个目的地连接路线 (快捷键 C)"
            >
              <Spline className="w-3.5 h-3.5 shrink-0" />
              <span>连线</span>
            </button>

            <div className="w-px h-4 bg-[var(--ui-surface-3)] mx-1 shrink-0" />

            <select aria-label="交通方式" className="compact-route-mode" value={defaultRouteMode}
              onChange={event => setDefaultRouteMode(event.target.value as RouteMode)}>
              {MODE_BUTTONS.map(mode => <option key={mode.id} value={mode.id}>{mode.label}</option>)}
            </select>
            <div className="route-modes flex items-center gap-0.5 shrink-0">
              {MODE_BUTTONS.map((mb) => {
                const active = defaultRouteMode === mb.id;
                return (
                  <button
                    key={mb.id}
                    onClick={() => setDefaultRouteMode(mb.id)}
                    aria-pressed={active}
                    className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] whitespace-nowrap shrink-0 transition ${
                      active
                        ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-primary)] font-medium'
                        : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                    }`}
                    title={ROUTE_MODE_META[mb.id].description}
                  >
                    {mb.icon}
                    <span>{mb.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="w-px h-4 bg-[var(--ui-surface-3)] mx-0.5 shrink-0" />

            <button
              onClick={fitAllNodes}
              className="p-1.5 rounded-md text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-3)] shrink-0 transition"
              title="自适应居中全部目的地"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
          </div>

          {toolMode !== 'select' && (
            <div className="rounded-md bg-[var(--ui-glass)] px-2 py-0.5 text-center text-[11px] text-[var(--ui-text)] backdrop-blur-sm">
              {toolMode === 'add-node' &&
                '点击地图落点（自动识别周边地名），或使用顶部搜索框精准查找地铁站/景点'}
              {toolMode === 'connect' &&
                (connectFromId
                  ? `请点击目标站点（当前模式：${ROUTE_MODE_META[defaultRouteMode].label} · Esc 取消）`
                  : `依次点击起点与终点连线（当前：${ROUTE_MODE_META[defaultRouteMode].label}）`)}
            </div>
          )}
        </div>
      )}

      <div
        className="absolute bottom-0 right-0 rounded-tl-md bg-[var(--ui-glass)] px-1.5 py-0.5 text-[10px] text-[var(--ui-text-muted)] pointer-events-none"
        style={mobileEditing ? { bottom: mobileBottom } : undefined}
      >
        {styleConfig.basemapProvider === 'mapbox' && styleConfig.mapboxToken
          ? '© Mapbox © OpenStreetMap'
          : '© OpenFreeMap · Transitous · BRouter · OSRM'}
      </div>
    </div>
  );
};
