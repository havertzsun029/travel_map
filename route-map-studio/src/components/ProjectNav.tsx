import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ChevronDown, ChevronRight, FolderPlus, Link2, Lock, Map as MapIcon, MapPin, Plus, Scan, Unlink, X,
} from 'lucide-react';
import type { CloudDoc, Library, ProjectPreview, Role, Summary } from '../cloud';
import type { MapNode } from '../types';
import { layoutPreview } from './RouteThumbnail';
import { ancestorIds, buildProjectTree, byRecent, subtreeIds, titleOf } from './projectTree';
import { anchorNodeIdOf, directChildProjects } from './placeFlow';
import './project-ui.css';
import './place-flow.css';

const labels: Record<Role, string> = { owner: '所有者', editor: '可编辑', viewer: '只读' };

function countsMeta(routes: number, nodes: number) {
  if (routes > 0) return `${routes} 段`;
  if (nodes > 0) return `${nodes} 站`;
  return '空白';
}

function projectMeta(project?: Summary) {
  if (!project) return '';
  return countsMeta(project.count ?? 0, project.node_count ?? 0);
}

function LayerPreview({ preview, themeId }: { preview?: ProjectPreview; themeId?: string }) {
  const width = 76;
  const height = 48;
  const { style, nodes, routes, fit, empty } = layoutPreview(preview, themeId, width, height, 0.68);
  if (empty) {
    return <span className="project-layer-preview is-empty" aria-hidden="true"><MapIcon size={16} /></span>;
  }
  return <span className="project-layer-preview" aria-hidden="true">
    <svg viewBox={`0 0 ${width} ${height}`} className="block h-full w-full">
      <rect width={width} height={height} fill={style.basemapLandColor} />
      {routes.map((route, index) => {
        const path = route.map(point => fit(point).join(',')).join(' ');
        return <g key={index} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <polyline points={path} stroke={style.routeGlowColor} strokeWidth="3.2"
            opacity={Math.min(0.8, style.routeGlowStrength ?? 0.6)} />
          {route.length > 1
            ? <polyline points={path} stroke={style.routeColor} strokeWidth="1.25" />
            : <circle cx={fit(route[0])[0]} cy={fit(route[0])[1]} r="1.7" fill={style.routeColor} />}
        </g>;
      })}
      {nodes.map((node, index) => {
        const [x, y] = fit([node.lng, node.lat]);
        return <circle key={index} cx={x} cy={y} r={node.major ? 2.2 : 1.45}
          fill={style.nodeCoreColor} stroke={style.routeGlowColor} strokeWidth={node.major ? .9 : .5} />;
      })}
    </svg>
  </span>;
}

type ReferenceItem = { id: string; title: string; role?: Role; project?: Summary };

interface ProjectNavProps {
  doc: CloudDoc;
  library: Library;
  canManageCurrent: boolean;
  busy: boolean;
  error: string;
  notice: string;
  triggerRef: RefObject<HTMLButtonElement>;
  onClose: () => void;
  onOpenProject: (id: string) => void;
  onCreateChild: () => void;
  onAddReference: () => void;
  onRemoveReference: (id: string) => void;
  onAddToTrip: () => void;
  onFitProject?: () => void;
  parentNodes?: MapNode[];
  onSetChildAnchor?: (childId: string, anchorNodeId: string | null) => Promise<boolean> | void;
}

interface BranchProps {
  project: Summary;
  children: Map<string, Summary[]>;
  expanded: Set<string>;
  toggle: (id: string) => void;
  currentId: string;
  references: ReferenceItem[];
  canManageCurrent: boolean;
  busy: boolean;
  onOpenProject: (id: string) => void;
  onRemoveReference: (id: string) => void;
}

function ReferenceRow({ item, busy, canManage, onOpenProject, onRemoveReference }: {
  item: ReferenceItem;
  busy: boolean;
  canManage: boolean;
  onOpenProject: (id: string) => void;
  onRemoveReference: (id: string) => void;
}) {
  return <li className="project-tree-ref">
    <div className="project-tree-row is-reference">
      <span className="project-tree-toggle" aria-hidden="true"><Link2 size={16} /></span>
      <button type="button" className="project-tree-main" disabled={busy}
        title={`${item.title} · 已添加到当前项目${item.role ? ' · ' + labels[item.role] : ''}`}
        onClick={() => onOpenProject(item.id)}>
        <LayerPreview preview={item.project?.preview} themeId={item.project?.theme_id} />
        <span className="project-tree-title">{item.title}</span>
        {item.role === 'viewer' && <Lock size={16} className="project-tree-lock" aria-label="只读" />}
        {item.project && <span className="project-tree-meta">{projectMeta(item.project)}</span>}
      </button>
      {canManage && <button type="button" className="project-tree-unlink" disabled={busy}
        title="从当前项目移除（不删除原项目）"
        aria-label={`从当前项目移除 ${item.title}（不删除原项目）`}
        onClick={() => onRemoveReference(item.id)}>
        <Unlink size={16} /><span>移除</span>
      </button>}
    </div>
  </li>;
}

function TreeBranch({
  project, children, expanded, toggle, currentId, references, canManageCurrent, busy,
  onOpenProject, onRemoveReference,
}: BranchProps) {
  const kids = children.get(project.id) ?? [];
  const isCurrent = project.id === currentId;
  const hasEntries = kids.length > 0 || (isCurrent && references.length > 0);
  const isOpen = expanded.has(project.id);
  const title = titleOf(project);
  return <li>
    <div className={`project-tree-row${isCurrent ? ' is-current' : ''}`}>
      {hasEntries ? <button type="button" className="project-tree-toggle"
        aria-label={`${isOpen ? '折叠' : '展开'} ${title} 的下级`} aria-expanded={isOpen}
        onClick={() => toggle(project.id)}>
        {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button> : <span className="project-tree-toggle" aria-hidden="true" />}
      <button type="button" className="project-tree-main" disabled={busy}
        aria-current={isCurrent ? 'page' : undefined}
        title={`${title}${project.role !== 'owner' ? ' · ' + labels[project.role] : ''}${project.creator && project.role !== 'owner' ? ' · @' + project.creator : ''}`}
        onClick={() => onOpenProject(project.id)}>
        <LayerPreview preview={project.preview} themeId={project.theme_id} />
        <span className="project-tree-title">{title}</span>
        {project.role === 'viewer' && <Lock size={16} className="project-tree-lock" aria-label="只读" />}
        <span className="project-tree-meta">{projectMeta(project)}</span>
      </button>
    </div>
    {isOpen && hasEntries && <ul className="project-tree-children">
      {kids.map(kid => <TreeBranch key={kid.id} project={kid} children={children} expanded={expanded}
        toggle={toggle} currentId={currentId} references={references} canManageCurrent={canManageCurrent}
        busy={busy} onOpenProject={onOpenProject} onRemoveReference={onRemoveReference} />)}
      {isCurrent && references.map(item => <ReferenceRow key={item.id} item={item} busy={busy}
        canManage={canManageCurrent} onOpenProject={onOpenProject} onRemoveReference={onRemoveReference} />)}
    </ul>}
  </li>;
}

export function ProjectNav({
  doc, library, canManageCurrent, busy, error, notice, triggerRef, onClose,
  onOpenProject, onCreateChild, onAddReference, onRemoveReference, onAddToTrip, onFitProject,
  parentNodes, onSetChildAnchor,
}: ProjectNavProps) {
  const panelRef = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [anchorDrafts, setAnchorDrafts] = useState<Record<string, string>>({});
  const seeded = useRef('');

  const completeProjects = useMemo(
    () => library.projects.filter(project => !project.shared),
    [library.projects],
  );
  const fullTree = useMemo(() => buildProjectTree(completeProjects, byRecent), [completeProjects]);
  const oldShared = useMemo(
    () => library.projects.filter(project => project.shared).sort(byRecent),
    [library.projects],
  );
  const currentSummary = fullTree.byId.get(doc.id);
  const currentParent = doc.parentId !== undefined ? doc.parentId : currentSummary?.parentId ?? null;
  const ancestors = useMemo(
    () => ancestorIds(doc.id, fullTree.byId, currentParent)
      .map(id => fullTree.byId.get(id))
      .filter((item): item is Summary => Boolean(item)),
    [doc.id, fullTree.byId, currentParent],
  );
  const currentTitle = doc.data.title || (currentSummary ? titleOf(currentSummary) : '未命名行程');
  const inCompleteTree = fullTree.byId.has(doc.id);

  const directReferenceIds = useMemo(() => {
    if (doc.shared) return [];
    const ids = doc.referenceIds ?? doc.links.filter(link => link.kind === 'reference').map(link => link.id);
    return Array.from(new Set(ids));
  }, [doc.shared, doc.referenceIds, doc.links]);
  const references: ReferenceItem[] = useMemo(() => directReferenceIds.map(id => {
    const summary = fullTree.byId.get(id);
    const link = doc.links.find(item => item.id === id);
    return {
      id,
      title: summary ? titleOf(summary) : link?.data.title || '未命名行程',
      role: summary?.role,
      project: summary,
    };
  }), [directReferenceIds, fullTree.byId, doc.links]);

  // A linked project is shown under the current row, so do not repeat its subtree in the main lists.
  const groupedTrees = useMemo(() => {
    const hidden = new Set<string>();
    for (const id of directReferenceIds) {
      for (const item of subtreeIds(id, fullTree.children)) hidden.add(item);
    }
    const owned = completeProjects.filter(project => project.role === 'owner' && !hidden.has(project.id));
    const shared = completeProjects.filter(project => project.role !== 'owner' && !hidden.has(project.id));
    return {
      owned: buildProjectTree(owned, byRecent),
      shared: buildProjectTree(shared, byRecent),
    };
  }, [completeProjects, directReferenceIds, fullTree.children]);

  const directChildren = useMemo(
    () => directChildProjects(library.projects, doc.id),
    [library.projects, doc.id],
  );
  const placeNodes = useMemo(
    () => (parentNodes ?? doc.data.nodes).filter(node => !node.id.startsWith('link:')),
    [parentNodes, doc.data.nodes],
  );
  const placeNodeById = useMemo(
    () => new Map<string, MapNode>(placeNodes.map(node => [node.id, node] as const)),
    [placeNodes],
  );

  useEffect(() => {
    setAnchorDrafts(prev => {
      let changed = false;
      const next = { ...prev };
      for (const child of directChildren) {
        if (!(child.id in next)) continue;
        const actual = anchorNodeIdOf(child) ?? '';
        if (actual === next[child.id]) {
          delete next[child.id];
          changed = true;
        }
      }
      for (const id of Object.keys(next)) {
        if (!directChildren.some(child => child.id === id)) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [directChildren]);

  useEffect(() => {
    const key = `${doc.id}:${inCompleteTree ? '1' : '0'}`;
    if (seeded.current === key) return;
    seeded.current = key;
    const next = new Set(ancestorIds(doc.id, fullTree.byId, currentParent));
    if (inCompleteTree) next.add(doc.id);
    setExpanded(next);
  }, [doc.id, inCompleteTree, fullTree.byId, currentParent]);

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (document.querySelector('dialog[open]')) return;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onClose();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      onClose();
      triggerRef.current?.focus();
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, triggerRef]);

  function toggle(id: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function changeChildAnchor(child: Summary, anchorNodeId: string | null) {
    if (!onSetChildAnchor || busy) return;
    const draftValue = anchorNodeId ?? '';
    setAnchorDrafts(prev => ({ ...prev, [child.id]: draftValue }));
    try {
      const result = await onSetChildAnchor(child.id, anchorNodeId);
      if (result === false) {
        setAnchorDrafts(prev => {
          if (!(child.id in prev)) return prev;
          const next = { ...prev };
          delete next[child.id];
          return next;
        });
      }
    } catch {
      setAnchorDrafts(prev => {
        if (!(child.id in prev)) return prev;
        const next = { ...prev };
        delete next[child.id];
        return next;
      });
    }
  }

  const isSharedWithMe = !doc.shared && doc.role !== 'owner';
  const canCreate = !doc.shared && doc.role === 'owner';
  const openRef = (id: string) => { void onOpenProject(id); };
  const { owned: ownedTree, shared: sharedTree } = groupedTrees;
  const showOwned = ownedTree.roots.length > 0;
  const showShared = sharedTree.roots.length > 0;
  const fallbackCurrent = !doc.shared && !inCompleteTree;
  const hasAny = showOwned || showShared || oldShared.length > 0 || doc.shared || fallbackCurrent;

  return <section ref={panelRef} id="project-nav" className="project-nav-popover place-flow-nav"
    role="dialog" aria-modal="false" aria-label="项目导航" tabIndex={-1}>
    <header className="project-nav-head">
      <div className="min-w-0 flex-1">
        <div className="project-nav-kicker">
          项目{!doc.shared && <span className="project-nav-role">{labels[doc.role]}</span>}
          {doc.role === 'viewer' && <Lock size={16} className="project-tree-lock" aria-label="只读" />}
        </div>
        <nav className="project-nav-crumbs" aria-label="上级项目路径">
          {ancestors.map(item => <span key={item.id} className="project-nav-crumb">
            <button type="button" disabled={busy} title={titleOf(item)} onClick={() => openRef(item.id)}>
              {titleOf(item)}
            </button>
            <ChevronRight size={16} aria-hidden="true" />
          </span>)}
          <span className="project-nav-current" aria-current="page" title={currentTitle}>{currentTitle}</span>
        </nav>
      </div>
      <button type="button" className="studio-button studio-icon" aria-label="关闭项目导航" title="关闭"
        onClick={onClose}><X size={16} /></button>
    </header>

    {(canCreate || isSharedWithMe || Boolean(onFitProject)) && <div className="project-nav-actions">
      {canCreate && <>
        <button type="button" className="studio-button project-nav-action" disabled={busy}
          title="从当前视口和样式新建子项目" onClick={onCreateChild}>
          <FolderPlus size={16} />新建子项目
        </button>
        <button type="button" className="studio-button project-nav-action" disabled={busy}
          title="把已有项目叠加显示到当前项目" onClick={onAddReference}>
          <Link2 size={16} />添加已有项目
        </button>
      </>}
      {isSharedWithMe && <button type="button" className="studio-button project-nav-action" disabled={busy}
        title="把当前共享项目添加到我的项目" onClick={onAddToTrip}>
        <Plus size={16} />添加到我的旅行
      </button>}
      {onFitProject && <button type="button" className="studio-button project-nav-action" disabled={busy}
        title="显示当前项目和所有可见的下级路线"
        onClick={() => { onClose(); onFitProject(); }}><Scan size={16} />查看全图</button>}
    </div>}

    {error && <p role="alert" className="project-nav-message is-error">{error}</p>}
    {notice && <p role="status" className="project-nav-message">{notice}</p>}

    <div className="project-nav-scroll">
      {directChildren.length > 0 && <section className="project-nav-group place-child-links"
        aria-label="子项目地点关联">
        <p className="project-nav-section">子项目地点</p>
        <ul className="place-child-list">
          {directChildren.map(child => {
            const anchorId = anchorNodeIdOf(child);
            const draft = anchorDrafts[child.id];
            const effectiveAnchorId = draft !== undefined ? (draft || null) : anchorId;
            const anchorNode = effectiveAnchorId ? placeNodeById.get(effectiveAnchorId) : undefined;
            const detached = Boolean(effectiveAnchorId && !anchorNode);
            const canEdit = canManageCurrent && child.role === 'owner' && Boolean(onSetChildAnchor);
            const selectValue = draft !== undefined ? draft : (anchorNode ? anchorNode.id : anchorId ?? '');
            const childTitle = titleOf(child);
            const status = anchorNode
              ? `关联地点：${anchorNode.name}`
              : detached ? '关联地点已删除，已断开' : '未关联地点';
            return <li key={child.id} className="place-child-row">
              <div className="place-child-head">
                <button type="button" className="place-child-title" disabled={busy}
                  title={childTitle} onClick={() => openRef(child.id)}>
                  <span className="project-tree-title">{childTitle}</span>
                  <span className="project-tree-meta">{projectMeta(child)}</span>
                </button>
              </div>
              <div className="place-child-anchor">
                <MapPin size={16} aria-hidden="true" />
                <span className={`place-child-status${detached ? ' is-detached' : ''}`}
                  title={status}>{status}</span>
              </div>
              {canEdit && <div className="place-child-controls">
                <label className="place-child-select-label">
                  <span className="sr-only">为 {childTitle} 选择关联地点</span>
                  <select className="place-child-select" value={selectValue} disabled={busy}
                    aria-label={`为 ${childTitle} 选择关联地点`}
                    onChange={event => {
                      const next = event.target.value;
                      void changeChildAnchor(child, next || null);
                    }}>
                    {detached && anchorId && draft === undefined && <option value={anchorId} disabled>
                      已删除的地点
                    </option>}
                    <option value="">未关联地点</option>
                    {placeNodes.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
                  </select>
                </label>
                {effectiveAnchorId && <button type="button" className="place-child-clear"
                  disabled={busy} aria-label={`取消 ${childTitle} 的地点关联`}
                  title="取消关联（保留子项目）"
                  onClick={() => void changeChildAnchor(child, null)}>
                  <Unlink size={16} aria-hidden="true" />取消关联
                </button>}
              </div>}
            </li>;
          })}
        </ul>
      </section>}

      {fallbackCurrent && <section className="project-nav-group">
        <p className="project-nav-section">当前项目</p>
        <ul className="project-tree" aria-label="当前项目">
          <li>
            <div className="project-tree-row is-current">
              <span className="project-tree-toggle" aria-hidden="true" />
              <button type="button" className="project-tree-main" disabled={busy} aria-current="page"
                title={currentTitle} onClick={() => openRef(doc.id)}>
                <span className="project-layer-preview is-empty" aria-hidden="true"><MapIcon size={16} /></span>
                <span className="project-tree-title">{currentTitle}</span>
                {doc.role === 'viewer' && <Lock size={16} className="project-tree-lock" aria-label="只读" />}
                <span className="project-tree-meta">{countsMeta(doc.data.routes.length, doc.data.nodes.length)}</span>
              </button>
            </div>
            {references.length > 0 && <ul className="project-tree-children">
              {references.map(item => <ReferenceRow key={item.id} item={item} busy={busy}
                canManage={canManageCurrent} onOpenProject={openRef} onRemoveReference={onRemoveReference} />)}
            </ul>}
          </li>
        </ul>
      </section>}

      {showOwned && <section className="project-nav-group">
        <p className="project-nav-section">我的项目</p>
        <ul className="project-tree" aria-label="我的项目">
          {ownedTree.roots.map(root => <TreeBranch key={root.id} project={root} children={ownedTree.children}
            expanded={expanded} toggle={toggle} currentId={doc.id} references={references}
            canManageCurrent={canManageCurrent} busy={busy} onOpenProject={openRef}
            onRemoveReference={onRemoveReference} />)}
        </ul>
      </section>}

      {showShared && <section className="project-nav-group">
        <p className="project-nav-section">与我共享</p>
        <ul className="project-tree" aria-label="与我共享">
          {sharedTree.roots.map(root => <TreeBranch key={root.id} project={root} children={sharedTree.children}
            expanded={expanded} toggle={toggle} currentId={doc.id} references={references}
            canManageCurrent={canManageCurrent} busy={busy} onOpenProject={openRef}
            onRemoveReference={onRemoveReference} />)}
        </ul>
      </section>}

      {(oldShared.length > 0 || doc.shared) && <section className="project-nav-group">
        <p className="project-nav-section">单独共享路段</p>
        <ul className="project-tree" aria-label="单独共享路段">
          {doc.shared && !oldShared.some(project => project.id === doc.id) && <li>
            <div className="project-tree-row is-current">
              <span className="project-tree-toggle" aria-hidden="true" />
              <button type="button" className="project-tree-main" disabled={busy} aria-current="page"
                title={currentTitle} onClick={() => openRef(doc.id)}>
                <span className="project-layer-preview is-empty" aria-hidden="true"><MapIcon size={16} /></span>
                <span className="project-tree-title">{currentTitle}</span>
                {doc.role === 'viewer' && <Lock size={16} className="project-tree-lock" aria-label="只读" />}
                <span className="project-tree-meta">{countsMeta(doc.data.routes.length, doc.data.nodes.length)}</span>
              </button>
            </div>
          </li>}
          {oldShared.map(project => <li key={project.id}>
            <div className={`project-tree-row${project.id === doc.id ? ' is-current' : ''}`}>
              <span className="project-tree-toggle" aria-hidden="true" />
              <button type="button" className="project-tree-main" disabled={busy}
                aria-current={project.id === doc.id ? 'page' : undefined}
                title={`${titleOf(project)}${project.role !== 'owner' ? ' · ' + labels[project.role] : ''}`}
                onClick={() => openRef(project.id)}>
                <LayerPreview preview={project.preview} themeId={project.theme_id} />
                <span className="project-tree-title">{titleOf(project)}</span>
                {project.role === 'viewer' && <Lock size={16} className="project-tree-lock" aria-label="只读" />}
                <span className="project-tree-meta">{projectMeta(project)}</span>
              </button>
            </div>
          </li>)}
        </ul>
      </section>}

      {!hasAny && <p className="cloud-empty">暂无可访问的项目。</p>}
    </div>
  </section>;
}
