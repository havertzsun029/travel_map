import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Database, Layers, Loader2, Users } from 'lucide-react';
import { api, cacheTiles, tileStatus, type Role, type Summary, type TileCacheStatus } from './cloud';
import { createBlankProject } from './presets/samples';
import type { LngLat, MapNode, ProjectData } from './types';
import type { WorkspaceProps } from './Workspace';
import { ProjectNav } from './components/ProjectNav';
import { ancestorIds, titleOf } from './components/projectTree';
import type { PlaceChildRequest } from './components/placeFlow';
import { SpatialBreadcrumb } from './components/SpatialTrail';
import {
  AddReferenceDialog, AddToTripDialog, LegacyLinksDialog, LegacyShareDialog, MembersDialog, NewChildDialog,
} from './components/ProjectDialogs';

const labels: Record<Role, string> = { owner: '所有者', editor: '可编辑', viewer: '只读' };
type Panel = 'members' | 'share' | 'links' | 'references' | 'add-to' | 'child';

function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试';
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function childProjectData(
  style: ProjectData['style'], viewport: { center: LngLat; zoom: number }, title: string,
): ProjectData {
  const base = createBlankProject();
  return {
    ...base,
    title,
    viewport: { center: [viewport.center[0], viewport.center[1]], zoom: viewport.zoom },
    style: {
      ...style,
      mapboxToken: '',
      hud: { ...style.hud, subtitle: '', dateRange: '', daysOverride: undefined },
    },
    nodes: [],
    routes: [],
  };
}

export function CloudBar({
  workspace,
  selected,
  viewport,
  hasContent,
  onFitProject,
  childRequest,
  children,
}: {
  workspace: WorkspaceProps;
  selected: string | null;
  viewport: { center: LngLat; zoom: number };
  hasContent: boolean;
  onFitProject?: () => void;
  childRequest?: PlaceChildRequest | null;
  children: (status: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const { session, library, online, open } = workspace;
  const refreshList = workspace.refreshList;
  const { doc } = session;
  const [navOpen, setNavOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [childAnchorNodeId, setChildAnchorNodeId] = useState<string>();
  const handledChildRequest = useRef<number>();
  const [tiles, setTiles] = useState<TileCacheStatus | null>(null);
  const [cachingTiles, setCachingTiles] = useState(false);
  const prevStatusRef = useRef(session.status);

  useEffect(() => {
    let cancelled = false;
    void tileStatus(doc.id)
      .then((res) => { if (!cancelled) setTiles(res); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [doc.id]);

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = session.status;
    if (prev !== '已保存' && session.status === '已保存' && hasContent) {
      const timer = window.setTimeout(() => {
        void tileStatus(doc.id).then(setTiles).catch(() => {});
      }, 1000);
      return () => window.clearTimeout(timer);
    }
  }, [session.status, doc.id, hasContent]);

  useEffect(() => {
    if (!tiles?.syncing) return;
    const timer = window.setInterval(() => {
      void tileStatus(doc.id).then(setTiles).catch(() => {});
    }, 1200);
    return () => window.clearInterval(timer);
  }, [tiles?.syncing, doc.id]);

  const childRequestNonce = childRequest?.nonce;
  const childRequestNodeId = childRequest?.nodeId;
  const childRequestProjectId = childRequest?.projectId;
  useEffect(() => {
    if (childRequestNonce === undefined || !childRequestNodeId) return;
    if (childRequestProjectId && childRequestProjectId !== doc.id) return;
    if (handledChildRequest.current === childRequestNonce) return;
    handledChildRequest.current = childRequestNonce;
    if (doc.shared || doc.role !== 'owner' || session.revoked) return;
    const node = session.draft.nodes.find(item =>
      item.id === childRequestNodeId && !item.id.startsWith('link:'));
    if (!node) {
      setError('该地点已不存在，无法创建关联子项目');
      setNotice('');
      setPanel(undefined);
      setChildAnchorNodeId(undefined);
      setNavOpen(true);
      return;
    }
    setError('');
    setNotice('');
    setNavOpen(false);
    setChildAnchorNodeId(node.id);
    setPanel('child');
  }, [childRequestNonce, childRequestNodeId, childRequestProjectId, doc.id, doc.shared, doc.role, session]);

  async function handleCacheTiles() {
    if (doc.role === 'viewer' || cachingTiles) return;
    setCachingTiles(true);
    try {
      if (session.dirty && !(await session.flush())) return;
      const next = await cacheTiles(doc.id, viewport);
      setTiles(next);
    } catch {
      // ignore transient tile cache errors
    } finally {
      setCachingTiles(false);
    }
  }

  async function refreshAll() {
    await Promise.all([session.refresh(), refreshList()]);
  }

  async function runAction(action: () => Promise<void>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!(await session.flush())) {
        setError(session.message || '请先保存行程');
        return false;
      }
      await action();
      await refreshAll();
      return true;
    } catch (err) {
      setError(problem(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function toggleNav() {
    setError('');
    setNotice('');
    setNavOpen(value => !value);
  }

  function closeNav() {
    setNavOpen(false);
    setError('');
    setNotice('');
  }

  function openPanel(next: Panel) {
    setError('');
    setNotice('');
    setNavOpen(false);
    if (next === 'child') setChildAnchorNodeId(undefined);
    setPanel(next);
  }

  function closePanel() {
    setPanel(undefined);
    setChildAnchorNodeId(undefined);
    setError('');
    setNotice('');
  }

  async function openProject(id: string) {
    if (busy) return;
    if (id === doc.id) { closeNav(); closePanel(); return; }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!(await session.flush())) {
        setError(session.message || '请先保存行程');
        return;
      }
      setNavOpen(false);
      setPanel(undefined);
      setChildAnchorNodeId(undefined);
      await open(id);
    } catch (err) {
      setError(problem(err));
    } finally {
      setBusy(false);
    }
  }

  async function createChild(title: string) {
    if (busy || doc.shared || doc.role !== 'owner') return false;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!(await session.flush())) {
        setError(session.message || '请先保存行程');
        return false;
      }
      const freshDoc = session.doc;
      if (freshDoc.shared || freshDoc.role !== 'owner' || session.revoked) {
        setError('仅所有者可创建子项目');
        return false;
      }
      const draft = session.draft;
      let anchorNode: MapNode | undefined;
      if (childAnchorNodeId) {
        anchorNode = draft.nodes.find(node =>
          node.id === childAnchorNodeId && !node.id.startsWith('link:'));
        if (!anchorNode) {
          setError('关联地点已不存在，请关闭后重新选择地点');
          return false;
        }
      }
      const style = 'style' in draft ? draft.style : createBlankProject().style;
      const childViewport = anchorNode
        ? { center: [anchorNode.lng, anchorNode.lat] as LngLat, zoom: 12 }
        : { center: [viewport.center[0], viewport.center[1]] as LngLat, zoom: viewport.zoom };
      const data = childProjectData(style, childViewport, title);
      const body: ProjectData & { parentId: string; anchorNodeId?: string } = {
        ...data,
        parentId: freshDoc.id,
      };
      if (anchorNode) body.anchorNodeId = anchorNode.id;
      const result = await api<{ id: string }>('/projects', body);
      await refreshList();
      setPanel(undefined);
      setChildAnchorNodeId(undefined);
      await open(result.id);
      return true;
    } catch (err) {
      setError(problem(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function removeReference(id: string) {
    const ok = await runAction(async () => {
      await api(session.path + '/references', { id, remove: true });
    });
    if (ok) setNotice('已从当前项目移除，原项目未删除');
  }

  async function addReference(sourceId: string) {
    return runAction(async () => {
      await api(session.path + '/references', { id: sourceId });
    });
  }

  async function addToTrip(targetId: string) {
    return runAction(async () => {
      await api(`/projects/${encodeURIComponent(targetId)}/references`, { id: doc.id });
    });
  }

  async function setMember(username: string, role: Role | null) {
    return runAction(async () => {
      await api(session.path + '/members', { username, role });
    });
  }

  async function setChildAnchor(childId: string, anchorNodeId: string | null): Promise<boolean> {
    if (busy || doc.shared || doc.role !== 'owner') return false;
    const child = library.projects.find(project => project.id === childId);
    if (!child || child.shared || child.parentId !== doc.id || child.role !== 'owner') return false;
    const nextAnchor = anchorNodeId || null;
    const ok = await runAction(async () => {
      await api(`/projects/${encodeURIComponent(childId)}/anchor`, { anchorNodeId: nextAnchor });
    });
    if (ok) {
      setNotice(nextAnchor
        ? `已更新「${titleOf(child)}」的关联地点`
        : `已取消「${titleOf(child)}」的地点关联`);
    }
    return ok;
  }

  async function shareSegment(name: string, ids: string[]) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!(await session.flush())) {
        setError(session.message || '请先保存行程');
        return;
      }
      const result = await api<{ id?: string }>(session.path + '/share',
        { name, ids, base: session.doc.revision });
      if (result.id) {
        if (typeof refreshList === 'function') await refreshList();
        setPanel(undefined);
        await open(result.id);
      } else {
        await refreshAll();
      }
    } catch (err) {
      setError(problem(err));
    } finally {
      setBusy(false);
    }
  }

  async function applyLink(id: string, day: number | null, remove = false) {
    return runAction(async () => {
      await api(session.path + '/links', {
        id, day, base: session.doc.revision, ...(remove ? { remove: true } : {}),
      });
    });
  }

  const saveFailed = session.status === '保存失败';
  const conflict = session.status === '版本冲突';
  const ancestorCrumbs = useMemo(() => {
    const byId = new Map(library.projects.map(project => [project.id, project] as const));
    const currentSummary = byId.get(doc.id);
    const parentId = doc.parentId ?? currentSummary?.parentId ?? null;
    return ancestorIds(doc.id, byId, parentId)
      .map(id => byId.get(id))
      .filter((item): item is Summary => Boolean(item))
      .map(item => ({ id: item.id, title: titleOf(item) }));
  }, [library.projects, doc.id, doc.parentId]);
  const accessBadge = doc.shared
    ? (doc.role === 'viewer' ? '只读' : '共享')
    : doc.role === 'owner' ? (doc.collaborative ? '协作' : null) : labels[doc.role];
  const status = <>
    <SpatialBreadcrumb ancestors={ancestorCrumbs} busy={busy} onOpen={id => { void openProject(id); }} />
    <div className="rms-cloud-status">
      {accessBadge && (
        <span className="rms-cloud-badge sr-only sm:not-sr-only"
          title={!doc.shared && doc.role !== 'owner' && doc.inheritedRole
            ? `继承权限：${doc.inheritedRole === 'viewer' ? '只读' : '可编辑'}` : undefined}>
          {accessBadge}
        </span>
      )}
      <span className="rms-cloud-state" role="status"
        title={[online ? '' : '同步重连中', session.status, session.message].filter(Boolean).join(' · ')}>
        <span className="rms-cloud-dot" style={{ background: conflict || saveFailed
          ? 'var(--ui-danger)' : online && session.status === '已保存' ? 'var(--ui-success)' : 'var(--ui-warning)' }} />
        <span className="sr-only sm:not-sr-only">{online ? session.status : '同步重连中 · ' + session.status}</span>
      </span>
      {conflict && (
        <button className="studio-button" title="丢弃本地修改并加载最新版本" onClick={() => session.refresh(true)}>重载</button>
      )}
      {doc.role !== 'viewer' && !conflict && (saveFailed || (session.dirty && session.status !== '保存中')) && (
        <button className="studio-button" onClick={() => session.flush()}>{saveFailed ? '重试' : '保存'}</button>
      )}
    </div>
  </>;

  const syncing = cachingTiles || Boolean(tiles?.syncing);
  const tileLabel = syncing
    ? '同步底图' + (tiles?.syncing ? ` ${tiles.done ?? tiles.cached}/${tiles.total}` : '')
    : `底图 ${tiles?.cached ?? 0} 块 · ${formatBytes(tiles?.bytes ?? 0)}`;
  const canManage = !doc.shared && doc.role === 'owner';
  const actions = <>
    <button type="button" className="studio-button tabular-nums max-[409px]:hidden" disabled={syncing || doc.role === 'viewer'}
      title={doc.role === 'viewer' ? tileLabel : `${tileLabel} · 缓存当前视野`}
      aria-label={tileLabel} onClick={handleCacheTiles}>
      {syncing ? <Loader2 size={16} className="animate-spin" /> : <Database size={16} />}
      <span className="hidden lg:inline">{tileLabel}</span>
    </button>
    <button ref={triggerRef} type="button" className="studio-button" title="项目导航"
      aria-label="项目" aria-expanded={navOpen} aria-controls="project-nav" onClick={toggleNav}>
      <Layers size={16} /><span className="hidden sm:inline">项目</span>
    </button>
    {canManage && (
      <button type="button" className="studio-button" title="共享项目（成员管理）" aria-label="共享"
        onClick={() => openPanel('members')}>
        <Users size={16} className="sm:hidden" /><span className="hidden sm:inline">共享</span>
      </button>
    )}
    {doc.shared && doc.role === 'owner' && (
      <button type="button" className="studio-button" title="管理成员" aria-label="管理成员"
        onClick={() => openPanel('members')}>
        <Users size={16} className="sm:hidden" /><span className="hidden sm:inline">成员</span>
      </button>
    )}
  </>;
  const childAnchorNode = panel === 'child' && childAnchorNodeId
    ? session.draft.nodes.find(node =>
      node.id === childAnchorNodeId && !node.id.startsWith('link:'))
    : undefined;
  const childAnchorMissing = Boolean(panel === 'child' && childAnchorNodeId && !childAnchorNode);

  return <>
    {children(status, actions)}
    {navOpen && <ProjectNav doc={doc} library={library} canManageCurrent={canManage} busy={busy}
      onFitProject={onFitProject} parentNodes={session.draft.nodes}
      onSetChildAnchor={setChildAnchor}
      error={error} notice={notice} triggerRef={triggerRef} onClose={closeNav}
      onOpenProject={id => void openProject(id)} onCreateChild={() => openPanel('child')}
      onAddReference={() => openPanel('references')} onRemoveReference={id => void removeReference(id)}
      onAddToTrip={() => openPanel('add-to')} />}
    {panel === 'child' && <NewChildDialog key={childAnchorNodeId ?? 'plain'}
      parentTitle={session.draft.title || '未命名行程'} collaborative={session.collaborative}
      busy={busy} error={error}
      initialName={childAnchorNode?.name ?? '未命名子项目'}
      anchorTitle={childAnchorNode?.name}
      anchorMissing={childAnchorMissing}
      onClose={closePanel} onCreate={createChild} />}
    {panel === 'members' && <MembersDialog doc={doc} library={library} online={online} busy={busy}
      error={error} onClose={closePanel} onSetMember={setMember}
      onOpenLegacyShare={canManage ? () => openPanel('share') : undefined}
      onOpenLegacyLinks={canManage ? () => openPanel('links') : undefined} />}
    {panel === 'share' && <LegacyShareDialog graph={session.draft} selectedRouteId={selected}
      busy={busy} error={error} onClose={closePanel} onCreate={shareSegment} />}
    {panel === 'links' && <LegacyLinksDialog doc={doc} library={library} busy={busy} error={error}
      onClose={closePanel} onApply={applyLink} onOpenSource={id => void openProject(id)} />}
    {panel === 'references' && <AddReferenceDialog doc={doc} library={library} busy={busy} error={error}
      onClose={closePanel} onAdd={addReference} onFitProject={onFitProject} />}
    {panel === 'add-to' && <AddToTripDialog doc={doc} library={library} busy={busy} error={error}
      onClose={closePanel} onAdd={addToTrip} />}
  </>;
}
