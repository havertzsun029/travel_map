import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Footprints,
  Loader2,
  MapPin,
  Maximize2,
  Moon,
  PanelLeft,
  Route,
  Sliders,
  Sun,
  X,
} from 'lucide-react';
import type { Library } from '../cloud';
import {
  fetchFootprints,
  footprintStats,
  type FootprintFocus,
  type FootprintProject,
} from '../footprints';
import { useUiTheme } from '../theme';
import FootprintsMap from './FootprintsMap';
import FootprintManager from './FootprintManager';
import './footprints.css';

function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试';
}

export default function FootprintsView({
  library,
  online,
  liveTick,
  error: externalError,
  onClearError,
  onBack,
  onRefreshLibrary,
  onOpenSource,
}: {
  library: Library;
  online: boolean;
  liveTick: number;
  error: string;
  onClearError: () => void;
  onBack: () => void;
  onRefreshLibrary: () => Promise<void>;
  onOpenSource: (projectId: string) => Promise<boolean>;
}) {
  const [theme, , toggleTheme] = useUiTheme();
  const [projects, setProjects] = useState<FootprintProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [focus, setFocus] = useState<FootprintFocus | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return window.matchMedia('(min-width: 768px)').matches;
    } catch {
      return true;
    }
  });
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [managerOpen, setManagerOpen] = useState(false);
  const [openingSource, setOpeningSource] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const listSeqRef = useRef(0);
  const focusSeqRef = useRef(0);
  const openingRef = useRef(false);

  const libraryReady = library.role !== undefined || library.username !== '';
  const accessibleIds = useMemo(
    () => new Set(library.projects.map((project) => project.id)),
    [library.projects],
  );
  const visibleProjects = useMemo(
    () => libraryReady ? projects.filter((project) => accessibleIds.has(project.id)) : projects,
    [projects, libraryReady, accessibleIds],
  );
  const projectLookup = useMemo(
    () => new Map(visibleProjects.map((project) => [project.id, project])),
    [visibleProjects],
  );
  const namesByProject = useMemo(() => {
    const map = new Map<string, Map<string, string>>();
    for (const project of visibleProjects) {
      map.set(
        project.id,
        new Map(project.nodes.map((node) => [node.id, node.name || '未命名地点'])),
      );
    }
    return map;
  }, [visibleProjects]);
  const stats = useMemo(() => footprintStats(visibleProjects), [visibleProjects]);
  const selectedProject = selectedProjectId
    ? projectLookup.get(selectedProjectId) ?? null
    : null;

  const loadFootprints = useCallback(async (initial = false) => {
    const seq = ++listSeqRef.current;
    if (initial) setLoading(true);
    setRefreshing(true);
    try {
      const payload = await fetchFootprints();
      if (!mountedRef.current || seq !== listSeqRef.current) return;
      const nextProjects = (Array.isArray(payload.projects) ? payload.projects : [])
        .filter((project) => project && typeof project.id === 'string')
        .map((project) => ({
          ...project,
          title: project.title || '未命名项目',
          nodeIds: Array.isArray(project.nodeIds) ? project.nodeIds : [],
          routeIds: Array.isArray(project.routeIds) ? project.routeIds : [],
          nodes: Array.isArray(project.nodes) ? project.nodes : [],
          routes: Array.isArray(project.routes) ? project.routes : [],
        }));
      setProjects(nextProjects);
      setLoadError('');
    } catch (err) {
      if (!mountedRef.current || seq !== listSeqRef.current) return;
      setLoadError(problem(err));
    } finally {
      if (mountedRef.current && seq === listSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadFootprints(true);
    return () => {
      mountedRef.current = false;
      listSeqRef.current += 1;
    };
  }, [loadFootprints]);

  useEffect(() => {
    let media: MediaQueryList;
    try {
      media = window.matchMedia('(min-width: 768px)');
    } catch {
      return;
    }
    const handleChange = (event: MediaQueryListEvent) => {
      if (!event.matches) setSidebarOpen(false);
    };
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  const liveSignalRef = useRef(`${liveTick}|${online}`);
  useEffect(() => {
    const signal = `${liveTick}|${online}`;
    if (liveSignalRef.current === signal) return;
    liveSignalRef.current = signal;
    if (online) void loadFootprints(false);
  }, [liveTick, online, loadFootprints]);

  // Drop selections that disappeared after a live/permission refresh.
  useEffect(() => {
    if (!selectedProjectId) {
      if (selectedNodeId) setSelectedNodeId(null);
      if (selectedRouteId) setSelectedRouteId(null);
      return;
    }
    const project = projectLookup.get(selectedProjectId);
    if (!project) {
      setSelectedProjectId(null);
      setSelectedNodeId(null);
      setSelectedRouteId(null);
      return;
    }
    if (selectedNodeId && !project.nodes.some((node) => node.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
    if (selectedRouteId && !project.routes.some((route) => route.id === selectedRouteId)) {
      setSelectedRouteId(null);
    }
  }, [projectLookup, selectedProjectId, selectedNodeId, selectedRouteId]);

  function focusAll() {
    if (!visibleProjects.length) return;
    focusSeqRef.current += 1;
    setFocus({ seq: focusSeqRef.current, kind: 'all' });
  }

  function focusProject(projectId: string) {
    focusSeqRef.current += 1;
    setFocus({ seq: focusSeqRef.current, kind: 'project', projectId });
  }

  function focusNode(projectId: string, nodeId: string) {
    focusSeqRef.current += 1;
    setFocus({ seq: focusSeqRef.current, kind: 'node', projectId, nodeId });
  }

  function focusRoute(projectId: string, routeId: string) {
    focusSeqRef.current += 1;
    setFocus({ seq: focusSeqRef.current, kind: 'route', projectId, routeId });
  }

  function selectProject(projectId: string) {
    if (!projectLookup.has(projectId)) return;
    setSelectedProjectId(projectId);
    setSelectedNodeId(null);
    setSelectedRouteId(null);
    focusProject(projectId);
  }

  function selectNode(projectId: string, nodeId: string) {
    if (!projectLookup.has(projectId)) return;
    setSelectedProjectId(projectId);
    setSelectedNodeId(nodeId);
    setSelectedRouteId(null);
    focusNode(projectId, nodeId);
  }

  function selectRoute(projectId: string, routeId: string) {
    if (!projectLookup.has(projectId)) return;
    setSelectedProjectId(projectId);
    setSelectedRouteId(routeId);
    setSelectedNodeId(null);
    focusRoute(projectId, routeId);
  }

  function selectProjectFromMap(projectId: string) {
    if (!projectLookup.has(projectId)) return;
    setSelectedProjectId(projectId);
    setSelectedNodeId(null);
    setSelectedRouteId(null);
  }

  function toggleCollapsed(projectId: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }

  const refreshSources = useCallback(async () => {
    await Promise.allSettled([
      Promise.resolve().then(() => onRefreshLibrary()),
      loadFootprints(false),
    ]);
  }, [onRefreshLibrary, loadFootprints]);

  function openManager() {
    setActionError('');
    setManagerOpen(true);
    void refreshSources();
  }

  async function handleOpenSource(projectId?: string) {
    const target = projectId ?? selectedProjectId;
    if (!target || openingRef.current) return;
    openingRef.current = true;
    setOpeningSource(target);
    setActionError('');
    try {
      await onOpenSource(target);
    } catch (err) {
      if (mountedRef.current) setActionError(problem(err));
    } finally {
      openingRef.current = false;
      if (mountedRef.current) setOpeningSource(null);
    }
  }

  const themeLabel = theme === 'dark' ? '切换至日间主题' : '切换至夜间主题';
  const bannerError = externalError || actionError;
  const hasProjects = visibleProjects.length > 0;

  return (
    <div className="studio-editor footprints-view flex h-[100dvh] w-screen flex-col overflow-hidden bg-[var(--ui-bg)] font-ui text-[var(--ui-text)]">
      <header className="fp-topbar flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-surface)] px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            className="studio-button studio-icon"
            title="回到工作台"
            aria-label="回到工作台"
            onClick={onBack}
          >
            <ArrowLeft size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>
          {hasProjects && (
            <>
              <button
                type="button"
                className="studio-button studio-icon"
                title={sidebarOpen ? '收起图层面板' : '展开图层面板'}
                aria-label={sidebarOpen ? '收起图层面板' : '展开图层面板'}
                aria-expanded={sidebarOpen}
                aria-controls="footprints-layers"
                onClick={() => setSidebarOpen((value) => !value)}
              >
                <PanelLeft size={16} strokeWidth={1.7} aria-hidden="true" />
              </button>
              <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-[var(--ui-border)]" />
            </>
          )}
          <span className="fp-title inline-flex min-w-0 items-center gap-2">
            <Footprints size={16} strokeWidth={1.7} className="shrink-0" aria-hidden="true" />
            <span className="truncate">全球足迹</span>
          </span>
          {hasProjects && refreshing && (
            <Loader2
              size={16}
              strokeWidth={1.7}
              className="shrink-0 animate-spin text-[var(--ui-text-muted)]"
              aria-label="正在刷新"
            />
          )}
          {hasProjects && selectedProject && (
            <div className="hidden min-w-0 items-center gap-2 text-sm text-[var(--ui-text-muted)] md:flex">
              <span className="shrink-0" aria-hidden="true">/</span>
              <span className="max-w-[14rem] truncate" title={selectedProject.title}>
                {selectedProject.title}
              </span>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="studio-button"
            title={selectedProject ? `打开来源 · ${selectedProject.title}` : '打开来源'}
            aria-label="打开来源"
            disabled={!selectedProject || Boolean(openingSource)}
            onClick={() => void handleOpenSource()}
          >
            {openingSource
              ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
              : <ExternalLink size={16} strokeWidth={1.7} aria-hidden="true" />}
            <span className="hidden md:inline">打开来源</span>
          </button>
          <button
            type="button"
            className="studio-button"
            title="适配全部已确认足迹"
            aria-label="适配全部"
            disabled={!hasProjects}
            onClick={focusAll}
          >
            <Maximize2 size={16} strokeWidth={1.7} aria-hidden="true" />
            <span className="hidden sm:inline">适配全部</span>
          </button>
          <button
            type="button"
            className="studio-button fp-primary"
            title="管理足迹"
            aria-label="管理足迹"
            onClick={openManager}
          >
            <Sliders size={16} strokeWidth={1.7} aria-hidden="true" />
            <span className="hidden sm:inline">管理足迹</span>
          </button>
          <button
            type="button"
            className="studio-button studio-icon"
            title={themeLabel}
            aria-label={themeLabel}
            onClick={toggleTheme}
          >
            {theme === 'dark'
              ? <Sun size={16} strokeWidth={1.7} aria-hidden="true" />
              : <Moon size={16} strokeWidth={1.7} aria-hidden="true" />}
          </button>
        </div>
      </header>

      {bannerError && (
        <div role="alert" className="fp-banner">
          <span className="min-w-0 flex-1 break-words">{bannerError}</span>
          <button
            type="button"
            className="studio-button studio-icon"
            aria-label="关闭错误提示"
            title="关闭"
            onClick={() => {
              if (externalError) onClearError();
              if (actionError) setActionError('');
            }}
          >
            <X size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      )}
      {loadError && hasProjects && (
        <div role="alert" className="fp-banner">
          <span className="min-w-0 flex-1 break-words">刷新足迹失败：{loadError}</span>
          <button
            type="button"
            className="studio-button shrink-0"
            onClick={() => void loadFootprints(false)}
          >
            重试
          </button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {hasProjects && sidebarOpen && (
          <button
            type="button"
            className="absolute inset-0 z-20 bg-black/40 md:hidden"
            aria-label="收起图层面板"
            onClick={() => setSidebarOpen(false)}
          />
        )}
        {hasProjects && (
          <aside
            id="footprints-layers"
            className={`${sidebarOpen ? 'flex' : 'hidden'} absolute inset-y-0 left-0 z-30 w-[min(292px,88vw)] shrink-0 flex-col overflow-hidden border-r border-[var(--ui-border)] bg-[var(--ui-surface)] md:static md:z-auto md:w-[280px]`}
          >
            <div className="fp-sidebar-head">
              <p className="fp-kicker">图层</p>
              <button
                type="button"
                className="studio-button studio-icon"
                title="收起图层面板"
                aria-label="收起图层面板"
                onClick={() => setSidebarOpen(false)}
              >
                <X size={16} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
            <div className="fp-sidebar-summary" title="已确认项目 · 唯一地点（按来源节点）· 路线数">
              <dl className="fp-sidebar-stats">
                <div>
                  <dt>项目</dt>
                  <dd className="tabular-nums">{stats.projectCount}</dd>
                </div>
                <div>
                  <dt>地点</dt>
                  <dd className="tabular-nums">{stats.placeCount}</dd>
                </div>
                <div>
                  <dt>路线</dt>
                  <dd className="tabular-nums">{stats.routeCount}</dd>
                </div>
              </dl>
            </div>
            <div className="fp-sidebar-scroll">
              <ul className="fp-layer-list">
                {visibleProjects.map((project) => {
                  const expanded = !collapsed.has(project.id);
                  const selected = project.id === selectedProjectId;
                  const names = namesByProject.get(project.id);
                  return (
                    <li key={project.id} className={`fp-layer ${selected ? 'is-selected' : ''}`}>
                      <div className="fp-layer-head">
                        <button
                          type="button"
                          className="fp-layer-chevron"
                          aria-expanded={expanded}
                          aria-label={`${expanded ? '收起' : '展开'} ${project.title} 的地点与路线`}
                          onClick={() => toggleCollapsed(project.id)}
                        >
                          {expanded
                            ? <ChevronDown size={16} strokeWidth={1.7} aria-hidden="true" />
                            : <ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />}
                        </button>
                        <button
                          type="button"
                          className="fp-layer-main"
                          aria-pressed={selected}
                          title={`${project.title} · ${project.nodes.length} 个地点 · ${project.routes.length} 段路线`}
                          onClick={() => selectProject(project.id)}
                        >
                          <span className="fp-layer-title">{project.title}</span>
                          <span className="fp-layer-meta tabular-nums">
                            {project.nodes.length} 个地点 · {project.routes.length} 段路线
                          </span>
                        </button>
                        <button
                          type="button"
                          className="fp-layer-action"
                          title={`打开来源 · ${project.title}`}
                          aria-label={`打开来源 · ${project.title}`}
                          disabled={Boolean(openingSource)}
                          onClick={() => void handleOpenSource(project.id)}
                        >
                          <ExternalLink size={16} strokeWidth={1.7} aria-hidden="true" />
                        </button>
                      </div>
                      {expanded && (
                        <div className="fp-layer-body">
                          <div className="fp-layer-section">
                            <span>地点</span>
                            <span className="tabular-nums">{project.nodes.length}</span>
                          </div>
                          {project.nodes.length === 0 ? (
                            <p className="fp-layer-none">暂无地点</p>
                          ) : (
                            <ul className="grid gap-0.5">
                              {project.nodes.map((node) => (
                                <li key={node.id}>
                                  <button
                                    type="button"
                                    className={`fp-item ${selected && selectedNodeId === node.id ? 'is-active' : ''}`}
                                    aria-pressed={selected && selectedNodeId === node.id}
                                    title={`${node.name || '未命名地点'} · ${project.title}`}
                                    onClick={() => selectNode(project.id, node.id)}
                                  >
                                    <MapPin size={16} strokeWidth={1.7} className="shrink-0" aria-hidden="true" />
                                    <span className="truncate">{node.name || '未命名地点'}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                          {project.routes.length > 0 && (
                            <>
                              <div className="fp-layer-section">
                                <span>路线</span>
                                <span className="tabular-nums">{project.routes.length}</span>
                              </div>
                              <ul className="grid gap-0.5">
                                {project.routes.map((route) => {
                                  const from = names?.get(route.fromId) ?? '未知地点';
                                  const to = names?.get(route.toId) ?? '未知地点';
                                  const label = `${from} → ${to}`;
                                  const active = selected && selectedRouteId === route.id;
                                  return (
                                    <li key={route.id}>
                                      <button
                                        type="button"
                                        className={`fp-item ${active ? 'is-active' : ''}`}
                                        aria-pressed={active}
                                        title={`${label} · ${project.title}`}
                                        onClick={() => selectRoute(project.id, route.id)}
                                      >
                                        <Route size={16} strokeWidth={1.7} className="shrink-0" aria-hidden="true" />
                                        <span className="truncate">{label}</span>
                                      </button>
                                    </li>
                                  );
                                })}
                              </ul>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>
        )}

        <div className="relative flex min-h-0 min-w-0 flex-1">
          <FootprintsMap
            projects={visibleProjects}
            selectedProjectId={selectedProjectId}
            selectedNodeId={selectedNodeId}
            selectedRouteId={selectedRouteId}
            focus={focus}
            onSelectProject={selectProjectFromMap}
          />
          {loading && !hasProjects && (
            <div className="fp-map-overlay" role="status">
              <div className="fp-map-panel">
                <Loader2
                  size={20}
                  strokeWidth={1.7}
                  className="animate-spin text-[var(--ui-text-muted)]"
                  aria-hidden="true"
                />
                <p className="fp-panel-text">正在加载全球足迹…</p>
              </div>
            </div>
          )}
          {!loading && !hasProjects && loadError && (
            <div className="fp-map-overlay" role="alert">
              <div className="fp-map-panel">
                <p className="fp-panel-title">足迹加载失败</p>
                <p className="fp-panel-text">{loadError}</p>
                <button
                  type="button"
                  className="studio-button fp-primary"
                  onClick={() => void loadFootprints(true)}
                >
                  重试
                </button>
              </div>
            </div>
          )}
          {!loading && !hasProjects && !loadError && (
            <div className="fp-map-overlay">
              <div className="fp-map-panel">
                <Footprints size={20} strokeWidth={1.7} className="text-[var(--ui-text-muted)]" aria-hidden="true" />
                <p className="fp-panel-title">还没有确认的足迹</p>
                <p className="fp-panel-text">
                  只显示你主动确认过的地点与路线，仅自己可见。
                </p>
                <button
                  type="button"
                  className="studio-button fp-primary"
                  onClick={openManager}
                >
                  <Sliders size={16} strokeWidth={1.7} aria-hidden="true" />管理足迹
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {managerOpen && (
        <FootprintManager
          library={library}
          confirmedProjects={visibleProjects}
          onClose={() => setManagerOpen(false)}
          onSaved={() => loadFootprints(false)}
          onRefresh={refreshSources}
        />
      )}
    </div>
  );
}
