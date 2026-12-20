import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Anchor,
  ArrowLeftRight,
  BusFront,
  ChevronDown,
  ChevronRight,
  Circle,
  Flag,
  Footprints,
  GitBranch,
  Layers,
  LocateFixed,
  MapPin,
  MousePointer2,
  Plane,
  Route as RouteIcon,
  Search,
  Sparkles,
  Star,
  Target,
  TrainFront,
  Trash2,
  X,
} from 'lucide-react';
import type { LabelDirection, MapNode, NodeIcon, RouteEdge, RouteMode } from '../types';
import {
  DAY_OPTIONS,
  NODE_ICON_META,
  NODE_ICON_ORDER,
  ROUTE_MODE_META,
  ROUTE_MODE_ORDER,
} from '../presets/mapStyle';
import { formatDistance, formatDistanceCompact, getEdgeDistanceKm } from '../engine/distance';
import { directionToOffset } from '../presets/samples';
import type { LeftSidebarProps } from './LeftSidebar';
import { TransitChoices } from './TransitChoices';
import './editor-inspector.css';

export type EditorContextProps = {
  nodes: MapNode[];
  routes: RouteEdge[];
  selectedNodeId: string | null;
  selectedRouteId: string | null;
  onSelectNode: (id: string | null) => void;
  onSelectRoute: (id: string | null) => void;
  onUpdateNode: (id: string, patch: Partial<MapNode>, recordUndo?: boolean) => void;
  onUpdateRoute: (id: string, patch: Partial<RouteEdge>, refetch?: boolean, recordUndo?: boolean) => void;
  onLocate: (id: string, kind: 'node' | 'route') => void;
  showOverlays: boolean;
  onShowOverlays: (v: boolean) => void;
  childCount: number;
  actions: Pick<
    LeftSidebarProps,
    | 'onCommitNodeCoords'
    | 'onDeleteNode'
    | 'onStartConnectFrom'
    | 'onReverseRoute'
    | 'onDeleteRoute'
    | 'onFetchTransitOptions'
    | 'onSelectTransitOption'
    | 'globalSmoothness'
  >;
};

interface EditorInspectorProps {
  mode: 'layers' | 'object';
  editor: EditorContextProps;
}

function isEditableId(id: string | null): id is string {
  return typeof id === 'string' && id.length > 0 && !id.startsWith('link:');
}

function safeEdgeDistanceKm(route: RouteEdge, nodeMap: Map<string, MapNode>): number {
  const hasRawCoords = Array.isArray(route.rawCoords);
  const hasViaPoints = Array.isArray(route.viaPoints);
  if (hasRawCoords && hasViaPoints) return getEdgeDistanceKm(route, nodeMap);
  return getEdgeDistanceKm(
    {
      ...route,
      rawCoords: hasRawCoords ? route.rawCoords : [],
      viaPoints: hasViaPoints ? route.viaPoints : [],
    },
    nodeMap
  );
}

function NodeKindIcon({ icon, size = 15 }: { icon: NodeIcon; size?: number }) {
  switch (icon) {
    case 'airport':
      return <Plane size={size} aria-hidden="true" />;
    case 'station':
      return <TrainFront size={size} aria-hidden="true" />;
    case 'port':
      return <Anchor size={size} aria-hidden="true" />;
    case 'start':
      return <Flag size={size} aria-hidden="true" />;
    case 'end':
      return <Target size={size} aria-hidden="true" />;
    case 'dot':
    default:
      return <Circle size={size} className="fill-current" aria-hidden="true" />;
  }
}

function ModeIcon({ mode, size = 15 }: { mode: RouteMode; size?: number }) {
  switch (mode) {
    case 'transit':
      return <BusFront size={size} aria-hidden="true" />;
    case 'rail':
      return <TrainFront size={size} aria-hidden="true" />;
    case 'walking':
      return <Footprints size={size} aria-hidden="true" />;
    case 'free-curve':
      return <Sparkles size={size} aria-hidden="true" />;
    case 'flight':
      return <Plane size={size} aria-hidden="true" />;
    case 'road':
    default:
      return <RouteIcon size={size} aria-hidden="true" />;
  }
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

const LayersInspector: React.FC<{ editor: EditorContextProps }> = ({ editor }) => {
  const [query, setQuery] = useState('');
  const [nodesOpen, setNodesOpen] = useState(true);
  const [routesOpen, setRoutesOpen] = useState(true);
  const needle = query.trim().toLowerCase();
  const nodeMap = useMemo(
    () => new Map(editor.nodes.map((node) => [node.id, node])),
    [editor.nodes]
  );
  const localNodes = useMemo(
    () => editor.nodes.filter((node) => isEditableId(node.id)),
    [editor.nodes]
  );
  const localRoutes = useMemo(
    () => editor.routes.filter((route) => isEditableId(route.id)),
    [editor.routes]
  );
  const filteredNodes = useMemo(() => {
    if (!needle) return localNodes;
    return localNodes.filter((node) => {
      const day = node.day ? `d${node.day} day ${node.day}` : '';
      return `${node.name} ${day}`.toLowerCase().includes(needle);
    });
  }, [localNodes, needle]);
  const filteredRoutes = useMemo(() => {
    if (!needle) return localRoutes;
    return localRoutes.filter((route) => {
      const from = nodeMap.get(route.fromId)?.name ?? '';
      const to = nodeMap.get(route.toId)?.name ?? '';
      const mode = ROUTE_MODE_META[route.mode]?.label ?? '';
      const day = route.day ? `d${route.day} day ${route.day}` : '';
      return `${from} ${to} ${route.transitSummary ?? ''} ${mode} ${day}`
        .toLowerCase()
        .includes(needle);
    });
  }, [localRoutes, needle, nodeMap]);

  const selectNode = (id: string) => {
    editor.onSelectNode(id);
    editor.onSelectRoute(null);
  };
  const selectRoute = (id: string) => {
    editor.onSelectRoute(id);
    editor.onSelectNode(null);
  };
  const hasContent = localNodes.length > 0 || localRoutes.length > 0;

  return (
    <div className="ei-root">
      <label className="ei-overlay-row">
        <span className="ei-overlay-copy">
          <span className="ei-overlay-title">子项目路线</span>
          <span className="ei-overlay-hint">
            放大时显示{editor.childCount > 0 ? ` · ${editor.childCount} 个子项目` : ''}
          </span>
        </span>
        <input
          type="checkbox"
          className="rms-checkbox"
          checked={editor.showOverlays}
          onChange={(e) => editor.onShowOverlays(e.target.checked)}
        />
      </label>

      {hasContent && (
        <div className="ei-filter">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            className="ei-filter-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="筛选地点或路线"
            aria-label="筛选地点或路线"
          />
          {query && (
            <button
              type="button"
              className="ei-filter-clear"
              title="清除筛选"
              aria-label="清除筛选"
              onClick={() => setQuery('')}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {!hasContent ? (
        <div className="ei-empty">
          <Layers size={20} aria-hidden="true" />
          <p className="ei-empty-title">暂无地点或路线</p>
        </div>
      ) : (
        <>
          <section className="ei-group">
            <button
              type="button"
              className="ei-group-head"
              aria-expanded={nodesOpen}
              onClick={() => setNodesOpen((open) => !open)}
            >
              {nodesOpen ? (
                <ChevronDown size={14} aria-hidden="true" />
              ) : (
                <ChevronRight size={14} aria-hidden="true" />
              )}
              <span>地点</span>
              <span className="ei-group-count">
                {filteredNodes.length}
                {needle && filteredNodes.length !== localNodes.length
                  ? `/${localNodes.length}`
                  : ''}
              </span>
            </button>
            {nodesOpen && (
              <div className="ei-group-body">
                {filteredNodes.length === 0 ? (
                  <div className="ei-list-empty">{needle ? '无匹配地点' : '暂无地点'}</div>
                ) : (
                  <div className="ei-list" role="list">
                    {filteredNodes.map((node) => {
                      const selected = node.id === editor.selectedNodeId;
                      const icon = node.icon ?? 'dot';
                      return (
                        <div
                          key={node.id}
                          role="listitem"
                          className={`ei-row${selected ? ' is-selected' : ''}`}
                        >
                          <button
                            type="button"
                            className="ei-row-select"
                            onClick={() => selectNode(node.id)}
                            title={node.name}
                          >
                            <span className="ei-row-main">
                              {icon === 'dot' ? (
                                <span
                                  className={`ei-node-dot${node.tier === 'major' ? ' is-major' : ''}`}
                                  aria-hidden="true"
                                />
                              ) : (
                                <span className="ei-node-icon">
                                  <NodeKindIcon icon={icon} />
                                </span>
                              )}
                              <span
                                className={`ei-row-title${node.tier === 'major' ? ' is-major' : ''}${node.hideLabel ? ' is-hidden-label' : ''}`}
                              >
                                {node.name}
                              </span>
                              {node.day && <span className="ei-row-day">D{node.day}</span>}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="ei-row-action"
                            title={`定位地点「${node.name}」`}
                            aria-label={`定位地点 ${node.name}`}
                            onClick={() => editor.onLocate(node.id, 'node')}
                          >
                            <LocateFixed size={15} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="ei-group">
            <button
              type="button"
              className="ei-group-head"
              aria-expanded={routesOpen}
              onClick={() => setRoutesOpen((open) => !open)}
            >
              {routesOpen ? (
                <ChevronDown size={14} aria-hidden="true" />
              ) : (
                <ChevronRight size={14} aria-hidden="true" />
              )}
              <span>路线</span>
              <span className="ei-group-count">
                {filteredRoutes.length}
                {needle && filteredRoutes.length !== localRoutes.length
                  ? `/${localRoutes.length}`
                  : ''}
              </span>
            </button>
            {routesOpen && (
              <div className="ei-group-body">
                {filteredRoutes.length === 0 ? (
                  <div className="ei-list-empty">{needle ? '无匹配路线' : '暂无路线'}</div>
                ) : (
                  <div className="ei-list" role="list">
                    {filteredRoutes.map((route) => {
                      const selected = route.id === editor.selectedRouteId;
                      const fromName = nodeMap.get(route.fromId)?.name ?? '未知地点';
                      const toName = nodeMap.get(route.toId)?.name ?? '未知地点';
                      const distance = formatDistanceCompact(safeEdgeDistanceKm(route, nodeMap));
                      return (
                        <div
                          key={route.id}
                          role="listitem"
                          className={`ei-row ei-route-row${selected ? ' is-selected' : ''}`}
                        >
                          <button
                            type="button"
                            className="ei-row-select"
                            onClick={() => selectRoute(route.id)}
                            title={`${fromName} → ${toName}`}
                          >
                            <span className="ei-row-main">
                              <span className="ei-node-icon">
                                <ModeIcon mode={route.mode} />
                              </span>
                              <span className="ei-row-text">
                                <span className="ei-row-title">
                                  {fromName} → {toName}
                                </span>
                                <span className="ei-row-meta">
                                  {route.day && <span className="ei-row-day">D{route.day}</span>}
                                  {distance && <span>{distance}</span>}
                                  {route.transitSummary && (
                                    <span className="ei-row-summary">{route.transitSummary}</span>
                                  )}
                                </span>
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            className="ei-row-action"
                            title="定位路线"
                            aria-label={`定位路线 ${fromName} 到 ${toName}`}
                            onClick={() => editor.onLocate(route.id, 'route')}
                          >
                            <LocateFixed size={15} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};

const ObjectInspector: React.FC<{ editor: EditorContextProps }> = ({ editor }) => {
  const selectedNodeId = editor.selectedNodeId;
  const selectedRouteId = editor.selectedRouteId;
  const nodeMap = useMemo(
    () => new Map(editor.nodes.map((node) => [node.id, node])),
    [editor.nodes]
  );
  const selectedNode = useMemo(
    () =>
      isEditableId(selectedNodeId)
        ? editor.nodes.find((node) => node.id === selectedNodeId) ?? null
        : null,
    [editor.nodes, selectedNodeId]
  );
  const selectedRoute = useMemo(
    () =>
      !selectedNode && isEditableId(selectedRouteId)
        ? editor.routes.find((route) => route.id === selectedRouteId) ?? null
        : null,
    [editor.routes, selectedNode, selectedRouteId]
  );
  const nodeNameUndoRef = useRef<string | null>(null);
  const transitSummaryUndoRef = useRef<string | null>(null);

  useEffect(() => {
    nodeNameUndoRef.current = null;
    transitSummaryUndoRef.current = null;
  }, [selectedNodeId, selectedRouteId]);

  if (!selectedNode && !selectedRoute) {
    return (
      <div className="ei-empty">
        <MousePointer2 size={20} aria-hidden="true" />
        <p className="ei-empty-title">未选中对象</p>
        <p className="ei-empty-hint">在地图或图层中选中地点或路线</p>
      </div>
    );
  }

  if (selectedNode) {
    const node = selectedNode;
    return (
      <div className="ei-root ei-object">
        <div className="ei-object-head">
          <span className="ei-object-kind">
            <MapPin size={15} aria-hidden="true" />
            <span>地点</span>
          </span>
          <button
            type="button"
            className="rms-btn rms-btn-soft ei-locate-btn"
            title="在地图中定位此地点"
            onClick={() => editor.onLocate(node.id, 'node')}
          >
            <LocateFixed size={14} aria-hidden="true" />
            <span>定位</span>
          </button>
        </div>

        <div className="ei-action-row">
          <button
            type="button"
            className="rms-btn rms-btn-soft ei-action-btn"
            title="从此地点开始连线"
            onClick={() => editor.actions.onStartConnectFrom(node.id)}
          >
            <GitBranch size={14} aria-hidden="true" />
            <span>从此连线</span>
          </button>
          <button
            type="button"
            className="rms-btn rms-btn-danger ei-action-btn"
            title="删除此目的地"
            onClick={() => editor.actions.onDeleteNode(node.id)}
          >
            <Trash2 size={14} aria-hidden="true" />
            <span>删除地点</span>
          </button>
        </div>

        <label className="ei-field">
          <span className="ei-field-label">名称</span>
          <input
            type="text"
            className="rms-input"
            value={node.name}
            placeholder="地点名称"
            aria-label="地点名称"
            onChange={(e) => {
              const recordUndo = nodeNameUndoRef.current !== node.id;
              if (recordUndo) nodeNameUndoRef.current = node.id;
              editor.onUpdateNode(node.id, { name: e.target.value }, recordUndo);
            }}
            onBlur={() => {
              nodeNameUndoRef.current = null;
            }}
          />
        </label>

        <label className="rms-check-row">
          <span>文字可见</span>
          <input
            type="checkbox"
            className="rms-checkbox"
            checked={!node.hideLabel}
            onChange={(e) =>
              editor.onUpdateNode(node.id, { hideLabel: !e.target.checked }, true)
            }
          />
        </label>

        <div className="ei-field">
          <span className="ei-field-label">层级</span>
          <div className="rms-option-grid grid-cols-2">
            <button
              type="button"
              className={`rms-option${node.tier === 'major' ? ' is-active' : ''}`}
              aria-pressed={node.tier === 'major'}
              onClick={() => editor.onUpdateNode(node.id, { tier: 'major' }, true)}
            >
              <Star size={14} className="fill-current" aria-hidden="true" />
              <span>主要</span>
            </button>
            <button
              type="button"
              className={`rms-option${node.tier === 'minor' ? ' is-active' : ''}`}
              aria-pressed={node.tier === 'minor'}
              onClick={() => editor.onUpdateNode(node.id, { tier: 'minor' }, true)}
            >
              <Circle size={12} className="fill-current" aria-hidden="true" />
              <span>次要</span>
            </button>
          </div>
        </div>

        <label className="ei-field">
          <span className="ei-field-label">归属天数</span>
          <select
            className="rms-select"
            value={node.day ?? ''}
            aria-label="归属天数"
            onChange={(e) =>
              editor.onUpdateNode(
                node.id,
                { day: e.target.value ? parseInt(e.target.value, 10) : undefined },
                true
              )
            }
          >
            <option value="">不限天</option>
            {DAY_OPTIONS.map((day) => (
              <option key={day} value={day}>
                Day {day}
              </option>
            ))}
          </select>
        </label>

        <div className="ei-field">
          <span className="ei-field-label">地点标记</span>
          <div className="rms-option-grid rms-icon-grid" role="group" aria-label="地点标记">
            {NODE_ICON_ORDER.map((iconId) => {
              const active = (node.icon ?? 'dot') === iconId;
              return (
                <button
                  key={iconId}
                  type="button"
                  title={NODE_ICON_META[iconId].description}
                  aria-pressed={active}
                  className={`rms-option rms-icon-option${active ? ' is-active' : ''}`}
                  onClick={() => editor.onUpdateNode(node.id, { icon: iconId }, true)}
                >
                  <NodeKindIcon icon={iconId} size={16} />
                  <span>{NODE_ICON_META[iconId].shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        <details className="ei-details">
          <summary className="ei-details-summary">
            <ChevronRight size={15} className="ei-details-chevron" aria-hidden="true" />
            <span>坐标与标签方位</span>
          </summary>
          <div className="ei-details-body">
            <div className="ei-coord-grid">
              <label className="ei-coord-field">
                <span>纬</span>
                <input
                  type="number"
                  step="0.0005"
                  value={Number(node.lat.toFixed(5))}
                  aria-label="纬度"
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) editor.onUpdateNode(node.id, { lat: v });
                  }}
                  onBlur={() =>
                    editor.actions.onCommitNodeCoords(node.id, node.lng, node.lat)
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      editor.actions.onCommitNodeCoords(node.id, node.lng, node.lat);
                    }
                  }}
                />
              </label>
              <label className="ei-coord-field">
                <span>经</span>
                <input
                  type="number"
                  step="0.0005"
                  value={Number(node.lng.toFixed(5))}
                  aria-label="经度"
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) editor.onUpdateNode(node.id, { lng: v });
                  }}
                  onBlur={() =>
                    editor.actions.onCommitNodeCoords(node.id, node.lng, node.lat)
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      editor.actions.onCommitNodeCoords(node.id, node.lng, node.lat);
                    }
                  }}
                />
              </label>
            </div>
            <div className="ei-field">
              <span className="ei-field-label">标签方位</span>
              <div className="ei-direction-grid" role="group" aria-label="标签方位">
                {DIRECTIONS.map((d) => (
                  <button
                    key={d.dir}
                    type="button"
                    title={d.title}
                    aria-label={d.title}
                    className="rms-option rms-direction-btn"
                    onClick={() => {
                      const { offset, anchor } = directionToOffset(
                        d.dir,
                        node.tier === 'major',
                        Boolean(node.icon && node.icon !== 'dot')
                      );
                      editor.onUpdateNode(
                        node.id,
                        { labelOffset: offset, labelAnchor: anchor },
                        true
                      );
                    }}
                  >
                    {d.symbol}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </details>
      </div>
    );
  }

  const route = selectedRoute!;
  const fromName = nodeMap.get(route.fromId)?.name ?? '未知地点';
  const toName = nodeMap.get(route.toId)?.name ?? '未知地点';
  const distanceKm = safeEdgeDistanceKm(route, nodeMap);
  const isArcMode = route.mode === 'free-curve' || route.mode === 'flight';

  return (
    <div className="ei-root ei-object">
      <div className="ei-object-head">
        <span className="ei-object-kind">
          <RouteIcon size={15} aria-hidden="true" />
          <span>路线</span>
        </span>
        <div className="ei-head-actions">
          <button
            type="button"
            className="rms-btn rms-btn-soft ei-locate-btn"
            title="在地图中定位此路线"
            onClick={() => editor.onLocate(route.id, 'route')}
          >
            <LocateFixed size={14} aria-hidden="true" />
            <span>定位</span>
          </button>
          <button
            type="button"
            className="rms-icon-btn"
            title="反转起点与终点方向 (A ↔ B)"
            aria-label="反转路线方向"
            onClick={() => editor.actions.onReverseRoute(route.id)}
          >
            <ArrowLeftRight size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="rms-icon-btn is-danger"
            title="删除此路段"
            aria-label="删除此路段"
            onClick={() => editor.actions.onDeleteRoute(route.id)}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="ei-endpoints" aria-label="起终点">
        <div className="ei-endpoint">
          <span className="ei-endpoint-label">起点</span>
          <span className="ei-endpoint-name">{fromName}</span>
        </div>
        <div className="ei-endpoint">
          <span className="ei-endpoint-label">终点</span>
          <span className="ei-endpoint-name">{toName}</span>
        </div>
      </div>

      <div className="ei-route-meta">
        <span>{ROUTE_MODE_META[route.mode]?.label ?? route.mode}</span>
        {distanceKm > 0 && <span>{formatDistance(distanceKm, 'zh')}</span>}
      </div>

      <div className="ei-field">
        <span className="ei-field-label">交通方式</span>
        <div className="rms-option-grid grid-cols-3" role="group" aria-label="交通方式">
          {ROUTE_MODE_ORDER.map((mode) => {
            const active = route.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                title={ROUTE_MODE_META[mode].description}
                aria-pressed={active}
                className={`rms-option${active ? ' is-active' : ''}`}
                onClick={() => {
                  if (mode === route.mode) return;
                  editor.onUpdateRoute(
                    route.id,
                    {
                      mode,
                      transitSummary: undefined,
                      transitOptions: undefined,
                      selectedTransitOptionId: undefined,
                      transitPreference:
                        mode === 'transit' ? route.transitPreference ?? 'all' : undefined,
                      curveArch:
                        mode === 'flight'
                          ? route.curveArch ?? 0.24
                          : mode === 'free-curve'
                            ? route.curveArch ?? 0.18
                            : route.curveArch,
                    },
                    mode !== 'free-curve' && mode !== 'flight',
                    true
                  );
                }}
              >
                <ModeIcon mode={mode} />
                <span className="truncate">{mode === 'transit' ? '公交' : ROUTE_MODE_META[mode].shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      <label className="ei-field">
        <span className="ei-field-label">归属天数</span>
        <select
          className="rms-select"
          value={route.day ?? ''}
          aria-label="归属天数"
          onChange={(e) =>
            editor.onUpdateRoute(
              route.id,
              { day: e.target.value ? parseInt(e.target.value, 10) : undefined },
              false,
              true
            )
          }
        >
          <option value="">不限天</option>
          {DAY_OPTIONS.map((day) => (
            <option key={day} value={day}>
              Day {day}
            </option>
          ))}
        </select>
      </label>

      {route.mode === 'transit' && (
        <>
          <TransitChoices
            key={route.id}
            route={route}
            onFetch={(preference) =>
              editor.actions.onFetchTransitOptions(route.id, preference, false)
            }
            onSelect={(option) => editor.actions.onSelectTransitOption(route.id, option)}
          />
          <label className="ei-field">
            <span className="ei-field-label">线路名</span>
            <input
              type="text"
              className="rms-input"
              value={route.transitSummary ?? ''}
              placeholder="如 城巴 260 / 港岛线"
              aria-label="线路名"
              onChange={(e) => {
                const recordUndo = transitSummaryUndoRef.current !== route.id;
                if (recordUndo) transitSummaryUndoRef.current = route.id;
                editor.onUpdateRoute(
                  route.id,
                  { transitSummary: e.target.value || undefined },
                  false,
                  recordUndo
                );
              }}
              onBlur={() => {
                transitSummaryUndoRef.current = null;
              }}
            />
          </label>
        </>
      )}

      {route.error && (
        <div role="alert" className="rms-inline-error">
          {route.error}
        </div>
      )}

      <details className="ei-details">
        <summary className="ei-details-summary">
          <ChevronRight size={15} className="ei-details-chevron" aria-hidden="true" />
          <span>进阶参数与途经点</span>
        </summary>
        <div className="ei-details-body">
          {!isArcMode ? (
            <div className="rms-range-field">
              <div className="rms-range-head">
                <span>单段有机平滑度</span>
                <span>
                  {Math.round((route.smoothness ?? editor.actions.globalSmoothness) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={route.smoothness ?? editor.actions.globalSmoothness}
                onChange={(e) =>
                  editor.onUpdateRoute(
                    route.id,
                    { smoothness: parseFloat(e.target.value) },
                    false,
                    false
                  )
                }
                className="rms-range"
                aria-label="单段有机平滑度"
              />
            </div>
          ) : (
            <div className="rms-range-field">
              <div className="rms-range-head">
                <span>弧度弯曲</span>
                <span>
                  {(route.curveArch ?? (route.mode === 'flight' ? 0.24 : 0.16)).toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={-0.55}
                max={0.55}
                step={0.02}
                value={route.curveArch ?? (route.mode === 'flight' ? 0.24 : 0.16)}
                onChange={(e) =>
                  editor.onUpdateRoute(
                    route.id,
                    { curveArch: parseFloat(e.target.value) },
                    false,
                    false
                  )
                }
                className="rms-range"
                aria-label="弧度弯曲"
              />
            </div>
          )}

          <div className="ei-via-row">
            <span title="双击地图路线可新增途经控制点">
              途经控制点：{route.viaPoints.length} 个
            </span>
            {route.viaPoints.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  editor.onUpdateRoute(route.id, { viaPoints: [] }, !isArcMode, true)
                }
                className="rms-link-btn"
              >
                清除
              </button>
            )}
          </div>
        </div>
      </details>
    </div>
  );
};

export const EditorInspector: React.FC<EditorInspectorProps> = ({ mode, editor }) => {
  if (mode === 'layers') return <LayersInspector editor={editor} />;
  return <ObjectInspector editor={editor} />;
};
