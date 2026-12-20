import type { ProjectPreview, Summary } from '../cloud';
import type { LngLat, MapNode } from '../types';
import { byRecent, titleOf } from './projectTree';

export type EditorViewportSnapshot = {
  center: LngLat;
  zoom: number;
  bearing?: number;
  pitch?: number;
};

export type EditorSnapshot = {
  viewport: EditorViewportSnapshot;
  selectedNodeId: string | null;
  selectedRouteId?: string | null;
  leftOpen: boolean;
  activeGroup: string | null;
  compactPanel: 'left' | 'right' | null;
  zenMode?: boolean;
};

export type PlaceChildRequest = {
  projectId?: string;
  nodeId: string;
  nonce: number;
};

export function anchorNodeIdOf(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const id = (value as { anchorNodeId?: unknown }).anchorNodeId;
  return typeof id === 'string' && id.trim() ? id : null;
}

export function directChildProjects(projects: readonly Summary[], parentId: string): Summary[] {
  return projects
    .filter(project => !project.shared && project.id !== parentId && project.parentId === parentId)
    .sort(byRecent);
}

export function buildPlaceChildrenByNode(
  projects: readonly Summary[],
  parentId: string,
  nodes: readonly MapNode[],
): Map<string, Array<{ id: string; title: string; preview?: ProjectPreview }>> {
  const nodeIds = new Set(
    nodes.filter(node => !node.id.startsWith('link:')).map(node => node.id),
  );
  const byNode = new Map<string, Array<{ id: string; title: string; preview?: ProjectPreview }>>();
  for (const child of directChildProjects(projects, parentId)) {
    const anchorId = anchorNodeIdOf(child);
    if (!anchorId || !nodeIds.has(anchorId)) continue;
    const item = { id: child.id, title: titleOf(child), preview: child.preview };
    const list = byNode.get(anchorId);
    if (list) list.push(item);
    else byNode.set(anchorId, [item]);
  }
  return byNode;
}

export function normalizeRestoredViewport(value: unknown): EditorViewportSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const viewport = value as Partial<EditorViewportSnapshot>;
  if (!Array.isArray(viewport.center) || viewport.center.length < 2) return null;
  const lng = Number(viewport.center[0]);
  const lat = Number(viewport.center[1]);
  const zoom = Number(viewport.zoom);
  if (![lng, lat, zoom].every(Number.isFinite)) return null;
  const bearing = typeof viewport.bearing === 'number' && Number.isFinite(viewport.bearing)
    ? viewport.bearing : 0;
  const pitch = typeof viewport.pitch === 'number' && Number.isFinite(viewport.pitch)
    ? viewport.pitch : 0;
  return { center: [lng, lat], zoom, bearing, pitch };
}
