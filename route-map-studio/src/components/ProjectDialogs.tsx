import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import {
  fetchFriends, type CloudDoc, type FriendItem, type Graph, type Library, type Role, type Summary,
} from '../cloud';
import { DAY_OPTIONS } from '../presets/mapStyle';
import { byRecent, projectTreeIds, titleOf } from './projectTree';
import './project-ui.css';
import './place-flow.css';

const labels: Record<Role, string> = { owner: '所有者', editor: '可编辑', viewer: '只读' };

function CloudDialog({ title, children, onClose, busy, wide }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy: boolean;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const label = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} aria-labelledby={label}
    className={`studio-dialog cloud-dialog place-flow-dialog${wide ? ' is-wide' : ''}`}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="panel">
      <button type="button" disabled={busy} aria-label="关闭" className="close" onClick={onClose}>×</button>
      <h2 id={label}>{title}</h2>
      {children}
    </div>
  </dialog>;
}

export function NewChildDialog({
  parentTitle, collaborative, busy, error, initialName, anchorTitle, anchorMissing, onClose, onCreate,
}: {
  parentTitle: string;
  collaborative: boolean;
  busy: boolean;
  error: string;
  initialName?: string;
  anchorTitle?: string;
  anchorMissing?: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<boolean>;
}) {
  const prefill = initialName?.trim();
  const [name, setName] = useState(() => prefill || '未命名子项目');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);
  useEffect(() => {
    if (prefill) setName(prefill);
  }, [prefill]);
  const association = anchorTitle || (anchorMissing ? '关联地点已不存在' : '不关联地点');
  const scope = collaborative ? '与上级项目相同' : '目前仅自己可见';
  const hint = anchorTitle
    ? `沿用当前样式，在新项目中聚焦「${anchorTitle}」。`
    : '沿用当前地图范围和样式。';
  return <CloudDialog title="新建子项目" onClose={onClose} busy={busy}>
    <form className="place-child-form" onSubmit={event => {
      event.preventDefault();
      const title = name.trim();
      if (title && !busy && !anchorMissing) void onCreate(title);
    }}>
      <label className="place-child-field">子项目名称
        <input ref={inputRef} autoFocus className="place-child-input" aria-label="子项目名称" value={name}
          maxLength={120} required disabled={busy} onFocus={event => event.currentTarget.select()}
          onChange={event => setName(event.target.value)} />
      </label>
      <div className="cloud-dialog-facts place-child-facts">
        <p><span>所属上级</span><strong title={parentTitle}>{parentTitle}</strong></p>
        <p><span>关联地点</span><strong title={association}>{association}</strong></p>
        <p><span>共享范围</span><strong title={scope}>{scope}</strong></p>
      </div>
      {anchorMissing && <p role="alert" className="place-child-warning">
        关联地点已不存在，无法创建关联子项目；请关闭后重新选择地点。
      </p>}
      <p className="cloud-dialog-hint">{hint}</p>
      <div className="place-child-actions">
        <button type="button" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="studio-button-primary"
          disabled={busy || !name.trim() || Boolean(anchorMissing)}>创建并打开</button>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
  </CloudDialog>;
}

export function MembersDialog({
  doc, library, online, busy, error, onClose, onSetMember, onOpenLegacyShare, onOpenLegacyLinks,
}: {
  doc: CloudDoc;
  library: Library;
  online: boolean;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSetMember: (username: string, role: Role | null) => Promise<boolean>;
  onOpenLegacyShare?: () => void;
  onOpenLegacyLinks?: () => void;
}) {
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [account, setAccount] = useState('');
  const [role, setRole] = useState<Role>('editor');
  useEffect(() => {
    let current = true;
    void fetchFriends().then(result => { if (current) setFriends(result.friends); })
      .catch(() => { if (current) setFriends([]); });
    return () => { current = false; };
  }, [library, online]);

  const projectTitle = doc.data.title || '未命名行程';
  const creator = library.projects.find(project => project.id === doc.id)?.creator;
  const availableFriends = friends.filter(friend => friend.username !== creator
    && friend.username !== library.username
    && !doc.members.some(member => member.username === friend.username));

  async function addMember() {
    const username = account.trim();
    if (!username || busy) return;
    if (await onSetMember(username, role)) setAccount('');
  }

  const memberRow = (member: { username: string; role: Role }) => <div key={member.username}
    className="row cloud-dialog-person">
    <span className="truncate" title={member.username}>{member.username}</span>
    <select aria-label={`${member.username} 的权限`} value={member.role} disabled={busy}
      onChange={event => void onSetMember(member.username, event.target.value as Role)}>
      <option value="editor">可编辑</option>
      <option value="viewer">只读</option>
    </select>
    <button type="button" disabled={busy}
      onClick={() => void onSetMember(member.username, null)}>移除</button>
  </div>;

  const inherited = doc.inheritedMembers ?? [];
  const hasParent = Boolean(doc.parentId);

  return <CloudDialog title={doc.shared ? `成员 · ${projectTitle}` : `共享 · ${projectTitle}`}
    onClose={onClose} busy={busy}>
    <p>{doc.shared
      ? '按用户名直接授权，立即生效。'
      : '成员也能访问所有子项目，包括以后新建的子项目。从其他行程添加的地图需单独授权。'}</p>
    {availableFriends.length > 0 && <div className="grid gap-1.5">
      <p>从好友中选择</p>
      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto" role="group" aria-label="从好友中选择">
        {availableFriends.map(friend => <button key={friend.id} type="button" disabled={busy}
          aria-pressed={account === friend.username}
          className="bg-[var(--ui-surface-2)] aria-pressed:bg-[var(--ui-accent-soft)]"
          onClick={() => setAccount(friend.username)}>+ {friend.username}</button>)}
      </div>
    </div>}
    <form className="row" onSubmit={event => { event.preventDefault(); void addMember(); }}>
      <input placeholder="已注册的用户名" aria-label="用户名" value={account} maxLength={32} disabled={busy}
        onChange={event => setAccount(event.target.value)} />
      <select aria-label="权限" value={role} disabled={busy}
        onChange={event => setRole(event.target.value as Role)}>
        <option value="editor">可编辑</option>
        <option value="viewer">只读</option>
      </select>
      <button type="submit" className="studio-button-primary" disabled={busy || !account.trim()}>添加</button>
    </form>

    {doc.shared ? (doc.members.length > 0
      ? <div className="cloud-dialog-list">{doc.members.map(memberRow)}</div>
      : <p className="cloud-dialog-empty">暂无成员。</p>)
      : <>
        <section className="cloud-dialog-section">
          <h3>直接成员</h3>
          {doc.members.length > 0
            ? <div className="cloud-dialog-list">{doc.members.map(memberRow)}</div>
            : <p className="cloud-dialog-empty">暂无直接成员。</p>}
        </section>
        {hasParent && <section className="cloud-dialog-section">
          <h3>继承成员 <span className="cloud-dialog-hint">来自上级</span></h3>
          {inherited.length > 0
            ? <>
              <div className="cloud-dialog-list">
                {inherited.map(member => <div key={member.username} className="row cloud-dialog-person">
                  <span className="truncate" title={member.username}>{member.username}</span>
                  <span className="cloud-dialog-role">{labels[member.role]}</span>
                </div>)}
              </div>
              <p className="cloud-dialog-hint">在上级项目中调整。</p>
            </>
            : <p className="cloud-dialog-empty">上级暂无成员。</p>}
        </section>}
      </>}

    {!doc.shared && (onOpenLegacyShare || onOpenLegacyLinks) && <div className="cloud-dialog-secondary">
      <p className="cloud-dialog-hint">单独共享路段</p>
      <div className="row">
        {onOpenLegacyShare && <button type="button" disabled={busy} title="创建单独共享路段" onClick={onOpenLegacyShare}>共享路段</button>}
        {onOpenLegacyLinks && <button type="button" disabled={busy} title="叠加单独共享路段" onClick={onOpenLegacyLinks}>叠加路线</button>}
      </div>
    </div>}
    {error && <p role="alert">{error}</p>}
  </CloudDialog>;
}

export function LegacyShareDialog({
  graph, selectedRouteId, busy, error, onClose, onCreate,
}: {
  graph: Graph;
  selectedRouteId: string | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onCreate: (name: string, ids: string[]) => Promise<void>;
}) {
  const [chosen, setChosen] = useState<string[]>(() =>
    selectedRouteId && graph.routes.some(route => route.id === selectedRouteId) ? [selectedRouteId] : []);
  const [name, setName] = useState('');
  const names = new Map(graph.nodes.map(node => [node.id, node.name]));
  return <CloudDialog title="共享路段" onClose={onClose} busy={busy}>
    <p>所选路段会移入独立的共享路线。原项目成员需要单独授权才能看到这些路段。</p>
    <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void onCreate(name.trim(), chosen); }}>
      <input placeholder="共享路段名称" aria-label="共享路段名称" maxLength={120} value={name} disabled={busy}
        onChange={event => setName(event.target.value)} />
      {!graph.routes.length && <p>请先在行程中连接两个站点。</p>}
      {graph.routes.map(route => <label key={route.id} className="check">
        <input type="checkbox" checked={chosen.includes(route.id)} disabled={busy}
          onChange={event => setChosen(event.target.checked
            ? [...chosen, route.id] : chosen.filter(id => id !== route.id))} />
        <span className="min-w-0 truncate">{names.get(route.fromId)} → {names.get(route.toId)}</span>
      </label>)}
      <button type="submit" className="studio-button-primary" disabled={busy || !chosen.length || !name.trim()}>
        创建并打开 · {chosen.length} 段
      </button>
    </form>
    {error && <p role="alert">{error}</p>}
  </CloudDialog>;
}

export function LegacyLinksDialog({
  doc, library, busy, error, onClose, onApply, onOpenSource,
}: {
  doc: CloudDoc;
  library: Library;
  busy: boolean;
  error: string;
  onClose: () => void;
  onApply: (id: string, day: number | null, remove?: boolean) => Promise<boolean>;
  onOpenSource: (id: string) => void;
}) {
  const [link, setLink] = useState('');
  const [day, setDay] = useState('');
  const shared = library.projects.filter(project => project.shared);
  const selected = shared.some(project => project.id === link) ? link : shared[0]?.id ?? '';
  const segments = doc.links.filter(item => !item.kind || item.kind === 'segment');
  return <CloudDialog title="叠加共享路线" onClose={onClose} busy={busy}>
    <p>在总图中叠加显示单独共享路段，可为这段路线指定行程天数。</p>
    {shared.length > 0 ? <div className="row">
      <select aria-label="共享路段" value={selected} disabled={busy} onChange={event => setLink(event.target.value)}>
        {shared.map(project => <option key={project.id} value={project.id}>{titleOf(project)}</option>)}
      </select>
      <select aria-label="天数" value={day} disabled={busy} onChange={event => setDay(event.target.value)}>
        <option value="">原天数</option>
        {DAY_OPTIONS.map(value => <option key={value} value={value}>Day {value}</option>)}
      </select>
      <button type="button" className="studio-button-primary" disabled={busy || !selected}
        onClick={() => void onApply(selected, day ? Number(day) : null)}>应用</button>
    </div> : <p>还没有可叠加的共享路段。</p>}
    {segments.map(segment => <div key={segment.id} className="row">
      <span className="truncate" title={segment.data.title}>
        {segment.data.title}{segment.day ? ` · Day ${segment.day}` : ''}
      </span>
      <button type="button" disabled={busy} onClick={() => onOpenSource(segment.id)}>打开</button>
      <button type="button" disabled={busy} onClick={() => void onApply(segment.id, null, true)}>移除叠加</button>
    </div>)}
    {error && <p role="alert">{error}</p>}
  </CloudDialog>;
}

export function AddReferenceDialog({
  doc, library, busy, error, onClose, onAdd, onFitProject,
}: {
  doc: CloudDoc;
  library: Library;
  busy: boolean;
  error: string;
  onClose: () => void;
  onAdd: (sourceId: string) => Promise<boolean>;
  onFitProject?: () => void;
}) {
  const [added, setAdded] = useState('');
  const referenceIds = useMemo(() => new Set(
    doc.referenceIds ?? doc.links.filter(link => link.kind === 'reference').map(link => link.id),
  ), [doc.referenceIds, doc.links]);
  const sameTree = useMemo(() => {
    const complete = library.projects.filter(project => !project.shared);
    return projectTreeIds(doc.id, complete);
  }, [doc.id, library.projects]);
  const candidates = library.projects.filter(project =>
    !project.shared && project.id !== doc.id && !referenceIds.has(project.id) && !sameTree.has(project.id));

  async function add(project: Summary) {
    if (busy) return;
    if (await onAdd(project.id)) setAdded(titleOf(project));
  }

  return <CloudDialog title="添加已有项目" onClose={onClose} busy={busy} wide>
    <p>把已有项目叠加显示到当前项目。协作者需能单独查看来源项目，权限不随叠加传递。</p>
    {added && <div role="status" className="cloud-dialog-status">
      <span>已添加「{added}」。</span>
      {onFitProject && <button type="button" className="studio-button shrink-0" disabled={busy}
        onClick={() => { onClose(); onFitProject(); }}>查看全图</button>}
    </div>}
    {candidates.length > 0 ? <div className="cloud-pick-list">
      {candidates.map(project => {
        const meta = [project.role === 'owner' ? '我的项目' : '@' + project.creator,
          project.role !== 'owner' ? labels[project.role] : ''].filter(Boolean).join(' · ');
        return <button key={project.id} type="button" className="cloud-pick-row" disabled={busy}
          title={`添加 ${titleOf(project)}`} onClick={() => void add(project)}>
          <span className="cloud-pick-title">{titleOf(project)}</span>
          <span className="cloud-pick-meta">{meta}</span>
          {project.role === 'viewer' && <Lock size={16} className="project-tree-lock" aria-label="只读" />}
          <span className="cloud-pick-action">添加</span>
        </button>;
      })}
    </div> : <p className="cloud-dialog-empty">没有可添加的项目。</p>}
    {referenceIds.size > 0 && <p className="cloud-dialog-hint">
      已添加 {referenceIds.size} 个项目。可在项目导航中移除，原项目会保留。
    </p>}
    {error && <p role="alert">{error}</p>}
  </CloudDialog>;
}

export function AddToTripDialog({
  doc, library, busy, error, onClose, onAdd,
}: {
  doc: CloudDoc;
  library: Library;
  busy: boolean;
  error: string;
  onClose: () => void;
  onAdd: (targetId: string) => Promise<boolean>;
}) {
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState('');
  const targets = library.projects
    .filter(project => !project.shared && project.role === 'owner' && project.id !== doc.id)
    .sort(byRecent);

  async function add(project: Summary) {
    if (busy || addedIds.has(project.id) || project.referenceIds?.includes(doc.id)) return;
    if (await onAdd(project.id)) {
      setAddedIds(prev => new Set(prev).add(project.id));
      setNotice(`已添加到「${titleOf(project)}」。`);
    }
  }

  return <CloudDialog title="添加到我的旅行" onClose={onClose} busy={busy} wide>
    <p>选择一趟旅行，地图会同步显示「{doc.data.title || '当前项目'}」的路线。其他旅伴仍需原作者授权。</p>
    {notice && <p role="status" className="cloud-dialog-status">{notice}</p>}
    {targets.length > 0 ? <div className="cloud-pick-list">
      {targets.map(project => {
        const already = addedIds.has(project.id) || Boolean(project.referenceIds?.includes(doc.id));
        return <button key={project.id} type="button" className="cloud-pick-row"
          disabled={busy || already} title={already ? '已添加' : `添加到 ${titleOf(project)}`}
          onClick={() => void add(project)}>
          <span className="cloud-pick-title">{titleOf(project)}</span>
          <span className="cloud-pick-meta">{project.node_count ?? 0} 站 · {project.days ?? 0} 天</span>
          <span className="cloud-pick-action">{already ? '已添加' : '添加'}</span>
        </button>;
      })}
    </div> : <p className="cloud-dialog-empty">还没有自己的项目，请先新建行程。</p>}
    {error && <p role="alert">{error}</p>}
  </CloudDialog>;
}
