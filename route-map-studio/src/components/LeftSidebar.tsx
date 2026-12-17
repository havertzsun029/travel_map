import React, { useMemo, useState } from 'react';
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
  CalendarDays,
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  GripVertical,
  Check,
  Search,
} from 'lucide-react';
import type {
  LabelDirection,
  MapNode,
  RouteEdge,
  RouteMode,
  TransitOption,
  TransitPreference,
} from '../types';
import { directionToOffset } from '../presets/samples';
import { DAY_OPTIONS, DAY_PALETTE, ROUTE_MODE_META } from '../presets/mapStyle';
import {
  computeTripStats,
  formatDistance,
  formatDistanceCompact,
  getEdgeDistanceKm,
} from '../engine/distance';

interface LeftSidebarProps {
  viewer: boolean;
  nodes: MapNode[];
  routes: RouteEdge[];
  selectedNodeId: string | null;
  selectedRouteId: string | null;
  globalSmoothness: number;
  daysOverride?: number;
  colorByDay: boolean;
  onSelectNode: (id: string | null) => void;
  onSelectRoute: (id: string | null) => void;
  onUpdateNode: (id: string, patch: Partial<MapNode>) => void;
  onDeleteNode: (id: string) => void;
  onFlyToNode: (node: MapNode) => void;
  onStartConnectFrom: (nodeId: string) => void;
  onUpdateRoute: (id: string, patch: Partial<RouteEdge>, refetchRoad?: boolean) => void;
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

const ALL_MODES: RouteMode[] = ['transit', 'rail', 'walking', 'road', 'free-curve'];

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

function ModeIcon({ mode, className = 'w-3.5 h-3.5' }: { mode: RouteMode; className?: string }) {
  switch (mode) {
    case 'transit':
      return <BusFront className={`${className} text-[var(--ui-primary)]`} />;
    case 'rail':
      return <TrainFront className={`${className} text-[var(--ui-success)]`} />;
    case 'walking':
      return <Footprints className={`${className} text-[var(--ui-primary)]`} />;
    case 'free-curve':
      return <Sparkles className={`${className} text-[var(--ui-text-muted)]`} />;
    case 'road':
    default:
      return <RouteIcon className={`${className} text-[var(--ui-primary)]`} />;
  }
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  viewer,
  nodes,
  routes,
  selectedNodeId,
  selectedRouteId,
  globalSmoothness,
  daysOverride,
  colorByDay,
  onSelectNode,
  onSelectRoute,
  onUpdateNode,
  onDeleteNode,
  onFlyToNode,
  onStartConnectFrom,
  onUpdateRoute,
  onDeleteRoute,
  onMoveRoute,
  onSortRoutesByDay,
  onSortNodesByDay,
  onFetchTransitOptions,
  onSelectTransitOption,
  onRefetchAllRoutes,
}) => {
  const [activeTab, setActiveTab] = useState<'nodes' | 'routes'>('routes');
  const [dragRouteIdx, setDragRouteIdx] = useState<number | null>(null);
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode =
    !viewer && selectedNodeId && !selectedNodeId.startsWith('link:')
      ? nodeMap.get(selectedNodeId) ?? null
      : null;
  const selectedRoute =
    !viewer && selectedRouteId && !selectedRouteId.startsWith('link:')
      ? routes.find((r) => r.id === selectedRouteId) ?? null
      : null;

  const stats = useMemo(
    () => computeTripStats(nodes, routes, daysOverride),
    [nodes, routes, daysOverride]
  );

  const totalDistance = stats.totalDistanceKm < 20
    ? stats.totalDistanceKm.toFixed(1)
    : Math.round(stats.totalDistanceKm);

  const selectedTransitPref: TransitPreference = selectedRoute?.transitPreference ?? 'all';

  return (
    <aside id="studio-itinerary" className="flex h-full w-[272px] max-w-[calc(100vw-48px)] shrink-0 flex-col border-r border-[var(--ui-border)] bg-[var(--ui-surface)]">
      <div className="shrink-0 border-b border-[var(--ui-border)] px-3 py-2 tabular-nums">
        {stats.totalDays > 1 && stats.dayBreakdown.length > 0 ? (
          <details className="text-xs text-[var(--ui-text-muted)]">
            <summary className="cursor-pointer">
              {stats.totalDays} 天 · {totalDistance} km · {stats.stopCount} 站
            </summary>
            <div className="mt-1.5 flex gap-3 overflow-x-auto whitespace-nowrap pb-0.5 text-[11px]">
              {stats.dayBreakdown.map((d) => (
                <span key={d.day} className="inline-flex shrink-0 items-center gap-1">
                  {colorByDay && <span className="h-1.5 w-1.5 rounded-full"
                    style={{ background: DAY_PALETTE[(d.day - 1) % DAY_PALETTE.length].stroke }} />}
                  D{d.day} {formatDistanceCompact(d.distanceKm) || '0 km'}
                </span>
              ))}
            </div>
          </details>
        ) : (
          <div className="text-xs text-[var(--ui-text-muted)]">
            {stats.totalDays} 天 · {totalDistance} km · {stats.stopCount} 站
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="grid shrink-0 grid-cols-2 border-b border-[var(--ui-border)] text-xs">
        <button
          onClick={() => setActiveTab('nodes')}
          className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'nodes'
              ? 'border-[var(--ui-primary)] text-[var(--ui-primary)]'
              : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
          }`}
        >
          <MapPin className="w-3.5 h-3.5" />
          <span>目的地 ({nodes.length})</span>
        </button>
        <button
          onClick={() => setActiveTab('routes')}
          className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'routes'
              ? 'border-[var(--ui-primary)] text-[var(--ui-primary)]'
              : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
          }`}
        >
          <GitBranch className="w-3.5 h-3.5" />
          <span>路线段 ({routes.length})</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Selected Node Inspector */}
        {selectedNode && (
          <div className="p-3 bg-[var(--ui-surface-2)] border-b border-[var(--ui-border)] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--ui-primary)]">编辑选中目的地</span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => onStartConnectFrom(selectedNode.id)}
                  className="px-2 py-0.5 rounded-md bg-[var(--ui-accent-soft)] hover:bg-[var(--ui-accent-soft)] text-[var(--ui-primary)] text-[11px] transition"
                >
                  从此连线
                </button>
                <button
                  onClick={() => onDeleteNode(selectedNode.id)}
                  className="p-1 rounded-md hover:bg-[var(--ui-danger-soft)] text-[var(--ui-text-muted)] hover:text-[var(--ui-danger)] transition"
                  title="删除此目的地"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <input
              type="text"
              value={selectedNode.name}
              onChange={(e) => onUpdateNode(selectedNode.id, { name: e.target.value })}
              className="w-full bg-[var(--ui-surface-2)] border border-[var(--ui-border-strong)] rounded-md px-2.5 py-1.5 text-xs text-[var(--ui-text)] focus:outline-none focus:border-[var(--ui-primary)]"
              placeholder="显示地名"
            />

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => onUpdateNode(selectedNode.id, { tier: 'major' })}
                className={`flex-1 py-1 rounded-md text-xs flex items-center justify-center gap-1 border transition ${
                  selectedNode.tier === 'major'
                    ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
                    : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                }`}
              >
                <Star className="w-3 h-3 fill-current" />
                主要
              </button>
              <button
                onClick={() => onUpdateNode(selectedNode.id, { tier: 'minor' })}
                className={`flex-1 py-1 rounded-md text-xs flex items-center justify-center gap-1 border transition ${
                  selectedNode.tier === 'minor'
                    ? 'bg-[var(--ui-surface-3)] border-[var(--ui-border-strong)] text-[var(--ui-text)]'
                    : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                }`}
              >
                <Circle className="w-2.5 h-2.5 fill-current" />
                次要
              </button>
              <select
                value={selectedNode.day ?? ''}
                onChange={(e) =>
                  onUpdateNode(selectedNode.id, {
                    day: e.target.value ? parseInt(e.target.value, 10) : undefined,
                  })
                }
                className="bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-md px-2 py-1 text-xs text-[var(--ui-text)] focus:outline-none focus:border-[var(--ui-primary)]"
              >
                <option value="">不限天</option>
                {DAY_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    Day {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[10px] text-[var(--ui-text-muted)]">
              <label className="flex items-center gap-1 bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-md px-2 py-1">
                <span className="text-[var(--ui-text-muted)]">纬</span>
                <input
                  type="number"
                  step="0.0005"
                  value={Number(selectedNode.lat.toFixed(5))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) onUpdateNode(selectedNode.id, { lat: v });
                  }}
                  className="w-full bg-transparent text-[var(--ui-text)] font-mono focus:outline-none"
                />
              </label>
              <label className="flex items-center gap-1 bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-md px-2 py-1">
                <span className="text-[var(--ui-text-muted)]">经</span>
                <input
                  type="number"
                  step="0.0005"
                  value={Number(selectedNode.lng.toFixed(5))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) onUpdateNode(selectedNode.id, { lng: v });
                  }}
                  className="w-full bg-transparent text-[var(--ui-text)] font-mono focus:outline-none"
                />
              </label>
            </div>

            <div>
              <div className="text-[10px] text-[var(--ui-text-muted)] mb-1">标签方位（或直接拖动地图文字）</div>
              <div className="grid grid-cols-8 gap-1">
                {DIRECTIONS.map((d) => (
                  <button
                    key={d.dir}
                    title={d.title}
                    onClick={() => {
                      const { offset, anchor } = directionToOffset(
                        d.dir,
                        selectedNode.tier === 'major'
                      );
                      onUpdateNode(selectedNode.id, { labelOffset: offset, labelAnchor: anchor });
                    }}
                    className="py-1 rounded-md bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-3)] border border-[var(--ui-border)] text-xs text-[var(--ui-text)] hover:text-[var(--ui-primary)] transition"
                  >
                    {d.symbol}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Selected Route Inspector */}
        {selectedRoute && (
          <div className="p-3 bg-[var(--ui-surface-2)] border-b border-[var(--ui-border)] space-y-2.5 max-h-[56%] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[var(--ui-primary)] truncate">
                  {nodeMap.get(selectedRoute.fromId)?.name ?? '?'} →{' '}
                  {nodeMap.get(selectedRoute.toId)?.name ?? '?'}
                </div>
                <div className="text-[10px] text-[var(--ui-text-muted)] flex items-center gap-2 mt-0.5">
                  <span>{formatDistance(getEdgeDistanceKm(selectedRoute, nodeMap), 'zh')}</span>
                  {selectedRoute.transitSummary && (
                    <span className="px-1.5 py-0.2 rounded-md bg-[var(--ui-accent-soft)] text-[var(--ui-primary)] font-mono truncate max-w-[140px]">
                      {selectedRoute.transitSummary}
                    </span>
                  )}
                </div>
              </div>
              <button
                onClick={() => onDeleteRoute(selectedRoute.id)}
                className="p-1 rounded-md hover:bg-[var(--ui-danger-soft)] text-[var(--ui-text-muted)] hover:text-[var(--ui-danger)] transition shrink-0"
                title="删除此路段"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 5-Mode Selector + Day picker (Day 1 ~ Day 20) */}
            <div className="grid grid-cols-3 gap-1">
              {ALL_MODES.map((mode) => (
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
                      },
                      mode !== 'free-curve'
                    )
                  }
                  className={`py-1.5 px-1 rounded-md text-[11px] flex items-center justify-center gap-1 border transition ${
                    selectedRoute.mode === mode
                      ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)] font-medium'
                      : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                  }`}
                  title={ROUTE_MODE_META[mode].description}
                >
                  <ModeIcon mode={mode} className="w-3 h-3 shrink-0" />
                  <span className="truncate">{ROUTE_MODE_META[mode].shortLabel}</span>
                </button>
              ))}

              <select
                value={selectedRoute.day ?? ''}
                onChange={(e) =>
                  onUpdateRoute(selectedRoute.id, {
                    day: e.target.value ? parseInt(e.target.value, 10) : undefined,
                  })
                }
                className="bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-md px-1.5 py-1 text-[11px] text-[var(--ui-primary)] focus:outline-none focus:border-[var(--ui-primary)]"
              >
                <option value="">不限天</option>
                {DAY_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    Day {d}
                  </option>
                ))}
              </select>
            </div>

            {/* Public Transit Manual Selection & Customization Panel */}
            {selectedRoute.mode === 'transit' && !viewer && !selectedRoute.id.startsWith('link:') && (
              <div className="space-y-2 border-t border-[var(--ui-border)] pt-2">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-[var(--ui-primary)] font-medium">公共交通路线选择与修改</span>
                  {selectedRoute.viaPoints.length === 0 && (
                    <button
                      onClick={() =>
                        onFetchTransitOptions(selectedRoute.id, selectedTransitPref, false)
                      }
                      disabled={selectedRoute.loading}
                      className="flex items-center gap-1 text-[var(--ui-text-muted)] hover:text-[var(--ui-primary)] disabled:opacity-40 transition"
                      title="重新获取可选公共交通方案"
                    >
                      {selectedRoute.loading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Search className="w-3 h-3" />
                      )}
                      <span>查候选方案</span>
                    </button>
                  )}
                </div>

                {/* Transit Sub-Mode Filter Pills */}
                <div className="grid grid-cols-4 gap-1">
                  {TRANSIT_PREFS.map((pref) => {
                    const active = selectedTransitPref === pref.id;
                    return (
                      <button
                        key={pref.id}
                        onClick={() =>
                          onFetchTransitOptions(selectedRoute.id, pref.id, true)
                        }
                        disabled={selectedRoute.loading}
                        className={`py-1 rounded-md text-[10px] border transition ${
                          active
                            ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)] font-medium'
                            : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                        }`}
                      >
                        {pref.label}
                      </button>
                    );
                  })}
                </div>

                {/* Candidate Transit Itineraries */}
                {selectedRoute.viaPoints.length > 0 ? (
                  <div className="text-[10px] text-[var(--ui-text-muted)] leading-relaxed">
                    已添加 {selectedRoute.viaPoints.length} 个途经控制点（按分段自动衔接）。如需浏览直达候选方案，可先清除途经点。
                  </div>
                ) : selectedRoute.loading ? (
                  <div className="py-2 flex items-center justify-center gap-1.5 text-[11px] text-[var(--ui-text-muted)]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--ui-primary)]" />
                    <span>正在查询可选公交/地铁方案…</span>
                  </div>
                ) : selectedRoute.transitOptions && selectedRoute.transitOptions.length > 0 ? (
                  <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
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
                          className={`w-full text-left px-2 py-1.5 rounded-md border transition flex items-center justify-between gap-2 ${
                            isPicked
                              ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
                              : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text)] hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-surface-2)]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1 flex-wrap">
                              {modeTags.map((tag) => (
                                <span
                                  key={tag}
                                  className="text-[9px] px-1 py-0.2 rounded-md bg-[var(--ui-surface-3)] text-[var(--ui-text)] shrink-0"
                                >
                                  {tag}
                                </span>
                              ))}
                              <span className="text-[11px] font-medium font-mono truncate">
                                {opt.summary}
                              </span>
                            </div>
                            <div className="text-[10px] text-[var(--ui-text-muted)] mt-0.5">
                              约 {opt.durationMin} 分 ·{' '}
                              {opt.transfers === 0 ? '直达' : `换乘 ${opt.transfers} 次`} ·{' '}
                              {formatDistanceCompact(opt.distanceKm)}
                            </div>
                          </div>
                          {isPicked && (
                            <Check className="w-3.5 h-3.5 text-[var(--ui-primary)] shrink-0" />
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
                    className="w-full py-1.5 rounded-md bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-3)] border border-[var(--ui-border)] text-[11px] text-[var(--ui-text)] hover:text-[var(--ui-primary)] transition"
                  >
                    点击查找并手动挑选可选线路方案
                  </button>
                ) : (
                  <div className="text-[10px] text-[var(--ui-text-muted)] leading-relaxed">
                    暂无更多实时候选方案，可切换上方偏好，或双击地图路线插入控制点手动改道。
                  </div>
                )}

                {/* Manual Route Summary Label Override */}
                <div className="flex items-center gap-1.5 pt-0.5">
                  <span className="text-[10px] text-[var(--ui-text-muted)] shrink-0">线路名</span>
                  <input
                    type="text"
                    value={selectedRoute.transitSummary ?? ''}
                    onChange={(e) =>
                      onUpdateRoute(selectedRoute.id, {
                        transitSummary: e.target.value || undefined,
                      })
                    }
                    placeholder="手动填写线路（如 城巴 260 / 港岛线）"
                    className="flex-1 min-w-0 bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-md px-2 py-1 text-[11px] text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none focus:border-[var(--ui-primary)]"
                  />
                </div>
              </div>
            )}

            {selectedRoute.error && (
              <div className="text-[10px] text-[var(--ui-primary)] bg-[var(--ui-accent-soft)] border border-[var(--ui-primary)] rounded-md px-2 py-1">
                {selectedRoute.error}
              </div>
            )}

            {selectedRoute.mode !== 'free-curve' ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[var(--ui-text-muted)]">
                  <span>单段有机平滑度</span>
                  <span className="font-mono text-[var(--ui-text)]">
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
                  className="w-full accent-[var(--ui-primary)]"
                />
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[var(--ui-text-muted)]">
                  <span>弧度弯曲</span>
                  <span className="font-mono text-[var(--ui-text)]">
                    {(selectedRoute.curveArch ?? 0.16).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={-0.55}
                  max={0.55}
                  step={0.02}
                  value={selectedRoute.curveArch ?? 0.16}
                  onChange={(e) =>
                    onUpdateRoute(selectedRoute.id, { curveArch: parseFloat(e.target.value) })
                  }
                  className="w-full accent-[var(--ui-primary)]"
                />
              </div>
            )}

            <div className="flex items-center justify-between text-[11px] text-[var(--ui-text-muted)] pt-0.5">
              <span>途径控制点：{selectedRoute.viaPoints.length} 个（双击路线新增）</span>
              {selectedRoute.viaPoints.length > 0 && (
                <button
                  onClick={() =>
                    onUpdateRoute(
                      selectedRoute.id,
                      { viaPoints: [] },
                      selectedRoute.mode !== 'free-curve'
                    )
                  }
                  className="text-[var(--ui-primary)] hover:text-[var(--ui-primary)]"
                >
                  清除
                </button>
              )}
            </div>
          </div>
        )}

        {/* List Content */}
        <div className="py-1">
          {activeTab === 'nodes' ? (
            <>
              {!viewer && nodes.length > 1 && (
                <div className="px-3 pb-1 flex justify-end">
                  <button
                    onClick={onSortNodesByDay}
                    className="flex items-center gap-1 text-[11px] text-[var(--ui-text-muted)] hover:text-[var(--ui-primary)] transition"
                    title="按天数（Day 1 ~ Day 20）自动排列目的地"
                  >
                    <ArrowUpDown className="w-3 h-3" />
                    <span>按天排序</span>
                  </button>
                </div>
              )}
              {nodes.length === 0 ? (
                <div className="text-center py-10 px-4 text-xs text-[var(--ui-text-muted)] space-y-2">
                  <Compass className="w-6 h-6 mx-auto text-[var(--ui-text-muted)]" />
                  <p>暂无目的地</p>
                  <p className="text-[11px] text-[var(--ui-text-muted)]">
                    在地图顶部搜索地铁站 / 景点，或点击底部「打点」落点
                  </p>
                </div>
              ) : (
                nodes.map((node) => {
                  const selected = node.id === selectedNodeId;
                  return (
                    <div
                      key={node.id}
                      onClick={() => {
                        onSelectNode(node.id);
                        onSelectRoute(null);
                      }}
                      onDoubleClick={() => onFlyToNode(node)}
                      className={`group flex items-center justify-between px-3 py-2 cursor-pointer transition border-b border-[var(--ui-border)] ${
                        selected
                          ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                          : 'bg-transparent hover:bg-[var(--ui-surface-2)] text-[var(--ui-text)]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`shrink-0 rounded-full ${
                            node.tier === 'major'
                              ? 'w-2.5 h-2.5 bg-[var(--ui-primary)]'
                              : 'w-1.5 h-1.5 bg-[var(--ui-primary)]'
                          }`}
                        />
                        <span
                          className={`truncate ${
                            node.tier === 'major'
                              ? 'text-xs font-medium text-[var(--ui-text)]'
                              : 'text-xs text-[var(--ui-text)]'
                          }`}
                        >
                          {node.name}
                        </span>
                        {node.day && (
                          <span className="text-[10px] px-1 py-0.2 rounded-md bg-[var(--ui-surface-3)] text-[var(--ui-text-muted)] shrink-0">
                            D{node.day}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        {node.id.startsWith('link:') ? (
                          <span className="text-xs text-[var(--ui-primary)]">共享</span>
                        ) : (
                          !viewer && (
                            <>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onUpdateNode(node.id, {
                                    tier: node.tier === 'major' ? 'minor' : 'major',
                                  });
                                }}
                                className={`px-1.5 py-0.5 rounded-md text-[10px] transition ${
                                  node.tier === 'major'
                                    ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-primary)]'
                                    : 'bg-[var(--ui-surface-3)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                                }`}
                              >
                                {node.tier === 'major' ? '主要' : '次要'}
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteNode(node.id);
                                }}
                                className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-[var(--ui-danger-soft)] text-[var(--ui-text-muted)] hover:text-[var(--ui-danger)] transition"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          ) : (
            <>
              {!viewer && routes.some((r) => !r.id.startsWith('link:')) && (
                <div className="px-3 pb-1.5 flex items-center justify-between gap-2">
                  <button
                    onClick={onSortRoutesByDay}
                    className="flex items-center gap-1 text-[11px] text-[var(--ui-primary)] hover:text-[var(--ui-primary)] transition"
                    title="按天数与连接顺序自动排列全部路段（也可拖动每段微调顺序）"
                  >
                    <ArrowUpDown className="w-3 h-3" />
                    <span>按天自动排序</span>
                  </button>
                  <button
                    onClick={onRefetchAllRoutes}
                    className="flex items-center gap-1 text-[11px] text-[var(--ui-text-muted)] hover:text-[var(--ui-primary)] transition"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>重算全部轨迹</span>
                  </button>
                </div>
              )}
              {routes.length === 0 ? (
                <div className="text-center py-10 px-4 text-xs text-[var(--ui-text-muted)] space-y-2">
                  <RouteIcon className="w-6 h-6 mx-auto text-[var(--ui-text-muted)]" />
                  <p>暂无连线</p>
                  <p className="text-[11px] text-[var(--ui-text-muted)]">
                    点击底部「连线」并选择公交/铁路/步行/公路，依次点击两站即可
                  </p>
                </div>
              ) : (
                routes.map((edge, idx) => {
                  const from = nodeMap.get(edge.fromId);
                  const to = nodeMap.get(edge.toId);
                  const selected = edge.id === selectedRouteId;
                  const isLink = edge.id.startsWith('link:');
                  const canReorder = !viewer && !isLink;
                  const canMoveUp = canReorder && idx > 0 && !routes[idx - 1]?.id.startsWith('link:');
                  const canMoveDown =
                    canReorder && idx < routes.length - 1 && !routes[idx + 1]?.id.startsWith('link:');
                  const distKm = getEdgeDistanceKm(edge, nodeMap);
                  const prevDay = idx > 0 ? routes[idx - 1].day : undefined;
                  const showDayHeader =
                    (edge.day !== undefined || idx > 0) &&
                    (idx === 0 ? edge.day !== undefined : edge.day !== prevDay);
                  const isDragging = dragRouteIdx === idx;
                  const isDropTarget =
                    canReorder && dropTargetIdx === idx && dragRouteIdx !== null && dragRouteIdx !== idx;

                  return (
                    <React.Fragment key={edge.id}>
                      {showDayHeader && (
                        <div className="px-2 pt-2 pb-0.5 flex items-center gap-1.5 text-[10px] text-[var(--ui-text-muted)]">
                          <span className="font-medium text-[var(--ui-primary)]">
                            {edge.day ? `Day ${edge.day}` : '未分配天数'}
                          </span>
                          <div className="flex-1 h-px bg-[var(--ui-surface-3)]" />
                        </div>
                      )}
                      <div
                        draggable={canReorder}
                        onDragStart={(e) => {
                          if (!canReorder) {
                            e.preventDefault();
                            return;
                          }
                          setDragRouteIdx(idx);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', String(idx));
                        }}
                        onDragOver={(e) => {
                          if (!canReorder || dragRouteIdx === null) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dropTargetIdx !== idx) setDropTargetIdx(idx);
                        }}
                        onDragLeave={() => {
                          if (dropTargetIdx === idx) setDropTargetIdx(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (canReorder && dragRouteIdx !== null && dragRouteIdx !== idx) {
                            onMoveRoute(dragRouteIdx, idx);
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
                        className={`group flex items-center justify-between px-3 py-2 cursor-pointer transition border-b border-[var(--ui-border)] ${
                          selected
                            ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-text)]'
                            : 'bg-transparent hover:bg-[var(--ui-surface-2)] text-[var(--ui-text)]'
                        } ${isDragging ? 'opacity-45' : ''} ${
                          isDropTarget ? 'shadow-[inset_0_2px_var(--ui-primary)]' : ''
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {canReorder && (
                            <span
                              className="text-[var(--ui-text-muted)] group-hover:text-[var(--ui-text)] cursor-grab active:cursor-grabbing shrink-0"
                              title="拖动调整路线顺序"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {edge.loading ? (
                            <Loader2 className="w-3.5 h-3.5 text-[var(--ui-primary)] animate-spin shrink-0" />
                          ) : (
                            <ModeIcon mode={edge.mode} className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs truncate">
                              {from?.name ?? '?'} → {to?.name ?? '?'}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-[var(--ui-text-muted)] mt-0.5">
                              {edge.day && (
                                <span className="text-[var(--ui-primary)] font-medium">D{edge.day}</span>
                              )}
                              <span>{formatDistanceCompact(distKm)}</span>
                              {edge.transitSummary && (
                                <span className="px-1 rounded-md bg-[var(--ui-surface-3)] text-[var(--ui-text)] font-mono truncate max-w-[90px]">
                                  {edge.transitSummary}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {isLink ? (
                          <span className="text-xs text-[var(--ui-primary)] shrink-0">共享</span>
                        ) : (
                          !viewer && (
                            <div className="flex items-center gap-0.5 shrink-0">
                              <div
                                className={`flex flex-col ${
                                  selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                                } transition`}
                              >
                                <button
                                  type="button"
                                  disabled={!canMoveUp}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onMoveRoute(idx, idx - 1);
                                  }}
                                  className="p-0.5 rounded-md hover:bg-[var(--ui-surface-3)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] disabled:opacity-25 disabled:pointer-events-none"
                                  title="上移一段"
                                >
                                  <ChevronUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!canMoveDown}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onMoveRoute(idx, idx + 1);
                                  }}
                                  className="p-0.5 rounded-md hover:bg-[var(--ui-surface-3)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] disabled:opacity-25 disabled:pointer-events-none"
                                  title="下移一段"
                                >
                                  <ChevronDown className="w-3 h-3" />
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteRoute(edge.id);
                                }}
                                className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-[var(--ui-danger-soft)] text-[var(--ui-text-muted)] hover:text-[var(--ui-danger)] transition shrink-0"
                                title="删除此路段"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )
                        )}
                      </div>
                    </React.Fragment>
                  );
                })
              )}
            </>
          )}
        </div>
      </div>
    </aside>
  );
};
