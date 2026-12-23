import { MobileDock, usePhoneLayout, type Sheet, type MobileCommand } from './components/MobileEditor';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { ArrowLeft, Minimize2 } from 'lucide-react';
import type {
  CustomThemePreset,
  LngLat,
  MapHudConfig,
  MapNode,
  ProjectData,
  RouteEdge,
  RouteMode,
  SearchResult,
  StyleConfig,
  ToolMode,
  TransitOption,
  TransitPreference,
} from './types';
import {
  createBlankProject,
  createHongKongSample,
} from './presets/samples';
import {
  clearRouteCache,
  fetchMultiModalRoute,
  fetchTransitCandidateOptions,
} from './engine/routing';
import { reverseGeocode, searchPlaces } from './engine/geocoding';
import { sortNodesByDay, sortRoutesByDay } from './engine/distance';
import { computeAutoLabelOffsets } from './engine/smoothing';
import {
  exportHighResPng,
  exportLayeredSvg,
  sanitizeFilename,
  type CropRect,
} from './engine/exporter';
import {
  inferNodeIcon,
  mergeProjectData,
  parseBatchPlaceText,
  parseExternalTrackFile,
  parseProjectJsonText,
  serializeProjectCompact,
} from './engine/importer';
import {
  clearRecoveryDraft,
  loadCustomThemes,
  loadPersistedCustomFonts,
  loadRecoveryDraft,
  loadSavedBasemapSettings,
  persistCustomFont,
  removePersistedCustomFont,
  saveBasemapSettings,
  saveCustomThemes,
  saveRecoveryDraft,
  type SavedDraftInfo,
} from './engine/storage';
import { TopBar } from './components/TopBar';
import { LeftSidebar } from './components/LeftSidebar';
import { MapCanvas } from './components/MapCanvas';
import { RightPanel, type InspectorGroup } from './components/RightPanel';
import type { EditorContextProps } from './components/EditorInspector';
import type { WorkspaceProps, WorkspaceTool } from './Workspace';
import { CloudBar } from './CloudBar';
import { useUiTheme } from './theme';
import { getAuthToken, initialProject, linkSourceId, withLinks, undoGraph } from './cloud';
import type { PlaceChildren } from './components/placeChildren';
import {
  anchorNodeIdOf,
  buildPlaceChildrenByNode,
  directChildProjects,
  normalizeRestoredViewport,
  type EditorSnapshot,
  type PlaceChildRequest,
} from './components/placeFlow';

import { ImportModal } from './components/ImportModal';
const LEFT_DRAWER_KEY = 'routemap.ed-left-open';
const RIGHT_DRAWER_KEY = 'routemap.ed-right-tab';
const OBJECT_GROUP = 'object' as InspectorGroup;
const INSPECTOR_GROUPS = ['hud', 'style', 'typography', 'export', 'layers', 'object'] as const;

function readEditorPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeEditorPreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the editor usable when storage is unavailable.
  }
}

function parseInspectorGroup(value: string | null | undefined): InspectorGroup | null {
  if (!value || !(INSPECTOR_GROUPS as readonly string[]).includes(value)) return null;
  return value as InspectorGroup;
}

function initialInspectorGroup(): InspectorGroup | null {
  const saved = readEditorPreference(RIGHT_DRAWER_KEY);
  if (saved === 'none') return null;
  const parsed = parseInspectorGroup(saved);
  if (parsed) return parsed;
  return window.matchMedia('(min-width: 1280px)').matches ? 'style' : null;
}

function isCompactViewport() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(max-width: 1024px)').matches;
}

function restoredInspectorGroup(value: string | null | undefined): InspectorGroup | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return parseInspectorGroup(value) ?? undefined;
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function loadInitialProject(): ProjectData {
  const blank = createBlankProject();
  const saved = loadSavedBasemapSettings();
  return {
    ...blank,
    style: {
      ...blank.style,
      basemapProvider: saved.basemapProvider,
      mapboxToken: saved.mapboxToken,
    },
  };
}

interface HistorySnapshot {
  nodes: MapNode[];
  routes: RouteEdge[];
}

type SpatialCamera = {
  center: LngLat;
  zoom: number;
  bearing?: number;
  pitch?: number;
};

type SpatialTransition = {
  start: SpatialCamera;
  target: SpatialCamera;
  timer?: number;
};

export default function App({ workspace }: { workspace?: WorkspaceProps }) {
  const session = workspace?.session;
  const restore = workspace?.restore;
  const registerSnapshot = workspace?.registerSnapshot;
  const shared = session?.doc.shared ?? false;
  const collaborative = session?.collaborative ?? false;
  const viewer = session?.readOnly ?? false;
  const cloudTileBase = session ? `${location.origin}/api/tiles` : undefined;
  const scheduleSummary = session
    ? workspace?.library.projects.find(project => project.id === session.doc.id)
    : undefined;
  const scheduleDoc = session
    ? session.doc as typeof session.doc & { startDate?: string | null; endDate?: string | null }
    : undefined;
  const scheduleStartDate = scheduleSummary
    ? scheduleSummary.startDate ?? null
    : scheduleDoc?.startDate ?? null;
  const scheduleEndDate = scheduleSummary
    ? scheduleSummary.endDate ?? null
    : scheduleDoc?.endDate ?? null;
  const scheduleAvailable = Boolean(session && !session.doc.shared && !session.revoked);
  const toolRequest = workspace?.toolRequest;
  const requestedTool: WorkspaceTool | undefined =
    toolRequest && session && toolRequest.id === session.doc.id ? toolRequest.tool : undefined;
  const narrow = usePhoneLayout();
  const [desktopOverride, setDesktopOverride] = useState(false);
  const phone = narrow && !desktopOverride;
  const [movingPoint, setMovingPoint] = useState<string | null>(null);
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  const [sheet, openSheet] = useState<Sheet>(() => phone && !viewer && requestedTool && requestedTool !== 'route' ? requestedTool : null);
  const [dockHeight, setDockHeight] = useState(72);
  const [command, setCommand] = useState<{type: MobileCommand; seq: number}>();
  const [initial] = useState<ProjectData>(() => {
    if (!session) return loadInitialProject();
    const base = initialProject(session.doc);
    const saved = loadSavedBasemapSettings();
    return {
      ...base,
      style: {
        ...base.style,
        basemapProvider: saved.basemapProvider,
        mapboxToken: saved.mapboxToken,
      },
    };
  });
  const restoredCamera = useMemo(
    () => normalizeRestoredViewport(restore?.viewport),
    [restore],
  );

  const [leftOpen, setLeftOpen] = useState(() => {
    if (restore?.leftOpen !== undefined) return restore.leftOpen;
    return requestedTool === 'route' ? true : readEditorPreference(LEFT_DRAWER_KEY) !== 'false';
  });
  const leftOpenRef = useRef(leftOpen);
  leftOpenRef.current = leftOpen;
  const [activeGroup, setActiveGroup] = useState<InspectorGroup | null>(() => {
    const restoredGroup = restoredInspectorGroup(restore?.activeGroup);
    if (restoredGroup !== undefined) return restoredGroup;
    if (!viewer && (requestedTool === 'style' || requestedTool === 'hud' || requestedTool === 'export')) {
      return requestedTool;
    }
    return initialInspectorGroup();
  });
  const activeGroupRef = useRef(activeGroup);
  activeGroupRef.current = activeGroup;
  const objectReturnGroupRef = useRef<InspectorGroup | null>(null);
  const [compact, setCompact] = useState(isCompactViewport);
  const rightToolDirect = !viewer &&
    (requestedTool === 'style' || requestedTool === 'hud' || requestedTool === 'export');
  const [compactPanel, setCompactPanel] = useState<'left' | 'right' | null>(() => {
    if (!compact) return null;
    if (restore) {
      if (restore.compactPanel === 'left' || restore.compactPanel === 'right') {
        return restore.compactPanel;
      }
      const rightOpen = !viewer && activeGroup !== null;
      if (leftOpen && rightOpen) return 'left';
      return leftOpen ? 'left' : rightOpen ? 'right' : null;
    }
    // Leave the map accessible on entry, even with a saved desktop drawer preference.
    return rightToolDirect ? 'right' : null;
  });
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const compactPanelRef = useRef(compactPanel);
  compactPanelRef.current = compactPanel;
  const cloudCompact = Boolean(session) && compact;
  const rightDesired = !viewer && activeGroup !== null;
  const compactShowLeft = compactPanel === 'left' || (compactPanel === 'right' && !rightDesired);
  const compactShowRight = compactPanel === 'right' || (compactPanel === 'left' && !leftOpen);
  const leftVisible = cloudCompact ? leftOpen && compactShowLeft : leftOpen;
  const rightVisible = cloudCompact ? rightDesired && compactShowRight : rightDesired;
  const leftVisibleRef = useRef(leftVisible);
  leftVisibleRef.current = leftVisible;
  const prevCompactRef = useRef(compact);
  const [zenMode, setZenMode] = useState(() => restore?.zenMode ?? false);
  const zenModeRef = useRef(zenMode);
  zenModeRef.current = zenMode;
  const [theme, , toggleTheme] = useUiTheme();
  const toggleLeft = useCallback(() => {
    if (Boolean(session) && compactRef.current) {
      if (leftVisibleRef.current) {
        leftOpenRef.current = false;
        setLeftOpen(false);
        writeEditorPreference(LEFT_DRAWER_KEY, 'false');
        compactPanelRef.current = null;
        setCompactPanel(null);
        leftVisibleRef.current = false;
        return;
      }
      leftOpenRef.current = true;
      setLeftOpen(true);
      writeEditorPreference(LEFT_DRAWER_KEY, 'true');
      compactPanelRef.current = 'left';
      setCompactPanel('left');
      leftVisibleRef.current = true;
      return;
    }
    const next = !leftOpenRef.current;
    leftOpenRef.current = next;
    setLeftOpen(next);
    leftVisibleRef.current = next;
    writeEditorPreference(LEFT_DRAWER_KEY, String(next));
  }, [session]);
  const toggleZen = useCallback(() => setZenMode((active) => !active), []);

  useEffect(() => {
    if (!session) return;
    const query = window.matchMedia('(max-width: 1024px)');
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    window.addEventListener('resize', update);
    return () => {
      query.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, [session]);

  useEffect(() => {
    if (session && compact && !prevCompactRef.current) {
      compactPanelRef.current = null;
      setCompactPanel(null);
    }
    prevCompactRef.current = compact;
  }, [compact, session]);

  const consumedTool = useRef<number | undefined>(requestedTool ? toolRequest?.nonce : undefined);
  useEffect(() => {
    if (!toolRequest || consumedTool.current === toolRequest.nonce) return;
    if (!requestedTool) return;
    consumedTool.current = toolRequest.nonce;
    setZenMode(false);
    if (phoneRef.current) {
      openSheet(requestedTool === 'route' ? 'trip' : viewer ? null : requestedTool);
      return;
    }
    if (requestedTool === 'route') {
      leftOpenRef.current = true;
      setLeftOpen(true);
      if (session && compact) {
        compactPanelRef.current = null;
        setCompactPanel(null);
      }
      return;
    }
    if (viewer) return;
    objectReturnGroupRef.current = null;
    setActiveGroup(requestedTool);
    if (session && compact) {
      compactPanelRef.current = 'right';
      setCompactPanel('right');
    }
  }, [requestedTool, toolRequest, viewer, session, compact]);
  function changeInspectorGroup(group: InspectorGroup | null) {
    objectReturnGroupRef.current = null;
    activeGroupRef.current = group;
    setActiveGroup(group);
    writeEditorPreference(RIGHT_DRAWER_KEY, group ?? 'none');
    if (session && compact) {
      const nextPanel = group ? 'right' : null;
      compactPanelRef.current = nextPanel;
      setCompactPanel(nextPanel);
      leftVisibleRef.current = false;
    }
  }

  const [title, setTitle] = useState(initial.title);
  const [nodes, setNodes] = useState<MapNode[]>(initial.nodes);
  const [routes, setRoutes] = useState<RouteEdge[]>(initial.routes);
  const scheduleNodes = useMemo(
    () => nodes.filter(node => !node.id.startsWith('link:')),
    [nodes]
  );
  const [styleConfig, setStyleConfig] = useState<StyleConfig>(initial.style);
  const [initialMapViewport] = useState(() => restoredCamera
    ? {
        center: [restoredCamera.center[0], restoredCamera.center[1]] as LngLat,
        zoom: restoredCamera.zoom,
      }
    : initial.viewport);
  const [viewport, setViewport] = useState(initialMapViewport);
  const persistedViewportRef = useRef(initial.viewport);
  const viewportTouchedRef = useRef(false);
  const restoredCameraRef = useRef(restoredCamera);
  const spatialNavRef = useRef(workspace?.spatialNav);
  spatialNavRef.current = workspace?.spatialNav;
  const spatialTransitionRef = useRef<SpatialTransition | null>(null);
  const spatialFrameRef = useRef<number | null>(null);
  const suppressViewportRef = useRef(false);
  const skipInitialChangeRef = useRef(Boolean(restore));
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const links = session?.doc.links;
  const linkLabels = useMemo(() => new Map(
    links?.map(({ id, data }) => [id, data.title || '未命名项目'] as const)
  ), [links]);
  const anchoredSubtreeIds = useMemo(() => {
    const excluded = new Set<string>();
    if (!workspace || !session) return excluded;
    const byNode = buildPlaceChildrenByNode(
      workspace.library.projects,
      session.doc.id,
      nodes,
    );
    const childrenByParent = new Map<string, string[]>();
    for (const project of workspace.library.projects) {
      if (!project.parentId) continue;
      const list = childrenByParent.get(project.parentId);
      if (list) list.push(project.id);
      else childrenByParent.set(project.parentId, [project.id]);
    }
    const visited = new Set<string>([session.doc.id]);
    const stack: string[] = [];
    for (const children of byNode.values()) {
      for (const child of children) {
        if (!visited.has(child.id)) stack.push(child.id);
      }
    }
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      excluded.add(id);
      for (const childId of childrenByParent.get(id) ?? []) {
        if (!visited.has(childId)) stack.push(childId);
      }
    }
    return excluded;
  }, [workspace, session, nodes]);
  const fullMapLinks = zenMode || (phone ? sheet === 'export' : activeGroup === 'export');
  const visibleLinks = useMemo(() => {
    if (!links) return [];
    if (fullMapLinks || anchoredSubtreeIds.size === 0) return links;
    return links.filter(link => !(link.kind === 'child' && anchoredSubtreeIds.has(link.id)));
  }, [links, fullMapLinks, anchoredSubtreeIds]);
  const visible = useMemo(
    () => withLinks({ nodes, routes, title }, visibleLinks),
    [nodes, routes, title, visibleLinks]
  );
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [defaultRouteMode, setDefaultRouteMode] = useState<RouteMode>('transit');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() => {
    const id = restore?.selectedNodeId;
    if (!id || id.startsWith('link:')) return null;
    return initial.nodes.some(node => node.id === id && !node.id.startsWith('link:')) ? id : null;
  });
  const selectedNodeIdRef = useRef(selectedNodeId);
  selectedNodeIdRef.current = selectedNodeId;
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(() => {
    const id = restore?.selectedRouteId;
    if (!id || id.startsWith('link:')) return null;
    return initial.routes.some(route => route.id === id && !route.id.startsWith('link:')) ? id : null;
  });
  const selectedRouteIdRef = useRef(selectedRouteId);
  selectedRouteIdRef.current = selectedRouteId;
  useEffect(() => {
    if (selectedNodeId || selectedRouteId) return;
    if (activeGroupRef.current !== OBJECT_GROUP) return;
    const previous = objectReturnGroupRef.current;
    if (!previous) return;
    objectReturnGroupRef.current = null;
    if (compactRef.current) return;
    activeGroupRef.current = previous;
    setActiveGroup(previous);
  }, [selectedNodeId, selectedRouteId]);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [focusedDay, setFocusedDay] = useState<number | null>(null);
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);
  const [showOverlays, setShowOverlays] = useState(true);

  const [customThemes, setCustomThemes] = useState<CustomThemePreset[]>(() => loadCustomThemes());
  const [customFonts, setCustomFonts] = useState<string[]>([]);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<SavedDraftInfo | null>(() =>
    session ? null : loadRecoveryDraft()
  );
  const [isDirty, setIsDirty] = useState(false);
  const [cropRect, setCropRect] = useState<CropRect>({ x: 0, y: 0, width: 800, height: 800 });
  const [toast, setToast] = useState<string | null>(null);
  const [childRequest, setChildRequest] = useState<PlaceChildRequest>();
  const childRequestNonce = useRef(0);

  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);

  const mapRef = useRef<maplibregl.Map | null>(null);
  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => mapRef.current?.resize());
    return () => window.cancelAnimationFrame(frame);
  }, [leftOpen, activeGroup, zenMode, viewer, leftVisible, rightVisible]);

  const cropRectRef = useRef<CropRect>(cropRect);
  cropRectRef.current = cropRect;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const routesRef = useRef(routes);
  routesRef.current = routes;
  const styleRef = useRef(styleConfig);
  styleRef.current = styleConfig;
  const undoStackRef = useRef(undoStack);
  undoStackRef.current = undoStack;
  const redoStackRef = useRef(redoStack);
  redoStackRef.current = redoStack;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

  const canCreatePlaceChild = Boolean(
    session && workspace && !viewer && !session.doc.shared &&
    session.doc.role === 'owner' && !session.revoked,
  );

  const createPlaceChild = useCallback((nodeId: string) => {
    if (!session || !workspace || !canCreatePlaceChild) return;
    const node = nodesRef.current.find(item =>
      item.id === nodeId && !item.id.startsWith('link:'));
    if (!node) {
      showToast('该地点已不存在，无法创建关联子项目');
      return;
    }
    childRequestNonce.current += 1;
    setChildRequest({
      projectId: session.doc.id,
      nodeId: node.id,
      nonce: childRequestNonce.current,
    });
  }, [session, workspace, canCreatePlaceChild, showToast]);

  const openPlaceChild = useCallback((childId: string) => {
    if (!workspace || !session) return;
    const child = workspace.library.projects.find(project =>
      project.id === childId && !project.shared && project.parentId === session.doc.id);
    if (!child) {
      showToast('子项目不可用或已移除');
      return;
    }
    void workspace.open(childId);
  }, [workspace, session, showToast]);

  const placeChildren = useMemo<PlaceChildren | undefined>(() => {
    if (!workspace || !session) return undefined;
    const byNode = buildPlaceChildrenByNode(
      workspace.library.projects,
      session.doc.id,
      nodes,
    ) as PlaceChildren['byNode'];
    const children = {
      byNode,
      canCreate: canCreatePlaceChild,
      onCreate: createPlaceChild,
      onOpen: openPlaceChild,
      showOverlays: showOverlays && !fullMapLinks,
    };
    return children as PlaceChildren;
  }, [workspace, session, nodes, canCreatePlaceChild, createPlaceChild, openPlaceChild, showOverlays, fullMapLinks]);

  const anchoredChildCount = useMemo(() => {
    if (!workspace || !session) return 0;
    return directChildProjects(workspace.library.projects, session.doc.id)
      .filter(project => Boolean(anchorNodeIdOf(project))).length;
  }, [workspace, session]);

  // Load persisted custom fonts from IndexedDB on startup
  useEffect(() => {
    loadPersistedCustomFonts().then((names) => {
      if (names.length > 0) setCustomFonts(names);
    });
  }, []);

  const pushUndo = useCallback(() => {
    if (collaborative || viewer) return;
    const snap: HistorySnapshot = {
      nodes: structuredClone(nodesRef.current),
      routes: structuredClone(routesRef.current),
    };
    setUndoStack((prev) => [...prev.slice(-24), snap]);
    setRedoStack([]);
    setIsDirty(true);
  }, [collaborative, viewer]);

  const handleUndo = useCallback(() => {
    if (viewer) return;
    if (session && collaborative) {
      if (session.dirty) {
        showToast('请等待保存完成后再撤销');
        return;
      }
      const entry = session.history.at(-1);
      if (!entry) return;
      const next = undoGraph(session.draft, entry);
      if (!next) {
        showToast('相关站点或路段已有新修改，无法撤销');
        return;
      }
      session.history.pop();
      session.undoing = true;
      setNodes(next.nodes);
      setRoutes(next.routes);
      setTitle(next.title);
      if ('style' in next) {
        if (entry.undoStyle) {
          setStyleConfig((prev) => ({ ...next.style, mapboxToken: prev.mapboxToken }));
        }
        if (entry.undoViewport) {
          viewportTouchedRef.current = true;
          restoredCameraRef.current = null;
          setViewport(next.viewport);
        }
      }
      return;
    }
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const prevSnap = stack[stack.length - 1];
    const currentSnap: HistorySnapshot = {
      nodes: structuredClone(nodesRef.current),
      routes: structuredClone(routesRef.current),
    };
    setUndoStack(stack.slice(0, -1));
    setRedoStack((r) => [...r.slice(-24), currentSnap]);
    setNodes(prevSnap.nodes);
    setRoutes(prevSnap.routes);
    setIsDirty(true);
  }, [session, collaborative, viewer, showToast]);

  const handleRedo = useCallback(() => {
    if (collaborative || viewer) return;
    const stack = redoStackRef.current;
    if (stack.length === 0) return;
    const nextSnap = stack[stack.length - 1];
    const currentSnap: HistorySnapshot = {
      nodes: structuredClone(nodesRef.current),
      routes: structuredClone(routesRef.current),
    };
    setRedoStack(stack.slice(0, -1));
    setUndoStack((u) => [...u.slice(-24), currentSnap]);
    setNodes(nextSnap.nodes);
    setRoutes(nextSnap.routes);
    setIsDirty(true);
  }, [collaborative, viewer]);

  const requests = useRef(new Map<string, number>());
  const applyingReplacement = useRef(false);
  useLayoutEffect(() => {
    if (!session) return;
    session.onReplace = (doc, options) => {
      // Ignore geometry from requests superseded by an incoming graph.
      const data = initialProject(doc);
      for (const [id, seq] of requests.current) {
        const old = routesRef.current.find((r) => r.id === id);
        const incoming = data.routes.find((r) => r.id === id);
        if (
          !old ||
          !incoming ||
          incoming.rawCoords.length ||
          old.mode !== incoming.mode ||
          old.transitPreference !== incoming.transitPreference
        ) {
          requests.current.set(id, seq + 1);
        }
      }
      setTitle(data.title);
      setNodes(data.nodes);
      setRoutes(data.routes);
      if (options?.resetUndo) {
        setUndoStack([]);
        setRedoStack([]);
      }
      persistedViewportRef.current = data.viewport;
      applyingReplacement.current = true;
      if (!doc.shared && doc.role === 'owner') {
        setStyleConfig((prev) => ({ ...data.style, mapboxToken: prev.mapboxToken }));
        const keepRestoredCamera = Boolean(restoredCameraRef.current) && !viewportTouchedRef.current;
        if (!keepRestoredCamera) {
          restoredCameraRef.current = null;
          viewportTouchedRef.current = false;
          setViewport(data.viewport);
        }
      }
      if (doc.role === 'viewer' || session.revoked) setToolMode('select');
    };
    return () => {
      session.onReplace = () => {};
    };
  }, [session]);

  useLayoutEffect(() => {
    if (applyingReplacement.current) {
      applyingReplacement.current = false;
      return;
    }
    if (skipInitialChangeRef.current) {
      skipInitialChangeRef.current = false;
      return;
    }
    const syncedViewport = !phoneRef.current && viewportTouchedRef.current ? viewport : persistedViewportRef.current;
    session?.change({ version: 2, title, nodes, routes, viewport: syncedViewport, style: styleConfig });
  }, [session, title, nodes, routes, viewport, styleConfig]);

  const undoMode = session
    ? `${session.doc.id}|${session.doc.shared ? 'shared' : collaborative ? 'collab' : 'data'}|${session.doc.role}`
    : 'standalone';
  const undoModeRef = useRef<string>();
  useLayoutEffect(() => {
    const previousMode = undoModeRef.current;
    if (previousMode !== undefined && previousMode !== undoMode) {
      setUndoStack([]);
      setRedoStack([]);
      if (session) {
        session.history = [];
        session.undoing = false;
      }
    }
    undoModeRef.current = undoMode;
  }, [session, undoMode]);

  // Persist basemap provider & Mapbox token settings
  useEffect(() => {
    saveBasemapSettings(styleConfig.basemapProvider, styleConfig.mapboxToken);
  }, [styleConfig.basemapProvider, styleConfig.mapboxToken]);

  // Debounced auto-save recovery draft whenever canvas has content
  useEffect(() => {
    if (session || !isDirty) return;
    const timer = window.setTimeout(() => {
      saveRecoveryDraft({
        version: 2,
        title,
        viewport,
        nodes,
        routes,
        style: styleConfig,
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [session, isDirty, title, viewport, nodes, routes, styleConfig]);

  // Flush draft synchronously & warn before accidental refresh / close when dirty
  const titleRef = useRef(title);
  titleRef.current = title;

  useLayoutEffect(() => {
    if (!registerSnapshot) return;
    const capture = (): EditorSnapshot => {
      let snapshotViewport: EditorSnapshot['viewport'] = {
        center: [viewportRef.current.center[0], viewportRef.current.center[1]],
        zoom: viewportRef.current.zoom,
      };
      const transition = spatialTransitionRef.current;
      if (transition) {
        const target = transition.target;
        snapshotViewport = {
          center: [target.center[0], target.center[1]],
          zoom: target.zoom,
          bearing: target.bearing,
          pitch: target.pitch,
        };
      } else {
        const map = mapRef.current;
        if (map) {
          try {
            const center = map.getCenter();
            const zoom = map.getZoom();
            if (Number.isFinite(center.lng) && Number.isFinite(center.lat) && Number.isFinite(zoom)) {
              snapshotViewport = {
                center: [center.lng, center.lat],
                zoom,
                bearing: typeof map.getBearing === 'function' ? map.getBearing() : undefined,
                pitch: typeof map.getPitch === 'function' ? map.getPitch() : undefined,
              };
            }
          } catch {
            // Fall back to the last known editor viewport.
          }
        }
      }
      return {
        viewport: snapshotViewport,
        selectedNodeId: selectedNodeIdRef.current,
        selectedRouteId: selectedRouteIdRef.current,
        leftOpen: leftOpenRef.current,
        activeGroup: activeGroupRef.current,
        compactPanel: compactPanelRef.current,
        zenMode: zenModeRef.current,
      };
    };
    registerSnapshot(capture);
    return () => registerSnapshot(null);
  }, [registerSnapshot]);

  const handleViewportChange = useCallback((center: LngLat, zoom: number) => {
    if (suppressViewportRef.current) return;
    const transition = spatialTransitionRef.current;
    if (transition) {
      const matches = (target: SpatialCamera) =>
        Math.abs(center[0] - target.center[0]) < 1e-5 &&
        Math.abs(center[1] - target.center[1]) < 1e-5 &&
        Math.abs(zoom - target.zoom) < 1e-4;
      if (matches(transition.target)) {
        if (transition.timer) window.clearTimeout(transition.timer);
        spatialTransitionRef.current = null;
        return;
      }
      if (matches(transition.start)) return;
      if (transition.timer) window.clearTimeout(transition.timer);
      spatialTransitionRef.current = null;
    }
    const current = viewportRef.current;
    if (
      Math.abs(center[0] - current.center[0]) < 1e-5 &&
      Math.abs(center[1] - current.center[1]) < 1e-5 &&
      Math.abs(zoom - current.zoom) < 1e-4
    ) return;
    if (!phoneRef.current) viewportTouchedRef.current = true;
    restoredCameraRef.current = null;
    setViewport({ center: [center[0], center[1]], zoom });
  }, []);

  const handleMapReady = useCallback((m: maplibregl.Map | null) => {
    mapRef.current = m;
    if (!m) {
      if (spatialFrameRef.current !== null) {
        window.cancelAnimationFrame(spatialFrameRef.current);
        spatialFrameRef.current = null;
      }
      const transition = spatialTransitionRef.current;
      if (transition?.timer) window.clearTimeout(transition.timer);
      spatialTransitionRef.current = null;
      return;
    }
    if (phoneRef.current) return;
    const camera = restoredCameraRef.current;
    const spatial = spatialNavRef.current;
    if (!spatial || prefersReducedMotion() || typeof m.jumpTo !== 'function' ||
      typeof m.easeTo !== 'function') {
      if (!camera || typeof m.jumpTo !== 'function') return;
      try {
        m.jumpTo({
          center: [camera.center[0], camera.center[1]],
          zoom: camera.zoom,
          bearing: camera.bearing ?? 0,
          pitch: camera.pitch ?? 0,
        });
      } catch {
        // Best effort: keep the initial map view if the camera cannot be restored.
      }
      return;
    }
    const target: SpatialCamera = camera
      ? {
          center: [camera.center[0], camera.center[1]],
          zoom: camera.zoom,
          bearing: camera.bearing ?? 0,
          pitch: camera.pitch ?? 0,
        }
      : {
          center: [initialMapViewport.center[0], initialMapViewport.center[1]],
          zoom: initialMapViewport.zoom,
          bearing: 0,
          pitch: 0,
        };
    const maxZoom = typeof m.getMaxZoom === 'function' ? m.getMaxZoom() : 22;
    const minZoom = typeof m.getMinZoom === 'function' ? m.getMinZoom() : 0;
    const offset = spatial === 'return' ? 0.36 : -0.36;
    const startZoom = Math.min(maxZoom, Math.max(minZoom, target.zoom + offset));
    if (Math.abs(startZoom - target.zoom) < 0.02) {
      try {
        m.jumpTo({
          center: target.center,
          zoom: target.zoom,
          bearing: target.bearing ?? 0,
          pitch: target.pitch ?? 0,
        });
      } catch {
        // Keep the initial map view if the target camera is unavailable.
      }
      return;
    }
    const start: SpatialCamera = { ...target, zoom: startZoom };
    if (spatialFrameRef.current !== null) window.cancelAnimationFrame(spatialFrameRef.current);
    spatialFrameRef.current = window.requestAnimationFrame(() => {
      spatialFrameRef.current = null;
      if (mapRef.current !== m) return;
      try {
        if (typeof m.stop === 'function') m.stop();
      } catch {
        // Ignore stopping an already idle map.
      }
      const transition: SpatialTransition = { start, target };
      spatialTransitionRef.current = transition;
      try {
        m.jumpTo({
          center: start.center,
          zoom: start.zoom,
          bearing: start.bearing ?? 0,
          pitch: start.pitch ?? 0,
        });
        m.easeTo({
          center: target.center,
          zoom: target.zoom,
          bearing: target.bearing ?? 0,
          pitch: target.pitch ?? 0,
          duration: 360,
          easing: (t: number) => t * (2 - t),
        });
      } catch {
        spatialTransitionRef.current = null;
        try {
          m.jumpTo({
            center: target.center,
            zoom: target.zoom,
            bearing: target.bearing ?? 0,
            pitch: target.pitch ?? 0,
          });
        } catch {
          // Keep the initial map view if the transition cannot run.
        }
        return;
      }
      transition.timer = window.setTimeout(() => {
        if (spatialTransitionRef.current === transition) spatialTransitionRef.current = null;
      }, 700);
    });
  }, [initialMapViewport]);

  useEffect(() => () => {
    if (spatialFrameRef.current !== null) {
      window.cancelAnimationFrame(spatialFrameRef.current);
      spatialFrameRef.current = null;
    }
    const transition = spatialTransitionRef.current;
    if (transition?.timer) window.clearTimeout(transition.timer);
    spatialTransitionRef.current = null;
  }, []);

  useEffect(() => {
    if (session) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty || (nodesRef.current.length === 0 && routesRef.current.length === 0)) return;
      saveRecoveryDraft({
        version: 2,
        title: titleRef.current,
        viewport: viewportRef.current,
        nodes: nodesRef.current,
        routes: routesRef.current,
        style: styleRef.current,
      });
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [session, isDirty]);

  // Crop-aware fitBounds helper (used for single-day focus, import, batch add)
  const fitNodesInsideCrop = useCallback((targetNodes: MapNode[]) => {
    const map = mapRef.current;
    if (!map || targetNodes.length === 0) return;
    if (targetNodes.length === 1) {
      map.flyTo({
        center: [targetNodes[0].lng, targetNodes[0].lat],
        zoom: Math.max(map.getZoom(), 11),
        duration: 650,
      });
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const n of targetNodes) bounds.extend([n.lng, n.lat]);
    const container = map.getContainer();
    const vw = container.clientWidth || 800;
    const vh = container.clientHeight || 800;
    const rect = cropRectRef.current;
    const innerPad = Math.min(72, Math.round(Math.min(rect.width, rect.height) * 0.14));
    map.fitBounds(bounds, {
      padding: {
        top: Math.max(40, rect.y + innerPad),
        left: Math.max(40, rect.x + innerPad),
        right: Math.max(40, vw - (rect.x + rect.width) + innerPad),
        bottom: Math.max(60, vh - (rect.y + rect.height) + innerPad),
      },
      duration: 680,
    });
  }, []);

  // Fetch multi-modal geometry for a single route edge with stale-response protection
  const hydrateEdgeRoute = useCallback(
    async (
      edgeId: string,
      overrideMode?: RouteMode,
      customWaypoints?: LngLat[],
      overrideTransitPreference?: TransitPreference,
      bypassCache = false
    ) => {
      if (session?.readOnly) return;
      const edge = routesRef.current.find((r) => r.id === edgeId);
      if (!edge) return;
      const from = nodesRef.current.find((n) => n.id === edge.fromId);
      const to = nodesRef.current.find((n) => n.id === edge.toId);
      if (!from || !to) return;

      if (overrideMode && overrideMode !== edge.mode) return;
      const request = (requests.current.get(edgeId) ?? 0) + 1;
      requests.current.set(edgeId, request);
      const mode = edge.mode;
      const preference = overrideTransitPreference ?? edge.transitPreference ?? 'all';
      const waypoints: LngLat[] = customWaypoints ?? [
        [from.lng, from.lat],
        ...edge.viaPoints,
        [to.lng, to.lat],
      ];

      setRoutes((prev) =>
        prev.map((r) => (r.id === edgeId ? { ...r, loading: true, error: undefined } : r))
      );

      const res = await fetchMultiModalRoute(
        mode,
        waypoints,
        styleRef.current.mapboxToken,
        preference,
        bypassCache
      );

      const current = routesRef.current.find((r) => r.id === edgeId);
      const start = nodesRef.current.find((n) => n.id === current?.fromId);
      const end = nodesRef.current.find((n) => n.id === current?.toId);
      if (
        !current ||
        !start ||
        !end ||
        requests.current.get(edgeId) !== request ||
        session?.readOnly ||
        current.mode !== mode ||
        (current.transitPreference ?? 'all') !== preference ||
        JSON.stringify(waypoints) !==
          JSON.stringify([[start.lng, start.lat], ...current.viaPoints, [end.lng, end.lat]])
      ) {
        return;
      }

      setRoutes((prev) =>
        prev.map((r) =>
          r.id === edgeId
            ? {
                ...r,
                rawCoords: res.coords,
                distanceKm: res.distanceKm,
                transitSummary: res.transitSummary,
                transitOptions: mode === 'transit' ? res.transitOptions : undefined,
                selectedTransitOptionId:
                  mode === 'transit' ? res.selectedTransitOptionId : undefined,
                loading: false,
                error: res.error,
              }
            : r
        )
      );
    },
    [session]
  );

  // Hydrate all routed edges lacking cached geometry (concurrency = 3)
  const hydrateMissingRoutes = useCallback(
    async (targetRoutes?: RouteEdge[], forceAll = false) => {
      if (forceAll) clearRouteCache();
      const list = (targetRoutes ?? routesRef.current).filter(
        (r) =>
          r.mode !== 'free-curve' &&
          r.mode !== 'flight' &&
          (forceAll || r.rawCoords.length < 2)
      );
      if (list.length === 0) return;

      const queue = [...list];
      const workers = Array.from({ length: 3 }, async () => {
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item) break;
          await hydrateEdgeRoute(item.id, item.mode, undefined, item.transitPreference, forceAll);
        }
      });
      await Promise.all(workers);
    },
    [hydrateEdgeRoute]
  );

  // Keyboard shortcuts + Electron native Edit menu bridge + arrow key label nudging
  useEffect(() => {
    if (shared && session?.doc.role !== 'owner') return;
    const timer = window.setTimeout(() => {
      hydrateMissingRoutes();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [hydrateMissingRoutes, shared, session]);

  useEffect(() => {
    const onAppUndo = () => handleUndo();
    const onAppRedo = () => handleRedo();
    window.addEventListener('app-undo', onAppUndo);
    window.addEventListener('app-redo', onAppRedo);

    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
        (e.target instanceof HTMLElement && e.target.isContentEditable);
      const inVisitPlanner = e.target instanceof Element &&
        Boolean(e.target.closest('[data-visit-schedule], [data-visit-panel]'));

      if (!isInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === 'Tab' && !e.shiftKey) {
          if (inVisitPlanner) return;
          e.preventDefault();
          if (!e.repeat) toggleZen();
          return;
        }
        if (e.key === '[' && !zenMode) {
          if (!e.repeat) toggleLeft();
          return;
        }
      }
      if (viewer) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !isInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y' && !isInput) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === 'Escape') {
        setConnectFromId(null);
        setToolMode('select');
        return;
      }
      if (isInput || importModalOpen) return;

      // Arrow keys nudge selected node label by 1px (Shift+Arrow by 5px)
      if (
        selectedNodeId &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        setNodes((prev) =>
          prev.map((n) => {
            if (n.id !== selectedNodeId) return n;
            const nx = Math.round(n.labelOffset[0] + dx);
            const ny = Math.round(n.labelOffset[1] + dy);
            const anchor: 'start' | 'middle' | 'end' =
              nx > 6 ? 'start' : nx < -6 ? 'end' : 'middle';
            return { ...n, labelOffset: [nx, ny], labelAnchor: anchor };
          })
        );
        setIsDirty(true);
        return;
      }

      if (e.key.toLowerCase() === 'v') setToolMode('select');
      else if (e.key.toLowerCase() === 'p') setToolMode('add-node');
      else if (e.key.toLowerCase() === 'c') setToolMode('connect');
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedRouteId) {
          pushUndo();
          setRoutes((prev) => prev.filter((r) => r.id !== selectedRouteId));
          setSelectedRouteId(null);
        } else if (selectedNodeId) {
          pushUndo();
          setNodes((prev) => prev.filter((n) => n.id !== selectedNodeId));
          setRoutes((prev) =>
            prev.filter((r) => r.fromId !== selectedNodeId && r.toId !== selectedNodeId)
          );
          setSelectedNodeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('app-undo', onAppUndo);
      window.removeEventListener('app-redo', onAppRedo);
    };
  }, [handleUndo, handleRedo, pushUndo, selectedNodeId, selectedRouteId, importModalOpen, viewer, toggleLeft, toggleZen, zenMode]);

  // Map click add node + automatic reverse geocoding
  const handleMapClickAddNode = useCallback(
    (lng: number, lat: number) => {
      if (viewer) return;
      pushUndo();
      setPendingDraft(null);
      const id = uid('n');
      const fallbackName = `站点 ${nodesRef.current.length + 1}`;
      const newNode: MapNode = {
        id,
        name: fallbackName,
        lng,
        lat,
        tier: 'minor',
        day: focusedDay ?? undefined,
        labelOffset: [12, 2],
        labelAnchor: 'start',
      };
      setNodes((prev) => [...prev, newNode]);
      setSelectedNodeId(id);
      setSelectedRouteId(null);
      if (phoneRef.current) openSheet('object');

      reverseGeocode(lng, lat).then((detected) => {
        if (!detected) return;
        const inferredIcon = inferNodeIcon(detected);
        setNodes((prev) =>
          prev.map((n) =>
            n.id === id && n.name === fallbackName
              ? { ...n, name: detected, icon: inferredIcon !== 'dot' ? inferredIcon : n.icon }
              : n
          )
        );
      });
    },
    [pushUndo, focusedDay, viewer]
  );

  const handleAddNodeFromSearch = useCallback(
    (result: SearchResult, tier: 'major' | 'minor') => {
      if (viewer) return;
      pushUndo();
      setPendingDraft(null);
      const inferredIcon = inferNodeIcon(result.name, result.category);
      const newNode: MapNode = {
        id: uid('n'),
        name: result.name,
        lng: result.lng,
        lat: result.lat,
        tier,
        icon: inferredIcon !== 'dot' ? inferredIcon : undefined,
        day: focusedDay ?? undefined,
        labelOffset: [tier === 'major' ? 13 : 11, 2],
        labelAnchor: 'start',
      };
      setNodes((prev) => [...prev, newNode]);
      setSelectedNodeId(newNode.id);
      setSelectedRouteId(null);
      mapRef.current?.flyTo({
        center: [result.lng, result.lat],
        zoom: Math.max(mapRef.current.getZoom(), 11.5),
        duration: 650,
      });
      showToast(`已标记${tier === 'major' ? '主要' : '次要'}目的地「${result.name}」`);
    },
    [pushUndo, showToast, focusedDay, viewer]
  );

  const rehydrateAffectedEdges = useCallback(
    (nodeId: string) => {
      const affected = routesRef.current.filter(
        (r) => r.mode !== 'free-curve' && r.mode !== 'flight' &&
          (r.fromId === nodeId || r.toId === nodeId)
      );
      if (!affected.length) return;
      const ids = new Set(affected.map((r) => r.id));
      setRoutes((prev) => prev.map((r) => ids.has(r.id) ? {
        ...r,
        rawCoords: [],
        distanceKm: undefined,
        transitSummary: undefined,
        transitOptions: undefined,
        selectedTransitOptionId: undefined,
      } : r));
      window.setTimeout(() => affected.forEach((r) => void hydrateEdgeRoute(r.id, r.mode)), 0);
    },
    [hydrateEdgeRoute]
  );

  const handleUpdateNode = useCallback(
    (id: string, patch: Partial<MapNode>, recordUndo = false) => {
      if (viewer) return;
      if (id.startsWith('link:')) return;
      if (recordUndo) pushUndo();
      else setIsDirty(true);
      setNodes((prev) => {
        const next = prev.map((n) => (n.id === id ? { ...n, ...patch } : n));
        return 'day' in patch ? sortNodesByDay(next) : next;
      });
    },
    [pushUndo, viewer]
  );

  const handleDeleteNode = useCallback(
    (id: string) => {
      if (viewer) return;
      if (id.startsWith('link:')) return;
      pushUndo();
      setNodes((prev) => prev.filter((n) => n.id !== id));
      setRoutes((prev) => prev.filter((r) => r.fromId !== id && r.toId !== id));
      if (selectedNodeIdRef.current === id) setSelectedNodeId(null);
      setConnectFromId((prev) => (prev === id ? null : prev));
    },
    [pushUndo, viewer]
  );

  const handleStartConnectFrom = useCallback(
    (nodeId: string) => {
      if (viewer) return;
      if (phoneRef.current) openSheet(null);
      setToolMode('connect');
      setConnectFromId(nodeId);
      showToast('请点击另一个站点以完成连线');
    },
    [viewer, showToast]
  );

  const handleUpdateNodePos = useCallback(
    (nodeId: string, lng: number, lat: number, commit: boolean) => {
      if (nodeId.startsWith('link:')) return;
      if (session) session.dragging = !commit;
      setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, lng, lat } : n)));
      if (commit) {
        rehydrateAffectedEdges(nodeId);
        session?.endDrag();
      }
    },
    [rehydrateAffectedEdges, session]
  );

  const handleUpdateNodeLabelOffset = useCallback(
    (nodeId: string, offset: [number, number], anchor: 'start' | 'middle' | 'end') => {
      if (viewer) return;
      if (nodeId.startsWith('link:')) return;
      setNodes((prev) =>
        prev.map((n) =>
          n.id === nodeId ? { ...n, labelOffset: offset, labelAnchor: anchor } : n
        )
      );
    },
    [viewer]
  );

  // One-click smart label auto-avoidance
  const handleAutoLayoutLabels = useCallback(() => {
    const map = mapRef.current;
    if (!map || nodesRef.current.length === 0) return;
    pushUndo();
    const project = (coord: LngLat): [number, number] => {
      const p = map.project(coord);
      return [p.x, p.y];
    };
    const nextMap = computeAutoLabelOffsets(nodesRef.current, routesRef.current, project);
    setNodes((prev) =>
      prev.map((n) => {
        const computed = nextMap.get(n.id);
        return computed ? { ...n, ...computed } : n;
      })
    );
    showToast('已根据路线走向与周边站点自动避让全部标签');
  }, [pushUndo, showToast]);

  // Route creation — now supports round-trip (A->B and B->A) and multi-mode legs between the same pair!
  const createConnection = useCallback(
    (fromId: string, toId: string) => {
      if (fromId === toId || fromId.startsWith('link:') || toId.startsWith('link:')) return;
      const fromNode = nodesRef.current.find((n) => n.id === fromId);
      const toNode = nodesRef.current.find((n) => n.id === toId);
      const inheritedDay = focusedDay ?? toNode?.day ?? fromNode?.day;

      // Only block exact same-direction + same-mode + same-day accidental double-click
      const exactDup = routesRef.current.some(
        (r) =>
          r.fromId === fromId &&
          r.toId === toId &&
          r.mode === defaultRouteMode &&
          r.day === inheritedDay
      );
      if (exactDup) {
        showToast('同方向、同交通与同天的连线已存在（可切换交通/天数或连反方向往返）');
        return;
      }

      const isReturn = routesRef.current.some(
        (r) =>
          (r.fromId === toId && r.toId === fromId) || (r.fromId === fromId && r.toId === toId)
      );

      pushUndo();
      setPendingDraft(null);
      const id = uid('r');
      const isArc = defaultRouteMode === 'free-curve' || defaultRouteMode === 'flight';

      const newEdge: RouteEdge = {
        id,
        fromId,
        toId,
        mode: defaultRouteMode,
        day: inheritedDay,
        viaPoints: [],
        rawCoords: [],
        transitPreference: defaultRouteMode === 'transit' ? 'all' : undefined,
        curveArch:
          defaultRouteMode === 'flight'
            ? 0.24
            : defaultRouteMode === 'free-curve'
              ? 0.18
              : undefined,
        loading: !isArc,
      };
      setRoutes((prev) => sortRoutesByDay([...prev, newEdge], false));
      setSelectedRouteId(id);
      setSelectedNodeId(null);
      if (phoneRef.current) openSheet('object');

      if (isReturn) {
        showToast('已添加往返/双线，画布会自动轻微错开避免重叠');
      }

      if (!isArc && fromNode && toNode) {
        window.setTimeout(() => {
          hydrateEdgeRoute(
            id,
            defaultRouteMode,
            [
              [fromNode.lng, fromNode.lat],
              [toNode.lng, toNode.lat],
            ],
            'all'
          );
        }, 0);
      }
    },
    [defaultRouteMode, focusedDay, hydrateEdgeRoute, pushUndo, showToast]
  );

  const handleNodeClickInConnectMode = useCallback(
    (nodeId: string) => {
      if (nodeId.startsWith('link:')) {
        showToast('连线模式下请先退出连线 (Esc)，再点击引用进入来源项目');
        return;
      }
      if (!connectFromId) {
        setConnectFromId(nodeId);
        setSelectedNodeId(nodeId);
      } else if (connectFromId === nodeId) {
        setConnectFromId(null);
      } else {
        createConnection(connectFromId, nodeId);
        setConnectFromId(phoneRef.current ? null : nodeId);
        if (phoneRef.current) setToolMode('select');
      }
    },
    [connectFromId, createConnection, showToast]
  );

  const handleUpdateRoute = useCallback(
    (id: string, patch: Partial<RouteEdge>, refetch = false, recordUndo = true) => {
      if (viewer) return;
      if (id.startsWith('link:')) return;
      const edge = routesRef.current.find((r) => r.id === id);
      if (!edge) return;
      if ('day' in patch || 'mode' in patch) {
        const updated = { ...edge, ...patch };
        if (routesRef.current.some((r) => r.id !== id && r.fromId === updated.fromId &&
          r.toId === updated.toId && r.mode === updated.mode && r.day === updated.day)) {
          showToast('当天已存在相同方向和交通方式的路线');
          return;
        }
      }
      const shouldRecordUndo = recordUndo && ('day' in patch || 'mode' in patch || 'viaPoints' in patch);
      if (shouldRecordUndo) pushUndo();
      else setIsDirty(true);

      if (patch.mode || patch.viaPoints) {
        patch = {
          ...patch,
          rawCoords: [],
          distanceKm: undefined,
          transitSummary: undefined,
          transitOptions: undefined,
          selectedTransitOptionId: undefined,
          loading: false,
        };
      }
      setRoutes((prev) => {
        const next = prev.map((r) => (r.id === id ? { ...r, ...patch } : r));
        return 'day' in patch ? sortRoutesByDay(next, false) : next;
      });
      if (refetch) {
        window.setTimeout(
          () => hydrateEdgeRoute(id, patch.mode, undefined, patch.transitPreference),
          0
        );
      }
    },
    [hydrateEdgeRoute, pushUndo, showToast, viewer]
  );

  const handleReverseRoute = useCallback(
    (id: string) => {
      if (viewer) return;
      if (id.startsWith('link:')) return;
      const edge = routesRef.current.find((r) => r.id === id);
      if (!edge) return;
      if (routesRef.current.some((r) => r.fromId === edge.toId && r.toId === edge.fromId &&
        r.mode === edge.mode && r.day === edge.day)) {
        showToast('当天已存在同交通方式的反向路线');
        return;
      }
      pushUndo();
      const reversedVia = [...edge.viaPoints].reverse();
      const reversedCoords = [...edge.rawCoords].reverse();
      const flippedArch = typeof edge.curveArch === 'number' ? -edge.curveArch : undefined;

      setRoutes((prev) =>
        prev.map((r) =>
          r.id === id
            ? {
                ...r,
                fromId: r.toId,
                toId: r.fromId,
                viaPoints: reversedVia,
                rawCoords: reversedCoords,
                curveArch: flippedArch,
                transitOptions: undefined,
                selectedTransitOptionId: undefined,
              }
            : r
        )
      );

      // Re-route for road/transit so one-way streets & transit directions stay accurate
      if (edge.mode === 'transit' || edge.mode === 'road') {
        const newFrom = nodesRef.current.find((n) => n.id === edge.toId);
        const newTo = nodesRef.current.find((n) => n.id === edge.fromId);
        if (newFrom && newTo) {
          window.setTimeout(() => {
            hydrateEdgeRoute(
              id,
              edge.mode,
              [[newFrom.lng, newFrom.lat], ...reversedVia, [newTo.lng, newTo.lat]],
              edge.transitPreference
            );
          }, 0);
        }
      }
      showToast('已反转该路段起终点方向');
    },
    [hydrateEdgeRoute, pushUndo, showToast, viewer]
  );

  // Fetch / filter public transit candidates for manual selection
  const handleFetchTransitOptions = useCallback(
    async (edgeId: string, preference: TransitPreference, autoSelectFirst: boolean) => {
      if (session?.readOnly) return;
      if (edgeId.startsWith('link:')) return;
      const edge = routesRef.current.find((r) => r.id === edgeId);
      if (!edge || edge.mode !== 'transit') return;
      const from = nodesRef.current.find((n) => n.id === edge.fromId);
      const to = nodesRef.current.find((n) => n.id === edge.toId);
      if (!from || !to) return;

      if (autoSelectFirst) {
        pushUndo();
        setRoutes((prev) =>
          prev.map((r) => (r.id === edgeId ? { ...r, transitPreference: preference } : r))
        );
        window.setTimeout(() => void hydrateEdgeRoute(edgeId, 'transit', undefined, preference), 0);
        return;
      }

      const request = (requests.current.get(edgeId) ?? 0) + 1;
      requests.current.set(edgeId, request);
      const waypoints: LngLat[] = [
        [from.lng, from.lat],
        ...edge.viaPoints,
        [to.lng, to.lat],
      ];

      // Browse candidates only: never mutate the selected line or geometry.
      setRoutes((prev) =>
        prev.map((r) =>
          r.id === edgeId
            ? { ...r, loading: true, error: undefined }
            : r
        )
      );

      let options: TransitOption[] = [];
      try {
        options = await fetchTransitCandidateOptions(waypoints, preference);
      } catch (error) {
        const current = routesRef.current.find((r) => r.id === edgeId);
        if (
          !current ||
          requests.current.get(edgeId) !== request ||
          current.mode !== 'transit'
        ) {
          return;
        }
        setRoutes((prev) =>
          prev.map((r) =>
            r.id === edgeId
              ? {
                  ...r,
                  loading: false,
                  error:
                    error instanceof Error && error.message
                      ? error.message
                      : '获取公共交通候选方案失败',
                }
              : r
          )
        );
        return;
      }

      const current = routesRef.current.find((r) => r.id === edgeId);
      const start = nodesRef.current.find((n) => n.id === current?.fromId);
      const end = nodesRef.current.find((n) => n.id === current?.toId);
      if (
        !current ||
        !start ||
        !end ||
        requests.current.get(edgeId) !== request ||
        session?.readOnly ||
        current.mode !== 'transit' ||
        JSON.stringify(waypoints) !==
          JSON.stringify([[start.lng, start.lat], ...current.viaPoints, [end.lng, end.lat]])
      ) {
        return;
      }

      const browsedOptions = options.map((option) => ({
        ...option,
        browsePreference: preference,
      }));

      setRoutes((prev) =>
        prev.map((r) => {
          if (r.id !== edgeId) return r;
          return {
            ...r,
            loading: false,
            transitOptions: browsedOptions,
          };
        })
      );
    },
    [hydrateEdgeRoute, pushUndo, session]
  );

  const handleSelectTransitOption = useCallback(
    (edgeId: string, option: TransitOption) => {
      if (session?.readOnly) return;
      if (edgeId.startsWith('link:')) return;
      pushUndo();
      setRoutes((prev) =>
        prev.map((r) =>
          r.id === edgeId
            ? {
                ...r,
                rawCoords: option.coords,
                distanceKm: option.distanceKm,
                transitSummary: option.summary,
                selectedTransitOptionId: option.id,
                transitPreference:
                  (option as TransitOption & { browsePreference?: TransitPreference })
                    .browsePreference ?? r.transitPreference,
                error: undefined,
              }
            : r
        )
      );
      showToast(`已切换公共交通方案：${option.summary}`);
    },
    [pushUndo, session, showToast]
  );

  const handleMoveRoute = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (viewer) return;
      if (fromIndex === toIndex) return;
      const len = routesRef.current.length;
      if (fromIndex < 0 || fromIndex >= len || toIndex < 0 || toIndex >= len) return;
      pushUndo();
      setRoutes((prev) => {
        if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length) {
          return prev;
        }
        const next = [...prev];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return next;
      });
    },
    [pushUndo, viewer]
  );

  const handleSortRoutesByDay = useCallback(() => {
    if (viewer) return;
    if (routesRef.current.length <= 1) return;
    pushUndo();
    setRoutes((prev) => sortRoutesByDay(prev, true));
    showToast('已按天数与行程连接顺序自动排序路线');
  }, [pushUndo, showToast, viewer]);

  const handleSortNodesByDay = useCallback(() => {
    if (viewer) return;
    if (nodesRef.current.length <= 1) return;
    pushUndo();
    setNodes((prev) => sortNodesByDay(prev));
    showToast('已按天数顺序自动排序目的地');
  }, [pushUndo, showToast, viewer]);

  const handleDeleteRoute = useCallback(
    (id: string) => {
      if (viewer) return;
      if (id.startsWith('link:')) return;
      pushUndo();
      setRoutes((prev) => prev.filter((r) => r.id !== id));
      if (selectedRouteIdRef.current === id) setSelectedRouteId(null);
    },
    [pushUndo, viewer]
  );

  const handleInsertViaPoint = useCallback(
    (routeId: string, insertIndex: number, lngLat: LngLat) => {
      if (viewer) return;
      if (routeId.startsWith('link:')) return;
      const existing = routesRef.current.find((r) => r.id === routeId);
      if (!existing) return;
      pushUndo();
      const nextVia = [...existing.viaPoints];
      nextVia.splice(insertIndex, 0, lngLat);

      setRoutes((prev) =>
        prev.map((r) =>
          r.id === routeId
            ? {
                ...r,
                viaPoints: nextVia,
                rawCoords: [],
                distanceKm: undefined,
                transitSummary: undefined,
                transitOptions: undefined,
                selectedTransitOptionId: undefined,
              }
            : r
        )
      );
      setSelectedRouteId(routeId);
      setSelectedNodeId(null);

      if (existing.mode !== 'free-curve' && existing.mode !== 'flight') {
        const from = nodesRef.current.find((n) => n.id === existing.fromId);
        const to = nodesRef.current.find((n) => n.id === existing.toId);
        if (from && to) {
          window.setTimeout(() => {
            hydrateEdgeRoute(
              routeId,
              existing.mode,
              [[from.lng, from.lat], ...nextVia, [to.lng, to.lat]],
              existing.transitPreference
            );
          }, 0);
        }
      }
      showToast('已插入控制点，可拖动塑形（右键删除）');
    },
    [hydrateEdgeRoute, pushUndo, showToast, viewer]
  );

  const handleMoveViaPoint = useCallback(
    (routeId: string, viaIndex: number, lngLat: LngLat, commit: boolean) => {
      if (viewer) return;
      if (routeId.startsWith('link:')) return;
      const edge = routesRef.current.find((r) => r.id === routeId);
      if (!edge) return;
      if (session) session.dragging = !commit;
      const viaPoints = edge.viaPoints.map((point, i) => (i === viaIndex ? lngLat : point));
      handleUpdateRoute(routeId, { viaPoints }, commit && edge.mode !== 'free-curve' && edge.mode !== 'flight', false);
      if (commit) session?.endDrag();
    },
    [session, handleUpdateRoute, viewer]
  );

  const handleRemoveViaPoint = useCallback(
    (routeId: string, viaIndex: number) => {
      if (viewer) return;
      if (routeId.startsWith('link:')) return;
      const existing = routesRef.current.find((r) => r.id === routeId);
      if (!existing) return;
      pushUndo();
      const nextVia = existing.viaPoints.filter((_, idx) => idx !== viaIndex);

      setRoutes((prev) =>
        prev.map((r) =>
          r.id === routeId
            ? {
                ...r,
                viaPoints: nextVia,
                rawCoords: [],
                distanceKm: undefined,
                transitSummary: undefined,
                transitOptions: undefined,
                selectedTransitOptionId: undefined,
              }
            : r
        )
      );

      if (existing.mode !== 'free-curve' && existing.mode !== 'flight') {
        const from = nodesRef.current.find((n) => n.id === existing.fromId);
        const to = nodesRef.current.find((n) => n.id === existing.toId);
        if (from && to) {
          window.setTimeout(() => {
            hydrateEdgeRoute(
              routeId,
              existing.mode,
              [[from.lng, from.lat], ...nextVia, [to.lng, to.lat]],
              existing.transitPreference
            );
          }, 0);
        }
      }
    },
    [hydrateEdgeRoute, pushUndo, viewer]
  );

  // Single-day focus toggle + smooth crop-aware zoom
  const handleToggleFocusDay = useCallback(
    (day: number | null) => {
      setFocusedDay(day);
      const { nodes, routes } = visibleRef.current;
      if (day === null) {
        fitNodesInsideCrop(nodes);
        return;
      }
      const linkedIds = new Set<string>();
      for (const r of routes) {
        if (r.day === day) {
          linkedIds.add(r.fromId);
          linkedIds.add(r.toId);
        }
      }
      const dayNodes = nodes.filter((n) => n.day === day || linkedIds.has(n.id));
      if (dayNodes.length > 0) {
        fitNodesInsideCrop(dayNodes);
      }
    },
    [fitNodesInsideCrop]
  );

  const handleLocateVisitNode = useCallback(
    (node: MapNode) => {
      if (!session || session.doc.shared || !node || node.id.startsWith('link:')) return;
      if (!nodesRef.current.some(item => item.id === node.id && !item.id.startsWith('link:'))) return;
      setSelectedNodeId(node.id);
      setSelectedRouteId(null);
      setFocusedDay(null);
      setHoveredDay(null);
      setConnectFromId(null);
      setToolMode(prev => (prev === 'connect' ? 'select' : prev));
      if (session && compact) {
        compactPanelRef.current = null;
        setCompactPanel(null);
        leftVisibleRef.current = false;
      }
      const map = mapRef.current;
      if (map) {
        map.flyTo({
          center: [node.lng, node.lat],
          zoom: Math.max(map.getZoom(), 11.5),
          duration: 600,
        });
      }
    },
    [session, compact]
  );

  const ensureVisitSaved = useCallback(async () => {
    if (!session || !workspace?.ensureSaved) return false;
    return workspace.ensureSaved(session.doc.id);
  }, [session, workspace?.ensureSaved]);

  const applyProjectData = useCallback(
    (proj: ProjectData, toastMsg: string, forceRefetch = false) => {
      pushUndo();
      setPendingDraft(null);
      setFocusedDay(null);
      setTitle(proj.title);
      const importedId = (id: string) => id.startsWith('link:') ? `copy:${id.slice(5)}` : id;
      setNodes(proj.nodes.map((n) => ({ ...n, id: importedId(n.id) })));
      const importedRoutes = proj.routes.map((r) => ({
        ...r, id: importedId(r.id), fromId: importedId(r.fromId), toId: importedId(r.toId),
      }));
      setRoutes(importedRoutes);
      setStyleConfig((prev) => ({
        ...proj.style,
        mapboxToken: prev.mapboxToken,
        basemapProvider: prev.basemapProvider,
      }));
      setSelectedNodeId(null);
      setSelectedRouteId(null);
      setConnectFromId(null);
      if (proj.viewport) {
        mapRef.current?.flyTo({
          center: proj.viewport.center,
          zoom: proj.viewport.zoom,
          duration: 680,
        });
      }
      window.setTimeout(() => hydrateMissingRoutes(importedRoutes, forceRefetch), 150);
      showToast(toastMsg);
    },
    [hydrateMissingRoutes, pushUndo, showToast]
  );

  const handleClearAll = useCallback(() => {
    if (viewer) return;
    pushUndo();
    if (!session) clearRecoveryDraft();
    setPendingDraft(null);
    setFocusedDay(null);
    const blank = createBlankProject();
    setTitle(blank.title);
    setNodes([]);
    setRoutes([]);
    setStyleConfig((prev) => ({
      ...prev,
      hud: {
        ...prev.hud,
        subtitle: '',
        dateRange: '',
        daysOverride: undefined,
      },
    }));
    setSelectedNodeId(null);
    setSelectedRouteId(null);
    setConnectFromId(null);
    setIsDirty(false);
    showToast('已新建空白画布，可用顶部搜索框或「导入」快速建图');
  }, [session, pushUndo, showToast, viewer]);

  const handleSaveJson = useCallback(() => {
    const exportGraph = withLinks(
      { nodes: nodesRef.current, routes: routesRef.current, title },
      session?.doc.links ?? [],
    );
    const compact = serializeProjectCompact({
      version: 2,
      title,
      viewport,
      nodes: exportGraph.nodes,
      routes: exportGraph.routes,
      style: { ...styleConfig, mapboxToken: '' },
    });
    const blob = new Blob([JSON.stringify(compact, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(title, 'travel-route')}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setIsDirty(false);
    if (!session) clearRecoveryDraft();
    showToast('压缩工程文件已保存 (.json)');
  }, [session, showToast, styleConfig, title, viewport]);

  // Unified Import Modal callbacks
  const handleOpenProjectFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const proj = parseProjectJsonText(text, file.name);
        applyProjectData(proj, `已打开工程「${proj.title}」`, false);
        setIsDirty(false);
      } catch {
        showToast('读取工程文件失败，请确认 .json 格式正确');
      }
    },
    [applyProjectData, showToast]
  );

  const handleMergeProjectFiles = useCallback(
    async (
      files: File[],
      options: { appendDays: boolean; dedupeNearbyStops: boolean }
    ) => {
      try {
        const parsedList: ProjectData[] = [];
        for (const f of files) {
          parsedList.push(parseProjectJsonText(await f.text(), f.name));
        }
        pushUndo();
        setPendingDraft(null);
        const merged = mergeProjectData(nodesRef.current, routesRef.current, parsedList, options);
        setNodes(merged.nodes);
        setRoutes(merged.routes);
        setFocusedDay(null);
        window.setTimeout(() => {
          fitNodesInsideCrop(merged.nodes);
          hydrateMissingRoutes(merged.routes, false);
        }, 120);
        showToast(
          `已合并 ${files.length} 个工程（新增 ${merged.addedNodes} 站 · ${merged.addedRoutes} 段路线）`
        );
      } catch {
        showToast('合并工程失败，请确认所选文件均为有效 .json');
      }
    },
    [fitNodesInsideCrop, hydrateMissingRoutes, pushUndo, showToast]
  );

  const handleImportTrackFiles = useCallback(
    async (files: File[], mode: RouteMode) => {
      if (viewer) return;
      try {
        const incomingNodes: MapNode[] = [];
        const incomingRoutes: RouteEdge[] = [];
        for (const f of files) {
          const parsed = parseExternalTrackFile(await f.text(), f.name, mode);
          incomingNodes.push(...parsed.nodes);
          incomingRoutes.push(...parsed.routes);
        }
        if (incomingNodes.length === 0 && incomingRoutes.length === 0) {
          showToast('未在文件中识别到有效坐标或轨迹');
          return;
        }
        pushUndo();
        setPendingDraft(null);
        const nextNodes = [...nodesRef.current, ...incomingNodes];
        const nextRoutes = [...routesRef.current, ...incomingRoutes];
        setNodes(nextNodes);
        setRoutes(nextRoutes);
        window.setTimeout(() => fitNodesInsideCrop(nextNodes), 100);
        showToast(
          `已导入轨迹：${incomingNodes.length} 个端点 · ${incomingRoutes.length} 段轨迹`
        );
      } catch {
        showToast('轨迹解析失败，请确认格式为 GPX / KML / GeoJSON');
      }
    },
    [fitNodesInsideCrop, pushUndo, showToast, viewer]
  );

  const handleBatchImportPlaces = useCallback(
    async (
      rawText: string,
      options: { mode: RouteMode; autoConnect: boolean },
      onProgress: (done: number, total: number, currentName: string) => void
    ) => {
      const items = parseBatchPlaceText(rawText);
      if (items.length === 0) {
        showToast('未识别到有效地点名称');
        return;
      }

      const createdNodes: MapNode[] = [];
      const failedNames: string[] = [];
      let bias: LngLat = viewport.center;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        onProgress(i, items.length, item.name);
        const matches = await searchPlaces(item.name, {
          biasCenter: bias,
          mapboxToken: styleRef.current.mapboxToken,
        });
        const best = matches[0];
        if (!best) {
          failedNames.push(item.name);
          continue;
        }
        bias = [best.lng, best.lat];
        const icon = inferNodeIcon(item.name, best.category);
        createdNodes.push({
          id: uid('n'),
          name: item.name,
          lng: best.lng,
          lat: best.lat,
          tier: i === 0 || i === items.length - 1 ? 'major' : 'minor',
          icon: icon !== 'dot' ? icon : undefined,
          day: item.day,
          labelOffset: [12, 2],
          labelAnchor: 'start',
        });
        onProgress(i + 1, items.length, item.name);
        // Gentle throttle to stay friendly with free Nominatim/Photon APIs
        if (i < items.length - 1) {
          await new Promise((r) => window.setTimeout(r, 260));
        }
      }

      if (createdNodes.length === 0) {
        showToast('未能定位到输入地名，请检查名称或尝试中英文标准地名');
        return;
      }

      pushUndo();
      setPendingDraft(null);
      const isArc = options.mode === 'free-curve' || options.mode === 'flight';
      const createdRoutes: RouteEdge[] = [];
      if (options.autoConnect && createdNodes.length >= 2) {
        for (let i = 0; i < createdNodes.length - 1; i++) {
          const a = createdNodes[i];
          const b = createdNodes[i + 1];
          createdRoutes.push({
            id: uid('r'),
            fromId: a.id,
            toId: b.id,
            mode: options.mode,
            day: b.day ?? a.day,
            viaPoints: [],
            rawCoords: [],
            transitPreference: options.mode === 'transit' ? 'all' : undefined,
            curveArch:
              options.mode === 'flight'
                ? 0.24
                : options.mode === 'free-curve'
                  ? 0.18
                  : undefined,
            loading: !isArc,
          });
        }
      }

      const nextNodes = [...nodesRef.current, ...createdNodes];
      const nextRoutes = [...routesRef.current, ...createdRoutes];
      setNodes(nextNodes);
      setRoutes(nextRoutes);

      window.setTimeout(() => {
        fitNodesInsideCrop(nextNodes);
        if (createdRoutes.length > 0) hydrateMissingRoutes(createdRoutes, false);
      }, 120);

      showToast(
        failedNames.length > 0
          ? `已批量添加 ${createdNodes.length} 站（未找到：${failedNames.slice(0, 3).join('、')}）`
          : `已批量定位 ${createdNodes.length} 站${createdRoutes.length > 0 ? `并规划 ${createdRoutes.length} 段路线` : ''}`
      );
    },
    [fitNodesInsideCrop, hydrateMissingRoutes, pushUndo, showToast, viewport.center]
  );

  // In-app custom style presets (stored in localStorage, no extra files)
  const handleSaveCustomTheme = useCallback(
    (name: string) => {
      const s = styleRef.current;
      const preset: CustomThemePreset = {
        id: uid('theme'),
        name,
        createdAt: Date.now(),
        patch: {
          routeColor: s.routeColor,
          routeGlowColor: s.routeGlowColor,
          routeWidth: s.routeWidth,
          routeGlowStrength: s.routeGlowStrength,
          smoothness: s.smoothness,
          nodeCoreColor: s.nodeCoreColor,
          nodeGlowColor: s.nodeGlowColor,
          majorDotRadius: s.majorDotRadius,
          minorDotRadius: s.minorDotRadius,
          labelColor: s.labelColor,
          majorFontSize: s.majorFontSize,
          minorFontSize: s.minorFontSize,
          fontFamily: s.fontFamily,
          basemapLandColor: s.basemapLandColor,
          basemapWaterColor: s.basemapWaterColor,
          basemapRoadOpacity: s.basemapRoadOpacity,
          basemapRailOpacity: s.basemapRailOpacity,
          basemapBoundaryOpacity: s.basemapBoundaryOpacity,
          basemapCoastlineOpacity: s.basemapCoastlineOpacity,
        },
      };
      setCustomThemes((prev) => {
        const next = [...prev, preset];
        saveCustomThemes(next);
        return next;
      });
      setStyleConfig((prev) => ({ ...prev, themeId: preset.id }));
      showToast(`已保存应用内风格预设「${name}」`);
    },
    [showToast]
  );

  const handleDeleteCustomTheme = useCallback(
    (id: string) => {
      setCustomThemes((prev) => {
        const next = prev.filter((t) => t.id !== id);
        saveCustomThemes(next);
        return next;
      });
      showToast('已删除自定义风格预设');
    },
    [showToast]
  );

  const handleUploadFont = useCallback(
    async (file: File) => {
      try {
        const buf = await file.arrayBuffer();
        const fontName = file.name.replace(/\.(ttf|otf|woff2?)$/i, '');
        const face = new FontFace(fontName, buf, { weight: '400 600' });
        await face.load();
        document.fonts.add(face);
        await persistCustomFont(fontName, buf);
        setCustomFonts((prev) => (prev.includes(fontName) ? prev : [...prev, fontName]));
        setStyleConfig((prev) => ({ ...prev, fontFamily: fontName }));
        showToast(`已加载并保存字体「${fontName}」`);
      } catch {
        showToast('字体文件加载失败，请确认格式为 .ttf/.otf/.woff2');
      }
    },
    [showToast]
  );

  const handleRemoveCustomFont = useCallback(
    async (name: string) => {
      await removePersistedCustomFont(name);
      setCustomFonts((prev) => prev.filter((f) => f !== name));
      setStyleConfig((prev) =>
        prev.fontFamily === name ? { ...prev, fontFamily: 'LXGW WenKai' } : prev
      );
      showToast(`已移除自定义字体「${name}」`);
    },
    [showToast]
  );

  const handleExportPng = useCallback(
    async (scale: number) => {
      const map = mapRef.current;
      if (!map) return;
      try {
        const mobile = phoneRef.current;
        const crop = cropRectRef.current;
        const size = mobile ? Math.round(Math.max(crop.width, crop.height) * scale) + 'px' : scale + 'x';
        await exportHighResPng({
          requireNativeResolution: mobile,
          map,
          title,
          nodes: visibleRef.current.nodes,
          routes: visibleRef.current.routes,
          style: styleRef.current,
          crop: cropRectRef.current,
          scale,
          filename: `${sanitizeFilename(title, 'route-map')}_${size}.png`,
          cloudTileBase,
          cloudToken: cloudTileBase ? getAuthToken() ?? undefined : undefined,
        });
        showToast(`已导出 ${size} 真高清 PNG 成品图`);
      } catch (err) {
        console.error(err);
        showToast(phoneRef.current ? '图片渲染失败，请检查网络或降低分辨率再试' : 'PNG 导出失败，请检查控制台日志');
      }
    },
    [cloudTileBase, showToast, title]
  );

  const handleExportSvg = useCallback(
    async (includeBasemap: boolean) => {
      const map = mapRef.current;
      if (!map) return;
      try {
        await exportLayeredSvg({
          map,
          title,
          nodes: visibleRef.current.nodes,
          routes: visibleRef.current.routes,
          style: styleRef.current,
          crop: cropRectRef.current,
          includeBasemap,
          filename: `${sanitizeFilename(title, 'route-map')}_layered.svg`,
          cloudTileBase,
          cloudToken: cloudTileBase ? getAuthToken() ?? undefined : undefined,
        });
        showToast('已导出完整分层 SVG（含图例与装饰层）');
      } catch (err) {
        console.error(err);
        showToast('SVG 导出失败，请检查控制台日志');
      }
    },
    [cloudTileBase, showToast, title]
  );

  const selectNode = useCallback(
    (id: string | null) => {
      if (id?.startsWith('link:')) {
        if (toolMode === 'connect') {
          showToast('连线模式下请先退出连线 (Esc)，再点击引用进入来源项目');
          return;
        }
        const source = linkSourceId(id);
        if (source && workspace) void workspace.open(source);
        else showToast('无法打开来源项目');
        return;
      }
      setSelectedNodeId(id);
    },
    [showToast, toolMode, workspace]
  );

  const selectRoute = useCallback(
    (id: string | null) => {
      if (id?.startsWith('link:')) {
        if (toolMode === 'connect') {
          showToast('连线模式下请先退出连线 (Esc)，再点击引用进入来源项目');
          return;
        }
        const source = linkSourceId(id);
        if (source && workspace) void workspace.open(source);
        else showToast('无法打开来源项目');
        return;
      }
      setSelectedRouteId(id);
    },
    [showToast, toolMode, workspace]
  );

  const hasLocalSelection = useMemo(() => {
    const localNode = Boolean(
      selectedNodeId &&
      !selectedNodeId.startsWith('link:') &&
      visible.nodes.some((node) => node.id === selectedNodeId && !node.id.startsWith('link:'))
    );
    const localRoute = Boolean(
      selectedRouteId &&
      !selectedRouteId.startsWith('link:') &&
      visible.routes.some((route) => route.id === selectedRouteId && !route.id.startsWith('link:'))
    );
    return localNode || localRoute;
  }, [selectedNodeId, selectedRouteId, visible.nodes, visible.routes]);

  const revealObjectForSelection = useCallback(() => {
    if (viewer || zenModeRef.current || compactRef.current) return;
    if (toolMode !== 'select') return;
    const current = activeGroupRef.current;
    if (current === OBJECT_GROUP || current === 'export') return;
    objectReturnGroupRef.current = current;
    activeGroupRef.current = OBJECT_GROUP;
    setActiveGroup(OBJECT_GROUP);
  }, [toolMode, viewer]);

  const selectNodeForMap = useCallback((id: string | null) => {
    selectNode(id);
    if (id && !id.startsWith('link:')) {
      setSelectedRouteId(null);
      revealObjectForSelection();
    }
  }, [selectNode, revealObjectForSelection]);

  const selectRouteForMap = useCallback((id: string | null) => {
    selectRoute(id);
    if (id && !id.startsWith('link:')) {
      setSelectedNodeId(null);
      revealObjectForSelection();
    }
  }, [selectRoute, revealObjectForSelection]);

  const handleInspectSelected = useCallback(() => {
    if (viewer || zenModeRef.current) return;
    const nodeId = selectedNodeIdRef.current;
    const routeId = selectedRouteIdRef.current;
    const hasLocal = Boolean(
      (nodeId &&
        !nodeId.startsWith('link:') &&
        nodesRef.current.some((node) => node.id === nodeId && !node.id.startsWith('link:'))) ||
      (routeId &&
        !routeId.startsWith('link:') &&
        routesRef.current.some((route) => route.id === routeId && !route.id.startsWith('link:')))
    );
    if (!hasLocal) return;
    const current = activeGroupRef.current;
    if (current !== OBJECT_GROUP) {
      objectReturnGroupRef.current =
        current && current !== 'export' ? current : null;
      activeGroupRef.current = OBJECT_GROUP;
      setActiveGroup(OBJECT_GROUP);
    }
    writeEditorPreference(RIGHT_DRAWER_KEY, OBJECT_GROUP);
    if (compactRef.current) {
      compactPanelRef.current = 'right';
      setCompactPanel('right');
      leftVisibleRef.current = false;
      if (!session) {
        leftOpenRef.current = false;
        setLeftOpen(false);
      }
    }
  }, [session, viewer]);

  const handleLocateEditor = useCallback((id: string, kind: 'node' | 'route') => {
    const map = mapRef.current;
    if (!map) return;
    const pausedSpatial = Boolean(spatialTransitionRef.current);
    if (pausedSpatial) {
      if (spatialFrameRef.current !== null) {
        window.cancelAnimationFrame(spatialFrameRef.current);
        spatialFrameRef.current = null;
      }
      const transition = spatialTransitionRef.current;
      if (transition?.timer) window.clearTimeout(transition.timer);
      spatialTransitionRef.current = null;
      suppressViewportRef.current = true;
      window.setTimeout(() => { suppressViewportRef.current = false; }, 0);
    }
    const reduced = prefersReducedMotion();
    const commitReducedViewport = () => {
      if (!pausedSpatial) return;
      window.requestAnimationFrame(() => {
        suppressViewportRef.current = false;
        try {
          const center = map.getCenter();
          const zoom = map.getZoom();
          if (Number.isFinite(center.lng) && Number.isFinite(center.lat) && Number.isFinite(zoom)) {
            handleViewportChange([center.lng, center.lat], zoom);
          }
        } catch {
          // Keep the current viewport if the map cannot report its camera.
        }
      });
    };
    const locatePoint = (center: LngLat) => {
      const zoom = Math.max(map.getZoom(), 11.5);
      if (reduced) {
        try { map.jumpTo({ center, zoom }); } catch { /* Best effort. */ }
        commitReducedViewport();
      } else {
        try { map.easeTo({ center, zoom, duration: 360 }); } catch { /* Best effort. */ }
      }
    };
    if (kind === 'node') {
      const node = nodesRef.current.find(n => n.id === id && !n.id.startsWith('link:'));
      if (!node) return;
      locatePoint([node.lng, node.lat]);
      return;
    }
    const route = routesRef.current.find(r => r.id === id && !r.id.startsWith('link:'));
    if (!route) return;
    const coords: LngLat[] = [];
    if (route.rawCoords.length >= 2) {
      coords.push(...route.rawCoords);
    } else {
      const from = nodesRef.current.find(n => n.id === route.fromId);
      const to = nodesRef.current.find(n => n.id === route.toId);
      if (from) coords.push([from.lng, from.lat]);
      coords.push(...route.viaPoints);
      if (to) coords.push([to.lng, to.lat]);
    }
    if (coords.length === 0) return;
    if (coords.length === 1) {
      locatePoint(coords[0]);
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const point of coords) bounds.extend(point);
    if (reduced) {
      try { map.fitBounds(bounds, { padding: 56, duration: 0 }); } catch { /* Best effort. */ }
      commitReducedViewport();
    } else {
      try { map.fitBounds(bounds, { padding: 56, duration: 380 }); } catch { /* Best effort. */ }
    }
  }, [handleViewportChange]);

  const handleShowOverlays = useCallback((value: boolean) => {
    setShowOverlays(value);
  }, []);

  const sidebarActions = useMemo<EditorContextProps['actions']>(
    () => ({
      onCommitNodeCoords: rehydrateAffectedEdges,
      onDeleteNode: handleDeleteNode,
      onStartConnectFrom: handleStartConnectFrom,
      onReverseRoute: handleReverseRoute,
      onDeleteRoute: handleDeleteRoute,
      onFetchTransitOptions: handleFetchTransitOptions,
      onSelectTransitOption: handleSelectTransitOption,
      globalSmoothness: styleConfig.smoothness,
    }),
    [
      rehydrateAffectedEdges,
      handleDeleteNode,
      handleStartConnectFrom,
      handleReverseRoute,
      handleDeleteRoute,
      handleFetchTransitOptions,
      handleSelectTransitOption,
      styleConfig.smoothness,
    ]
  );

  const editorContext = useMemo<EditorContextProps>(() => ({
    nodes,
    routes,
    selectedNodeId,
    selectedRouteId,
    onSelectNode: selectNodeForMap,
    onSelectRoute: selectRouteForMap,
    onUpdateNode: handleUpdateNode,
    onUpdateRoute: handleUpdateRoute,
    onLocate: handleLocateEditor,
    showOverlays,
    onShowOverlays: handleShowOverlays,
    childCount: anchoredChildCount,
    actions: sidebarActions,
  }), [
    nodes,
    routes,
    selectedNodeId,
    selectedRouteId,
    selectNodeForMap,
    selectRouteForMap,
    handleUpdateNode,
    handleUpdateRoute,
    handleLocateEditor,
    showOverlays,
    handleShowOverlays,
    anchoredChildCount,
    sidebarActions,
  ]);

  const mobile = phone && !zenMode;
  const composing = mobile && (sheet === 'hud' || sheet === 'style' || sheet === 'typography' || sheet === 'export');
  const dockVisible = mobile && toolMode === 'select';
  const inset = dockVisible ? dockHeight : 0;
  const savedPoster = useRef<{ center: maplibregl.LngLat; zoom: number }>();
  const savedEdit = useRef<{ center: maplibregl.LngLat; zoom: number }>();
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (composing) {
      savedEdit.current = { center: map.getCenter(), zoom: map.getZoom() };
      if (savedPoster.current) map.jumpTo(savedPoster.current);
    } else if (savedEdit.current) {
      savedPoster.current = { center: map.getCenter(), zoom: map.getZoom() };
      map.resize();
      map.jumpTo(savedEdit.current);
      savedEdit.current = undefined;
    }
  }, [composing]);
  useEffect(() => {
    if (!mobile || viewer) setMovingPoint(null);
    if (!mobile || toolMode !== 'select') { openSheet(null); return; }
    if (viewer) { openSheet(current => current === 'trip' ? current : null); return; }
    if (hasLocalSelection) openSheet(current => current === null ? 'object' : current);
    else openSheet(current => current === 'object' ? null : current);
  }, [mobile, viewer, selectedNodeId, selectedRouteId, hasLocalSelection, toolMode]);
  const dismiss = useCallback(() => {
    openSheet(null);
    setMovingPoint(null);
    setToolMode('select');
    setConnectFromId(null);
    setSelectedNodeId(null);
    setSelectedRouteId(null);
  }, []);
  const modal = mobile && (!!sheet || toolMode !== 'select');
  useEffect(() => {
    if (!modal) return;
    const key = 'rmsPhoneSheet';
    window.history.pushState({ ...history.state, [key]: true }, '');
    const onBack = () => { if (!history.state?.[key]) dismiss(); };
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
      if (history.state?.[key]) history.back();
    };
  }, [modal, dismiss]);
  useEffect(() => {
    if (!phone && movingPoint) setToolMode('select');
    if (toolMode !== 'add-node') setMovingPoint(null);
  }, [phone, movingPoint, toolMode]);
  const mobileCommand = (type: MobileCommand) => {
    dismiss();
    if (type === 'point' || type === 'connect') {
      setToolMode(type === 'point' ? 'add-node' : 'connect');
      return;
    }
    setCommand(previous => ({ type, seq: (previous?.seq ?? 0) + 1 }));
  };
  const objectInspectorOpen = mobile ? sheet === 'object' : rightVisible && activeGroup === OBJECT_GROUP;
  const inspectShortcut = !viewer && !zenMode && hasLocalSelection && !objectInspectorOpen;

  const handleChangeStyle = useCallback((patch: Partial<StyleConfig>) => {
    setStyleConfig((prev) => ({ ...prev, ...patch }));
    setIsDirty(true);
  }, []);

  const handleChangeHud = useCallback((patch: Partial<MapHudConfig>) => {
    setStyleConfig((prev) => ({
      ...prev,
      hud: { ...prev.hud, ...patch },
    }));
    setIsDirty(true);
  }, []);

  const renderHeader = (status?: React.ReactNode, actions?: React.ReactNode) => zenMode ? (
    <button className="studio-button fixed right-3 top-3 z-40 rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-glass)] px-2 shadow-[var(--ui-shadow)] backdrop-blur-md"
      onClick={toggleZen}>
      <Minimize2 size={16} /> 退出净空模式 (Tab)
    </button>
  ) : (
      <TopBar
        mobile={mobile}
        onLayout={narrow ? () => { dismiss(); setDesktopOverride(value => !value); } : undefined}
        onLayers={() => openSheet('layers')}
        viewer={viewer}
        leftOpen={leftVisible}
        onToggleLeft={toggleLeft}
      onToggleZen={toggleZen}
      theme={theme}
      onToggleTheme={toggleTheme}
      onBack={modal ? dismiss : workspace ? () => { void workspace.open(); } : undefined}
      cloudStatus={status}
      cloudActions={actions}
      shared={shared}
      collaborative={collaborative}
      title={title}
      onChangeTitle={(value) => { setTitle(value); setIsDirty(true); }}
      canUndo={collaborative ? Boolean(session?.history.length) && !session?.dirty : undoStack.length > 0}
      onUndo={handleUndo}
      canRedo={!collaborative && redoStack.length > 0}
      onRedo={handleRedo}
      onLoadSample={() =>
        applyProjectData(
          createHongKongSample(),
          '已载入香港三日示例，正在规划港铁 / 巴士 / 步行路线…',
          true
        )
      }
      onClearAll={handleClearAll}
      onSaveJson={handleSaveJson}
      onOpenImportModal={() => setImportModalOpen(true)}
    />
  );

  const itinerary = <LeftSidebar mobile={mobile}
            objectInspectorOpen={objectInspectorOpen}
            inspectShortcut={inspectShortcut}
            onInspectSelected={mobile ? () => openSheet('object') : handleInspectSelected}
            linkLabels={linkLabels}
            placeChildren={placeChildren}
            viewer={viewer}
            nodes={visible.nodes}
            routes={visible.routes}
            selectedNodeId={selectedNodeId}
            selectedRouteId={selectedRouteId}
            focusedDay={focusedDay}
            onHoverDay={setHoveredDay}
            onToggleFocusDay={mobile ? day => { openSheet(null); handleToggleFocusDay(day); } : handleToggleFocusDay}
            globalSmoothness={sidebarActions.globalSmoothness}
            daysOverride={styleConfig.hud.daysOverride}
            colorByDay={styleConfig.hud.colorByDay}
            onSelectNode={selectNodeForMap}
            onSelectRoute={selectRouteForMap}
            onUpdateNode={handleUpdateNode}
            onCommitNodeCoords={sidebarActions.onCommitNodeCoords}
            onAutoLayoutLabels={handleAutoLayoutLabels}
            onDeleteNode={sidebarActions.onDeleteNode}
            onFlyToNode={(node) =>
              mapRef.current?.flyTo({
                center: [node.lng, node.lat],
                zoom: Math.max(mapRef.current.getZoom(), 11.5),
                duration: 550,
                offset: mobile ? [0, -inset / 2] : undefined,
              })
            }
            onStartConnectFrom={sidebarActions.onStartConnectFrom}
            onUpdateRoute={handleUpdateRoute}
            onReverseRoute={sidebarActions.onReverseRoute}
            onDeleteRoute={sidebarActions.onDeleteRoute}
            onMoveRoute={handleMoveRoute}
            onSortRoutesByDay={handleSortRoutesByDay}
            onSortNodesByDay={handleSortNodesByDay}
            onFetchTransitOptions={sidebarActions.onFetchTransitOptions}
            onSelectTransitOption={sidebarActions.onSelectTransitOption}
            onRefetchAllRoutes={() => hydrateMissingRoutes(undefined, true)}
            schedule={scheduleAvailable && session ? {
              projectId: session.doc.id,
              nodes: scheduleNodes,
              readOnly: viewer,
              liveTick: workspace?.liveTick ?? 0,
              startDate: scheduleStartDate,
              endDate: scheduleEndDate,
              onLocate: handleLocateVisitNode,
              ensureSaved: ensureVisitSaved,
            } : undefined}
          />;
  const inspector = <RightPanel mobile={mobile}
            editor={editorContext}
            zenMode={zenMode}
            activeGroup={mobile ? (sheet === 'trip' || sheet === 'add' ? null : sheet) : rightVisible ? activeGroup : null}
            onChangeGroup={mobile ? openSheet : changeInspectorGroup}
            styleConfig={styleConfig}
            onChangeStyle={handleChangeStyle}
            cropRect={cropRect}
            customThemes={customThemes}
            onSaveCustomTheme={handleSaveCustomTheme}
            onDeleteCustomTheme={handleDeleteCustomTheme}
            onChangeHud={handleChangeHud}
            onExportPng={handleExportPng}
            onExportSvg={handleExportSvg}
            customFonts={customFonts}
            onRemoveCustomFont={handleRemoveCustomFont}
            onUploadFont={handleUploadFont}
          />;

  return (
    <div className={`studio-editor ${mobile ? 'phone-editor' : ''} h-screen w-screen flex flex-col bg-[var(--ui-bg)] text-[var(--ui-text)] font-ui overflow-hidden ${viewer ? 'viewer' : ''}${workspace?.quietEnter ? ' place-flow-enter' : ''}`}>
      {workspace ? (
        <CloudBar workspace={workspace} selected={selectedRouteId} viewport={viewport}
          childRequest={childRequest}
          onFitProject={visible.nodes.length ? () => fitNodesInsideCrop(visible.nodes) : undefined}
          hasContent={nodes.length > 0 || routes.length > 0}>
          {renderHeader}
        </CloudBar>
      ) : renderHeader()}
      {session && viewer && session.dirty && (
        <div role="status"
          className="shrink-0 border-b border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 py-1.5 text-xs text-[var(--ui-text-muted)]">
          你已失去编辑权限。离开前可在文件菜单中选择「导出 JSON」，备份尚未保存的修改。
        </div>
      )}

      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        {!mobile && <div className={leftVisible && !zenMode ? 'absolute inset-y-0 left-0 z-30 md:static md:shrink-0' : 'hidden'}>{itinerary}</div>}

        <div className="relative flex h-full min-w-0 flex-1" style={mobile ? {
          height: composing ? `calc(100% - ${inset}px)` : '100%',
          '--dock-inset': composing ? '0px' : inset + 'px',
        } as React.CSSProperties : undefined}>
          <MapCanvas
            mobileMode={mobile ? composing ? sheet === 'export' ? 'export' : 'design' : 'edit' : undefined}
            mobileBottom={composing ? 0 : inset}
            mobileAction={mobile ? command : undefined}
            movingPoint={mobile && Boolean(movingPoint)}
            mobileReadOnly={mobile && viewer}
            onMobileCancel={mobile ? dismiss : undefined}
            zenMode={zenMode}
            title={title}
            nodes={visible.nodes}
            routes={visible.routes}
            styleConfig={styleConfig}
            initialViewport={initialMapViewport}
            placeChildren={placeChildren}
            currentCenter={viewport.center}
            currentZoom={viewport.zoom}
            toolMode={toolMode}
            setToolMode={(m) => {
              setToolMode(m);
              if (m !== 'connect') setConnectFromId(null);
            }}
            defaultRouteMode={defaultRouteMode}
            setDefaultRouteMode={setDefaultRouteMode}
            selectedNodeId={selectedNodeId}
            selectedRouteId={selectedRouteId}
            connectFromId={connectFromId}
            highlightDay={hoveredDay ?? focusedDay}
            onSelectNode={selectNodeForMap}
            onSelectRoute={selectRouteForMap}
            onMapClickAddNode={mobile && movingPoint ? (lng, lat) => {
              if (viewer || !nodes.some(n => n.id === movingPoint)) return;
              pushUndo();
              handleUpdateNodePos(movingPoint, lng, lat, true);
              setSelectedNodeId(movingPoint);
              openSheet('object');
            } : handleMapClickAddNode}
            onAddNodeFromSearch={handleAddNodeFromSearch}
            onToggleReferenceLabels={() =>
              setStyleConfig((prev) => ({
                ...prev,
                showReferenceLabels: !prev.showReferenceLabels,
              }))
            }
            onNodeClickInConnectMode={handleNodeClickInConnectMode}
            onBeforeDrag={pushUndo}
            onUpdateNodePos={handleUpdateNodePos}
            onUpdateNodeLabelOffset={handleUpdateNodeLabelOffset}
            onInsertViaPoint={handleInsertViaPoint}
            onMoveViaPoint={handleMoveViaPoint}
            onRemoveViaPoint={handleRemoveViaPoint}
            onViewportChange={handleViewportChange}
            onMapReady={handleMapReady}
            onCropRectChange={setCropRect}
            cloudTileBase={cloudTileBase}
            cloudToken={session ? (getAuthToken() ?? undefined) : undefined}
          />
          {!zenMode && workspace?.backTitle && workspace.goBack && (
            <button
              type="button"
              className="studio-button absolute bottom-16 right-3 z-30 overflow-hidden border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-[var(--ui-shadow)]"
              style={{ maxWidth: 'min(240px, calc(100% - 24px))', bottom: mobile ? inset + 12 : undefined }}
              title={`返回 · ${workspace.backTitle}`}
              aria-label={`返回 · ${workspace.backTitle}`}
              onClick={() => { void workspace.goBack?.(); }}
            >
              <ArrowLeft size={16} className="shrink-0" />
              <span className="min-w-0 truncate">返回 · {workspace.backTitle}</span>
            </button>
          )}
        </div>

        {!mobile && !viewer && inspector}
        {dockVisible && <MobileDock sheet={sheet} open={next => next ? openSheet(next) : dismiss()}
          onMove={sheet === 'object' && selectedNodeId && !viewer ? () => {
            const node = nodes.find(n => n.id === selectedNodeId);
            if (!node || node.id.startsWith('link:')) return;
            setMovingPoint(node.id);
            setToolMode('add-node');
            openSheet(null);
            mapRef.current?.easeTo({ center: [node.lng, node.lat], offset: [0, -28], duration: 240 });
          } : undefined}
          command={mobileCommand} onHeight={setDockHeight} viewer={viewer} count={visible.nodes.length} day={focusedDay}>
          {sheet === 'trip' ? itinerary : !viewer && inspector}
        </MobileDock>}
      </div>

      {/* Subtle Unsaved Draft Recovery Pill (only on blank canvas if a draft exists) */}
      {!session && pendingDraft && nodes.length === 0 && routes.length === 0 && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2.5 px-3.5 py-2 rounded-full bg-zinc-950/95 border border-amber-300/45 text-xs text-zinc-200 shadow-2xl backdrop-blur-md">
          <span className="text-zinc-300">
            发现未保存草稿「{pendingDraft.project.title}」（{pendingDraft.project.nodes.length} 站）
          </span>
          <button
            type="button"
            onClick={() => {
              const draft = pendingDraft.project;
              setPendingDraft(null);
              applyProjectData(draft, `已恢复草稿「${draft.title}」`, false);
            }}
            className="px-2.5 py-0.5 rounded-full bg-amber-300/20 hover:bg-amber-300/30 border border-amber-300/50 text-amber-100 font-medium transition"
          >
            恢复
          </button>
          <button
            type="button"
            onClick={() => {
              clearRecoveryDraft();
              setPendingDraft(null);
            }}
            className="text-zinc-500 hover:text-zinc-300 transition"
          >
            忽略
          </button>
        </div>
      )}

      {/* Unified Import Modal (Open JSON / Merge JSON / GPX-KML-GeoJSON / Batch Places) */}
      <ImportModal
        open={importModalOpen && !shared && !viewer}
        defaultRouteMode={defaultRouteMode}
        onClose={() => setImportModalOpen(false)}
        onOpenProjectFile={handleOpenProjectFile}
        onMergeProjectFiles={handleMergeProjectFiles}
        onImportTrackFiles={handleImportTrackFiles}
        onBatchImportPlaces={handleBatchImportPlaces}
      />

      {toast && !zenMode && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-md bg-[var(--ui-glass)] border border-[var(--ui-border-strong)] text-xs text-[var(--ui-text)] shadow-[var(--ui-shadow)] backdrop-blur-md pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}
