import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ChevronDown, ChevronRight, Footprints, HardDrive, Link2, Lock, LogOut, Map as MapIcon, Menu, Moon, MoreHorizontal,
  Pencil, Plus, Search, Share2, Shield, Sun, Trash2, Users, X,
} from 'lucide-react';
import {
  deleteProject, fetchAdminUsers, fetchFriends, formatBytes, removeFriend, renameProject, requestFriend,
  respondFriend, updateAdminSettings, updateUserQuota, updateUserRole,
  type AdminUsersPayload, type FriendsPayload, type Library, type StorageSummary, type Summary,
} from '../cloud';
import { useUiTheme } from '../theme';
import RouteThumbnail from './RouteThumbnail';
import { ancestorPath, buildProjectTree, titleOf, type ProjectCompare } from './projectTree';
import './project-ui.css';

interface DashboardProps {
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

type View = 'owned' | 'shared' | 'legacy' | 'friends' | 'admin';
type Sort = 'recent' | 'size' | 'name';
type ProjectAction = { kind: 'rename' | 'delete'; project: Summary };

function Avatar({ username }: { username: string }) {
  return <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-[var(--ui-accent-soft)] text-sm font-semibold">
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

function ChildRow({ project, childrenMap, disabled, openProject, edit }: {
  project: Summary;
  childrenMap: Map<string, Summary[]>;
  disabled: boolean;
  openProject: (id: string) => void;
  edit: (kind: ProjectAction['kind'], project: Summary) => void;
}) {
  const [childrenOpen, setChildrenOpen] = useState(false);
  const children = childrenMap.get(project.id) ?? [];
  const title = titleOf(project);
  return <li>
    <div className="project-card-tree-row">
      {children.length > 0 ? <button type="button" className="project-card-tree-toggle" disabled={disabled}
        aria-label={`${childrenOpen ? '折叠' : '展开'} ${title} 的子项目`} aria-expanded={childrenOpen}
        onClick={() => setChildrenOpen(value => !value)}>
        {childrenOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button> : <span className="project-card-tree-toggle" aria-hidden="true" />}
      <button type="button" className="project-card-tree-main" disabled={disabled} title={title}
        onClick={() => openProject(project.id)}>
        <span className="project-card-tree-title">{title}</span>
        {project.role === 'viewer' && <Lock size={11} className="project-tree-lock" aria-label="只读" />}
      </button>
      {project.role === 'owner' && <>
        <button type="button" className="project-card-tree-action" disabled={disabled}
          title="重命名" aria-label={`重命名 ${title}`} onClick={() => edit('rename', project)}>
          <Pencil size={12} />
        </button>
        <button type="button" className="project-card-tree-action" disabled={disabled}
          title="删除行程" aria-label={`删除 ${title}`} onClick={() => edit('delete', project)}>
          <Trash2 size={12} />
        </button>
      </>}
    </div>
    {childrenOpen && children.length > 0 && <ul className="project-card-tree-children">
      {children.map(child => <ChildRow key={child.id} project={child} childrenMap={childrenMap}
        disabled={disabled} openProject={openProject} edit={edit} />)}
    </ul>}
  </li>;
}

function ProjectCard({ project, disabled, openProject, edit, childrenMap, path }: {
  project: Summary;
  disabled: boolean;
  openProject: (id: string) => void;
  edit: (kind: ProjectAction['kind'], project: Summary) => void;
  childrenMap: Map<string, Summary[]>;
  path?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [childrenOpen, setChildrenOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setMenuOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [menuOpen]);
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
  return <article className="relative isolate min-w-0 overflow-hidden rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] transition-colors hover:border-[var(--ui-border-strong)]">
    <button type="button" className="block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-primary)]"
      aria-label={`打开编辑器 · ${title}`} disabled={disabled} onClick={() => { setMenuOpen(false); openProject(project.id); }}>
      <RouteThumbnail preview={project.preview} themeId={project.theme_id} title={title} />
      <div className="grid gap-1 p-3.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium" title={title}>{title}</span>
          {badge && <span className="shrink-0 rounded-md bg-[var(--ui-surface-2)] px-1.5 py-0.5 text-[11px]"
            title={inheritedTitle}>{badge}</span>}
        </div>
        {path && <span className={`truncate text-[11px] ${muted}`} title={path}>{path}</span>}
        <div className={`flex flex-wrap justify-between gap-x-2 text-xs tabular-nums ${muted}`}>
          <span>{project.days ?? 0} 天 · {project.node_count ?? 0} 站 · {project.count} 段</span>
          <time dateTime={project.updated_at} className="ml-auto">{date(project.updated_at)}</time>
        </div>
        {(project.shared || project.role !== 'owner') && <span className={`truncate text-xs ${muted}`}>@{project.creator}</span>}
      </div>
    </button>
    <span className="pointer-events-none absolute left-2 top-2 rounded-full border border-[var(--ui-border)] bg-[var(--ui-glass)] px-2 py-1 text-[11px] tabular-nums">
      {formatBytes(project.total_bytes ?? 0)}
    </span>
    <div ref={menuRef} className="absolute right-2 top-2" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
    }} onKeyDown={event => {
      if (event.key === 'Escape' && menuOpen) {
        event.currentTarget.querySelector('button')?.focus();
        setMenuOpen(false);
      }
    }}>
      <button type="button" disabled={disabled} aria-label={`${title}的操作`} aria-expanded={menuOpen}
        onClick={event => { event.stopPropagation(); setMenuOpen(open => !open); }}
        className="grid h-7 w-8 place-items-center rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-glass)] hover:bg-[var(--ui-surface)]">
        <MoreHorizontal size={17} />
      </button>
      {menuOpen && <div className="absolute right-0 top-full mt-1 grid w-32 rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] p-1 text-xs shadow-[var(--ui-shadow)]">
        <button className="studio-button justify-start" onClick={() => { setMenuOpen(false); openProject(project.id); }}>打开编辑器</button>
        {project.role === 'owner' && <>
          <button className="studio-button justify-start" onClick={() => { setMenuOpen(false); edit('rename', project); }}>重命名</button>
          <button className={`studio-button justify-start ${danger}`} onClick={() => { setMenuOpen(false); edit('delete', project); }}>删除行程</button>
        </>}
      </div>}
    </div>
    {children.length > 0 && <div className="project-card-children">
      <button type="button" className="project-card-children-toggle" disabled={disabled}
        aria-expanded={childrenOpen} onClick={() => setChildrenOpen(value => !value)}>
        {childrenOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span>子项目 {children.length}</span>
      </button>
      {childrenOpen && <ul className="project-card-tree" aria-label={`${title} 的子项目`}>
        {children.map(child => <ChildRow key={child.id} project={child} childrenMap={childrenMap}
          disabled={disabled} openProject={openProject} edit={edit} />)}
      </ul>}
    </div>}
  </article>;
}

function QuotaForm({ label, presets, saving, submit, disabled }: {
  label: string; presets: number[]; saving: boolean; submit: (bytes: number) => void; disabled: boolean;
}) {
  const [value, setValue] = useState('');
  return <form className="grid gap-1.5" onSubmit={event => {
    event.preventDefault();
    if (value && Number(value) > 0) submit(Math.round(Number(value) * GB));
  }}>
    <div className="flex flex-wrap gap-1">
      {presets.map(gb => <button key={gb} type="button" disabled={disabled} aria-pressed={Number(value) === gb}
        className={`${button} min-h-7 tabular-nums aria-pressed:border-[var(--ui-primary)] aria-pressed:bg-[var(--ui-accent-soft)]`}
        onClick={() => setValue(String(gb))}>{gb}G</button>)}
    </div>
    <div className="flex gap-1.5">
      <input type="number" required min={1024 / GB} max={1024} step="any" inputMode="decimal" aria-label={label}
        placeholder="自定义 GB" value={value} onChange={event => setValue(event.target.value)}
        className={`${input} w-28 tabular-nums`} disabled={disabled} />
      <button className={button} disabled={disabled || !value}>{saving ? '保存默认' : '应用'}</button>
    </div>
  </form>;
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

  return <>
    {message && <p role="alert" className={`mx-4 mt-3 rounded-md bg-[var(--ui-danger-soft)] p-3 text-sm ${danger}`}>{message}</p>}
    {!data && !message && <p role="status" className={`p-6 text-sm ${muted}`}>正在加载用户数据…</p>}
    {data && <>
      <div className="grid border-b border-[var(--ui-border)] bg-[var(--ui-surface)] md:grid-cols-3">
        <div className={`border-b p-4 md:border-b-0 md:border-r lg:p-6 ${divider}`}>
          <p className={`text-xs ${muted}`}>注册用户总数</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{data.users.length}</p>
        </div>
        <div className={`border-b p-4 md:border-b-0 md:border-r lg:p-6 ${divider}`}>
          <p className={`text-xs ${muted}`}>全站已用空间</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{formatBytes(data.total_used_bytes)}</p>
        </div>
        <div className="grid gap-2 p-4 lg:p-6">
          <p className={`text-xs ${muted}`}>新用户默认配额</p>
          <p className="text-2xl font-semibold tabular-nums">{formatBytes(data.default_quota_bytes)}</p>
          <QuotaForm label="新用户默认配额（GB）" presets={[1, 2, 5, 10]} saving disabled={saving}
            submit={bytes => void update(() => updateAdminSettings(bytes))} />
        </div>
      </div>
      <div className="p-4 lg:p-6">
        <div className="overflow-x-auto rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)]">
          <table className="w-full min-w-[760px] text-left text-xs tabular-nums">
            <thead className={`bg-[var(--ui-surface-2)] ${muted}`}>
              <tr>{['用户', '角色', '项目', '空间占用可视化', '调整上限', '权限'].map(label =>
                <th key={label} scope="col" className="whitespace-nowrap px-3 py-2.5 font-medium">{label}</th>)}</tr>
            </thead>
            <tbody>
              {data.users.map(user => <tr key={user.id} className={`border-t ${divider}`}>
                <th scope="row" className="px-3 py-3 font-medium">@{user.username}</th>
                <td className="whitespace-nowrap px-3 py-3">{user.role === 'admin' ? '管理员' : '普通用户'}</td>
                <td className="px-3 py-3">{user.project_count + user.shared_count}</td>
                <td className="min-w-40 px-3 py-3">
                  <p className="mb-1.5">{formatBytes(user.used_bytes)} / {formatBytes(user.storage_quota_bytes)}</p>
                  <StorageBar storage={{ ...user, quota_bytes: user.storage_quota_bytes }} />
                </td>
                <td className="px-3 py-3"><QuotaForm label={`${user.username} 的配额（GB）`}
                  presets={[1, 2, 5, 10, 20]} saving={false} disabled={saving}
                  submit={bytes => void update(() => updateUserQuota(user.id, bytes))} /></td>
                <td className="px-3 py-3"><button className={button} disabled={saving}
                  onClick={() => void update(() => updateUserRole(user.id, user.role === 'admin' ? 'user' : 'admin'))}>
                  {user.role === 'admin' ? '降为普通用户' : '设为管理员'}
                </button></td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>
    </>}
  </>;
}

export default function Dashboard({
  library, online, busy, error, onClearError, onRefresh, onOpenProject, onCreateBlank, onCreateSample, onLogout,
  onOpenFootprints,
}: DashboardProps) {
  const [theme, , toggleTheme] = useUiTheme();
  const [view, setView] = useState<View>('owned');
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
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
  const navigation: { id: View; title: string; icon: typeof MapIcon; count?: number }[] = [
    { id: 'owned', title: '我的项目', icon: MapIcon, count: ownedTree.roots.length },
    { id: 'shared', title: '与我共享', icon: Share2, count: sharedTree.roots.length },
    { id: 'legacy', title: '共享路段', icon: Link2, count: legacyTree.roots.length },
    { id: 'friends', title: '好友列表', icon: Users, count: friends.incoming.length || friends.friends.length },
  ];
  if (isAdmin) navigation.push({ id: 'admin', title: '管理员控制台', icon: Shield });
  const activeView = navigation.find(item => item.id === view) ?? navigation[0];
  const projectView = activeView.id === 'owned' || activeView.id === 'shared' || activeView.id === 'legacy';
  const selected = activeView.id === 'owned' ? owned
    : activeView.id === 'shared' ? sharedWithMe
      : activeView.id === 'legacy' ? legacyShared : [];
  const tree = activeView.id === 'owned' ? ownedTree
    : activeView.id === 'shared' ? sharedTree : legacyTree;
  const searching = query.trim().length > 0;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const projects = searching
    ? [...selected].filter(project => titleOf(project).toLocaleLowerCase().includes(normalizedQuery)).sort(compare)
    : tree.roots;
  const disabled = busy || saving;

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
  const themeButton = <button type="button" className="studio-button studio-icon" aria-label={themeLabel}
    onClick={toggleTheme}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>;
  const brand = <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.14em]">
    <span className="h-2 w-2 shrink-0 bg-[var(--ui-text)]" />RouteMap Studio
  </span>;

  return <main className="relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-[var(--ui-bg)] font-ui text-[var(--ui-text)] md:flex-row">
    <header className={`flex h-12 shrink-0 items-center gap-3 border-b bg-[var(--ui-surface)] px-4 md:hidden ${divider}`}>
      <button type="button" className="studio-button studio-icon" aria-label="工作台导航" aria-expanded={drawer}
        aria-controls="dashboard-sidebar" onClick={() => setDrawer(!drawer)}>{drawer ? <X size={18} /> : <Menu size={18} />}</button>
      <div className="flex-1">{brand}</div>{themeButton}
    </header>
    {drawer && <button type="button" onClick={() => setDrawer(false)} aria-label="关闭导航"
      className="absolute inset-x-0 bottom-0 top-12 z-20 bg-[var(--ui-bg)] opacity-70 md:hidden" />}
    <aside id="dashboard-sidebar" className={`${drawer ? 'flex' : 'hidden'} absolute bottom-0 left-0 top-12 z-30 w-[244px] shrink-0 flex-col overflow-y-auto border-r bg-[var(--ui-surface)] md:static md:flex ${divider}`}
      onKeyDown={event => { if (event.key === 'Escape') setDrawer(false); }}>
      <div className={`hidden h-14 shrink-0 items-center justify-between gap-2 border-b px-4 md:flex ${divider}`}>{brand}{themeButton}</div>
      <div className={`flex min-w-0 items-center gap-2.5 border-b px-4 py-4 ${divider}`}>
        <Avatar username={library.username} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{library.username || '加载中…'}</span>
        <span role="status" aria-label={online ? '同步在线' : '同步重连中'} title={online ? '同步在线' : '同步重连中'}
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${online ? 'bg-[var(--ui-success)]' : 'bg-[var(--ui-text-subtle)]'}`} />
        {isAdmin && <span className={`rounded-md bg-[var(--ui-surface-3)] px-1.5 py-0.5 text-[9px] font-semibold tracking-wide ${muted}`}>ADMIN</span>}
      </div>
      <nav aria-label="个人工作台" className="grid gap-1 p-3">
        {navigation.map(item => <button key={item.id} type="button" aria-current={activeView.id === item.id ? 'page' : undefined}
          className={`flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-left text-sm hover:bg-[var(--ui-surface-2)] ${activeView.id === item.id ? 'bg-[var(--ui-accent-soft)] font-semibold' : muted}`}
          onClick={() => { setView(item.id); setDrawer(false); }}>
          <item.icon size={16} /><span className="flex-1">{item.title}</span>
          {item.count !== undefined && <span className={`rounded-md px-1.5 py-0.5 text-xs tabular-nums ${item.id === 'friends' && friends.incoming.length ? 'bg-[var(--ui-primary)] text-[var(--ui-primary-fg)]' : muted}`}>
            {item.count}
          </span>}
        </button>)}
        <button type="button"
          className={`flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-left text-sm hover:bg-[var(--ui-surface-2)] ${muted}`}
          onClick={() => { setDrawer(false); onOpenFootprints(); }}>
          <Footprints size={16} /><span className="flex-1">全球足迹</span>
        </button>
      </nav>
      <section aria-label="个人存储空间" className={`mt-auto border-t p-4 text-xs tabular-nums ${divider}`}>
        <h2 className="flex items-center gap-2 font-semibold"><HardDrive size={15} />个人存储空间
          <span className={`ml-auto ${muted}`}>{(usage * 100).toFixed(1)}%</span>
        </h2>
        <p className="mb-2 mt-2">已用 {formatBytes(storage.used_bytes)} / {formatBytes(storage.quota_bytes)}</p>
        <StorageBar storage={storage} />
        <div className={`mt-2 grid gap-1 text-[11px] ${muted}`}>
          <p>底图缓存 · {formatBytes(storage.tile_bytes)}</p>
          <p>行程数据 · {formatBytes(storage.project_bytes)}</p>
        </div>
        <button type="button" className={`${button} mt-3`} onClick={() => { setShowStorage(true); setDrawer(false); }}>查看空间明细</button>
        <div className={`mt-4 border-t pt-2 ${divider}`}>
          <button type="button" className="studio-button" disabled={disabled} onClick={() => void onLogout()}><LogOut size={14} />退出登录</button>
        </div>
      </section>
    </aside>

    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className={`flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-[var(--ui-surface)] px-4 py-2 lg:px-6 ${divider}`}>
        <h1 className="flex items-center gap-2 text-sm font-semibold">{activeView.title}
          {projectView && <span className={`text-xs font-normal tabular-nums ${muted}`}>
            {searching ? projects.length : tree.roots.length}
          </span>}
        </h1>
        {projectView && <div className="flex flex-wrap items-center gap-2">
          <label className={`flex items-center gap-1.5 focus-within:border-[var(--ui-primary)] focus-within:ring-1 focus-within:ring-[var(--ui-primary)] ${input}`}>
            <Search size={14} className={muted} />
            <input type="search" aria-label="搜索行程标题" placeholder="搜索行程标题…" value={query}
              onChange={event => setQuery(event.target.value)} className="w-[min(8rem,34vw)] min-w-0 bg-transparent text-xs outline-none" />
          </label>
          <select aria-label="排序方式" value={sort} onChange={event => setSort(event.target.value as Sort)}
            className={`${input} text-xs`}>
            <option value="recent">最近更新</option><option value="size">空间占用</option><option value="name">名称</option>
          </select>
          <button className={button} disabled={disabled} onClick={() => void onCreateSample()}>香港示例</button>
          <button className={primary} disabled={disabled} onClick={() => void onCreateBlank()}><Plus size={15} />新建行程</button>
        </div>}
        {activeView.id === 'friends' && <form className="flex flex-wrap gap-2" onSubmit={event => {
          event.preventDefault();
          if (!account.trim()) return;
          void changeFriend(async () => {
            const result = await requestFriend(account.trim());
            setAccount('');
            return result.status === 'accepted' ? '已成为好友' : '已发送好友请求';
          });
        }}>
          <input className={`${input} w-44`} aria-label="对方用户名" placeholder="输入对方用户名" required maxLength={32}
            value={account} onChange={event => setAccount(event.target.value)} />
          <button className={primary} disabled={disabled || !account.trim()}>添加好友</button>
        </form>}
      </header>
      {error && <div role="alert" className={`flex shrink-0 items-center justify-between gap-2 border-b bg-[var(--ui-danger-soft)] px-4 py-2 text-sm lg:px-6 ${divider} ${danger}`}>
        {error}<button className="studio-button studio-icon" aria-label="关闭错误提示" onClick={onClearError}><X size={16} /></button>
      </div>}
      {projectView && usage >= .9 && <div role="status" className={`flex shrink-0 flex-wrap items-center gap-x-3 border-b bg-[var(--ui-surface)] px-4 py-2 text-sm lg:px-6 ${divider}`}>
        <span className="tabular-nums">个人存储空间已用 {(usage * 100).toFixed(1)}%</span>
        <button className={button} onClick={() => setShowStorage(true)}>查看空间明细</button>
      </div>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {projectView && (projects.length ? <div className="grid grid-cols-1 items-start gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3 lg:p-6 xl:grid-cols-4">
          {projects.map(project => <ProjectCard key={project.id} project={project} disabled={disabled}
            openProject={id => void onOpenProject(id)} edit={edit} childrenMap={tree.children}
            path={searching && project.parentId && tree.byId.has(project.parentId)
              ? ancestorPath(project, tree.byId) || undefined : undefined} />)}
        </div> : <p className={`p-6 text-sm ${muted}`}>{query.trim() ? '没有匹配的行程。' : !library.username
          ? '正在加载行程…' : activeView.id === 'owned' ? '创建行程或打开香港示例，开始绘制路线。'
            : activeView.id === 'shared' ? '暂无他人共享的项目。'
              : '暂无共享路段。'}</p>)}
        {activeView.id === 'friends' && <div className="mx-auto grid max-w-5xl gap-6 p-4 lg:p-6">
          {friendNotice && <p role={friendNotice.error ? 'alert' : 'status'}
            className={`rounded-md px-3 py-2 text-sm ${friendNotice.error ? 'bg-[var(--ui-danger-soft)] ' + danger : 'bg-[var(--ui-accent-soft)]'}`}>
            {friendNotice.text}
          </p>}
          {friendsError && <p role="alert" className={`flex items-center gap-2 text-sm ${danger}`}>
            {friendsError}<button type="button" className={button} onClick={() => setFriendsRevision(value => value + 1)}>重试</button>
          </p>}
          {friends.incoming.length > 0 && <section>
            <h2 className={`border-b pb-2 text-sm font-semibold ${divider}`}>待处理的好友请求</h2>
            {friends.incoming.map(friend => <div key={friend.id} className={`flex flex-wrap items-center gap-2 border-b py-2.5 text-sm ${divider}`}>
              <Avatar username={friend.username} /><span className="min-w-0 flex-1 break-all">@{friend.username}</span>
              <button className={primary} disabled={disabled} onClick={() => void changeFriend(async () => {
                await respondFriend(friend.username, 'accept'); return '已成为好友';
              })}>同意</button>
              <button className={button} disabled={disabled} onClick={() => void changeFriend(async () => {
                await respondFriend(friend.username, 'reject'); return '已拒绝好友请求';
              })}>拒绝</button>
            </div>)}
          </section>}
          <section>
            <h2 className={`border-b pb-2 text-sm font-semibold ${divider}`}>我的好友</h2>
            {friends.friends.length === 0 && <p className={`py-3 text-sm ${muted}`}>{loadingFriends ? '正在加载好友…' : '暂无好友。'}</p>}
            {friends.friends.map(friend => <div key={friend.id} className={`flex flex-wrap items-center gap-2.5 border-b py-2.5 text-sm ${divider}`}>
              <Avatar username={friend.username} />
              <div className="min-w-0 flex-1">
                <p className="break-all font-medium">@{friend.username}</p>
                <p className={`mt-1 text-xs tabular-nums ${muted}`}>共同协作 {friend.shared_count} 个项目 · 成为好友于 {date(friend.since)}</p>
              </div>
              {removeAccount === friend.username ? <>
                <button className={`${button} ${danger}`} disabled={disabled} onClick={() => void changeFriend(async () => {
                  await removeFriend(friend.username); setRemoveAccount(undefined); return '已移除好友';
                })}>确认移除</button>
                <button className={button} disabled={disabled} onClick={() => setRemoveAccount(undefined)}>取消</button>
              </> : <button className={button} disabled={disabled} onClick={() => setRemoveAccount(friend.username)}>移除</button>}
            </div>)}
          </section>
          {friends.outgoing.length > 0 && <section>
            <h2 className={`border-b pb-2 text-sm font-semibold ${divider}`}>已发出的请求</h2>
            {friends.outgoing.map(friend => <div key={friend.id} className={`flex flex-wrap items-center gap-2.5 border-b py-2.5 text-sm ${divider}`}>
              <Avatar username={friend.username} />
              <div className="min-w-0 flex-1"><p className="break-all">@{friend.username}</p><p className={`text-xs ${muted}`}>等待对方确认</p></div>
              <button className={button} disabled={disabled} onClick={() => void changeFriend(async () => {
                await removeFriend(friend.username); return '已撤回请求';
              })}>撤回</button>
            </div>)}
          </section>}
        </div>}
        {activeView.id === 'admin' && isAdmin && <Admin onRefresh={onRefresh} />}
      </div>
    </div>
    {projectAction ? <Dialog key="project" title={projectAction.kind === 'rename' ? '重命名行程' : '删除行程'}
      onClose={() => setProjectAction(undefined)} busy={saving}>
      <form onSubmit={saveProject} className="grid gap-3 text-sm">
        {projectAction.kind === 'rename' ? <label className="grid gap-1.5">行程名称
          <input autoFocus className={input} value={newTitle} onChange={event => setNewTitle(event.target.value)} maxLength={120} required />
        </label> : <p className="tabular-nums">
          删除「{titleOf(projectAction.project)}」？此行程占用 {formatBytes(projectAction.project.total_bytes ?? 0)}。
          删除后会释放行程数据和仅由此行程引用的底图缓存。
        </p>}
        {actionError && <p role="alert">{actionError}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={() => setProjectAction(undefined)}>取消</button>
          <button className={projectAction.kind === 'rename' ? 'studio-button-primary' : 'font-semibold text-[var(--ui-danger)]'}
            disabled={disabled || (projectAction.kind === 'rename' && !newTitle.trim())}>
            {projectAction.kind === 'rename' ? '保存名称' : '确认删除'}
          </button>
        </div>
      </form>
    </Dialog> : showStorage && <Dialog key="storage" wide title="个人存储空间明细" onClose={() => setShowStorage(false)} busy={false}>
      <p className="mb-3 text-sm tabular-nums">已用 {formatBytes(storage.used_bytes)} / {formatBytes(storage.quota_bytes)}</p>
      {ranking.length ? <ol className="grid max-h-[58vh] overflow-y-auto text-sm tabular-nums">
        {ranking.map(project => <li key={project.id} className={`flex items-center gap-2.5 border-t py-2.5 ${divider}`}>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium" title={titleOf(project)}>{titleOf(project)}</div>
            <p className="mt-0.5 text-xs">底图 {formatBytes(project.tile_bytes ?? 0)} · 数据 {formatBytes(project.data_bytes ?? 0)}</p>
          </div>
          <span className="shrink-0 font-medium">{formatBytes(project.total_bytes ?? 0)}</span>
          <button type="button" className={danger} disabled={disabled} aria-label={`删除 ${titleOf(project)}`}
            onClick={() => edit('delete', project)}>删除</button>
        </li>)}
      </ol> : <p className="text-sm">暂无占用个人空间的行程。</p>}
    </Dialog>}
  </main>;
}
