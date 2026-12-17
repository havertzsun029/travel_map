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
  Milestone,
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
      return <BusFront className={`${className} text-amber-300`} />;
    case 'rail':
      return <TrainFront className={`${className} text-emerald-300`} />;
    case 'walking':
      return <Footprints className={`${className} text-sky-300`} />;
    case 'free-curve':
      return <Sparkles className={`${className} text-pink-300`} />;
    case 'road':
    default:
      return <RouteIcon className={`${className} text-amber-200`} />;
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

  const selectedTransitPref: TransitPreference = selectedRoute?.transitPreference ?? 'all';

  return (
    <aside className="w-[308px] h-full bg-[#111114] border-r border-zinc-800/80 flex flex-col shrink-0 z-10">
      {/* Trip Summary Header Card (Days + Total Distance + Per-Day Breakdown) */}
      <div className="p-3 border-b border-zinc-800/80 bg-zinc-950/60 space-y-2">
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div className="bg-zinc-900/90 border border-zinc-800/80 rounded-lg py-1.5 px-1">
            <div className="text-[10px] text-zinc-500 flex items-center justify-center gap-1">
              <CalendarDays className="w-3 h-3 text-amber-300/80" />
              <span>行程天数</span>
            </div>
            <div className="text-sm font-semibold text-amber-100 mt-0.5">
              {stats.totalDays} <span className="text-[10px] font-normal text-zinc-400">天</span>
            </div>
          </div>

          <div className="bg-zinc-900/90 border border-zinc-800/80 rounded-lg py-1.5 px-1">
            <div className="text-[10px] text-zinc-500 flex items-center justify-center gap-1">
              <Milestone className="w-3 h-3 text-amber-300/80" />
              <span>总里程</span>
            </div>
            <div className="text-sm font-semibold text-amber-100 mt-0.5 truncate">
              {stats.totalDistanceKm < 20
                ? stats.totalDistanceKm.toFixed(1)
                : Math.round(stats.totalDistanceKm)}{' '}
              <span className="text-[10px] font-normal text-zinc-400">km</span>
            </div>
          </div>

          <div className="bg-zinc-900/90 border border-zinc-800/80 rounded-lg py-1.5 px-1">
            <div className="text-[10px] text-zinc-500 flex items-center justify-center gap-1">
              <MapPin className="w-3 h-3 text-amber-300/80" />
              <span>目的地</span>
            </div>
            <div className="text-sm font-semibold text-zinc-100 mt-0.5">
              {stats.stopCount} <span className="text-[10px] font-normal text-zinc-400">站</span>
            </div>
          </div>
        </div>

        {/* Per-day distance pills */}
        {stats.dayBreakdown.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5 max-h-16 overflow-y-auto">
            {stats.dayBreakdown.map((d) => {
              const col = DAY_PALETTE[(d.day - 1) % DAY_PALETTE.length].stroke;
              return (
                <span
                  key={d.day}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-300"
                >
                  {colorByDay && (
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ background: col }}
                    />
                  )}
                  <span className="text-amber-200/90 font-medium">D{d.day}</span>
                  <span className="text-zinc-400">{formatDistanceCompact(d.distanceKm)}</span>
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-2 border-b border-zinc-800/80 text-xs">
        <button
          onClick={() => setActiveTab('nodes')}
          className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'nodes'
              ? 'border-amber-300 text-amber-100 bg-zinc-900/40'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <MapPin className="w-3.5 h-3.5" />
          <span>目的地 ({nodes.length})</span>
        </button>
        <button
          onClick={() => setActiveTab('routes')}
          className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === 'routes'
              ? 'border-amber-300 text-amber-100 bg-zinc-900/40'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <GitBranch className="w-3.5 h-3.5" />
          <span>路线段 ({routes.length})</span>
        </button>
      </div>

      {/* Selected Node Inspector */}
      {selectedNode && (
        <div className="p-3 bg-zinc-900/70 border-b border-zinc-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-amber-200/90">编辑选中目的地</span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => onStartConnectFrom(selectedNode.id)}
                className="px-2 py-0.5 rounded bg-amber-300/15 hover:bg-amber-300/25 text-amber-200 text-[11px] transition"
              >
                从此连线
              </button>
              <button
                onClick={() => onDeleteNode(selectedNode.id)}
                className="p-1 rounded hover:bg-red-500/20 text-zinc-400 hover:text-red-300 transition"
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
            className="w-full bg-zinc-950 border border-zinc-700/80 rounded-md px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-amber-300/70"
            placeholder="显示地名"
          />

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => onUpdateNode(selectedNode.id, { tier: 'major' })}
              className={`flex-1 py-1 rounded-md text-xs flex items-center justify-center gap-1 border transition ${
                selectedNode.tier === 'major'
                  ? 'bg-amber-300/20 border-amber-300/60 text-amber-100'
                  : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Star className="w-3 h-3 fill-current" />
              主要
            </button>
            <button
              onClick={() => onUpdateNode(selectedNode.id, { tier: 'minor' })}
              className={`flex-1 py-1 rounded-md text-xs flex items-center justify-center gap-1 border transition ${
                selectedNode.tier === 'minor'
                  ? 'bg-zinc-700/60 border-zinc-500 text-zinc-100'
                  : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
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
              className="bg-zinc-950 border border-zinc-800 rounded-md px-2 py-1 text-xs text-zinc-200 focus:outline-none focus:border-amber-300/60"
            >
              <option value="">不限天</option>
              {DAY_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  Day {d}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[10px] text-zinc-400">
            <label className="flex items-center gap-1 bg-zinc-950 border border-zinc-800/80 rounded px-2 py-1">
              <span className="text-zinc-500">纬</span>
              <input
                type="number"
                step="0.0005"
                value={Number(selectedNode.lat.toFixed(5))}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) onUpdateNode(selectedNode.id, { lat: v });
                }}
                className="w-full bg-transparent text-zinc-200 font-mono focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-1 bg-zinc-950 border border-zinc-800/80 rounded px-2 py-1">
              <span className="text-zinc-500">经</span>
              <input
                type="number"
                step="0.0005"
                value={Number(selectedNode.lng.toFixed(5))}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) onUpdateNode(selectedNode.id, { lng: v });
                }}
                className="w-full bg-transparent text-zinc-200 font-mono focus:outline-none"
              />
            </label>
          </div>

          <div>
            <div className="text-[10px] text-zinc-400 mb-1">标签方位（或直接拖动地图文字）</div>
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
                  className="py-1 rounded bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 hover:text-amber-200 transition"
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
        <div className="p-3 bg-zinc-900/70 border-b border-zinc-800 space-y-2.5 max-h-[56%] overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-sky-300 truncate">
                {nodeMap.get(selectedRoute.fromId)?.name ?? '?'} →{' '}
                {nodeMap.get(selectedRoute.toId)?.name ?? '?'}
              </div>
              <div className="text-[10px] text-zinc-400 flex items-center gap-2 mt-0.5">
                <span>{formatDistance(getEdgeDistanceKm(selectedRoute, nodeMap), 'zh')}</span>
                {selectedRoute.transitSummary && (
                  <span className="px-1.5 py-0.2 rounded bg-amber-300/15 text-amber-200 font-mono truncate max-w-[140px]">
                    {selectedRoute.transitSummary}
                  </span>
                )}
              </div>
            </div>
            <button
              onClick={() => onDeleteRoute(selectedRoute.id)}
              className="p-1 rounded hover:bg-red-500/20 text-zinc-400 hover:text-red-300 transition shrink-0"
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
                    ? 'bg-amber-300/20 border-amber-300/60 text-amber-100 font-medium'
                    : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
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
              className="bg-zinc-950 border border-zinc-800 rounded-md px-1.5 py-1 text-[11px] text-amber-100 focus:outline-none focus:border-amber-300/60"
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
            <div className="rounded-lg bg-zinc-950/80 border border-zinc-800/90 p-2 space-y-2">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-amber-200/90 font-medium">公共交通路线选择与修改</span>
                {selectedRoute.viaPoints.length === 0 && (
                  <button
                    onClick={() =>
                      onFetchTransitOptions(selectedRoute.id, selectedTransitPref, false)
                    }
                    disabled={selectedRoute.loading}
                    className="flex items-center gap-1 text-zinc-400 hover:text-amber-200 disabled:opacity-40 transition"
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
                      className={`py-1 rounded text-[10px] border transition ${
                        active
                          ? 'bg-amber-300/20 border-amber-300/60 text-amber-100 font-medium'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {pref.label}
                    </button>
                  );
                })}
              </div>

              {/* Candidate Transit Itineraries */}
              {selectedRoute.viaPoints.length > 0 ? (
                <div className="text-[10px] text-zinc-400 leading-relaxed">
                  已添加 {selectedRoute.viaPoints.length} 个途经控制点（按分段自动衔接）。如需浏览直达候选方案，可先清除途经点。
                </div>
              ) : selectedRoute.loading ? (
                <div className="py-2 flex items-center justify-center gap-1.5 text-[11px] text-zinc-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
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
                            ? 'bg-amber-300/15 border-amber-300/60 text-amber-100'
                            : 'bg-zinc-900/70 border-zinc-800/80 text-zinc-300 hover:border-zinc-600 hover:bg-zinc-900'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1 flex-wrap">
                            {modeTags.map((tag) => (
                              <span
                                key={tag}
                                className="text-[9px] px-1 py-0.2 rounded bg-zinc-800 text-zinc-300 shrink-0"
                              >
                                {tag}
                              </span>
                            ))}
                            <span className="text-[11px] font-medium font-mono truncate">
                              {opt.summary}
                            </span>
                          </div>
                          <div className="text-[10px] text-zinc-500 mt-0.5">
                            约 {opt.durationMin} 分 ·{' '}
                            {opt.transfers === 0 ? '直达' : `换乘 ${opt.transfers} 次`} ·{' '}
                            {formatDistanceCompact(opt.distanceKm)}
                          </div>
                        </div>
                        {isPicked && (
                          <Check className="w-3.5 h-3.5 text-amber-300 shrink-0" />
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
                  className="w-full py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 hover:text-amber-100 transition"
                >
                  点击查找并手动挑选可选线路方案
                </button>
              ) : (
                <div className="text-[10px] text-zinc-500 leading-relaxed">
                  暂无更多实时候选方案，可切换上方偏好，或双击地图路线插入控制点手动改道。
                </div>
              )}

              {/* Manual Route Summary Label Override */}
              <div className="flex items-center gap-1.5 pt-0.5">
                <span className="text-[10px] text-zinc-500 shrink-0">线路名</span>
                <input
                  type="text"
                  value={selectedRoute.transitSummary ?? ''}
                  onChange={(e) =>
                    onUpdateRoute(selectedRoute.id, {
                      transitSummary: e.target.value || undefined,
                    })
                  }
                  placeholder="手动填写线路（如 城巴 260 / 港岛线）"
                  className="flex-1 min-w-0 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-300/60"
                />
              </div>
            </div>
          )}

          {selectedRoute.error && (
            <div className="text-[10px] text-amber-300/80 bg-amber-500/10 border border-amber-400/20 rounded px-2 py-1">
              {selectedRoute.error}
            </div>
          )}

          {selectedRoute.mode !== 'free-curve' ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>单段有机平滑度</span>
                <span className="font-mono text-zinc-200">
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
                className="w-full accent-amber-300"
              />
            </div>
          ) : (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>弧度弯曲</span>
                <span className="font-mono text-zinc-200">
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
                className="w-full accent-sky-400"
              />
            </div>
          )}

          <div className="flex items-center justify-between text-[11px] text-zinc-500 pt-0.5">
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
                className="text-amber-300/80 hover:text-amber-200"
              >
                清除
              </button>
            )}
          </div>
        </div>
      )}

      {/* List Content */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {activeTab === 'nodes' ? (
          <>
            {!viewer && nodes.length > 1 && (
              <div className="px-1 pb-1 flex justify-end">
                <button
                  onClick={onSortNodesByDay}
                  className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-amber-200 transition"
                  title="按天数（Day 1 ~ Day 20）自动排列目的地"
                >
                  <ArrowUpDown className="w-3 h-3" />
                  <span>按天排序</span>
                </button>
              </div>
            )}
            {nodes.length === 0 ? (
              <div className="text-center py-10 px-4 text-xs text-zinc-500 space-y-2">
                <Compass className="w-6 h-6 mx-auto text-zinc-600" />
                <p>暂无目的地</p>
                <p className="text-[11px] text-zinc-600">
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
                    className={`group flex items-center justify-between px-2.5 py-2 rounded-lg cursor-pointer transition border ${
                      selected
                        ? 'bg-amber-300/12 border-amber-300/40 text-zinc-100'
                        : 'bg-transparent border-transparent hover:bg-zinc-900/80 text-zinc-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`shrink-0 rounded-full ${
                          node.tier === 'major'
                            ? 'w-2.5 h-2.5 bg-amber-200 shadow-[0_0_8px_#f3a845]'
                            : 'w-1.5 h-1.5 bg-amber-300/80'
                        }`}
                      />
                      <span
                        className={`truncate ${
                          node.tier === 'major'
                            ? 'text-xs font-medium text-white'
                            : 'text-xs text-zinc-300'
                        }`}
                      >
                        {node.name}
                      </span>
                      {node.day && (
                        <span className="text-[10px] px-1 py-0.2 rounded bg-zinc-800/90 text-zinc-400 shrink-0">
                          D{node.day}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {node.id.startsWith('link:') ? (
                        <span className="text-xs text-amber-200">共享</span>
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
                              className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                                node.tier === 'major'
                                  ? 'bg-amber-300/20 text-amber-200'
                                  : 'bg-zinc-800/80 text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {node.tier === 'major' ? '主要' : '次要'}
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteNode(node.id);
                              }}
                              className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-500/20 text-zinc-500 hover:text-red-300 transition"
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
              <div className="px-1 pb-1.5 flex items-center justify-between gap-2">
                <button
                  onClick={onSortRoutesByDay}
                  className="flex items-center gap-1 text-[11px] text-amber-200/85 hover:text-amber-100 transition"
                  title="按天数与连接顺序自动排列全部路段（也可拖动每段微调顺序）"
                >
                  <ArrowUpDown className="w-3 h-3" />
                  <span>按天自动排序</span>
                </button>
                <button
                  onClick={onRefetchAllRoutes}
                  className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-amber-200 transition"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>重算全部轨迹</span>
                </button>
              </div>
            )}
            {routes.length === 0 ? (
              <div className="text-center py-10 px-4 text-xs text-zinc-500 space-y-2">
                <RouteIcon className="w-6 h-6 mx-auto text-zinc-600" />
                <p>暂无连线</p>
                <p className="text-[11px] text-zinc-600">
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
                      <div className="px-2 pt-2 pb-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500">
                        <span className="font-medium text-amber-200/75">
                          {edge.day ? `Day ${edge.day}` : '未分配天数'}
                        </span>
                        <div className="flex-1 h-px bg-zinc-800/80" />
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
                      className={`group flex items-center justify-between px-1.5 py-2 rounded-lg cursor-pointer transition border ${
                        selected
                          ? 'bg-sky-400/12 border-sky-400/40 text-zinc-100'
                          : 'bg-transparent border-transparent hover:bg-zinc-900/80 text-zinc-300'
                      } ${isDragging ? 'opacity-45' : ''} ${
                        isDropTarget ? 'border-t-2 border-t-amber-300' : ''
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {canReorder && (
                          <span
                            className="text-zinc-600 group-hover:text-zinc-400 cursor-grab active:cursor-grabbing shrink-0"
                            title="拖动调整路线顺序"
                          >
                            <GripVertical className="w-3.5 h-3.5" />
                          </span>
                        )}
                        {edge.loading ? (
                          <Loader2 className="w-3.5 h-3.5 text-amber-300 animate-spin shrink-0" />
                        ) : (
                          <ModeIcon mode={edge.mode} className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs truncate">
                            {from?.name ?? '?'} → {to?.name ?? '?'}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] text-zinc-500 mt-0.5">
                            {edge.day && (
                              <span className="text-amber-200/80 font-medium">D{edge.day}</span>
                            )}
                            <span>{formatDistanceCompact(distKm)}</span>
                            {edge.transitSummary && (
                              <span className="px-1 rounded bg-zinc-800 text-zinc-300 font-mono truncate max-w-[90px]">
                                {edge.transitSummary}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {isLink ? (
                        <span className="text-xs text-amber-200 shrink-0">共享</span>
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
                                className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-zinc-200 disabled:opacity-25 disabled:pointer-events-none"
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
                                className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-zinc-200 disabled:opacity-25 disabled:pointer-events-none"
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
                              className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-500/20 text-zinc-500 hover:text-red-300 transition shrink-0"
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
    </aside>
  );
};
