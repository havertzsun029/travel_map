import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  ChevronUp,
  ChevronDown,
  GripVertical,
  Wand2,
  Anchor,
  Flag,
  Target,
  ArrowUpRight,
  Layers,
  Plus,
  SlidersHorizontal,
  ListTree,
} from 'lucide-react';
import type {
  MapNode,
  NodeIcon,
  RouteEdge,
  RouteMode,
  TransitOption,
  TransitPreference,
} from '../types';
import { DAY_PALETTE } from '../presets/mapStyle';
import {
  computeTripStats,
  formatDistanceCompact,
  getEdgeDistanceKm,
} from '../engine/distance';
import VisitPlanner from './VisitPlanner';
import { PlacePicker } from './PlaceChildrenPopover';
import type { PlaceChildren } from './placeChildren';
import '../itinerary-nav.css';
import '../mobile-itinerary.css';

export interface LeftSidebarProps {
  viewer: boolean;
  mobile?: boolean;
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
  onInspectSelected?: () => void;
  inspectShortcut?: boolean;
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

type TimelineItem =
  | { kind: 'node'; node: MapNode }
  | { kind: 'route'; edge: RouteEdge };

function buildTimeline(
  nodes: MapNode[],
  routes: RouteEdge[],
  nodeMap: Map<string, MapNode>,
  focusedDay: number | null
) {
  const days = new Map<number | undefined, { nodes: MapNode[]; routes: RouteEdge[] }>();
  const getDay = (day: number | undefined) => {
    let group = days.get(day);
    if (!group) {
      group = { nodes: [], routes: [] };
      days.set(day, group);
    }
    return group;
  };
  for (const node of nodes) {
    if (focusedDay === null || node.day === focusedDay) getDay(node.day).nodes.push(node);
  }
  for (const edge of routes) {
    if (focusedDay === null || edge.day === focusedDay) getDay(edge.day).routes.push(edge);
  }

  return [...days.entries()]
    .sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
    .map(([day, group]) => {
      const items: TimelineItem[] = [];
      const routeStops = new Set<string>();
      const addStop = (id: string) => {
        const node = nodeMap.get(id);
        if (node) {
          items.push({ kind: 'node', node });
          routeStops.add(id);
        }
      };
      let previousStop: string | undefined;
      for (const edge of group.routes) {
        if (edge.fromId !== previousStop) addStop(edge.fromId);
        items.push({ kind: 'route', edge });
        addStop(edge.toId);
        previousStop = edge.toId;
      }
      for (const node of group.nodes) {
        if (!routeStops.has(node.id)) items.push({ kind: 'node', node });
      }
      return { day, items };
    });
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  viewer,
  mobile = false,
  nodes,
  routes,
  selectedNodeId,
  selectedRouteId,
  focusedDay,
  daysOverride,
  colorByDay,
  linkLabels,
  placeChildren,
  onSelectNode,
  onSelectRoute,
  onInspectSelected,
  inspectShortcut = false,
  onHoverDay,
  onToggleFocusDay,
  onUpdateNode,
  onDeleteNode,
  onFlyToNode,
  onAutoLayoutLabels,
  onDeleteRoute,
  onMoveRoute,
  onSortRoutesByDay,
  onSortNodesByDay,
  onRefetchAllRoutes,
  schedule,
}) => {
  const [activeTab, setActiveTab] = useState<'timeline' | 'nodes' | 'routes' | 'visits'>(
    mobile ? 'timeline' : 'routes'
  );
  const itineraryTab = mobile && activeTab === 'timeline';
  const [dayFilterOpen, setDayFilterOpen] = useState(false);
  const [dragRouteIdx, setDragRouteIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);
  const [placePickerNodeId, setPlacePickerNodeId] = useState<string | null>(null);
  const placeTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scheduleActive = Boolean(schedule) && activeTab === 'visits';

  useEffect(() => {
    if (!schedule && activeTab === 'visits') setActiveTab(mobile ? 'timeline' : 'routes');
  }, [schedule, activeTab, mobile]);

  useEffect(() => {
    if (activeTab !== 'nodes') setPlacePickerNodeId(null);
  }, [activeTab]);

  useEffect(() => {
    setPlacePickerNodeId(null);
  }, [selectedNodeId, selectedRouteId]);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [activeTab]);

  useEffect(() => {
    if (mobile && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [focusedDay, mobile]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = !viewer && selectedNodeId && !selectedNodeId.startsWith('link:') ? nodeMap.get(selectedNodeId) ?? null : null;
  const selectedRoute = !viewer && selectedRouteId && !selectedRouteId.startsWith('link:')
    ? routes.find((r) => r.id === selectedRouteId) ?? null
    : null;

  const stats = useMemo(
    () => computeTripStats(nodes, routes, daysOverride),
    [nodes, routes, daysOverride]
  );
  const mobileDays = useMemo(() => {
    if (!mobile) return [];
    const routeDays = new Map(stats.dayBreakdown.map((day) => [day.day, day.distanceKm]));
    const days = new Set(routeDays.keys());
    for (const node of nodes) {
      if (node.day) days.add(node.day);
    }
    return [...days].sort((a, b) => a - b).map((day) => ({
      day,
      distanceKm: routeDays.get(day),
    }));
  }, [mobile, nodes, stats.dayBreakdown]);
  const timeline = useMemo(
    () => itineraryTab ? buildTimeline(nodes, routes, nodeMap, focusedDay) : [],
    [itineraryTab, nodes, routes, nodeMap, focusedDay]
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

  const hasLocalSelection = Boolean(selectedNode || selectedRoute);
  const showInspectShortcut = Boolean((mobile ? onInspectSelected : inspectShortcut) && !viewer && hasLocalSelection);
  const showScheduleShortcut = Boolean(!scheduleActive && selectedNode && schedule);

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
    <aside
      id="studio-itinerary"
      data-visit-schedule={scheduleActive ? 'true' : undefined}
      className={`rms-leftbar rms-itinerary-nav${mobile ? ' rms-mobile-itinerary' : ''}`}
    >
      {/* One-line trip summary with a compact, collapsible day filter */}
      <div className="rms-trip-summary">
        <dl className="rms-trip-stats">
          <div
            className="rms-trip-stat"
            title={scheduleActive ? '路线天数' : '行程天数'}
          >
            <dt className="rms-visually-hidden">{scheduleActive ? '路线天数' : '行程天数'}</dt>
            <dd>{stats.totalDays} 天</dd>
          </div>
          <div className="rms-trip-stat" title="总里程">
            <dt className="rms-visually-hidden">总里程</dt>
            <dd>
              {stats.totalDistanceKm < 20
                ? stats.totalDistanceKm.toFixed(1)
                : Math.round(stats.totalDistanceKm)}{' '}
              km
            </dd>
          </div>
          <div className="rms-trip-stat" title="目的地">
            <dt className="rms-visually-hidden">目的地</dt>
            <dd>{stats.stopCount} 站</dd>
          </div>
        </dl>

        {mobile && mobileDays.length > 0 && (
          <div className="rms-mobile-day-list" role="group" aria-label="按天筛选">
            <button
              type="button"
              aria-pressed={focusedDay === null}
              onClick={() => onToggleFocusDay(null)}
              className={`rms-day-chip${focusedDay === null ? ' is-active' : ''}`}
            >
              全部
            </button>
            {mobileDays.map(({ day, distanceKm }) => (
              <button
                key={day}
                type="button"
                aria-pressed={focusedDay === day}
                onClick={() => onToggleFocusDay(focusedDay === day ? null : day)}
                className={`rms-day-chip${focusedDay === day ? ' is-active' : ''}`}
              >
                {colorByDay && (
                  <span
                    className="rms-day-dot"
                    style={{ background: DAY_PALETTE[(day - 1) % DAY_PALETTE.length].stroke }}
                  />
                )}
                第 {day} 天
                {distanceKm !== undefined && (
                  <span className="rms-day-distance">{formatDistanceCompact(distanceKm)}</span>
                )}
              </button>
            ))}
          </div>
        )}
        {!mobile && stats.dayBreakdown.length > 0 && (
          <div className="rms-day-filter">
            <button
              type="button"
              className="rms-day-filter-toggle"
              aria-expanded={dayFilterOpen}
              aria-controls={dayFilterOpen ? 'rms-day-filter-panel' : undefined}
              onClick={() => setDayFilterOpen((open) => !open)}
              title={dayFilterOpen ? '收起按天筛选' : '展开按天筛选'}
            >
              <CalendarDays size={15} aria-hidden="true" />
              <span className="rms-day-filter-label">按天筛选</span>
              <span className="rms-day-filter-current">
                {focusedDay !== null ? `D${focusedDay}` : '全部'}
              </span>
              <ChevronDown size={15} className="rms-day-filter-chevron" aria-hidden="true" />
            </button>

            {dayFilterOpen && (
              <div
                id="rms-day-filter-panel"
                className="rms-day-list"
                role="group"
                aria-label="按天筛选"
              >
                {focusedDay !== null && (
                  <button
                    type="button"
                    onClick={() => onToggleFocusDay(null)}
                    className="rms-day-chip rms-day-chip-all"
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
        )}
      </div>

      {/* Tabs */}
      <div className={`rms-tabs ${mobile && schedule ? 'grid-cols-4' : mobile || schedule ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {mobile && (
          <button
            type="button"
            aria-pressed={itineraryTab}
            onClick={() => setActiveTab('timeline')}
            className={`rms-tab${itineraryTab ? ' is-active' : ''}`}
          >
            <ListTree size={15} aria-hidden="true" />
            <span>时间轴</span>
          </button>
        )}
        <button
          type="button"
          aria-pressed={activeTab === 'nodes'}
          onClick={() => setActiveTab('nodes')}
          className={`rms-tab${activeTab === 'nodes' ? ' is-active' : ''}`}
        >
          <MapPin size={15} aria-hidden="true" />
          <span>
            {mobile ? '地点' : `目的地 (${focusedDay !== null ? `${visibleNodes.length}/${nodes.length}` : nodes.length})`}
          </span>
        </button>
        <button
          type="button"
          aria-pressed={activeTab === 'routes'}
          onClick={() => setActiveTab('routes')}
          className={`rms-tab${activeTab === 'routes' ? ' is-active' : ''}`}
        >
          <GitBranch size={15} aria-hidden="true" />
          <span>
            {mobile ? '路段' : `路线段 (${focusedDay !== null ? `${visibleRoutesWithIndex.length}/${routes.length}` : routes.length})`}
          </span>
        </button>
        {schedule && (
          <button
            type="button"
            aria-pressed={activeTab === 'visits'}
            onClick={() => setActiveTab('visits')}
            className={`rms-tab${activeTab === 'visits' ? ' is-active' : ''}`}
          >
            <CalendarDays size={15} aria-hidden="true" />
            <span>日程</span>
          </button>
        )}
      </div>

      {/* Pure navigation shortcuts (no property editing in the left rail) */}
      {(showScheduleShortcut || showInspectShortcut) && (
        <div className="rms-context-actions" role="group" aria-label="选中对象快捷操作">
          {showScheduleShortcut && (
            <button
              type="button"
              onClick={() => {
                setPlacePickerNodeId(null);
                setActiveTab('visits');
              }}
              className="rms-context-btn"
              title="在日程中查看此地点并预选关联"
            >
              <CalendarDays size={15} aria-hidden="true" />
              <span>查看日程</span>
            </button>
          )}
          {showInspectShortcut && (
            <button
              type="button"
              onClick={() => {
                setPlacePickerNodeId(null);
                onInspectSelected?.();
              }}
              className="rms-context-btn is-primary"
              title="打开选中对象的属性面板"
            >
              <SlidersHorizontal size={15} aria-hidden="true" />
              <span>打开属性</span>
            </button>
          )}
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
        <div ref={bodyRef} className="rms-leftbar-body">
          {itineraryTab ? (
            timeline.length === 0 ? (
              <div className="rms-empty">
                <Compass size={24} aria-hidden="true" />
                <p className="rms-empty-title">{focusedDay === null ? '行程暂无地点或路段' : `第 ${focusedDay} 天暂无地点或路段`}</p>
              </div>
            ) : timeline.map(({ day, items }) => (
              <section
                key={day ?? 'unassigned'}
                className="rms-mobile-timeline"
                aria-label={day ? `第 ${day} 天` : '未分配天数'}
              >
                <h3>{day ? `第 ${day} 天` : '未分配天数'}</h3>
                <ol>
                  {items.map((item, index) => {
                    if (item.kind === 'node') {
                      const { node } = item;
                      return (
                        <li key={`node-${node.id}-${index}`}>
                          <button
                            type="button"
                            aria-pressed={node.id === selectedNodeId}
                            className="rms-mobile-timeline-stop"
                            onClick={() => {
                              onSelectNode(node.id);
                              onSelectRoute(null);
                              if (!node.id.startsWith('link:')) onFlyToNode(node);
                            }}
                          >
                            <span className="rms-mobile-timeline-icon"><NodeKindIcon icon={node.icon ?? 'dot'} /></span>
                            <span className="rms-mobile-timeline-title">{node.name}</span>
                            {node.id.startsWith('link:') && <LinkReferenceBadge linkId={node.id} linkLabels={linkLabels} />}
                          </button>
                        </li>
                      );
                    }
                    const { edge } = item;
                    const from = nodeMap.get(edge.fromId);
                    const to = nodeMap.get(edge.toId);
                    return (
                      <li key={edge.id}>
                        <button
                          type="button"
                          aria-pressed={edge.id === selectedRouteId}
                          className="rms-mobile-timeline-leg"
                          onClick={() => {
                            onSelectRoute(edge.id);
                            onSelectNode(null);
                          }}
                        >
                          <span className="rms-mobile-timeline-icon">
                            {edge.loading
                              ? <Loader2 size={16} className="rms-spinner animate-spin" aria-hidden="true" />
                              : <ModeIcon mode={edge.mode} />}
                          </span>
                          <span className="rms-mobile-timeline-title">{from?.name ?? '?'} → {to?.name ?? '?'}</span>
                          <span className="rms-mobile-timeline-distance">{formatDistanceCompact(getEdgeDistanceKm(edge, nodeMap))}</span>
                          {edge.id.startsWith('link:') && <LinkReferenceBadge linkId={edge.id} linkLabels={linkLabels} />}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))
          ) : activeTab === 'nodes' ? (
          <>
            {!viewer && (
              <div className="rms-list-toolbar" role="toolbar" aria-label="目的地工具">
                {nodes.some((n) => !n.id.startsWith('link:')) && (
                  <>
                    <button
                      type="button"
                      onClick={onAutoLayoutLabels}
                      className="rms-nav-tool"
                      aria-label="标签智能避让"
                      title="根据路线切线与相邻点自动为全部地名挑选不压线的方位"
                    >
                      <Wand2 size={16} aria-hidden="true" />
                    </button>
                    {nodes.length > 1 && (
                      <button
                        type="button"
                        onClick={onSortNodesByDay}
                        className="rms-nav-tool"
                        aria-label="按天排序"
                        title="按天数（Day 1 ~ Day 20）自动排列目的地"
                      >
                        <ArrowUpDown size={16} aria-hidden="true" />
                      </button>
                    )}
                  </>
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
                          if (mobile && !isLinkNode) onFlyToNode(node);
                        }}
                        onDoubleClick={mobile ? undefined : () => onFlyToNode(node)}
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
                            title={node.name}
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
                                    type="button"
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
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteNode(node.id);
                                    }}
                                    className="rms-icon-btn is-danger rms-hover-actions"
                                    title="删除此目的地"
                                    aria-label="删除此目的地"
                                  >
                                    <Trash2 size={16} aria-hidden="true" />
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
            {!viewer && (
              <div className="rms-list-toolbar" role="toolbar" aria-label="路线工具">
                {routes.some((r) => !r.id.startsWith('link:')) && (
                  <>
                    <button
                      type="button"
                      onClick={onSortRoutesByDay}
                      className="rms-nav-tool"
                      aria-label="按天自动排序"
                      title="按天数与连接顺序自动排列全部路段（也可拖动每段微调顺序）"
                    >
                      <ArrowUpDown size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={onRefetchAllRoutes}
                      className="rms-nav-tool"
                      aria-label="重算全部轨迹"
                      title="清除路由缓存并重新规划全部路线"
                    >
                      <RefreshCw size={16} aria-hidden="true" />
                    </button>
                  </>
                )}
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
                  const routeTitle = `${from?.name ?? '?'} → ${to?.name ?? '?'}`;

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
                        draggable={canReorder && !mobile}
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
                          {canReorder && !mobile && (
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
                            <div className="rms-row-title" title={routeTitle}>
                              {routeTitle}
                            </div>
                            <div className="rms-row-meta">
                              <span>{formatDistanceCompact(distKm)}</span>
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
                                aria-label="上移一段"
                              >
                                <ChevronUp size={14} aria-hidden="true" />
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
                                aria-label="下移一段"
                              >
                                <ChevronDown size={14} aria-hidden="true" />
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
                            aria-label="删除此路段"
                          >
                            <Trash2 size={16} aria-hidden="true" />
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
