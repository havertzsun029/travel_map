import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Star,
  Circle,
  Trash2,
  Route as RouteIcon,
  Sparkles,
  RefreshCw,
  Loader2,
  Compass,
  GitBranch,
  MapPin,
  TrainFront,
  BusFront,
  Footprints,
  Plane,
  CalendarDays,
  ArrowUpDown,
  ArrowLeftRight,
  ChevronUp,
  ChevronDown,
  GripVertical,
  Check,
  Search,
  Wand2,
  Eye,
  EyeOff,
  Anchor,
  Flag,
  Target,
  ArrowUpRight,
  Layers,
  Plus,
} from 'lucide-react';
import type {
  LabelDirection,
  MapNode,
  NodeIcon,
  RouteEdge,
  RouteMode,
  TransitOption,
  TransitPreference,
} from '../types';
import { directionToOffset } from '../presets/samples';
import {
  DAY_OPTIONS,
  DAY_PALETTE,
  NODE_ICON_META,
  NODE_ICON_ORDER,
  ROUTE_MODE_META,
  ROUTE_MODE_ORDER,
} from '../presets/mapStyle';
import {
  computeTripStats,
  formatDistance,
  formatDistanceCompact,
  getEdgeDistanceKm,
} from '../engine/distance';
import VisitPlanner from './VisitPlanner';
import { PlacePicker } from './PlaceChildrenPopover';
import type { PlaceChildren } from './placeChildren';

interface LeftSidebarProps {
  viewer: boolean;
  objectInspectorOpen?: boolean;
  nodes: MapNode[];
  routes: RouteEdge[];
  selectedNodeId: string | null;
  selectedRouteId: string | null;
  focusedDay: number | null;
  globalSmoothness: number;
  daysOverride?: number;
  colorByDay: boolean;
  linkLabels?: ReadonlyMap<string, string>;
  placeChildren?: PlaceChildren;
  onSelectNode: (id: string | null) => void;
  onSelectRoute: (id: string | null) => void;
  onHoverDay: (day: number | null) => void;
  onToggleFocusDay: (day: number | null) => void;
  onUpdateNode: (id: string, patch: Partial<MapNode>, recordUndo?: boolean) => void;
  onCommitNodeCoords: (id: string, lng: number, lat: number) => void;
  onDeleteNode: (id: string) => void;
  onFlyToNode: (node: MapNode) => void;
  onStartConnectFrom: (nodeId: string) => void;
  onAutoLayoutLabels: () => void;
  onUpdateRoute: (id: string, patch: Partial<RouteEdge>, refetchRoad?: boolean) => void;
  onReverseRoute: (id: string) => void;
  onDeleteRoute: (id: string) => void;
  onMoveRoute: (fromIndex: number, toIndex: number) => void;
  onSortRoutesByDay: () => void;
  onSortNodesByDay: () => void;
  onFetchTransitOptions: (
    edgeId: string,
    preference: TransitPreference,
    autoSelectFirst: boolean
  ) => void;
  onSelectTransitOption: (edgeId: string, option: TransitOption) => void;
  onRefetchAllRoutes: () => void;
  schedule?: {
    projectId: string;
    nodes: MapNode[];
    readOnly: boolean;
    liveTick: number;
    startDate?: string | null;
    endDate?: string | null;
    onLocate: (node: MapNode) => void;
    ensureSaved: () => Promise<boolean>;
  };
}

const DIRECTIONS: Array<{ dir: LabelDirection; symbol: string; title: string }> = [
  { dir: 'top-left', symbol: '↖', title: '左上' },
  { dir: 'top', symbol: '↑', title: '正上' },
  { dir: 'top-right', symbol: '↗', title: '右上' },
  { dir: 'left', symbol: '←', title: '左侧' },
  { dir: 'right', symbol: '→', title: '右侧' },
  { dir: 'bottom-left', symbol: '↙', title: '左下' },
  { dir: 'bottom', symbol: '↓', title: '正下' },
  { dir: 'bottom-right', symbol: '↘', title: '右下' },
];

const TRANSIT_PREFS: Array<{ id: TransitPreference; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'rail', label: '地铁/轨交' },
  { id: 'bus', label: '巴士' },
  { id: 'ferry', label: '渡轮' },
];

function translateTransitModeTag(mode: string): string {
  switch (mode.toUpperCase()) {
    case 'SUBWAY':
    case 'METRO':
      return '地铁';
    case 'RAIL':
    case 'REGIONAL_RAIL':
    case 'LONG_DISTANCE':
    case 'HIGH_SPEED_RAIL':
    case 'NIGHT_RAIL':
      return '铁路';
    case 'TRAM':
      return '电车';
    case 'BUS':
    case 'COACH':
      return '巴士';
    case 'FERRY':
      return '渡轮';
    case 'FUNICULAR':
    case 'CABLE_CAR':
    case 'GONDOLA':
    case 'AERIAL_LIFT':
      return '缆车';
    case 'WALK':
      return '步行';
    default:
      return mode;
  }
}

function ModeIcon({ mode, className = 'rms-mode-icon h-4 w-4' }: { mode: RouteMode; className?: string }) {
  switch (mode) {
    case 'transit':
      return <BusFront className={className} />;
    case 'rail':
      return <TrainFront className={className} />;
    case 'walking':
      return <Footprints className={className} />;
    case 'free-curve':
      return <Sparkles className={className} />;
    case 'flight':
      return <Plane className={className} />;
    case 'road':
    default:
      return <RouteIcon className={className} />;
  }
}

function NodeKindIcon({ icon, className = 'h-4 w-4 shrink-0' }: { icon: NodeIcon; className?: string }) {
  switch (icon) {
    case 'airport':
      return <Plane className={className} />;
    case 'station':
      return <TrainFront className={className} />;
    case 'port':
      return <Anchor className={className} />;
    case 'start':
      return <Flag className={className} />;
    case 'end':
      return <Target className={className} />;
    case 'dot':
    default:
      return <Circle className={`${className} fill-current`} />;
  }
}

function LinkReferenceBadge({
  linkId,
  linkLabels,
}: {
  linkId: string;
  linkLabels?: ReadonlyMap<string, string>;
}) {
  if (!linkLabels) {
    return <span className="rms-link-ref">引用</span>;
  }
  const sourceId = linkId.startsWith('link:') ? linkId.slice(5).split(':')[0] : '';
  const sourceName = sourceId ? linkLabels.get(sourceId) : undefined;
  if (!sourceName) {
    return <span className="rms-link-ref">引用</span>;
  }
  return (
    <span
      className="rms-link-ref"
      title={`打开「${sourceName}」`}
    >
      <ArrowUpRight size={14} aria-hidden="true" />
      <span>{sourceName}</span>
    </span>
  );
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  viewer,
  objectInspectorOpen = false,
  nodes,
  routes,
  selectedNodeId,
  selectedRouteId,
  focusedDay,
  globalSmoothness,
  daysOverride,
  colorByDay,
  linkLabels,
  placeChildren,
  onSelectNode,
  onSelectRoute,
  onHoverDay,
  onToggleFocusDay,
  onUpdateNode,
  onCommitNodeCoords,
  onDeleteNode,
  onFlyToNode,
  onStartConnectFrom,
  onAutoLayoutLabels,
  onUpdateRoute,
  onReverseRoute,
  onDeleteRoute,
  onMoveRoute,
  onSortRoutesByDay,
  onSortNodesByDay,
  onFetchTransitOptions,
  onSelectTransitOption,
  onRefetchAllRoutes,
  schedule,
}) => {
  const [activeTab, setActiveTab] = useState<'nodes' | 'routes' | 'visits'>('routes');
  const [dragRouteIdx, setDragRouteIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);
  const [placePickerNodeId, setPlacePickerNodeId] = useState<string | null>(null);
  const placeTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const scheduleActive = Boolean(schedule) && activeTab === 'visits';

  useEffect(() => {
    if (!schedule && activeTab === 'visits') setActiveTab('routes');
  }, [schedule, activeTab]);

  useEffect(() => {
    if (activeTab !== 'nodes') setPlacePickerNodeId(null);
  }, [activeTab]);

  useEffect(() => {
    setPlacePickerNodeId(null);
  }, [selectedNodeId, selectedRouteId]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = !viewer && selectedNodeId && !selectedNodeId.startsWith('link:') ? nodeMap.get(selectedNodeId) ?? null : null;
  const selectedRoute = !viewer && selectedRouteId && !selectedRouteId.startsWith('link:')
    ? routes.find((r) => r.id === selectedRouteId) ?? null
    : null;

  const stats = useMemo(
    () => computeTripStats(nodes, routes, daysOverride),
    [nodes, routes, daysOverride]
  );

  // Filter visible list items cleanly when a specific day is focused
  const visibleNodes = useMemo(() => {
    if (focusedDay === null) return nodes;
    const linkedIds = new Set<string>();
    for (const r of routes) {
      if (r.day === focusedDay) {
        linkedIds.add(r.fromId);
        linkedIds.add(r.toId);
      }
    }
    return nodes.filter((n) => n.day === focusedDay || linkedIds.has(n.id));
  }, [nodes, routes, focusedDay]);

  const visibleRoutesWithIndex = useMemo(
    () =>
      routes
        .map((edge, origIndex) => ({ edge, origIndex }))
        .filter(({ edge }) => focusedDay === null || edge.day === focusedDay),
    [routes, focusedDay]
  );

  const selectedTransitPref: TransitPreference = selectedRoute?.transitPreference ?? 'all';
  const isArcMode = selectedRoute?.mode === 'free-curve' || selectedRoute?.mode === 'flight';

  useEffect(() => {
    if (!placePickerNodeId) return;
    const node = nodeMap.get(placePickerNodeId);
    const nodeChildren =
      node && !node.id.startsWith('link:') ? placeChildren?.byNode.get(node.id) : undefined;
    if (!node || !nodeChildren || nodeChildren.length < 2) {
      setPlacePickerNodeId(null);
    }
  }, [placePickerNodeId, nodeMap, placeChildren]);

  const closePlacePicker = (returnFocusId?: string | null) => {
    setPlacePickerNodeId(null);
    if (returnFocusId) placeTriggerRefs.current[returnFocusId]?.focus();
  };

  return (
    <aside id="studio-itinerary" data-visit-schedule={scheduleActive ? 'true' : undefined} className="rms-leftbar">
      {/* Calm trip summary: three equal peers, no card fragmentation */}
      <div className="rms-trip-summary">
        <dl className="rms-trip-stats">
          <div className="rms-trip-stat">
            <dt>{scheduleActive ? '路线天数' : '行程天数'}</dt>
            <dd>{stats.totalDays} 天</dd>
          </div>
          <div className="rms-trip-stat">
            <dt>总里程</dt>
            <dd>
              {stats.totalDistanceKm < 20
                ? stats.totalDistanceKm.toFixed(1)
                : Math.round(stats.totalDistanceKm)}{' '}
              km
            </dd>
          </div>
          <div className="rms-trip-stat">
            <dt>目的地</dt>
            <dd>{stats.stopCount} 站</dd>
          </div>
        </dl>

        {stats.dayBreakdown.length > 0 && (
          <div className="rms-day-list" role="group" aria-label="按天筛选">
            {focusedDay !== null && (
              <button
                type="button"
                onClick={() => onToggleFocusDay(null)}
                className="rms-day-chip"
                title="恢复显示全部天数"
              >
                全部
              </button>
            )}
            {stats.dayBreakdown.map((d) => {
              const col = DAY_PALETTE[(d.day - 1) % DAY_PALETTE.length].stroke;
              const isFocused = focusedDay === d.day;
              return (
                <button
                  key={d.day}
                  type="button"
                  aria-pressed={isFocused}
                  onMouseEnter={() => onHoverDay(d.day)}
                  onMouseLeave={() => onHoverDay(null)}
                  onClick={() => onToggleFocusDay(isFocused ? null : d.day)}
                  className={`rms-day-chip${isFocused ? ' is-active' : ''}`}
                  title={isFocused ? '再次点击取消单日聚焦' : `悬停高亮 / 点击聚焦第 ${d.day} 天行程`}
                >
                  {colorByDay && (
                    <span
                      className="rms-day-dot"
                      style={{ background: col }}
                    />
                  )}
                  <span className="rms-day-label">D{d.day}</span>
                  <span className="rms-day-distance">{formatDistanceCompact(d.distanceKm)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className={`rms-tabs ${schedule ? 'grid-cols-3' : 'grid-cols-2'}`}>
        <button
          onClick={() => setActiveTab('nodes')}
          className={`rms-tab${activeTab === 'nodes' ? ' is-active' : ''}`}
        >
          <MapPin size={15} aria-hidden="true" />
          <span>
            目的地 ({focusedDay !== null ? `${visibleNodes.length}/${nodes.length}` : nodes.length})
          </span>
        </button>
        <button
          onClick={() => setActiveTab('routes')}
          className={`rms-tab${activeTab === 'routes' ? ' is-active' : ''}`}
        >
          <GitBranch size={15} aria-hidden="true" />
          <span>
            路线段 (
            {focusedDay !== null
              ? `${visibleRoutesWithIndex.length}/${routes.length}`
              : routes.length}
            )
          </span>
        </button>
        {schedule && (
          <button
            type="button"
            onClick={() => setActiveTab('visits')}
            className={`rms-tab${activeTab === 'visits' ? ' is-active' : ''}`}
          >
            <CalendarDays size={15} aria-hidden="true" />
            <span>日程</span>
          </button>
        )}
      </div>

      {/* Selected Node Inspector */}
      {!scheduleActive && selectedNode && (
        <div className="rms-inspector">
          <div className="rms-inspector-head">
            <div className="rms-inspector-title-wrap">
              <span className="rms-inspector-title">编辑选中目的地</span>
              {schedule && (
                <button
                  type="button"
                  onClick={() => setActiveTab('visits')}
                  className="rms-link-btn"
                  title="在日程中查看此地点并预选关联"
                >
                  <CalendarDays size={14} aria-hidden="true" />
                  <span>查看日程</span>
                </button>
              )}
            </div>
            <div className="rms-inspector-actions">
              <button
                onClick={() => onStartConnectFrom(selectedNode.id)}
                className="rms-btn rms-btn-soft"
              >
                从此连线
              </button>
              {!objectInspectorOpen && (
                <button
                  onClick={() =>
                    onUpdateNode(selectedNode.id, { hideLabel: !selectedNode.hideLabel }, true)
                  }
                  className={`rms-icon-btn${selectedNode.hideLabel ? ' is-active' : ''}`}
                  aria-pressed={selectedNode.hideLabel}
                  title={selectedNode.hideLabel ? '显示该站点文字标签' : '隐藏该站点文字标签'}
                >
                  {selectedNode.hideLabel ? (
                    <EyeOff size={16} />
                  ) : (
                    <Eye size={16} />
                  )}
                </button>
              )}
              <button
                onClick={() => onDeleteNode(selectedNode.id)}
                className="rms-icon-btn is-danger"
                title="删除此目的地"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>

          {!objectInspectorOpen && (
            <>
              <input
                type="text"
                value={selectedNode.name}
                onChange={(e) => onUpdateNode(selectedNode.id, { name: e.target.value })}
                className="rms-input"
                placeholder="显示地名"
                aria-label="显示地名"
              />

              <div className="rms-inspector-row">
                <button
                  onClick={() => onUpdateNode(selectedNode.id, { tier: 'major' }, true)}
                  aria-pressed={selectedNode.tier === 'major'}
                  className={`rms-option${selectedNode.tier === 'major' ? ' is-active' : ''}`}
                >
                  <Star size={14} className="fill-current" aria-hidden="true" />
                  主要
                </button>
                <button
                  onClick={() => onUpdateNode(selectedNode.id, { tier: 'minor' }, true)}
                  aria-pressed={selectedNode.tier === 'minor'}
                  className={`rms-option${selectedNode.tier === 'minor' ? ' is-active' : ''}`}
                >
                  <Circle size={12} className="fill-current" aria-hidden="true" />
                  次要
                </button>
                <select
                  value={selectedNode.day ?? ''}
                  aria-label="归属天数"
                  onChange={(e) =>
                    onUpdateNode(
                      selectedNode.id,
                      { day: e.target.value ? parseInt(e.target.value, 10) : undefined },
                      true
                    )
                  }
                  className="rms-select"
                >
                  <option value="">不限天</option>
                  {DAY_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      Day {d}
                    </option>
                  ))}
                </select>
              </div>

              {/* Minimal Semantic Node Marker Strip (Dot / Airport / Station / Port / Start / End) */}
              <div className="rms-option-grid rms-icon-grid" role="group" aria-label="地点标记">
                {NODE_ICON_ORDER.map((iconId) => {
                  const active = (selectedNode.icon ?? 'dot') === iconId;
                  return (
                    <button
                      key={iconId}
                      type="button"
                      onClick={() => onUpdateNode(selectedNode.id, { icon: iconId }, true)}
                      title={NODE_ICON_META[iconId].description}
                      aria-pressed={active}
                      className={`rms-option rms-icon-option${active ? ' is-active' : ''}`}
                    >
                      <NodeKindIcon icon={iconId} className="h-4 w-4" />
                      <span>{NODE_ICON_META[iconId].shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div className="rms-coord-grid">
            <label className="rms-coord-field">
              <span>纬</span>
              <input
                type="number"
                step="0.0005"
                value={Number(selectedNode.lat.toFixed(5))}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) onUpdateNode(selectedNode.id, { lat: v });
                }}
                onBlur={() => onCommitNodeCoords(selectedNode.id, selectedNode.lng, selectedNode.lat)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onCommitNodeCoords(selectedNode.id, selectedNode.lng, selectedNode.lat);
                  }
                }}
              />
            </label>
            <label className="rms-coord-field">
              <span>经</span>
              <input
                type="number"
                step="0.0005"
                value={Number(selectedNode.lng.toFixed(5))}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) onUpdateNode(selectedNode.id, { lng: v });
                }}
                onBlur={() => onCommitNodeCoords(selectedNode.id, selectedNode.lng, selectedNode.lat)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onCommitNodeCoords(selectedNode.id, selectedNode.lng, selectedNode.lat);
                  }
                }}
              />
            </label>
          </div>

          <div>
            <div className="rms-field-label">
              标签方位（拖动文字或方向键微调）
            </div>
            <div className="rms-direction-grid">
              {DIRECTIONS.map((d) => (
                <button
                  key={d.dir}
                  title={d.title}
                  onClick={() => {
                    const { offset, anchor } = directionToOffset(
                      d.dir,
                      selectedNode.tier === 'major',
                      Boolean(selectedNode.icon && selectedNode.icon !== 'dot')
                    );
                    onUpdateNode(
                      selectedNode.id,
                      { labelOffset: offset, labelAnchor: anchor },
                      true
                    );
                  }}
                  className="rms-option rms-direction-btn"
                >
                  {d.symbol}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Selected Route Inspector */}
      {!scheduleActive && selectedRoute && (
        <div className="rms-inspector rms-route-inspector">
          <div className="rms-inspector-head">
            <div className="min-w-0 flex-1">
              <div className="rms-inspector-title">
                {nodeMap.get(selectedRoute.fromId)?.name ?? '?'} →{' '}
                {nodeMap.get(selectedRoute.toId)?.name ?? '?'}
              </div>
              <div className="rms-row-meta mt-0.5">
                <span>{formatDistance(getEdgeDistanceKm(selectedRoute, nodeMap), 'zh')}</span>
                {selectedRoute.transitSummary && (
                  <span className="rms-tag">
                    {selectedRoute.transitSummary}
                  </span>
                )}
              </div>
            </div>
            <div className="rms-inspector-actions">
              <button
                onClick={() => onReverseRoute(selectedRoute.id)}
                className="rms-icon-btn"
                title="反转起点与终点方向 (A ↔ B)"
              >
                <ArrowLeftRight size={16} />
              </button>
              <button
                onClick={() => onDeleteRoute(selectedRoute.id)}
                className="rms-icon-btn is-danger"
                title="删除此路段"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>

          {!objectInspectorOpen && (
            <>
              {/* 6-Mode Selector */}
              <div className="rms-option-grid grid-cols-3">
                {ROUTE_MODE_ORDER.map((mode) => (
                  <button
                    key={mode}
                    onClick={() =>
                      onUpdateRoute(
                        selectedRoute.id,
                        {
                          mode,
                          transitSummary: undefined,
                          transitOptions: undefined,
                          selectedTransitOptionId: undefined,
                          transitPreference: mode === 'transit' ? selectedTransitPref : undefined,
                          curveArch:
                            mode === 'flight'
                              ? selectedRoute.curveArch ?? 0.24
                              : mode === 'free-curve'
                                ? selectedRoute.curveArch ?? 0.18
                                : selectedRoute.curveArch,
                        },
                        mode !== 'free-curve' && mode !== 'flight'
                      )
                    }
                    aria-pressed={selectedRoute.mode === mode}
                    className={`rms-option${selectedRoute.mode === mode ? ' is-active' : ''}`}
                    title={ROUTE_MODE_META[mode].description}
                  >
                    <ModeIcon mode={mode} className="rms-mode-icon h-4 w-4" />
                    <span className="truncate">{ROUTE_MODE_META[mode].shortLabel}</span>
                  </button>
                ))}
              </div>

              {/* Day Picker row */}
              <div className="flex items-center justify-between gap-2">
                <span className="rms-meta">归属天数</span>
                <select
                  value={selectedRoute.day ?? ''}
                  aria-label="归属天数"
                  onChange={(e) =>
                    onUpdateRoute(selectedRoute.id, {
                      day: e.target.value ? parseInt(e.target.value, 10) : undefined,
                    })
                  }
                  className="rms-select rms-day-select"
                >
                  <option value="">不限天</option>
                  {DAY_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      Day {d}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {/* Public Transit Manual Selection & Customization Panel */}
          {selectedRoute.mode === 'transit' && (
            <div className="rms-subsection">
              <div className="rms-subsection-head">
                <span className="rms-subsection-title">公共交通路线选择与修改</span>
                {selectedRoute.viaPoints.length === 0 && (
                  <button
                    onClick={() =>
                      onFetchTransitOptions(selectedRoute.id, selectedTransitPref, false)
                    }
                    disabled={selectedRoute.loading}
                    className="rms-link-btn"
                    title="重新获取可选公共交通方案"
                  >
                    {selectedRoute.loading ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Search size={14} />
                    )}
                    <span>查候选方案</span>
                  </button>
                )}
              </div>

              <div className="rms-transit-prefs">
                {TRANSIT_PREFS.map((pref) => {
                  const active = selectedTransitPref === pref.id;
                  return (
                    <button
                      key={pref.id}
                      onClick={() => onFetchTransitOptions(selectedRoute.id, pref.id, true)}
                      disabled={selectedRoute.loading}
                      aria-pressed={active}
                      className={`rms-option${active ? ' is-active' : ''}`}
                    >
                      {pref.label}
                    </button>
                  );
                })}
              </div>

              {selectedRoute.viaPoints.length > 0 ? (
                <div className="rms-meta rms-note">
                  已添加 {selectedRoute.viaPoints.length} 个途经控制点（按分段自动衔接）。如需浏览直达候选方案，可先清除途经点。
                </div>
              ) : selectedRoute.loading ? (
                <div className="rms-meta flex items-center justify-center gap-2 py-2">
                  <Loader2 size={16} className="animate-spin text-[var(--ui-primary)]" aria-hidden="true" />
                  <span>正在查询可选公交/地铁方案…</span>
                </div>
              ) : selectedRoute.transitOptions && selectedRoute.transitOptions.length > 0 ? (
                <div className="rms-transit-options">
                  {selectedRoute.transitOptions.map((opt) => {
                    const isPicked =
                      selectedRoute.selectedTransitOptionId === opt.id ||
                      (!selectedRoute.selectedTransitOptionId &&
                        selectedRoute.transitSummary === opt.summary);
                    const modeTags = Array.from(
                      new Set(opt.modes.map(translateTransitModeTag))
                    ).slice(0, 2);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onSelectTransitOption(selectedRoute.id, opt)}
                        aria-pressed={isPicked}
                        className={`rms-transit-option${isPicked ? ' is-selected' : ''}`}
                      >
                        <div className="rms-transit-option-main">
                          <div className="rms-transit-option-tags">
                            {modeTags.map((tag) => (
                              <span key={tag} className="rms-tag">
                                {tag}
                              </span>
                            ))}
                            <span className="rms-transit-option-summary">
                              {opt.summary}
                            </span>
                          </div>
                          <div className="rms-transit-option-meta">
                            约 {opt.durationMin} 分 ·{' '}
                            {opt.transfers === 0 ? '直达' : `换乘 ${opt.transfers} 次`} ·{' '}
                            {formatDistanceCompact(opt.distanceKm)}
                          </div>
                        </div>
                        {isPicked && (
                          <Check size={16} className="shrink-0 text-[var(--ui-primary)]" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : selectedRoute.transitOptions === undefined ? (
                <button
                  type="button"
                  onClick={() =>
                    onFetchTransitOptions(selectedRoute.id, selectedTransitPref, false)
                  }
                  className="rms-btn w-full"
                >
                  点击查找并手动挑选可选线路方案
                </button>
              ) : (
                <div className="rms-meta rms-note">
                  暂无更多实时候选方案，可切换上方偏好，或双击地图路线插入控制点手动改道。
                </div>
              )}

              {!objectInspectorOpen && (
                <div className="rms-line-row">
                  <span>线路名</span>
                  <input
                    type="text"
                    value={selectedRoute.transitSummary ?? ''}
                    aria-label="线路名"
                    onChange={(e) =>
                      onUpdateRoute(selectedRoute.id, {
                        transitSummary: e.target.value || undefined,
                      })
                    }
                    placeholder="手动填写线路（如 城巴 260 / 港岛线）"
                    className="rms-input"
                  />
                </div>
              )}
            </div>
          )}

          {selectedRoute.error && (
            <div role="alert" className="rms-inline-error">
              {selectedRoute.error}
            </div>
          )}

          {!isArcMode ? (
            <div className="rms-range-field">
              <div className="rms-range-head">
                <span>单段有机平滑度</span>
                <span>
                  {Math.round((selectedRoute.smoothness ?? globalSmoothness) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={selectedRoute.smoothness ?? globalSmoothness}
                onChange={(e) =>
                  onUpdateRoute(selectedRoute.id, { smoothness: parseFloat(e.target.value) })
                }
                className="rms-range"
              />
            </div>
          ) : (
            <div className="rms-range-field">
              <div className="rms-range-head">
                <span>弧度弯曲</span>
                <span>
                  {(selectedRoute.curveArch ?? (selectedRoute.mode === 'flight' ? 0.24 : 0.16)).toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={-0.55}
                max={0.55}
                step={0.02}
                value={selectedRoute.curveArch ?? (selectedRoute.mode === 'flight' ? 0.24 : 0.16)}
                onChange={(e) =>
                  onUpdateRoute(selectedRoute.id, { curveArch: parseFloat(e.target.value) })
                }
                className="rms-range"
              />
            </div>
          )}

          <div className="rms-via-row">
            <span>途径控制点：{selectedRoute.viaPoints.length} 个（双击路线新增）</span>
            {selectedRoute.viaPoints.length > 0 && (
              <button
                onClick={() => onUpdateRoute(selectedRoute.id, { viaPoints: [] }, !isArcMode)}
                className="rms-link-btn"
              >
                清除
              </button>
            )}
          </div>
        </div>
      )}

      {/* List Content */}
      {scheduleActive && schedule ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-visit-panel="true">
          <VisitPlanner
            projectId={schedule.projectId}
            nodes={schedule.nodes}
            selectedNodeId={selectedNodeId}
            readOnly={schedule.readOnly}
            liveTick={schedule.liveTick}
            startDate={schedule.startDate}
            endDate={schedule.endDate}
            onLocate={schedule.onLocate}
            ensureSaved={schedule.ensureSaved}
          />
        </div>
      ) : (
        <div className="rms-leftbar-body">
          {activeTab === 'nodes' ? (
          <>
            {!viewer && nodes.some((n) => !n.id.startsWith('link:')) && (
              <div className="rms-list-toolbar">
                <button
                  onClick={onAutoLayoutLabels}
                  className="rms-link-btn"
                  title="根据路线切线与相邻点自动为全部地名挑选不压线的方位"
                >
                  <Wand2 size={15} aria-hidden="true" />
                  <span>标签智能避让</span>
                </button>
                {nodes.length > 1 && (
                  <button
                    onClick={onSortNodesByDay}
                    className="rms-link-btn is-muted"
                    title="按天数（Day 1 ~ Day 20）自动排列目的地"
                  >
                    <ArrowUpDown size={15} aria-hidden="true" />
                    <span>按天排序</span>
                  </button>
                )}
              </div>
            )}
            {visibleNodes.length === 0 ? (
              <div className="rms-empty">
                <Compass size={24} aria-hidden="true" />
                <p className="rms-empty-title">{focusedDay !== null ? `Day ${focusedDay} 暂无目的地` : '暂无目的地'}</p>
                <p className="rms-empty-hint">
                  在地图顶部搜索地铁站 / 景点，或点击底部「打点」落点
                </p>
              </div>
            ) : (
              <div className="rms-list">
                {visibleNodes.map((node) => {
                  const selected = node.id === selectedNodeId;
                  const icon = node.icon ?? 'dot';
                  const isLinkNode = node.id.startsWith('link:');
                  const nodeChildren = !isLinkNode ? placeChildren?.byNode.get(node.id) ?? [] : [];
                  const childCount = nodeChildren.length;
                  const canCreateChild =
                    !viewer && Boolean(placeChildren?.canCreate) && !isLinkNode;
                  const singleChild = childCount === 1 ? nodeChildren[0] : null;
                  const placeMenuId = `rms-place-menu-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                  const placePickerOpen =
                    placePickerNodeId === node.id && childCount > 1;
                  return (
                    <React.Fragment key={node.id}>
                      <div
                        onClick={() => {
                          setPlacePickerNodeId(null);
                          onSelectNode(node.id);
                          onSelectRoute(null);
                        }}
                        onDoubleClick={() => onFlyToNode(node)}
                        className={`rms-list-row group${selected ? ' is-selected' : ''}`}
                      >
                        <div className="rms-row-main">
                          {icon === 'dot' ? (
                            <span
                              className={`shrink-0 rounded-full bg-[var(--ui-primary)] ${
                                node.tier === 'major' ? 'h-2.5 w-2.5' : 'h-1.5 w-1.5'
                              }`}
                            />
                          ) : (
                            <span className="shrink-0 text-[var(--ui-text-muted)]">
                              <NodeKindIcon icon={icon} className="h-4 w-4" />
                            </span>
                          )}
                          <span
                            className={`rms-row-title${node.tier === 'major' ? ' is-major' : ''}${node.hideLabel ? ' is-hidden-label' : ''}`}
                          >
                            {node.name}
                          </span>
                          {childCount > 0 && (
                            <span
                              className="rms-place-child-cue"
                              role="img"
                              aria-label={`已关联 ${childCount} 个子项目`}
                              title={nodeChildren
                                .map((child) => child.title || '未命名行程')
                                .join('\n')}
                            >
                              <Layers size={16} aria-hidden="true" />
                              {childCount > 1 && (
                                <span className="rms-place-child-count" aria-hidden="true">
                                  {childCount}
                                </span>
                              )}
                            </span>
                          )}
                          {node.day && (
                            <span className="rms-tag shrink-0">D{node.day}</span>
                          )}
                        </div>

                        <div
                          className="rms-row-tools"
                          onDoubleClick={(e) => e.stopPropagation()}
                        >
                          {isLinkNode ? (
                            <LinkReferenceBadge linkId={node.id} linkLabels={linkLabels} />
                          ) : (
                            <>
                              {placeChildren && (childCount > 0 || canCreateChild) && (
                                <>
                                  {childCount === 0 && canCreateChild && (
                                    <button
                                      type="button"
                                      className="rms-place-row-btn"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        placeChildren.onCreate(node.id);
                                      }}
                                      aria-label={`为「${node.name}」新建子项目`}
                                      title="新建子项目"
                                    >
                                      <Plus size={16} aria-hidden="true" />
                                    </button>
                                  )}
                                  {singleChild && (
                                    <button
                                      type="button"
                                      className="rms-place-row-btn is-enter"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        placeChildren.onOpen(singleChild.id);
                                      }}
                                      aria-label={`进入子项目：${singleChild.title || '未命名行程'}`}
                                      title={`进入子项目：${singleChild.title || '未命名行程'}`}
                                    >
                                      <ArrowUpRight size={16} aria-hidden="true" />
                                    </button>
                                  )}
                                  {singleChild && canCreateChild && (
                                    <button
                                      type="button"
                                      className="rms-place-row-btn"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        placeChildren.onCreate(node.id);
                                      }}
                                      aria-label={`为「${node.name}」新建子项目`}
                                      title="新建子项目"
                                    >
                                      <Plus size={16} aria-hidden="true" />
                                    </button>
                                  )}
                                  {childCount > 1 && (
                                    <button
                                      ref={(element) => {
                                        placeTriggerRefs.current[node.id] = element;
                                      }}
                                      type="button"
                                      className="rms-place-row-btn"
                                      aria-haspopup="menu"
                                      aria-expanded={placePickerOpen}
                                      aria-controls={placePickerOpen ? placeMenuId : undefined}
                                      aria-label={`查看「${node.name}」的 ${childCount} 个子项目`}
                                      title={`子项目 (${childCount})`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPlacePickerNodeId(placePickerOpen ? null : node.id);
                                      }}
                                    >
                                      <Layers size={16} aria-hidden="true" />
                                      <span className="rms-place-trigger-count" aria-hidden="true">
                                        {childCount}
                                      </span>
                                    </button>
                                  )}
                                </>
                              )}
                              {!viewer && (
                                <>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onUpdateNode(
                                        node.id,
                                        { tier: node.tier === 'major' ? 'minor' : 'major' },
                                        true
                                      );
                                    }}
                                    aria-pressed={node.tier === 'major'}
                                    className={`rms-row-action${node.tier === 'major' ? ' is-major' : ''}`}
                                  >
                                    {node.tier === 'major' ? '主要' : '次要'}
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteNode(node.id);
                                    }}
                                    className="rms-icon-btn is-danger rms-hover-actions"
                                    title="删除此目的地"
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                      {placePickerOpen && placeChildren && (
                        <div
                          className="rms-place-inline-menu"
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                        >
                          <PlacePicker
                            id={placeMenuId}
                            items={nodeChildren}
                            canCreate={canCreateChild}
                            onOpen={(childId) => {
                              closePlacePicker();
                              placeChildren.onOpen(childId);
                            }}
                            onCreate={() => {
                              closePlacePicker();
                              placeChildren.onCreate(node.id);
                            }}
                            onClose={() => closePlacePicker(node.id)}
                          />
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </>
          ) : (
          <>
            {!viewer && routes.some((r) => !r.id.startsWith('link:')) && (
              <div className="rms-list-toolbar">
                <button
                  onClick={onSortRoutesByDay}
                  className="rms-link-btn"
                  title="按天数与连接顺序自动排列全部路段（也可拖动每段微调顺序）"
                >
                  <ArrowUpDown size={15} aria-hidden="true" />
                  <span>按天自动排序</span>
                </button>
                <button
                  onClick={onRefetchAllRoutes}
                  className="rms-link-btn is-muted"
                  title="清除路由缓存并重新规划全部路线"
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  <span>重算全部轨迹</span>
                </button>
              </div>
            )}
            {visibleRoutesWithIndex.length === 0 ? (
              <div className="rms-empty">
                <RouteIcon size={24} aria-hidden="true" />
                <p className="rms-empty-title">{focusedDay !== null ? `Day ${focusedDay} 暂无路线` : '暂无连线'}</p>
                <p className="rms-empty-hint">
                  点击底部「连线」并选择交通方式，依次点击两站即可（支持往返）
                </p>
              </div>
            ) : (
              <div className="rms-list">
                {visibleRoutesWithIndex.map(({ edge, origIndex }, listIdx) => {
                  const from = nodeMap.get(edge.fromId);
                  const to = nodeMap.get(edge.toId);
                  const selected = edge.id === selectedRouteId;
                  const distKm = getEdgeDistanceKm(edge, nodeMap);
                  const prevDay =
                    listIdx > 0 ? visibleRoutesWithIndex[listIdx - 1].edge.day : undefined;
                  const showDayHeader =
                    (edge.day !== undefined || listIdx > 0) &&
                    (listIdx === 0 ? edge.day !== undefined : edge.day !== prevDay);
                  const isLink = edge.id.startsWith('link:');
                  const canEdit = !viewer && !isLink;
                  const canReorder = canEdit && focusedDay === null;
                  const isDragging = dragRouteIdx === origIndex;
                  const isDropTarget =
                    dropTargetIdx === origIndex && dragRouteIdx !== null && dragRouteIdx !== origIndex;

                  return (
                    <React.Fragment key={edge.id}>
                      {showDayHeader && (
                        <div className={`rms-day-header${edge.day ? '' : ' is-unassigned'}`}>
                          <span>
                            {edge.day ? `Day ${edge.day}` : '未分配天数'}
                          </span>
                          <div className="rms-day-header-line" />
                        </div>
                      )}
                      <div
                        draggable={canReorder}
                        onDragStart={(e) => {
                          setDragRouteIdx(origIndex);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', String(origIndex));
                        }}
                        onDragOver={(e) => {
                          if (!canReorder || dragRouteIdx === null) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dropTargetIdx !== origIndex) setDropTargetIdx(origIndex);
                        }}
                        onDragLeave={() => {
                          if (dropTargetIdx === origIndex) setDropTargetIdx(null);
                        }}
                        onDrop={(e) => {
                          if (!canReorder) return;
                          e.preventDefault();
                          if (dragRouteIdx !== null && dragRouteIdx !== origIndex) {
                            onMoveRoute(dragRouteIdx, origIndex);
                          }
                          setDragRouteIdx(null);
                          setDropTargetIdx(null);
                        }}
                        onDragEnd={() => {
                          setDragRouteIdx(null);
                          setDropTargetIdx(null);
                        }}
                        onClick={() => {
                          onSelectRoute(edge.id);
                          onSelectNode(null);
                        }}
                        className={`rms-list-row rms-route-row group${selected ? ' is-selected' : ''}${isDragging ? ' is-dragging' : ''}${isDropTarget ? ' is-drop-target' : ''}`}
                      >
                        <div className="rms-row-main">
                          {canReorder && (
                            <span className="rms-drag-handle" title="拖动调整路线顺序">
                              <GripVertical size={16} />
                            </span>
                          )}
                          {edge.loading ? (
                            <Loader2 size={16} className="rms-spinner shrink-0 animate-spin" aria-hidden="true" />
                          ) : (
                            <ModeIcon mode={edge.mode} className="rms-mode-icon h-4 w-4" />
                          )}
                          <div className="rms-row-text">
                            <div className="rms-row-title">
                              {from?.name ?? '?'} → {to?.name ?? '?'}
                            </div>
                            <div className="rms-row-meta">
                              {edge.day && (
                                <span className="font-medium text-[var(--ui-primary)]">D{edge.day}</span>
                              )}
                              <span>{formatDistanceCompact(distKm)}</span>
                              {edge.transitSummary && (
                                <span className="rms-tag">
                                  {edge.transitSummary}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="rms-row-tools">
                          {canReorder && (
                            <div className="rms-reorder rms-hover-actions">
                              <button
                                type="button"
                                disabled={origIndex === 0 || routes[origIndex - 1]?.id.startsWith('link:')}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onMoveRoute(origIndex, origIndex - 1);
                                }}
                                className="rms-reorder-btn"
                                title="上移一段"
                              >
                                <ChevronUp size={14} />
                              </button>
                              <button
                                type="button"
                                disabled={origIndex === routes.length - 1 || routes[origIndex + 1]?.id.startsWith('link:')}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onMoveRoute(origIndex, origIndex + 1);
                                }}
                                className="rms-reorder-btn"
                                title="下移一段"
                              >
                                <ChevronDown size={14} />
                              </button>
                            </div>
                          )}
                          {isLink ? (
                            <LinkReferenceBadge linkId={edge.id} linkLabels={linkLabels} />
                          ) : canEdit && <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteRoute(edge.id);
                            }}
                            className="rms-icon-btn is-danger rms-hover-actions shrink-0"
                            title="删除此路段"
                          >
                            <Trash2 size={16} />
                          </button>}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </>
          )}
        </div>
      )}
    </aside>
  );
};
