import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  CalendarDays, ChevronDown, ChevronRight, Download, GitBranch, HardDrive, LayoutGrid, Layers, Lock, LogOut,
  Map as MapIcon, Menu, Moon, MoreHorizontal, Palette, Pencil, Plus, Route as RouteIcon, Search, Shield, Sun,
  Trash2, X,
} from 'lucide-react';
import {
  api, deleteProject, fetchAdminUsers, fetchFriends, formatBytes, removeFriend, renameProject, requestFriend,
  respondFriend, updateAdminSettings, updateUserQuota, updateUserRole,
  type AdminUsersPayload, type FriendsPayload, type Library, type StorageSummary, type Summary,
} from '../cloud';
import { useUiTheme } from '../theme';
import RouteThumbnail from './RouteThumbnail';
import { ancestorPath, buildProjectTree, titleOf, type ProjectCompare } from './projectTree';
import {
  LibraryNav, isDashboardView, isLibraryView, isMapToolView, sectionForView,
  type DashboardView, type LibraryNavCounts, type MapTool,
} from './LibraryNav';
import ScheduleDialog, { projectScheduleLabel } from './ScheduleDialog';
import { LibraryViews } from './LibraryViews';
import './project-ui.css';
import './workbench.css';

export interface DashboardProps {
  library: Library;
  online: boolean;
  busy: boolean;
  error: string;
  onClearError: () => void;
  onRefresh: () => Promise<void>;
  onOpenProject: (id: string) => Promise<void>;
  onCreateBlank: () => Promise<void>;
  onCreateSample: () => Promise<void>;
  onLogout: () => Promise<void>;
  onOpenFootprints: () => void;
  onCreateTool: (id: string, tool: MapTool) => Promise<void>;
  liveTick: number;
  workbenchMemory?: { current: WorkbenchMemory | null };
}

const GB = 1024 ** 3;
const emptyStorage = { used_bytes: 0, project_bytes: 0, tile_bytes: 0, quota_bytes: 2 * GB };
const emptyFriends: FriendsPayload = { friends: [], incoming: [], outgoing: [] };
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });
const button = 'studio-button min-h-8 border border-[var(--ui-border)] px-2.5';
const primary = 'inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--ui-primary)] px-3 py-1 text-xs font-semibold text-[var(--ui-primary-fg)] hover:bg-[var(--ui-primary-hover)] disabled:opacity-50';
const input = 'min-h-8 min-w-0 rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-surface-2)] px-2.5 py-1 text-sm text-[var(--ui-text)] outline-none focus:ring-1 focus:ring-[var(--ui-primary)]';
const muted = 'text-[var(--ui-text-muted)]';
const danger = 'text-[var(--ui-danger)]';
const divider = 'border-[var(--ui-border)]';
const problem = (error: unknown) => error instanceof Error ? error.message : '请求失败，请重试';
const ratio = (used: number, quota: number) => quota > 0 ? Math.max(0, used / quota) : 0;
const date = (value: string) => Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : '—';

type Sort = 'recent' | 'size' | 'name';
export type WorkbenchMemory = {
  username: string;
  view: DashboardView;
  query: string;
  sort: Sort;
  scrollTop: number;
};
type ProjectAction = { kind: 'rename' | 'delete'; project: Summary };
type SubprojectEntry = { project: Summary; depth: number; path: string; parent: Summary };
type SubprojectGroup = { root: Summary; items: SubprojectEntry[] };

const VIEW_TITLES: Record<DashboardView, string> = {
  owned: '我的项目',
  shared: '与我共享',
  legacy: '共享路段',
  friends: '好友列表',
  admin: '管理员控制台',
  planning: '规划中',
  traveling: '旅行中',
  completed: '已完成',
  children: '多级子项目',
  timeline: '旅行时间轴',
  stats: '旅行统计',
  wishes: '愿望地点',
  invites: '项目邀请',
  references: '项目引用',
  route: '路线编辑',
  style: '地图样式',
  hud: '海报制作',
  export: '图片与矢量导出',
};

const TOOL_DESCRIPTION: Record<MapTool, string> = {
  route: '选择一个本人完整项目，直接在编辑器中继续绘制和调整路线。',
  style: '选择一个本人完整项目，直接在编辑器中调整底图、配色与标注样式。',
  hud: '选择一个本人完整项目，直接在编辑器中制作海报。',
  export: '选择一个本人完整项目，直接在编辑器中导出高清图片或矢量文件。',
};

const MAP_TOOL_OPTIONS: { view: MapTool; label: string; icon: typeof MapIcon }[] = [
  { view: 'route', label: '路线编辑', icon: RouteIcon },
  { view: 'style', label: '地图样式', icon: Palette },
  { view: 'hud', label: '海报制作', icon: Layers },
  { view: 'export', label: '图片与矢量导出', icon: Download },
];

const PROJECT_TABS: { view: DashboardView; label: string; title: string }[] = [
  { view: 'owned', label: '全部', title: '本人完整项目' },
  { view: 'planning', label: '规划中', title: '状态为规划中的本人项目' },
  { view: 'traveling', label: '旅行中', title: '状态为旅行中的本人项目' },
  { view: 'completed', label: '已完成', title: '状态为已完成的本人项目' },
];

const SHARED_TABS: { view: DashboardView; label: string; title: string }[] = [
  { view: 'shared', label: '与我共享', title: '他人共享给我的完整项目' },
  { view: 'legacy', label: '共享路段', title: '旧版单独共享路段' },
];

const WORLD_TABS: { view: DashboardView; label: string; title: string }[] = [
  { view: 'timeline', label: '旅行时间轴', title: '按日期查看旅行记录' },
  { view: 'stats', label: '旅行统计', title: '查看旅行数据统计' },
  { view: 'wishes', label: '愿望地点', title: '个人愿望清单' },
];

const COMPANION_TABS: { view: DashboardView; label: string; title: string }[] = [
  { view: 'friends', label: '好友列表', title: '好友与好友请求' },
  { view: 'invites', label: '项目邀请', title: '收到的与发出的项目邀请' },
  { view: 'references', label: '项目引用', title: '查看项目引用关系' },
];

const noChildren = new Map<string, Summary[]>();

function collectSubprojects(tree: ReturnType<typeof buildProjectTree>): SubprojectGroup[] {
  const groups: SubprojectGroup[] = [];
  function walk(parent: Summary, depth: number, items: SubprojectEntry[]) {
    for (const child of tree.children.get(parent.id) ?? []) {
      items.push({
        project: child,
        depth,
        path: ancestorPath(child, tree.byId),
        parent,
      });
      walk(child, depth + 1, items);
    }
  }
  for (const root of tree.roots) {
    const items: SubprojectEntry[] = [];
    walk(root, 1, items);
    if (items.length) groups.push({ root, items });
  }
  return groups;
}

const inviteRequests = new Map<string, Promise<number | null>>();

function loadInviteCount(username: string, liveTick: number): Promise<number | null> {
  const key = `${username}|${liveTick}`;
  const existing = inviteRequests.get(key);
  if (existing) return existing;
  const request = api<{ incoming?: unknown[] }>('/invitations')
    .then(result => Array.isArray(result?.incoming) ? result.incoming.length : 0)
    .catch(() => null);
  inviteRequests.set(key, request);
  void request.finally(() => {
    if (inviteRequests.get(key) === request) inviteRequests.delete(key);
  });
  return request;
}

const navStorageKey = (username: string) => `routemap.dashboard.view.v1:${username}`;

function readNavView(username: string): DashboardView | null {
  if (!username) return null;
  try {
    const saved = localStorage.getItem(navStorageKey(username));
    return isDashboardView(saved) ? saved : null;
  } catch {
    return null;
  }
}

function writeNavView(username: string, view: DashboardView) {
  if (!username) return;
  try {
    localStorage.setItem(navStorageKey(username), view);
  } catch {
    // Keep navigation available when storage is disabled.
  }
}

function initialDashboardView(library: Library): DashboardView {
  const saved = readNavView(library.username);
  if (saved && (saved !== 'admin' || library.role === 'admin')) return saved;
  return 'owned';
}

function Avatar({ username }: { username: string }) {
  return <span aria-hidden="true" className="rm-avatar">
    {Array.from(username)[0]?.toUpperCase() ?? '—'}
  </span>;
}

function StorageBar({ storage }: { storage: StorageSummary }) {
  const usage = ratio(storage.used_bytes, storage.quota_bytes);
  const tone = usage >= .95 ? 'var(--ui-danger)' : usage >= .8 ? 'var(--ui-warning)' : 'var(--ui-primary)';
  const tiles = Math.min(1, ratio(storage.tile_bytes, storage.quota_bytes));
  const data = Math.min(1 - tiles, ratio(storage.project_bytes, storage.quota_bytes));
  return <div className="flex h-1.5 overflow-hidden rounded-full bg-[var(--ui-surface-3)]" role="meter"
    aria-label="存储空间使用率" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, usage * 100)}
    aria-valuetext={`${(usage * 100).toFixed(1)}%`}>
    <span style={{ width: `${tiles * 100}%`, background: tone }} />
    <span style={{ width: `${data * 100}%`, background: 'var(--ui-text-subtle)' }} />
  </div>;
}

function Dialog({ title, children, onClose, busy, wide }: {
  title: string; children: ReactNode; onClose: () => void; busy: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const label = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);
  return <dialog ref={ref} aria-labelledby={label}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    className={`studio-dialog ${wide ? 'w-[min(680px,calc(100%-2rem))]' : ''}`}>
    <div className="flex items-center justify-between gap-3 border-b border-[var(--ui-border)] pb-3">
      <h2 id={label}>{title}</h2>
      <button type="button" disabled={busy} aria-label="关闭" onClick={onClose}><X size={16} /></button>
    </div>
    <div className="pt-3">{children}</div>
  </dialog>;
}

function ChildRow({ project, childrenMap, disabled, openProject, edit, schedule }: {
  project: Summary;
  childrenMap: Map<string, Summary[]>;
  disabled: boolean;
  openProject: (id: string) => void;
  edit: (kind: ProjectAction['kind'], project: Summary) => void;
  schedule: (project: Summary) => void;
}) {
  const [childrenOpen, setChildrenOpen] = useState(false);
  const children = childrenMap.get(project.id) ?? [];
  const title = titleOf(project);
  return <li className="rm-tree-item">
    <div className="project-card-tree-row rm-tree-row">
      {children.length > 0 ? <button type="button" className="project-card-tree-toggle rm-tree-toggle" disabled={disabled}
        aria-label={`${childrenOpen ? '折叠' : '展开'} ${title} 的子项目`} aria-expanded={childrenOpen}
        onClick={() => setChildrenOpen(value => !value)}>
        {childrenOpen ? <ChevronDown size={16} strokeWidth={1.7} aria-hidden="true" /> : <ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />}
      </button> : <span className="project-card-tree-toggle rm-tree-toggle" aria-hidden="true" />}
      <button type="button" className="project-card-tree-main rm-tree-main" disabled={disabled} title={title}
        onClick={() => openProject(project.id)}>
        <span className="project-card-tree-title rm-tree-title">{title}</span>
        {project.role === 'viewer' && <Lock size={15} strokeWidth={1.7} className="project-tree-lock rm-tree-lock" aria-label="只读" />}
      </button>
      {project.role === 'owner' && <>
        {!project.shared && <button type="button" className="project-card-tree-action rm-tree-action" disabled={disabled}
          title="状态与日期" aria-label={`编辑 ${title} 的状态与日期`} onClick={() => schedule(project)}>
          <CalendarDays size={16} strokeWidth={1.7} aria-hidden="true" />
        </button>}
        <button type="button" className="project-card-tree-action rm-tree-action" disabled={disabled}
          title="重命名" aria-label={`重命名 ${title}`} onClick={() => edit('rename', project)}>
          <Pencil size={16} strokeWidth={1.7} aria-hidden="true" />
        </button>
        <button type="button" className="project-card-tree-action rm-tree-action" disabled={disabled}
          title="删除行程" aria-label={`删除 ${title}`} onClick={() => edit('delete', project)}>
          <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" />
        </button>
      </>}
    </div>
    {childrenOpen && children.length > 0 && <ul className="project-card-tree-children rm-tree-children">
      {children.map(child => <ChildRow key={child.id} project={child} childrenMap={childrenMap}
        disabled={disabled} openProject={openProject} edit={edit} schedule={schedule} />)}
    </ul>}
  </li>;
}

function ProjectCard({ project, disabled, openProject, edit, schedule, childrenMap, path }: {
  project: Summary;
  disabled: boolean;
  openProject: (id: string) => void;
  edit: (kind: ProjectAction['kind'], project: Summary) => void;
  schedule: (project: Summary) => void;
  childrenMap: Map<string, Summary[]>;
  path?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [childrenOpen, setChildrenOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const focusMenuRef = useRef(false);

  function closeMenu(refocus = false) {
    focusMenuRef.current = false;
    setMenuOpen(false);
    setMenuPos(null);
    if (refocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!menuOpen) return;
    function placement() {
      const trigger = triggerRef.current;
      const menu = menuRef.current;
      if (!trigger || !menu) return;
      const rect = trigger.getBoundingClientRect();
      const edge = 8;
      const gap = 6;
      const menuWidth = menu.offsetWidth || 208;
      const menuHeight = menu.offsetHeight || 0;
      let left = rect.right - menuWidth;
      left = Math.min(Math.max(edge, left), Math.max(edge, window.innerWidth - menuWidth - edge));
      let top = rect.bottom + gap;
      if (menuHeight && top + menuHeight > window.innerHeight - edge) {
        top = rect.top - menuHeight - gap;
        if (top < edge) top = Math.max(edge, window.innerHeight - menuHeight - edge);
      }
      setMenuPos({ top, left });
    }
    placement();
    function closeOutside(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      if (menuWrapRef.current?.contains(event.target)) return;
      closeMenu();
    }
    function closeOnScroll(event: Event) {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      closeMenu();
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeMenu(true);
    }
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('scroll', closeOnScroll, true);
    window.addEventListener('resize', placement);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('scroll', closeOnScroll, true);
      window.removeEventListener('resize', placement);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen || !menuPos || !focusMenuRef.current) return;
    focusMenuRef.current = false;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [menuOpen, menuPos]);

  const title = titleOf(project);
  const children = childrenMap.get(project.id) ?? [];
  const badge = project.shared
    ? (project.role === 'viewer' ? '只读' : '协作')
    : project.role === 'owner'
      ? (project.collaborative ? '协作' : null)
      : (project.role === 'viewer' ? '只读' : '可编辑');
  const inheritedTitle = !project.shared && project.role !== 'owner' && project.inheritedRole
    ? `继承权限：${project.inheritedRole === 'viewer' ? '只读' : '可编辑'}`
    : undefined;
  const scheduleText = projectScheduleLabel(project);
  const phaseText = project.phase === 'planning' ? '规划中'
    : project.phase === 'traveling' ? '旅行中'
      : project.phase === 'completed' ? '已完成' : null;
  const permissionText = project.shared
    ? `${project.role === 'owner' ? '所有者' : project.role === 'viewer' ? '只读' : '可编辑'} · 共享路段`
    : project.role === 'owner'
      ? (project.collaborative ? '所有者 · 协作' : '所有者')
      : `${project.role === 'viewer' ? '只读' : '可编辑'}${project.inheritedRole ? ` · 继承${project.inheritedRole === 'viewer' ? '只读' : '可编辑'}` : ''}`;
  const updatedText = date(project.updated_at);
  const isSharedCard = project.shared || project.role !== 'owner';
  const secondary = isSharedCard
    ? `@${project.creator} · ${project.shared ? badge ?? '协作' : project.role === 'viewer' ? '只读' : '可编辑'}`
    : phaseText
      ? `${phaseText} · ${updatedText}`
      : badge
        ? `${badge} · ${updatedText}`
        : `更新于 ${updatedText}`;
  const secondaryTitle = [
    `更新于 ${updatedText}`,
    permissionText,
    scheduleText,
    `空间 ${formatBytes(project.total_bytes ?? 0)}`,
    path ? `上级：${path}` : null,
  ].filter(Boolean).join(' · ');
  const glyph = <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"
    strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 4.2 6 3l4 1.4 3.5-1.2v8.6L10 13l-4-1.4-3.5 1.2V4.2Z" />
    <path d="M6 3v8.6M10 4.4V13" />
  </svg>;
  return <article className={`rm-project-card${menuOpen ? ' is-menu-open' : ''}${children.length > 0 ? ' has-children' : ''}`}>
    <div className="rm-project-body">
      <button type="button" className="rm-project-open" aria-label={`打开编辑器 · ${title}`} disabled={disabled}
        onClick={() => { closeMenu(); openProject(project.id); }}>
        <span className="rm-project-preview">
          <RouteThumbnail preview={project.preview} themeId={project.theme_id} title={title} />
        </span>
        <span className="rm-project-meta">
          <span className="rm-project-glyph" aria-hidden="true">{glyph}</span>
          <span className="rm-project-copy">
            <span className="rm-project-title" title={title}>{title}</span>
            <span className="rm-project-sub" title={secondaryTitle}>{secondary}</span>
          </span>
        </span>
      </button>
      <div className="rm-project-actions">
        {children.length > 0 && <button type="button" className="rm-project-children-toggle" disabled={disabled}
          aria-expanded={childrenOpen} onClick={event => {
            event.stopPropagation();
            setChildrenOpen(value => !value);
          }}>
          {childrenOpen ? <ChevronDown size={14} strokeWidth={1.7} aria-hidden="true" /> : <ChevronRight size={14} strokeWidth={1.7} aria-hidden="true" />}
          <span>子项目 {children.length}</span>
        </button>}
        <div ref={menuWrapRef} className="rm-project-menu-wrap" onBlur={event => {
          if (!menuOpen) return;
          const next = event.relatedTarget;
          if (!(next instanceof Node) || !event.currentTarget.contains(next)) closeMenu();
        }} onKeyDown={event => {
          if (!menuOpen) {
            if (event.key === 'ArrowDown' && event.target === triggerRef.current) {
              event.preventDefault();
              focusMenuRef.current = true;
              setMenuPos(null);
              setMenuOpen(true);
            }
            return;
          }
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
          const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
          if (!items.length) return;
          event.preventDefault();
          const current = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === 'Home' ? 0
            : event.key === 'End' ? items.length - 1
              : current < 0 ? (event.key === 'ArrowUp' ? items.length - 1 : 0)
                : event.key === 'ArrowDown' ? (current + 1) % items.length
                  : (current - 1 + items.length) % items.length;
          items[next]?.focus();
        }}>
          <button ref={triggerRef} type="button" disabled={disabled} aria-label={`${title}的操作`}
            aria-haspopup="menu" aria-expanded={menuOpen}
            onClick={event => {
              event.stopPropagation();
              if (menuOpen) closeMenu();
              else {
                focusMenuRef.current = true;
                setMenuPos(null);
                setMenuOpen(true);
              }
            }}
            className="rm-project-menu-trigger">
            <MoreHorizontal size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>
          {menuOpen && <div ref={menuRef} role="menu" aria-label={`${title}的操作`} className="rm-project-menu"
            style={{ top: menuPos?.top ?? 0, left: menuPos?.left ?? 0, visibility: menuPos ? 'visible' : 'hidden' }}>
            <button type="button" role="menuitem" className="rm-project-menu-item"
              onClick={() => { closeMenu(); openProject(project.id); }}>打开编辑器</button>
            <button type="button" role="menuitem" className="rm-project-menu-item"
              onClick={() => { closeMenu(); setDetailsOpen(true); }}>项目详情</button>
            {project.role === 'owner' && <>
              <div className="rm-project-menu-sep" role="separator" />
              {!project.shared && <button type="button" role="menuitem" className="rm-project-menu-item"
                onClick={() => { closeMenu(); schedule(project); }}>状态与日期</button>}
              <button type="button" role="menuitem" className="rm-project-menu-item"
                onClick={() => { closeMenu(); edit('rename', project); }}>重命名</button>
              <button type="button" role="menuitem" className="rm-project-menu-item is-danger"
                onClick={() => { closeMenu(); edit('delete', project); }}>删除行程</button>
            </>}
          </div>}
        </div>
      </div>
    </div>
    {childrenOpen && children.length > 0 && <div className="rm-project-children-panel rm-card-children-panel">
      <ul className="project-card-tree rm-card-tree rm-project-tree" aria-label={`${title} 的子项目`}>
        {children.map(child => <ChildRow key={child.id} project={child} childrenMap={childrenMap}
          disabled={disabled} openProject={openProject} edit={edit} schedule={schedule} />)}
      </ul>
    </div>}
    {detailsOpen && <Dialog title="项目详情" onClose={() => setDetailsOpen(false)} busy={false}>
      <div className="rm-project-details">
        <div className="rm-project-details-head">
          <span className="rm-project-details-glyph" aria-hidden="true">{glyph}</span>
          <div className="rm-project-details-title">{title}</div>
        </div>
        <dl className="rm-project-details-list">
          {path && <div><dt>上级项目</dt><dd>{path}</dd></div>}
          <div><dt>权限</dt><dd>{permissionText}{inheritedTitle ? `（${inheritedTitle}）` : ''}</dd></div>
          <div><dt>更新时间</dt><dd>{updatedText}</dd></div>
          {scheduleText && <div><dt>状态与日期</dt><dd>{scheduleText}</dd></div>}
          <div><dt>行程规模</dt><dd>{project.days ?? 0} 天 · {project.node_count ?? 0} 站 · {project.count} 段</dd></div>
          <div><dt>空间占用</dt><dd>{formatBytes(project.total_bytes ?? 0)}
            {project.data_bytes !== undefined || project.tile_bytes !== undefined
              ? `（数据 ${formatBytes(project.data_bytes ?? 0)} · 底图 ${formatBytes(project.tile_bytes ?? 0)}）` : ''}</dd></div>
          <div><dt>创建者</dt><dd>@{project.creator}</dd></div>
        </dl>
      </div>
    </Dialog>}
  </article>;
}

function QuotaForm({ label, presets, saving, submit, disabled }: {
  label: string; presets: number[]; saving: boolean; submit: (bytes: number) => void; disabled: boolean;
}) {
  const [value, setValue] = useState('');
  return <form className="rm-quota-form" onSubmit={event => {
    event.preventDefault();
    if (value && Number(value) > 0) submit(Math.round(Number(value) * GB));
  }}>
    <div className="rm-quota-presets">
      {presets.map(gb => <button key={gb} type="button" disabled={disabled} aria-pressed={Number(value) === gb}
        className="rm-button rm-button-secondary rm-button-sm tabular-nums"
        onClick={() => setValue(String(gb))}>{gb}G</button>)}
    </div>
    <div className="rm-quota-input-row">
      <input type="number" required min={1024 / GB} max={1024} step="any" inputMode="decimal" aria-label={label}
        placeholder="自定义 GB" value={value} onChange={event => setValue(event.target.value)}
        className="rm-input rm-quota-input tabular-nums" disabled={disabled} />
      <button className="rm-button rm-button-secondary rm-button-sm" disabled={disabled || !value}>{saving ? '保存默认' : '应用'}</button>
    </div>
  </form>;
}
function SignupInvite() {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function generate() {
    setBusy(true);
    setMessage('');
    try {
      const { invite } = await api<{ invite: string }>('/admin/signup-invites', {});
      setUrl(location.origin + '/#invite=' + invite);
    } catch (err) {
      setMessage(problem(err));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage('已复制');
    } catch {
      setMessage('请选中链接手动复制');
    }
  }
  return <section className="rm-admin-stat">
    <div className="flex flex-wrap items-center gap-3">
      <button className="rm-button rm-button-primary rm-button-sm" disabled={busy} onClick={generate}>
        {busy ? '生成中…' : '邀请添加用户'}
      </button>
      <span className="rm-admin-stat-label">每条链接仅限一人使用，7 天内有效。生成新链接不会使旧链接失效。</span>
    </div>
    {url && <div className="mt-2 flex items-center gap-2">
      <input readOnly aria-label="添加用户链接" value={url} onFocus={e => e.target.select()}
        className="min-w-0 flex-1 rounded bg-[var(--ui-surface-2)] p-2 text-sm" />
      <button className="rm-button rm-button-secondary rm-button-sm" onClick={copy}>复制链接</button>
    </div>}
    {message && <span role="status" className="text-sm">{message}</span>}
  </section>;
}

function Admin({ onRefresh }: { onRefresh: DashboardProps['onRefresh'] }) {
  const [data, setData] = useState<AdminUsersPayload>();
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let current = true;
    void fetchAdminUsers().then(result => { if (current) setData(result); })
      .catch(err => { if (current) setMessage(problem(err)); });
    return () => { current = false; };
  }, []);

  async function update(action: () => Promise<unknown>) {
    setSaving(true);
    setMessage('');
    try {
      await action();
      const [result] = await Promise.allSettled([fetchAdminUsers(), onRefresh()]);
      if (result.status === 'rejected') throw result.reason;
      setData(result.value);
    } catch (err) {
      setMessage(problem(err));
    } finally {
      setSaving(false);
    }
  }

  return <div className="rm-admin-pane">
    {message && <p role="alert" className="rm-admin-alert">{message}</p>}
    {!data && !message && <p role="status" className="rm-admin-loading">正在加载用户数据…</p>}
    {data && <>
      {!document.body.hasAttribute('data-open-registration') && <SignupInvite />}
      <form className="flex flex-wrap items-center gap-2 my-3" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        void update(async () => {
          await api('/admin/users', { username: fields.get('username'), password: fields.get('password') });
          form.reset();
        });
      }}>
        <input className="rm-input min-w-0" name="username" aria-label="新用户名" placeholder="新用户名"
          autoComplete="off" required minLength={2} maxLength={32} disabled={saving} />
        <input className="rm-input min-w-0" name="password" aria-label="初始密码" placeholder="初始密码（至少 8 位）"
          type="password" autoComplete="new-password" required minLength={8} maxLength={128} disabled={saving} />
        <button className="rm-button rm-button-primary" disabled={saving}>新增用户</button>
      </form>
      <div className="rm-admin-overview">
        <div className="rm-admin-stat">
          <span className="rm-admin-stat-label">用户总数</span>
          <span className="rm-admin-stat-value tabular-nums">{data.users.length}</span>
        </div>
        <div className="rm-admin-stat">
          <span className="rm-admin-stat-label">全站已用空间</span>
          <span className="rm-admin-stat-value tabular-nums">{formatBytes(data.total_used_bytes)}</span>
        </div>
        <div className="rm-admin-stat">
          <div className="rm-admin-stat-line">
            <span className="rm-admin-stat-label">新用户默认配额</span>
            <span className="rm-admin-stat-value tabular-nums">{formatBytes(data.default_quota_bytes)}</span>
          </div>
          <QuotaForm label="新用户默认配额（GB）" presets={[1, 2, 5, 10]} saving disabled={saving}
            submit={bytes => void update(() => updateAdminSettings(bytes))} />
        </div>
      </div>
      <div className="rm-admin-table-wrap">
        <table className="rm-admin-table">
          <thead>
            <tr>{['用户', '角色', '项目', '空间占用可视化', '调整上限', '权限'].map(label =>
              <th key={label} scope="col">{label}</th>)}</tr>
          </thead>
          <tbody>
            {data.users.map(user => <tr key={user.id}>
              <th scope="row" className="rm-admin-user">@{user.username}</th>
              <td className="whitespace-nowrap">{user.role === 'admin' ? '管理员' : '普通用户'}</td>
              <td>{user.project_count + user.shared_count}</td>
              <td className="rm-admin-storage-cell">
                <p className="rm-admin-storage-value">{formatBytes(user.used_bytes)} / {formatBytes(user.storage_quota_bytes)}</p>
                <StorageBar storage={{ ...user, quota_bytes: user.storage_quota_bytes }} />
              </td>
              <td><QuotaForm label={`${user.username} 的配额（GB）`}
                presets={[1, 2, 5, 10, 20]} saving={false} disabled={saving}
                submit={bytes => void update(() => updateUserQuota(user.id, bytes))} /></td>
              <td><button className="rm-button rm-button-secondary rm-button-sm" disabled={saving}
                onClick={() => void update(() => updateUserRole(user.id, user.role === 'admin' ? 'user' : 'admin'))}>
                {user.role === 'admin' ? '降为普通用户' : '设为管理员'}
              </button>
              {user.role === 'user' && <button className="rm-button rm-button-secondary rm-button-sm rm-button-danger"
                disabled={saving} onClick={() => {
                  if (user.project_count + user.shared_count > 0) {
                    window.alert('该用户仍拥有项目，请先由本人备份并处理项目。');
                    return;
                  }
                  const name = window.prompt(`将永久删除 @${user.username} 的账号、足迹、心愿和好友关系，撤销协作权限并退出所有设备。此操作无法撤销。请输入用户名确认删除。`);
                  if (name === null) return;
                  if (name !== user.username) return setMessage('用户名不匹配，已取消删除');
                  void update(() => api(`/admin/users/${user.id}`, { username: name }, 'DELETE'));
                }}>删除用户</button>}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </>}
  </div>;
}

export default function Dashboard({
  library, online, busy, error, onClearError, onRefresh, onOpenProject, onCreateBlank, onCreateSample, onLogout,
  onOpenFootprints, onCreateTool, liveTick, workbenchMemory,
}: DashboardProps) {
  const [theme, , toggleTheme] = useUiTheme();
  const restoredMemory = useRef<WorkbenchMemory | null>(null);
  const [view, setView] = useState<DashboardView>(() => {
    const initial = initialDashboardView(library);
    const memory = workbenchMemory?.current;
    if (memory && memory.username === library.username && memory.view === initial) restoredMemory.current = memory;
    return initial;
  });
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState(() => restoredMemory.current?.query ?? '');
  const [sort, setSort] = useState<Sort>(() => restoredMemory.current?.sort ?? 'recent');
  const [friends, setFriends] = useState(emptyFriends);
  const [friendsRevision, setFriendsRevision] = useState(0);
  const [friendsError, setFriendsError] = useState('');
  const [loadingFriends, setLoadingFriends] = useState(true);
  const [account, setAccount] = useState('');
  const [friendNotice, setFriendNotice] = useState<{ text: string; error?: boolean }>();
  const [removeAccount, setRemoveAccount] = useState<string>();
  const [showStorage, setShowStorage] = useState(false);
  const [projectAction, setProjectAction] = useState<ProjectAction>();
  const [newTitle, setNewTitle] = useState('');
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [scheduleProject, setScheduleProject] = useState<Summary>();
  const [toolBusy, setToolBusy] = useState(false);
  const [toolError, setToolError] = useState('');
  const [inviteCount, setInviteCount] = useState(0);
  const [toolsOpen, setToolsOpen] = useState(false);
  const restoredAccount = useRef(library.username);
  const inviteSeq = useRef(0);
  const inviteAccount = useRef('');
  const pendingNavigation = useRef<DashboardView | null>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const suppressScrollMemory = useRef(false);

  useEffect(() => {
    const memory = restoredMemory.current;
    if (!memory || !scrollRef.current) return;
    scrollRef.current.scrollTop = memory.scrollTop;
  }, []);

  useEffect(() => {
    if (!toolsOpen) return;
    function closeTools(event: PointerEvent) {
      if (event.target instanceof Node && !toolsRef.current?.contains(event.target)) setToolsOpen(false);
    }
    document.addEventListener('pointerdown', closeTools);
    return () => document.removeEventListener('pointerdown', closeTools);
  }, [toolsOpen]);

  useEffect(() => {
    let current = true;
    void fetchFriends().then(result => {
      if (!current) return;
      setFriends(result);
      setFriendsError('');
    }).catch(err => {
      if (current) setFriendsError(problem(err));
    }).finally(() => { if (current) setLoadingFriends(false); });
    return () => { current = false; };
  }, [library, friendsRevision]);

  const isAdmin = library.role === 'admin';
  useEffect(() => {
    const username = library.username;
    if (!username) return;
    const pending = pendingNavigation.current;
    if (pending) {
      pendingNavigation.current = null;
      restoredAccount.current = username;
      if (workbenchMemory) workbenchMemory.current = null;
      writeNavView(username, pending);
      setView(pending);
      setQuery('');
      setSort('recent');
      setToolError('');
      setToolsOpen(false);
      setScheduleProject(undefined);
      return;
    }
    if (restoredAccount.current === username) return;
    restoredAccount.current = username;
    if (workbenchMemory) workbenchMemory.current = null;
    const saved = readNavView(username);
    setView(saved && (saved !== 'admin' || library.role === 'admin') ? saved : 'owned');
    setQuery('');
    setSort('recent');
    setToolError('');
    setToolsOpen(false);
    setScheduleProject(undefined);
  }, [library.username, library.role]);

  useEffect(() => {
    const username = library.username;
    const seq = ++inviteSeq.current;
    if (!username) {
      inviteAccount.current = '';
      setInviteCount(0);
      return;
    }
    if (inviteAccount.current !== username) {
      inviteAccount.current = username;
      setInviteCount(0);
    }
    let cancelled = false;
    void loadInviteCount(username, liveTick).then(count => {
      if (cancelled || seq !== inviteSeq.current || count === null) return;
      setInviteCount(count);
    });
    return () => { cancelled = true; };
  }, [library.username, liveTick]);

  useEffect(() => {
    if (!isAdmin && view === 'admin') setView('owned');
  }, [isAdmin, view]);

  const storage = library.storage ?? emptyStorage;
  const usage = ratio(storage.used_bytes, storage.quota_bytes);
  const owned = library.projects.filter(project => !project.shared && project.role === 'owner');
  const sharedWithMe = library.projects.filter(project => !project.shared && project.role !== 'owner');
  const legacyShared = library.projects.filter(project => project.shared);
  const compare: ProjectCompare = (a, b) => {
    if (sort === 'size') return (b.total_bytes ?? 0) - (a.total_bytes ?? 0);
    if (sort === 'name') return titleOf(a).localeCompare(titleOf(b), 'zh-CN');
    return Date.parse(b.updated_at) - Date.parse(a.updated_at);
  };
  const ownedTree = buildProjectTree(owned, compare);
  const sharedTree = buildProjectTree(sharedWithMe, compare);
  const legacyTree = buildProjectTree(legacyShared, compare);
  const ranking = library.projects.filter(project => project.role === 'owner')
    .sort((a, b) => (b.total_bytes ?? 0) - (a.total_bytes ?? 0));
  const countByPhase = (phase: NonNullable<Summary['phase']>) =>
    owned.filter(project => project.phase === phase).length;
  const statusView = view === 'planning' || view === 'traveling' || view === 'completed' ? view : null;
  const statusProjects = statusView ? owned.filter(project => project.phase === statusView) : [];
  const activeTree = view === 'owned' ? ownedTree
    : view === 'shared' ? sharedTree
      : view === 'legacy' ? legacyTree : null;
  const selected = view === 'owned' ? owned
    : view === 'shared' ? sharedWithMe
      : view === 'legacy' ? legacyShared
        : statusView ? statusProjects : [];
  const subprojectGroups = collectSubprojects(ownedTree);
  const allSubprojects = subprojectGroups.flatMap(group => group.items);
  const searching = query.trim().length > 0;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const projects = searching
    ? [...selected].filter(project => titleOf(project).toLocaleLowerCase().includes(normalizedQuery)).sort(compare)
    : activeTree ? activeTree.roots : [...selected].sort(compare);
  const childrenGroups = subprojectGroups
    .map(group => ({
      root: group.root,
      items: searching
        ? group.items.filter(({ project, path }) =>
          titleOf(project).toLocaleLowerCase().includes(normalizedQuery)
          || path.toLocaleLowerCase().includes(normalizedQuery))
        : group.items,
    }))
    .filter(group => group.items.length > 0);
  const childrenList = childrenGroups.flatMap(group => group.items);
  const isProjectList = view === 'owned' || view === 'shared' || view === 'legacy' || Boolean(statusView);
  const projectView = isProjectList || view === 'children';
  const libraryView = isLibraryView(view) ? view : null;
  const toolView = isMapToolView(view) ? view : null;
  const section = sectionForView(view);
  const hasSecondaryBar = section === 'projects' || section === 'shared'
    || section === 'world' || section === 'companions';
  const showProjectActions = projectView;
  const showToolsDropdown = projectView || Boolean(toolView);
  const counts: LibraryNavCounts = {
    owned: ownedTree.roots.length,
    planning: countByPhase('planning'),
    traveling: countByPhase('traveling'),
    completed: countByPhase('completed'),
    children: allSubprojects.length,
    friends: friends.incoming.length,
    shared: sharedTree.roots.length,
    legacy: legacyTree.roots.length,
    invites: inviteCount,
  };
  const disabled = busy || saving || toolBusy;
  const searchLabel = view === 'children' ? '定位子项目' : '搜索行程标题';
  const searchPlaceholder = view === 'children' ? '定位子项目（名称或上级路径）…' : '搜索行程标题…';
  const toolProjects = toolView ? [...owned].sort(compare) : [];

  function rememberWorkbench(overrides: Partial<Pick<WorkbenchMemory, 'query' | 'sort' | 'scrollTop'>> = {}) {
    if (!workbenchMemory || !library.username) return;
    workbenchMemory.current = {
      username: library.username,
      view,
      query: overrides.query ?? query,
      sort: overrides.sort ?? sort,
      scrollTop: overrides.scrollTop ?? scrollRef.current?.scrollTop ?? 0,
    };
  }

  function selectView(next: DashboardView) {
    setDrawer(false);
    setActionError('');
    setToolError('');
    setToolsOpen(false);
    if (next === view) return;
    if (workbenchMemory) workbenchMemory.current = null;
    setView(next);
    setQuery('');
    setSort('recent');
    if (scrollRef.current) {
      suppressScrollMemory.current = true;
      scrollRef.current.scrollTop = 0;
      window.setTimeout(() => { suppressScrollMemory.current = false; }, 0);
    }
    if (library.username) writeNavView(library.username, next);
    else pendingNavigation.current = next;
  }

  function handleOpenFootprints() {
    if (workbenchMemory) workbenchMemory.current = null;
    setDrawer(false);
    setToolsOpen(false);
    onOpenFootprints();
  }

  function changeQuery(next: string) {
    setQuery(next);
    rememberWorkbench({ query: next });
  }

  function changeSort(next: Sort) {
    setSort(next);
    rememberWorkbench({ sort: next });
  }

  function openSchedule(project: Summary) {
    if (disabled || project.shared || project.role !== 'owner') return;
    setActionError('');
    setScheduleProject(project);
  }

  async function openToolFor(projectId: string) {
    if (!toolView || disabled) return;
    const project = owned.find(item => item.id === projectId);
    if (!project) {
      setToolError('该项目不可用，请选择本人完整项目');
      return;
    }
    setToolBusy(true);
    setToolError('');
    try {
      await onCreateTool(project.id, toolView);
    } catch (err) {
      setToolError(problem(err));
    } finally {
      setToolBusy(false);
    }
  }

  function edit(kind: ProjectAction['kind'], project: Summary) {
    setActionError('');
    setNewTitle(project.title);
    setProjectAction({ kind, project });
  }

  async function saveProject(event: FormEvent) {
    event.preventDefault();
    if (!projectAction || disabled) return;
    setActionError('');
    setSaving(true);
    try {
      const { kind, project } = projectAction;
      if (kind === 'rename') await renameProject(project.id, newTitle.trim());
      else await deleteProject(project.id);
      setProjectAction(undefined);
      await onRefresh();
    } catch (err) {
      setActionError(problem(err));
    } finally {
      setSaving(false);
    }
  }

  async function changeFriend(action: () => Promise<string>) {
    if (disabled) return;
    setSaving(true);
    setFriendNotice(undefined);
    try {
      const text = await action();
      setFriendsRevision(value => value + 1);
      setFriendNotice({ text });
    } catch (err) {
      setFriendNotice({ text: problem(err), error: true });
    } finally {
      setSaving(false);
    }
  }

  const themeLabel = theme === 'dark' ? '切换日间主题' : '切换夜间主题';
  const themeButton = <button type="button" className="rm-icon-button" aria-label={themeLabel} title={themeLabel}
    onClick={toggleTheme}>{theme === 'dark'
      ? <Sun size={16} strokeWidth={1.7} aria-hidden="true" />
      : <Moon size={16} strokeWidth={1.7} aria-hidden="true" />}</button>;

  return <main className="rm-workbench relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-[var(--ui-bg)] font-ui text-[var(--ui-text)] md:flex-row">
    {drawer && <button type="button" onClick={() => setDrawer(false)} aria-label="关闭导航"
      className="rm-drawer-overlay md:hidden" />}
    <aside id="dashboard-sidebar"
      className={`${drawer ? 'flex' : 'hidden'} absolute inset-y-0 left-0 z-50 w-[min(280px,calc(100vw-48px))] shrink-0 flex-col overflow-hidden border-r border-[var(--ui-border)] bg-[var(--ui-surface)] md:static md:z-auto md:flex md:w-[228px]`}
      onKeyDown={event => { if (event.key === 'Escape') setDrawer(false); }}>
      <div className="rm-sidebar-account">
        <Avatar username={library.username} />
        <div className="rm-account-info">
          <span className="rm-account-name" title={library.username || undefined}>{library.username || '加载中…'}</span>
          <span role="status" aria-label={online ? '同步在线' : '同步重连中'} title={online ? '同步在线' : '同步重连中'}
            className={`rm-sync-status${online ? ' is-online' : ''}`}>
            <span className="rm-sync-dot" aria-hidden="true" />
            <span>{online ? '已同步' : '重连中'}</span>
          </span>
        </div>
        {themeButton}
      </div>
      <div className="rm-sidebar-nav">
        <LibraryNav view={view} onSelect={selectView} isAdmin={isAdmin} counts={counts}
          highlightFriends={friends.incoming.length > 0} />
      </div>
      <div className="rm-sidebar-footer">
        <section aria-label="个人存储空间" className="rm-storage">
          <button type="button" className="rm-storage-button" aria-label="查看空间明细" title="查看空间明细"
            onClick={() => { setShowStorage(true); setDrawer(false); }}>
            <HardDrive size={16} strokeWidth={1.7} aria-hidden="true" />
            <span className="rm-storage-label">存储空间</span>
            <span className="rm-storage-percent">{(usage * 100).toFixed(1)}%</span>
          </button>
        </section>
        <div className="rm-sidebar-actions">
          {isAdmin && <button type="button"
            className={`rm-sidebar-action${view === 'admin' ? ' is-active' : ''}`}
            aria-label="管理员控制台" aria-current={view === 'admin' ? 'page' : undefined}
            title="管理员控制台" onClick={() => selectView('admin')}>
            <Shield size={15} strokeWidth={1.7} aria-hidden="true" /><span>管理员控制台</span>
          </button>}
          <button type="button" className="rm-sidebar-action" disabled={disabled}
            onClick={() => void onLogout()}><LogOut size={15} strokeWidth={1.7} aria-hidden="true" /><span>退出登录</span></button>
        </div>
      </div>
    </aside>

    <div className="rm-main">
      <header className="rm-topbar">
        <button type="button" className="rm-icon-button rm-mobile-menu" aria-label="工作台导航" aria-expanded={drawer}
          aria-controls="dashboard-sidebar" onClick={() => setDrawer(!drawer)}>
          {drawer ? <X size={16} strokeWidth={1.7} aria-hidden="true" /> : <Menu size={16} strokeWidth={1.7} aria-hidden="true" />}
        </button>
        <h1 className="rm-topbar-title">{VIEW_TITLES[view]}</h1>
        <div className="rm-topbar-actions">
          {!drawer && <span className="rm-topbar-theme md:hidden">{themeButton}</span>}
          {(showToolsDropdown || showProjectActions) && <div className="rm-topbar-secondary">
            {showToolsDropdown && <div ref={toolsRef} className="rm-dropdown"
              onKeyDown={event => {
                if (event.key === 'Escape' && toolsOpen) {
                  setToolsOpen(false);
                  toolsRef.current?.querySelector('button')?.focus();
                }
              }}>
              <button type="button" className="rm-button rm-button-quiet" aria-label="地图创作"
                aria-haspopup="menu" aria-expanded={toolsOpen} title="地图创作"
                onClick={() => setToolsOpen(open => !open)}>
                <MapIcon size={16} strokeWidth={1.7} aria-hidden="true" />
                <span>地图创作</span>
                <ChevronDown size={14} strokeWidth={1.7} aria-hidden="true" />
              </button>
              {toolsOpen && <div className="rm-dropdown-menu" role="menu" aria-label="地图创作">
                {MAP_TOOL_OPTIONS.map(option => {
                  const Icon = option.icon;
                  const active = view === option.view;
                  return <button key={option.view} type="button" role="menuitem"
                    className={`rm-dropdown-item${active ? ' is-active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => selectView(option.view)}>
                    <Icon size={16} strokeWidth={1.7} aria-hidden="true" />
                    <span>{option.label}</span>
                  </button>;
                })}
              </div>}
            </div>}
            {showProjectActions && <button type="button" className="rm-button rm-button-secondary" disabled={disabled}
              onClick={() => void onCreateSample()}>香港示例</button>}
          </div>}
          {showProjectActions && <button type="button" className="rm-button rm-button-primary rm-topbar-primary" disabled={disabled}
            onClick={() => void onCreateBlank()}>
            <Plus size={16} strokeWidth={1.7} aria-hidden="true" />新建行程
          </button>}
        </div>
      </header>
      {error && <div role="alert" className="rm-notice">
        <span>{error}</span>
        <button type="button" className="rm-icon-button" aria-label="关闭错误提示" onClick={onClearError}>
          <X size={16} strokeWidth={1.7} aria-hidden="true" />
        </button>
      </div>}
      {projectView && usage >= .9 && <div role="status" className="rm-storage-notice">
        <span className="tabular-nums">个人存储空间已用 {(usage * 100).toFixed(1)}%</span>
        <button type="button" className="rm-button rm-button-secondary rm-button-sm" onClick={() => setShowStorage(true)}>查看空间明细</button>
      </div>}
      {hasSecondaryBar && <div className="rm-toolbar">
        <div className="rm-toolbar-tabs">
          {section === 'projects' && PROJECT_TABS.map(tab =>
            <button key={tab.view} type="button"
              className={`rm-tab${view === tab.view ? ' is-active' : ''}`}
              aria-current={view === tab.view ? 'page' : undefined}
              aria-label={tab.label} title={tab.title} onClick={() => selectView(tab.view)}>
              {tab.label}
            </button>)}
          {section === 'shared' && SHARED_TABS.map(tab =>
            <button key={tab.view} type="button"
              className={`rm-tab${view === tab.view ? ' is-active' : ''}`}
              aria-current={view === tab.view ? 'page' : undefined}
              aria-label={tab.label} title={tab.title} onClick={() => selectView(tab.view)}>
              {tab.label}
            </button>)}
          {section === 'world' && <>
            {WORLD_TABS.map(tab =>
              <button key={tab.view} type="button"
                className={`rm-tab${view === tab.view ? ' is-active' : ''}`}
                aria-current={view === tab.view ? 'page' : undefined}
                aria-label={tab.label} title={tab.title} onClick={() => selectView(tab.view)}>
                {tab.label}
              </button>)}
            <button type="button" className="rm-tab" title="打开全球足迹" onClick={handleOpenFootprints}>全球足迹</button>
          </>}
          {section === 'companions' && COMPANION_TABS.map(tab => {
            const pending = tab.view === 'friends' ? friends.incoming.length
              : tab.view === 'invites' ? inviteCount : 0;
            return <button key={tab.view} type="button"
              className={`rm-tab${view === tab.view ? ' is-active' : ''}`}
              aria-current={view === tab.view ? 'page' : undefined}
              aria-label={tab.label} title={tab.title} onClick={() => selectView(tab.view)}>
              <span>{tab.label}</span>
              {pending > 0 && <span className="rm-tab-count" aria-hidden="true">{pending}</span>}
            </button>;
          })}
        </div>
        {projectView && <div className="rm-toolbar-controls">
          <label className="rm-search">
              <Search size={16} strokeWidth={1.7} aria-hidden="true" />
              <input type="search" aria-label={searchLabel} placeholder={searchPlaceholder} value={query}
                onChange={event => changeQuery(event.target.value)} />
            </label>
            <select aria-label="排序方式" value={sort}
              onChange={event => changeSort(event.target.value as Sort)} className="rm-select">
              <option value="recent">最近更新</option>
              <option value="size">空间占用</option>
              <option value="name">名称</option>
            </select>
            {section === 'projects' && <div className="rm-view-switch rm-view-toggle" role="group" aria-label="项目视图">
              <button type="button" className={view === 'children' ? '' : 'is-active'}
                aria-label="网格视图" aria-pressed={view !== 'children'} title="网格视图"
                onClick={() => { if (view === 'children') selectView('owned'); }}>
                <LayoutGrid size={16} strokeWidth={1.7} aria-hidden="true" />
              </button>
              <button type="button" className={view === 'children' ? 'is-active' : ''}
                aria-label="多级子项目" aria-pressed={view === 'children'} title="多级子项目"
                onClick={() => { if (view !== 'children') selectView('children'); }}>
                <GitBranch size={16} strokeWidth={1.7} aria-hidden="true" /><span className="rm-view-switch-label">多级子项目</span>
              </button>
            </div>}
        </div>}
      </div>}
      <div ref={scrollRef} className="rm-workbench-scroll"
        onScroll={event => {
          if (suppressScrollMemory.current) {
            suppressScrollMemory.current = false;
            return;
          }
          rememberWorkbench({ scrollTop: event.currentTarget.scrollTop });
        }}>
        {libraryView && <LibraryViews view={libraryView} library={library} liveTick={liveTick}
          onRefresh={onRefresh} onOpenProject={onOpenProject} />}
        {toolView && <div className="rm-workbench-pane">
          <p className="rm-pane-description">{TOOL_DESCRIPTION[toolView]}</p>
          {toolBusy && <p role="status" className="rm-pane-status">正在打开编辑器…</p>}
          {toolError && <p role="alert" className="rm-pane-error">{toolError}</p>}
          {owned.length === 0 ? <div role="status" className="rm-tool-empty">
            <p>暂无可用的本人完整项目，先新建行程后再从这里进入。</p>
            <button type="button" className="rm-button rm-button-secondary rm-button-sm" disabled={disabled}
              onClick={() => void onCreateBlank()}>新建行程</button>
          </div> : <ul className="rm-tool-list">
            {toolProjects.map(project => {
              const title = titleOf(project);
              const path = ancestorPath(project, ownedTree.byId);
              return <li key={project.id} className="rm-tool-row">
                <button type="button" className="rm-tool-row-button" disabled={disabled}
                  aria-label={`用 ${title} 进入${VIEW_TITLES[toolView]}`}
                  title={`点击用「${title}」进入${VIEW_TITLES[toolView]}`}
                  aria-busy={toolBusy || undefined}
                  onClick={() => void openToolFor(project.id)}>
                  <span className="rm-tool-thumb" aria-hidden="true">
                    <RouteThumbnail preview={project.preview} themeId={project.theme_id} title={title} />
                  </span>
                  <span className="rm-tool-info">
                    <span className="rm-tool-title-row">
                      <span className="rm-tool-title" title={title}>{title}</span>
                      <span className="rm-tool-badge" title="仅列出本人完整项目">所有者</span>
                    </span>
                    {path && <span className="rm-tool-path" title={path}>上级：{path}</span>}
                    <span className="rm-tool-meta tabular-nums">{project.days ?? 0} 天 · {project.node_count ?? 0} 站 · {project.count} 段 · {formatBytes(project.total_bytes ?? 0)}</span>
                  </span>
                </button>
              </li>;
            })}
          </ul>}
        </div>}
        {view === 'children' && <div className="rm-workbench-pane rm-children-view rm-panel-content">
          {childrenGroups.length ? <div className="library-subproject-groups" role="group" aria-label="多级子项目列表">
            {childrenGroups.map(({ root, items }) => {
              const rootTitle = titleOf(root);
              return <section key={root.id} className="library-subproject-group" aria-label={`${rootTitle} 的子项目`}>
                <div className="library-subproject-group-head">
                  <GitBranch size={16} strokeWidth={1.7} className="shrink-0" aria-hidden="true" />
                  <h2 className="library-subproject-group-title" title={rootTitle}>{rootTitle}</h2>
                  <span className="library-subproject-group-count" title={`${items.length} 个子项目`}>{items.length}</span>
                </div>
                <ul className="library-subprojects">
                  {items.map(({ project, depth, path, parent }) => {
                    const title = titleOf(project);
                    const schedule = projectScheduleLabel(project);
                    const branchCount = Math.min(4, Math.max(1, depth));
                    return <li key={project.id}>
                      <div className="library-subproject-row">
                        <span className="library-subproject-branches" aria-hidden="true">
                          {Array.from({ length: branchCount }, (_, index) => <span key={index}
                            className={`library-subproject-branch${index === branchCount - 1 ? ' is-elbow' : ' is-line'}`} />)}
                        </span>
                        <button type="button" className="library-subproject-main" disabled={disabled}
                          aria-label={`打开编辑器 · ${title}`} title={title}
                          onClick={() => void onOpenProject(project.id)}>
                          <span className="library-subproject-text">
                            <span className="library-subproject-title">{title}</span>
                            <span className="library-subproject-path" title={path}>
                              上级：{path || titleOf(parent)}{schedule ? ` · ${schedule}` : ''}
                            </span>
                          </span>
                        </button>
                        <div className="library-subproject-actions">
                          {!project.shared && project.role === 'owner' && <button type="button"
                            className="library-subproject-action" disabled={disabled} title="状态与日期"
                            aria-label={`编辑 ${title} 的状态与日期`} onClick={() => openSchedule(project)}>
                            <CalendarDays size={16} strokeWidth={1.7} aria-hidden="true" /><span>状态</span>
                          </button>}
                          <button type="button" className="library-subproject-action" disabled={disabled}
                            title={`打开父级项目「${titleOf(parent)}」，在编辑器项目导航中新建子项目`}
                            aria-label={`打开父级 ${titleOf(parent)} 新建子项目`}
                            onClick={() => void onOpenProject(parent.id)}>
                            <Plus size={16} strokeWidth={1.7} aria-hidden="true" /><span>到父级新建子项目</span>
                          </button>
                        </div>
                      </div>
                    </li>;
                  })}
                </ul>
              </section>;
            })}
          </div> : <p className="rm-empty-copy">{searching ? '没有匹配的子项目。' : !library.username
            ? '正在加载行程…' : '暂无子项目。可在项目编辑器的项目导航中新建子项目，或从父级项目创建。'}</p>}
        </div>}
        {isProjectList && (projects.length ? <div className="rm-project-grid">
          {projects.map(project => <ProjectCard key={project.id} project={project} disabled={disabled}
            openProject={id => void onOpenProject(id)} edit={edit} schedule={openSchedule}
            childrenMap={statusView || searching ? noChildren : activeTree?.children ?? noChildren}
            path={statusView || searching
              ? ancestorPath(project, statusView ? ownedTree.byId : activeTree?.byId ?? ownedTree.byId) || undefined
              : undefined} />)}
        </div> : <p className="rm-empty-state">{query.trim() ? '没有匹配的行程。' : !library.username
          ? '正在加载行程…' : view === 'owned' ? '创建行程或打开香港示例，开始绘制路线。'
            : view === 'shared' ? '暂无他人共享的项目。'
              : view === 'legacy' ? '暂无共享路段。'
                : statusView === 'planning' ? '暂无规划中的行程。'
                  : statusView === 'traveling' ? '暂无旅行中的行程。'
                    : '暂无已完成的行程。'}</p>)}
        {view === 'friends' && <div className="rm-friends-pane rm-friends-view rm-panel-content">
          <form className="rm-add-friend rm-friend-add-card" onSubmit={event => {
            event.preventDefault();
            if (!account.trim()) return;
            void changeFriend(async () => {
              const result = await requestFriend(account.trim());
              setAccount('');
              return result.status === 'accepted' ? '已成为好友' : '已发送好友请求';
            });
          }}>
            <input className="rm-input" aria-label="对方用户名" placeholder="输入对方用户名" required maxLength={32}
              value={account} onChange={event => setAccount(event.target.value)} />
            <button className="rm-button rm-button-primary rm-button-sm" disabled={disabled || !account.trim()}>添加好友</button>
          </form>
          {friendNotice && <p role={friendNotice.error ? 'alert' : 'status'}
            className={`rm-friend-notice${friendNotice.error ? ' is-error' : ''}`}>
            {friendNotice.text}
          </p>}
          {friendsError && <p role="alert" className="rm-friend-error">
            {friendsError}<button type="button" className="rm-button rm-button-secondary rm-button-sm"
              onClick={() => setFriendsRevision(value => value + 1)}>重试</button>
          </p>}
          {friends.incoming.length > 0 && <section className="rm-friend-section">
            <h2 className="rm-section-title">待处理的好友请求</h2>
            {friends.incoming.map(friend => <div key={friend.id} className="rm-friend-row">
              <Avatar username={friend.username} />
              <span className="rm-friend-info break-all">@{friend.username}</span>
              <button className="rm-button rm-button-primary rm-button-sm" disabled={disabled} onClick={() => void changeFriend(async () => {
                await respondFriend(friend.username, 'accept'); return '已成为好友';
              })}>同意</button>
              <button className="rm-button rm-button-secondary rm-button-sm" disabled={disabled} onClick={() => void changeFriend(async () => {
                await respondFriend(friend.username, 'reject'); return '已拒绝好友请求';
              })}>拒绝</button>
            </div>)}
          </section>}
          <section className="rm-friend-section">
            <h2 className="rm-section-title">我的好友</h2>
            {friends.friends.length === 0 && <p className="rm-empty-copy">{loadingFriends ? '正在加载好友…' : '暂无好友。'}</p>}
            {friends.friends.map(friend => <div key={friend.id} className="rm-friend-row">
              <Avatar username={friend.username} />
              <div className="rm-friend-info">
                <p className="rm-friend-name">@{friend.username}</p>
                <p className="rm-friend-meta">共同协作 {friend.shared_count} 个项目 · 成为好友于 {date(friend.since)}</p>
              </div>
              {removeAccount === friend.username ? <>
                <button className="rm-button rm-button-secondary rm-button-sm rm-button-danger" disabled={disabled} onClick={() => void changeFriend(async () => {
                  await removeFriend(friend.username); setRemoveAccount(undefined); return '已移除好友';
                })}>确认移除</button>
                <button className="rm-button rm-button-secondary rm-button-sm" disabled={disabled} onClick={() => setRemoveAccount(undefined)}>取消</button>
              </> : <button className="rm-button rm-button-secondary rm-button-sm" disabled={disabled} onClick={() => setRemoveAccount(friend.username)}>移除</button>}
            </div>)}
          </section>
          {friends.outgoing.length > 0 && <section className="rm-friend-section">
            <h2 className="rm-section-title">已发出的请求</h2>
            {friends.outgoing.map(friend => <div key={friend.id} className="rm-friend-row">
              <Avatar username={friend.username} />
              <div className="rm-friend-info">
                <p className="rm-friend-name">@{friend.username}</p>
                <p className="rm-friend-meta">等待对方确认</p>
              </div>
              <button className="rm-button rm-button-secondary rm-button-sm" disabled={disabled} onClick={() => void changeFriend(async () => {
                await removeFriend(friend.username); return '已撤回请求';
              })}>撤回</button>
            </div>)}
          </section>}
        </div>}
        {view === 'admin' && isAdmin && <Admin onRefresh={onRefresh} />}
      </div>
    </div>
    {projectAction ? <Dialog key="project" title={projectAction.kind === 'rename' ? '重命名行程' : '删除行程'}
      onClose={() => setProjectAction(undefined)} busy={saving}>
      <form onSubmit={saveProject} className="grid gap-4">
        {projectAction.kind === 'rename' ? <label className="grid gap-2 text-sm">行程名称
          <input autoFocus className="rm-input w-full" value={newTitle} onChange={event => setNewTitle(event.target.value)} maxLength={120} required />
        </label> : <p className="tabular-nums">
          删除「{titleOf(projectAction.project)}」？此行程占用 {formatBytes(projectAction.project.total_bytes ?? 0)}。
          删除后会释放行程数据和仅由此行程引用的底图缓存。
        </p>}
        {actionError && <p role="alert">{actionError}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="rm-button rm-button-secondary rm-button-sm" disabled={saving}
            onClick={() => setProjectAction(undefined)}>取消</button>
          <button className={projectAction.kind === 'rename'
            ? 'rm-button rm-button-primary rm-button-sm'
            : 'rm-button rm-button-secondary rm-button-sm rm-button-danger'}
            disabled={disabled || (projectAction.kind === 'rename' && !newTitle.trim())}>
            {projectAction.kind === 'rename' ? '保存名称' : '确认删除'}
          </button>
        </div>
      </form>
    </Dialog> : showStorage && <Dialog key="storage" wide title="个人存储空间明细" onClose={() => setShowStorage(false)} busy={false}>
      <p className="rm-storage-dialog-meta">已用 {formatBytes(storage.used_bytes)} / {formatBytes(storage.quota_bytes)}</p>
      {ranking.length ? <ol className="rm-storage-dialog-list">
        {ranking.map(project => <li key={project.id} className="rm-storage-dialog-row">
          <div className="rm-storage-dialog-info">
            <div className="rm-storage-dialog-title" title={titleOf(project)}>{titleOf(project)}</div>
            <p className="rm-storage-dialog-sub">底图 {formatBytes(project.tile_bytes ?? 0)} · 数据 {formatBytes(project.data_bytes ?? 0)}</p>
          </div>
          <span className="rm-storage-dialog-size">{formatBytes(project.total_bytes ?? 0)}</span>
          <button type="button" className="rm-dialog-danger" disabled={disabled} aria-label={`删除 ${titleOf(project)}`}
            onClick={() => edit('delete', project)}>删除</button>
        </li>)}
      </ol> : <p>暂无占用个人空间的行程。</p>}
    </Dialog>}
    {scheduleProject && <ScheduleDialog key={scheduleProject.id} project={scheduleProject}
      busy={disabled} onClose={() => setScheduleProject(undefined)} onSaved={onRefresh} />}
  </main>;
}
