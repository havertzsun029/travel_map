import type { Summary } from '../cloud';

export type ProjectCompare = (a: Summary, b: Summary) => number;

export const titleOf = (project: Summary) => project.title || '未命名行程';

export const byRecent: ProjectCompare = (a, b) =>
  Date.parse(b.updated_at) - Date.parse(a.updated_at) || titleOf(a).localeCompare(titleOf(b), 'zh-CN');

export function buildProjectTree(projects: Summary[], compare: ProjectCompare = byRecent) {
  const byId = new Map(projects.map(project => [project.id, project]));
  const children = new Map<string, Summary[]>();
  const roots: Summary[] = [];
  for (const project of [...projects].sort(compare)) {
    const parent = project.parentId && byId.has(project.parentId) ? project.parentId : null;
    if (parent) {
      const list = children.get(parent);
      if (list) list.push(project);
      else children.set(parent, [project]);
    } else {
      roots.push(project);
    }
  }
  return { byId, children, roots };
}

export function ancestorIds(id: string, byId: Map<string, Summary>, parentId: string | null | undefined) {
  const result: string[] = [];
  const seen = new Set<string>([id]);
  let cursor = parentId ?? null;
  while (cursor && byId.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    result.unshift(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return result;
}

export function ancestorPath(project: Summary, byId: Map<string, Summary>) {
  return ancestorIds(project.id, byId, project.parentId ?? null)
    .map(id => byId.get(id))
    .filter((item): item is Summary => Boolean(item))
    .map(titleOf)
    .join(' / ');
}

export function projectTreeIds(targetId: string, projects: Summary[]) {
  const { byId, children } = buildProjectTree(projects);
  const root = ancestorIds(targetId, byId, byId.get(targetId)?.parentId)[0] ?? targetId;
  return subtreeIds(root, children);
}

export function subtreeIds(rootId: string, children: Map<string, Summary[]>) {
  const result = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    for (const child of children.get(id) ?? []) stack.push(child.id);
  }
  return result;
}

// Mirror the editor projection using only the current viewer's authorized previews.
// Keep storage and permissions local to each document. Never sum pre-aggregated rows.
export function withProjectPreviews(projects: Summary[]): Summary[] {
  const { byId, children } = buildProjectTree(projects);
  return projects.map(project => {
    if (project.shared || (!children.has(project.id) && !project.referenceIds?.length)) return project;
    const ids = subtreeIds(project.id, children);
    const sources = new Set<string>();
    for (const id of ids) {
      for (const source of byId.get(id)?.referenceIds ?? []) sources.add(source);
    }
    for (const source of sources) {
      if (!byId.has(source) || ids.has(source)) continue;
      for (const id of subtreeIds(source, children)) ids.add(id);
    }
    const preview: NonNullable<Summary['preview']> = { nodes: [], routes: [] };
    let count = 0, nodeCount = 0, days = 0;
    for (const id of ids) {
      const part = byId.get(id);
      if (!part) continue;
      count += part.count;
      nodeCount += part.node_count ?? 0;
      days = Math.max(days, part.days ?? 0);
      // Bound SVG work for large collections.
      preview.nodes.push(...(part.preview?.nodes.slice(0, Math.max(0, 96 - preview.nodes.length)) ?? []));
      preview.routes.push(...(part.preview?.routes.slice(0, Math.max(0, 96 - preview.routes.length)) ?? []));
    }
    return { ...project, count, node_count: nodeCount, days, preview };
  });
}
