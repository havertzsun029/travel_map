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
  buildFontStack,
  createBasemapStyle,
  DAY_PALETTE,
  getRouteDashArray,
  getRouteVisualColors,
  isLightColor,
  ROUTE_MODE_META,
} from '../presets/mapStyle';
import { buildOrganicRoutePath, findInsertIndexForViaPoint } from '../engine/smoothing';
import { computeCropRect, type CropRect } from '../engine/exporter';
import {
  computeTripStats,
  formatDistance,
  formatDistanceCompact,
  getEdgeDistanceKm,
} from '../engine/distance';
import { FloatingSearchBar } from './FloatingSearchBar';

interface MapCanvasProps {
  zenMode?: boolean;
  title: string;
  nodes: MapNode[];
  routes: RouteEdge[];
  styleConfig: StyleConfig;
  initialViewport: { center: LngLat; zoom: number };
  currentCenter: LngLat;
  toolMode: ToolMode;
  setToolMode: (m: ToolMode) => void;
  defaultRouteMode: RouteMode;
  setDefaultRouteMode: (m: RouteMode) => void;
  selectedNodeId: string | null;
  selectedRouteId: string | null;
  connectFromId: string | null;
  onSelectNode: (id: string | null) => void;
  onSelectRoute: (id: string | null) => void;
  onMapClickAddNode: (lng: number, lat: number) => void;
  onAddNodeFromSearch: (result: SearchResult, tier: 'major' | 'minor') => void;
  onToggleReferenceLabels: () => void;
  onNodeClickInConnectMode: (nodeId: string) => void;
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
}

type DragState =
  | { type: 'label'; nodeId: string; startX: number; startY: number; origOffset: [number, number] }
  | { type: 'node'; nodeId: string; moved: boolean }
  | { type: 'via'; routeId: string; viaIndex: number; moved: boolean }
  | null;

const MODE_BUTTONS: Array<{ id: RouteMode; label: string; icon: React.ReactNode }> = [
  { id: 'transit', label: '公交/地铁', icon: <BusFront className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'rail', label: '铁路', icon: <TrainFront className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'walking', label: '步行', icon: <Footprints className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'road', label: '公路', icon: <Route className="w-3.5 h-3.5 shrink-0" /> },
  { id: 'free-curve', label: '渡轮/弧线', icon: <Sparkles className="w-3.5 h-3.5 shrink-0" /> },
];

export const MapCanvas: React.FC<MapCanvasProps> = ({
  zenMode = false,
  title,
  nodes,
  routes,
  styleConfig,
  initialViewport,
  currentCenter,
  toolMode,
  setToolMode,
  defaultRouteMode,
  setDefaultRouteMode,
  selectedNodeId,
  selectedRouteId,
  connectFromId,
  onSelectNode,
  onSelectRoute,
  onMapClickAddNode,
  onAddNodeFromSearch,
  onToggleReferenceLabels,
  onNodeClickInConnectMode,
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
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapTick, setMapTick] = useState(0);
  const [viewportSize, setViewportSize] = useState({ width: 800, height: 800 });
  const [mousePos, setMousePos] = useState<Point2D | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredRouteId, setHoveredRouteId] = useState<string | null>(null);
  const [previewSearchResult, setPreviewSearchResult] = useState<SearchResult | null>(null);
  const dragRef = useRef<DragState>(null);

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
  ].join('|');
  const prevStructureKeyRef = useRef<string>(styleStructureKey);

  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: createBasemapStyle(styleConfigRef.current, cloudTileBaseRef.current),
      center: initialViewport.center,
      zoom: initialViewport.zoom,
      pitchWithRotate: false,
      dragRotate: false,
      attributionControl: false,
      preserveDrawingBuffer: true,
      antialias: true,
      maxTileCacheSize: 256,
      transformRequest: (url: string) => {
        const base = cloudTileBaseRef.current;
        const tok = cloudTokenRef.current;
        if (base && tok && url.startsWith(base)) {
          return {
            url,
            headers: { Authorization: `Bearer ${tok}` },
          };
        }
        return { url };
      },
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

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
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

  const builtRoutes = useMemo(() => {
    return routes
      .map((edge) => {
        const from = nodeMap.get(edge.fromId);
        const to = nodeMap.get(edge.toId);
        if (!from || !to) return null;
        const built = buildOrganicRoutePath(
          edge,
          [from.lng, from.lat],
          [to.lng, to.lat],
          styleConfig.smoothness,
          project
        );
        const colors = getRouteVisualColors(styleConfig, edge.day);
        const dashArr = getRouteDashArray(edge.mode, styleConfig.hud.differentiateModes);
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
    }>;
  }, [routes, nodeMap, styleConfig, project]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: maplibregl.MapMouseEvent) => {
      if (toolMode === 'add-node') {
        onMapClickAddNode(e.lngLat.lng, e.lngLat.lat);
      } else if (toolMode === 'select') {
        onSelectNode(null);
        onSelectRoute(null);
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [toolMode, onMapClickAddNode, onSelectNode, onSelectRoute]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const container = containerRef.current;
      const map = mapRef.current;
      if (!container || !map) return;
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      setMousePos([x, y]);

      const drag = dragRef.current;
      if (!drag) return;

      if (drag.type === 'label') {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        const nx = Math.round(drag.origOffset[0] + dx);
        const ny = Math.round(drag.origOffset[1] + dy);
        const anchor: 'start' | 'middle' | 'end' =
          nx > 6 ? 'start' : nx < -6 ? 'end' : 'middle';
        onUpdateNodeLabelOffset(drag.nodeId, [nx, ny], anchor);
      } else if (drag.type === 'node') {
        drag.moved = true;
        const lngLat = map.unproject([x, y]);
        onUpdateNodePos(drag.nodeId, lngLat.lng, lngLat.lat, false);
      } else if (drag.type === 'via') {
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
  }, [onUpdateNodeLabelOffset, onUpdateNodePos, onMoveViaPoint]);

  const lightBg = isLightColor(styleConfig.basemapLandColor);
  const labelHaloColor = lightBg ? 'rgba(239,236,230,0.9)' : 'rgba(10,10,12,0.84)';

  const sortedNodes = useMemo(
    () =>
      [...nodes].sort((a, b) => (a.tier === 'major' ? 1 : -1) - (b.tier === 'major' ? 1 : -1)),
    [nodes]
  );

  const connectOriginPx = connectFromId ? nodePositions.get(connectFromId) : null;
  const previewPx = previewSearchResult
    ? project([previewSearchResult.lng, previewSearchResult.lat])
    : null;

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

  const fitAllNodes = () => {
    const map = mapRef.current;
    if (!map || nodes.length === 0) return;
    if (nodes.length === 1) {
      map.flyTo({ center: [nodes[0].lng, nodes[0].lat], zoom: 11, duration: 700 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const n of nodes) bounds.extend([n.lng, n.lat]);
    map.fitBounds(bounds, { padding: 115, duration: 700 });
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
      const order: RouteMode[] = ['transit', 'rail', 'walking', 'road', 'free-curve'];
      const present = new Set(routes.map((r) => r.mode));
      return order
        .filter((m) => present.has(m))
        .map((m) => {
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

  return (
    <div className="map-editor relative flex-1 h-full overflow-hidden bg-[#070707]">
      {/* MapLibre GL Canvas */}
      <div
        ref={containerRef}
        className={`w-full h-full ${
          toolMode === 'add-node' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Floating Top-Center Live POI Search Bar */}
      <div className="search-tools" hidden={zenMode}>
        <FloatingSearchBar
          hidden={zenMode}
          biasCenter={currentCenter}
          mapboxToken={styleConfig.mapboxToken}
          showReferenceLabels={styleConfig.showReferenceLabels}
          onToggleReferenceLabels={onToggleReferenceLabels}
          onPreviewResult={(r) => {
            setPreviewSearchResult(r);
            if (r && mapRef.current) {
              const bounds = mapRef.current.getBounds();
              if (!bounds.contains([r.lng, r.lat])) {
                mapRef.current.panTo([r.lng, r.lat], { duration: 400 });
              }
            }
          }}
          onFlyToResult={(r) => {
            setPreviewSearchResult(r);
            mapRef.current?.flyTo({
              center: [r.lng, r.lat],
              zoom: Math.max(mapRef.current.getZoom(), 13),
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
            {builtRoutes.map(({ edge, svgPath, colors, dash }) => (
              <path
                key={`glow-${edge.id}`}
                d={svgPath}
                stroke={colors.glow}
                strokeWidth={styleConfig.routeWidth * 2.25}
                strokeDasharray={dash}
                opacity={Math.min(0.68, 0.44 * styleConfig.routeGlowStrength)}
              />
            ))}
          </g>
        )}

        {/* 2. Route Core Strokes + Interactive Hit Targets */}
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {builtRoutes.map(({ edge, from, to, svgPath, colors, dash }) => {
            const isSelected = edge.id === selectedRouteId;
            const isHovered = edge.id === hoveredRouteId;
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
                  opacity={edge.loading ? 0.65 : 1}
                />
                <path
                  d={svgPath}
                  stroke="transparent"
                  strokeWidth={16}
                  className="pointer-events-auto cursor-pointer"
                  onMouseEnter={() => setHoveredRouteId(edge.id)}
                  onMouseLeave={() => setHoveredRouteId(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectRoute(edge.id);
                    onSelectNode(null);
                  }}
                  onDoubleClick={(e) => handleRouteDoubleClick(e, edge, from, to)}
                />
              </g>
            );
          })}
        </g>

        {/* Optional per-route distance tags */}
        {styleConfig.hud.showRouteDistances && (
          <g>
            {builtRoutes.map(({ edge, midpoint, distText, colors }) =>
              distText ? (
                <text
                  key={`dist-${edge.id}`}
                  x={midpoint[0]}
                  y={midpoint[1] - 8}
                  fill={colors.stroke}
                  fontSize={10}
                  fontFamily='"Fraunces Soft", -apple-system, sans-serif'
                  textAnchor="middle"
                  dominantBaseline="central"
                  paintOrder="stroke"
                  stroke={labelHaloColor}
                  strokeWidth={3.2}
                  opacity={0.86}
                >
                  {distText}
                </text>
              ) : null
            )}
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
        {previewPx && (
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
        {selectedRouteId &&
          builtRoutes
            .filter((r) => r.edge.id === selectedRouteId)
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

        {/* 6. Destination Glowing Nodes */}
        <g>
          {sortedNodes.map((node) => {
            const pos = nodePositions.get(node.id);
            if (!pos) return null;
            const [x, y] = pos;
            const isMajor = node.tier === 'major';
            const r = isMajor ? styleConfig.majorDotRadius : styleConfig.minorDotRadius;
            const haloR = r * (isMajor ? 3.2 : 2.7);
            const isSelected = node.id === selectedNodeId;
            const isConnectOrigin = node.id === connectFromId;
            const isHovered = node.id === hoveredNodeId;
            const nodeColors = getRouteVisualColors(styleConfig, node.day);
            const glowHex =
              styleConfig.hud.colorByDay && node.day
                ? nodeColors.glow
                : styleConfig.nodeGlowColor;

            return (
              <g
                key={node.id}
                transform={`translate(${x}, ${y})`}
                className={`pointer-events-auto ${
                  toolMode === 'connect' ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
                }`}
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId(null)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (toolMode === 'connect') {
                    onNodeClickInConnectMode(node.id);
                    return;
                  }
                  onSelectNode(node.id);
                  onSelectRoute(null);
                  mapRef.current?.dragPan.disable();
                  dragRef.current = { type: 'node', nodeId: node.id, moved: false };
                }}
              >
                <circle r={Math.max(14, haloR)} fill="transparent" />

                {(isSelected || isConnectOrigin || isHovered) && (
                  <circle
                    r={r * 2.25}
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
                <circle r={r * 1.12} fill={glowHex} />
                <circle r={r * 0.72} fill={styleConfig.nodeCoreColor} />
              </g>
            );
          })}
        </g>

        {/* 7. Draggable Typography Labels */}
        <g>
          {sortedNodes.map((node) => {
            const pos = nodePositions.get(node.id);
            if (!pos) return null;
            const [x, y] = pos;
            const isMajor = node.tier === 'major';
            const fontSize = isMajor ? styleConfig.majorFontSize : styleConfig.minorFontSize;
            const lx = x + node.labelOffset[0];
            const ly = y + node.labelOffset[1];
            const isSelected = node.id === selectedNodeId;

            return (
              <text
                key={`label-${node.id}`}
                x={lx}
                y={ly}
                fill={styleConfig.labelColor}
                fontSize={fontSize}
                fontFamily={buildFontStack(styleConfig.fontFamily)}
                textAnchor={node.labelAnchor}
                dominantBaseline="central"
                paintOrder="stroke"
                stroke={labelHaloColor}
                strokeWidth={isMajor ? 4 : 3.2}
                strokeLinejoin="round"
                className="pointer-events-auto cursor-move select-none"
                style={{
                  filter: isSelected ? 'drop-shadow(0 0 6px rgba(56,189,248,0.55))' : undefined,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (toolMode === 'connect') {
                    onNodeClickInConnectMode(node.id);
                    return;
                  }
                  onSelectNode(node.id);
                  onSelectRoute(null);
                  mapRef.current?.dragPan.disable();
                  dragRef.current = {
                    type: 'label',
                    nodeId: node.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    origOffset: [...node.labelOffset],
                  };
                }}
              >
                {node.name}
              </text>
            );
          })}
        </g>
      </svg>

      {/* Live Editorial Poster HUD Overlay (WYSIWYG inside crop frame) */}
      {styleConfig.hud.showPosterHud && (
        <div
          style={hudPositionStyle}
          className={`absolute pointer-events-none z-10 flex flex-col gap-0.5 ${hudCornerClass}`}
        >
          <div
            className="text-[22px] leading-tight font-medium tracking-wide"
            style={{
              fontFamily: buildFontStack(styleConfig.fontFamily),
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
                fontFamily: '"Fraunces Soft", -apple-system, sans-serif',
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

          {styleConfig.hud.showStats && hudStatsLine && (
            <div
              className="text-[12.5px] mt-0.5"
              style={{
                fontFamily: buildFontStack(styleConfig.fontFamily),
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
                      fontFamily: buildFontStack(styleConfig.fontFamily),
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

      {/* Crop Frame Viewfinder Mask */}
      {styleConfig.aspectRatio !== 'free' && (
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
      {!zenMode && (
        <div className="edit-tools absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 z-20 max-w-[calc(100%-24px)]">
          <div className="flex items-center gap-0.5 bg-[var(--ui-glass)] backdrop-blur-md border border-[var(--ui-border-strong)] rounded-lg p-1 shadow-[var(--ui-shadow)] whitespace-nowrap overflow-x-auto max-w-full">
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

            {/* 5-mode transit selector */}
            <div className="flex items-center gap-0.5 shrink-0">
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

      <div className="absolute bottom-0 right-0 rounded-tl-md bg-[var(--ui-glass)] px-1.5 py-0.5 text-[10px] text-[var(--ui-text-muted)] pointer-events-none">
        {styleConfig.basemapProvider === 'mapbox' && styleConfig.mapboxToken
          ? '© Mapbox © OpenStreetMap'
          : '© OpenFreeMap · Transitous · BRouter · OSRM'}
      </div>
    </div>
  );
};
