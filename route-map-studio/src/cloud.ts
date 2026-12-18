import type { MapNode, ProjectData, RouteEdge } from './types';
import { DEFAULT_HUD, DEFAULT_STYLE } from './presets/samples';

export type Role = 'owner' | 'editor' | 'viewer';
export type UserRole = 'user' | 'admin';
export type StorageSummary = {
  used_bytes: number; project_bytes: number; tile_bytes: number; quota_bytes: number;
  project_count?: number; shared_count?: number;
};
export type ProjectPreview = {
  nodes: Array<{ lng: number; lat: number; major: boolean }>;
  routes: Array<Array<[number, number]>>;
};
export type Graph = Pick<ProjectData, 'title' | 'nodes' | 'routes'>;
export type Summary = {
  id: string; title: string; shared: boolean; role: Role; count: number; creator: string; updated_at: string;
  node_count?: number; days?: number; theme_id?: string; data_bytes?: number;
  tile_bytes?: number; total_bytes?: number; preview?: ProjectPreview;
};
// Existing callers also use Library for the empty state before a response arrives.
export type Library = { username: string; projects: Summary[]; role?: UserRole; storage?: StorageSummary };
export type LibraryPayload = Library & { role: UserRole; storage: StorageSummary };
export type MeInfo = { id: string; username: string; role: UserRole; storage: StorageSummary };
export type FriendItem = { id: string; username: string; since: string; shared_count: number };
export type FriendRequest = { id: string; username: string; created_at: string };
export type FriendsPayload = { friends: FriendItem[]; incoming: FriendRequest[]; outgoing: FriendRequest[] };
export type AdminUserRow = {
  id: string; username: string; role: UserRole; storage_quota_bytes: number;
  used_bytes: number; project_bytes: number; tile_bytes: number; project_count: number;
  shared_count: number; created_at: string;
};
export type AdminUsersPayload = { default_quota_bytes: number; total_used_bytes: number; users: AdminUserRow[] };
export type Link = { id: string; day: number | null; data: Graph };
export type CloudDoc = {
  id: string; role: Role; shared: boolean; revision: number; data: Graph | ProjectData;
  links: Link[]; members: { username: string; role: Role }[];
};
export type TileCacheStatus = {
  cached: number; total: number; syncing: boolean; bytes: number; done?: number; quotaExceeded?: boolean;
};

const sessionKey = 'routemap.session';
export function token() {
  return sessionStorage.getItem(sessionKey);
}
export function getAuthToken() {
  return token();
}
export function setToken(value?: string) {
  if (value) sessionStorage.setItem(sessionKey, value);
  else sessionStorage.removeItem(sessionKey);
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string, public storage?: StorageSummary) {
    super(message);
  }
}
export async function api<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const auth = token();
  const response = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (auth ?? '') },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && auth && token() === auth) window.dispatchEvent(new Event('signedOut'));
    throw new ApiError(result.error, response.status, result.code, result.storage);
  }
  return result;
}

export type CoverMode = 'rail' | 'transit' | 'walk';

export type CoverNode = {
  id: string;
  name: string;
  lng: number;
  lat: number;
  major: boolean;
};

export type CoverRoute = {
  id: string;
  from: string;
  to: string;
  mode: CoverMode;
  label?: string;
  coordinates: Array<[number, number]>;
};

export type CoverResource = {
  slug: string;
  title: string;
  subtitle: string;
  location: string;
  coords_label: string;
  camera: {
    center: [number, number];
    zoom: number;
    pitch: number;
    bearing: number;
  };
  data: {
    nodes: CoverNode[];
    routes: CoverRoute[];
  };
  tile_base: string;
  tile_status?: { cached: number; total: number; ready: boolean };
};

export function fetchCover(): Promise<CoverResource> {
  return api<CoverResource>('/cover');
}

export function fetchMe() {
  return api<MeInfo>('/me');
}

export function renameProject(id: string, title: string) {
  return api<{ id: string; title: string }>(`/projects/${encodeURIComponent(id)}/rename`, { title });
}

export function deleteProject(id: string) {
  return api<Record<string, never>>(`/projects/${encodeURIComponent(id)}`, undefined, 'DELETE');
}

export function fetchFriends() {
  return api<FriendsPayload>('/friends');
}

export function requestFriend(username: string) {
  return api<{ status: 'pending' | 'accepted'; username: string }>('/friends/request', { username });
}

export function respondFriend(username: string, action: 'accept' | 'reject') {
  return api<{ status: 'accepted' | 'rejected' }>('/friends/respond', { username, action });
}

export function removeFriend(username: string) {
  return api<Record<string, never>>('/friends/remove', { username });
}

export function fetchAdminUsers() {
  return api<AdminUsersPayload>('/admin/users');
}

export function updateUserQuota(userId: string, quotaBytes: number) {
  return api<{ id: string; storage_quota_bytes: number }>(`/admin/users/${encodeURIComponent(userId)}/quota`,
    { quota_bytes: quotaBytes });
}

export function updateUserRole(userId: string, role: UserRole) {
  return api<{ id: string; role: UserRole }>(`/admin/users/${encodeURIComponent(userId)}/role`, { role });
}

export function updateAdminSettings(defaultQuotaBytes: number) {
  return api<{ default_quota_bytes: number }>('/admin/settings', { default_quota_bytes: defaultQuotaBytes });
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${Number(value.toFixed(unit ? 1 : 0))} ${units[unit]}`;
}

export function tileStatus(id: string) {
  return api<TileCacheStatus>(`/projects/${id}/tiles`);
}

export function cacheTiles(id: string, viewport?: { center: [number, number]; zoom: number }) {
  return api<TileCacheStatus>(`/projects/${id}/tiles/cache`, viewport ? { viewport } : {});
}

export function initialProject(doc: CloudDoc): ProjectData {
  if ('style' in doc.data) return {
    ...doc.data,
    style: {
      ...DEFAULT_STYLE,
      ...doc.data.style,
      hud: { ...DEFAULT_HUD, ...doc.data.style.hud },
    },
  };
  const { nodes } = doc.data;
  const lng = nodes.map(n => n.lng);
  const lat = nodes.map(n => n.lat);
  const span = Math.max(0.001, Math.max(...lng) - Math.min(...lng), Math.max(...lat) - Math.min(...lat));
  return {
    ...doc.data, version: 2,
    style: { ...DEFAULT_STYLE, hud: { ...DEFAULT_STYLE.hud, subtitle: '', showPosterHud: false } },
    viewport: nodes.length ? {
      center: [(Math.max(...lng) + Math.min(...lng)) / 2, (Math.max(...lat) + Math.min(...lat)) / 2],
      zoom: Math.min(14, Math.max(1, Math.log2(110 / span))),
    } : { center: [114.1, 22.3], zoom: 10 },
  };
}

export function withLinks(personal: Graph, links: Link[]): Graph {
  const nodes = personal.nodes.slice();
  const routes = personal.routes.slice();
  for (const link of links) {
    const prefix = 'link:' + link.id + ':';
    // A boundary stop may also belong to a private leg. Count the junction once.
    const priorStops = nodes.slice();
    const endpoints = new Map<string, string>();
    for (const node of link.data.nodes) {
      const junction = priorStops.find(n => n.lng === node.lng && n.lat === node.lat && n.name === node.name);
      const id = junction?.id ?? prefix + node.id;
      endpoints.set(node.id, id);
      if (!junction) nodes.push({ ...node, id, day: link.day ?? node.day });
    }
    for (const edge of link.data.routes) {
      routes.push({ ...edge, id: prefix + edge.id, fromId: endpoints.get(edge.fromId)!,
        toId: endpoints.get(edge.toId)!, day: link.day ?? edge.day });
    }
  }
  return { title: personal.title, nodes, routes };
}

type Change =
  | { kind: 'title'; id: 'title'; value: string }
  | { kind: 'nodes'; id: string; value: MapNode | null }
  | { kind: 'routes'; id: string; value: RouteEdge | null }
  | { kind: 'order'; target: 'nodes' | 'routes'; ids: string[] };

function changeKey(change: Change): string {
  return change.kind === 'order' ? `order/${change.target}` : `${change.kind}/${change.id}`;
}

function reorderByIds<T extends { id: string }>(items: T[], ids: string[]): T[] {
  const rank = new Map(ids.map((id, i) => [id, i]));
  return [
    ...items.filter(item => rank.has(item.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!),
    ...items.filter(item => !rank.has(item.id)),
  ];
}

// PostgreSQL JSONB reorders object keys. Ignore that ordering when comparing edits.
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameData(v, b[i]));
  }
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => sameData(left[key], right[key]));
}

function diff(before: Graph, after: Graph): Change[] {
  const changes: Change[] = [];
  if (before.title !== after.title) changes.push({ kind: 'title', id: 'title', value: after.title });
  function compare<T extends MapNode | RouteEdge>(
    from: T[],
    to: T[],
    target: 'nodes' | 'routes',
    emit: (id: string, value: T | null) => void
  ) {
    const old = new Map(from.map(item => [item.id, item]));
    for (const item of to) {
      if (!sameData(old.get(item.id), item)) emit(item.id, item);
      old.delete(item.id);
    }
    for (const id of old.keys()) emit(id, null);

    const afterIds = to.map(item => item.id);
    const afterSet = new Set(afterIds);
    const beforeSet = new Set(from.map(item => item.id));
    const expectedOrder = [
      ...from.map(item => item.id).filter(id => afterSet.has(id)),
      ...afterIds.filter(id => !beforeSet.has(id)),
    ];
    if (expectedOrder.length === afterIds.length && expectedOrder.some((id, i) => id !== afterIds[i])) {
      changes.push({ kind: 'order', target, ids: afterIds });
    }
  }
  compare(before.nodes, after.nodes, 'nodes', (id, value) => changes.push({ kind: 'nodes', id, value }));
  compare(before.routes, after.routes, 'routes', (id, value) => changes.push({ kind: 'routes', id, value }));
  return changes;
}

function applyChanges(data: Graph, changes: Change[]): Graph {
  const next = { ...data, nodes: data.nodes.slice(), routes: data.routes.slice() };
  for (const change of changes) {
    if (change.kind === 'title') next.title = change.value;
    else if (change.kind === 'order') next[change.target] = reorderByIds(next[change.target] as Array<MapNode | RouteEdge>, change.ids) as never;
    else {
      const items = next[change.kind];
      const index = items.findIndex(item => item.id === change.id);
      if (change.value) {
        // The discriminated change always targets its corresponding collection.
        const collection: (MapNode | RouteEdge)[] = items;
        collection[index === -1 ? items.length : index] = change.value;
      } else if (index >= 0) items.splice(index, 1);
    }
  }
  return next;
}

export type SaveState = '已保存' | '等待保存' | '保存中' | '保存失败' | '版本冲突';
export type UndoEntry = { undo: Change[]; redo: Change[] };
export function undoGraph(current: Graph, entry: UndoEntry): Graph | null {
  const next = applyChanges(current, entry.undo);
  const restored = applyChanges(next, entry.redo);
  if (diff(current, restored).length) return null;
  const ids = new Set(next.nodes.map(n => n.id));
  if (next.routes.some(r => !ids.has(r.fromId) || !ids.has(r.toId))) return null;
  return next;
}

export function cleanData(data: ProjectData, shared: boolean): Graph | ProjectData {
  const graph = {
    title: data.title, nodes: data.nodes,
    routes: data.routes.map(({ loading, error, transitOptions, selectedTransitOptionId, ...edge }) => edge),
  };
  if (shared) return graph;
  return { ...data, ...graph, style: { ...data.style, mapboxToken: '' } };
}

// One active writer per tab. Hold remote refreshes while local edits are pending.
export class EditorSession {
  draft: Graph | ProjectData;
  history: UndoEntry[] = [];
  undoing = false;
  get readOnly() { return this.doc.role === "viewer"; }
  status: SaveState = '已保存';
  message = '';
  dirty = false;
  dragging = false;
  pendingRefresh = false;
  onChange = () => {};
  onReplace = (_doc: CloudDoc) => {};
  onClosed = () => {};
  private timer?: number;
  private saving?: Promise<boolean>;
  private refreshNumber = 0;
  private disposed = false;

  constructor(public doc: CloudDoc) {
    this.draft = doc.data;
  }

  get path() { return '/projects/' + this.doc.id; }

  change(data: ProjectData) {
    if (this.doc.role === 'viewer' || this.disposed) return;
    const next = cleanData(data, this.doc.shared);
    if (sameData(this.draft, next)) return;
    this.draft = next;
    this.dirty = true;
    if (this.status !== '版本冲突') {
      this.status = '等待保存';
      window.clearTimeout(this.timer);
      if (!this.dragging) this.timer = window.setTimeout(() => void this.flush(), 380);
    }
    this.onChange();
  }

  endDrag() {
    this.dragging = false;
    if (this.dirty) this.timer = window.setTimeout(() => void this.flush(), 80);
    else if (this.pendingRefresh) void this.refresh();
  }

  async flush(): Promise<boolean> {
    window.clearTimeout(this.timer);
    if (this.status === '版本冲突' || this.disposed || this.dragging) return false;
    if (this.saving) return this.saving;
    this.saving = this.writePending();
    const ok = await this.saving;
    this.saving = undefined;
    if (ok && this.pendingRefresh && !this.disposed) await this.refresh();
    return ok;
  }

  private async writePending() {
    while (this.dirty && !this.disposed) {
      ++this.refreshNumber;
      const sent = this.draft;
      const { revision: base, data, shared } = this.doc;
      const changes = shared ? diff(data, sent) : [];
      if (shared && !changes.length) {
        this.dirty = false;
        break;
      }
      this.status = '保存中';
      this.onChange();
      try {
        const result = await api<{ revision: number; merged?: Graph }>(this.path + '/save',
          shared ? { base, changes } : { base, data: sent });
        this.doc = { ...this.doc, data: sent, revision: result.revision };
        if (shared && !this.undoing) {
          this.history.push({ undo: diff(sent, data), redo: changes });
          if (this.history.length > 30) this.history.shift();
        }
        this.undoing = false;
        this.dirty = sent !== this.draft;
        if (result.merged) {
          // Reapply only unsent local operations independent of the intervening changes.
          const pending = diff(sent, this.draft);
          const remote = diff(sent, result.merged);
          const overlaps = pending.some(p => remote.some(r => changeKey(p) === changeKey(r)));
          if (overlaps || this.dragging) throw new ApiError('保存期间有其他更新，请核对最新版本', 409);
          this.doc = { ...this.doc, data: result.merged };
          this.draft = applyChanges(result.merged, pending);
          this.onReplace({ ...this.doc, data: this.draft });
        }
        if (this.dragging) break;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          this.onClosed();
          return false;
        }
        this.status = error instanceof ApiError && error.status === 409 ? '版本冲突' : '保存失败';
        this.message = error instanceof ApiError ? error.message : '连接中断，修改仍在当前页面';
        this.onChange();
        return false;
      }
    }
    this.status = this.dirty ? '等待保存' : '已保存';
    this.message = '';
    this.onChange();
    return !this.dirty;
  }

  async refresh(force = false) {
    const number = ++this.refreshNumber;
    this.pendingRefresh = true;
    try {
      const fresh = await api<CloudDoc>(this.path);
      if (this.disposed || number !== this.refreshNumber) return;
      if (!force && (this.dirty || this.saving || this.dragging) && fresh.role !== 'viewer') return;
      this.pendingRefresh = false;
      const replace = force || fresh.revision !== this.doc.revision || fresh.role !== this.doc.role ||
        (this.doc.shared && diff(this.doc.data, fresh.data).length > 0);
      this.doc = fresh;
      this.draft = fresh.data;
      if (replace) {
        this.dirty = false;
        this.undoing = false;
        this.status = '已保存';
        this.message = '';
        this.onReplace(fresh);
      }
      this.onChange();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) this.onClosed();
      else if (!this.disposed && number === this.refreshNumber) {
        window.setTimeout(() => { if (!this.disposed) void this.refresh(); }, 2500);
      }
    }
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this.timer);
  }
}
