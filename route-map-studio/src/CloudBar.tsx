import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Database, Link2, Loader2, Users } from 'lucide-react';
import { api, cacheTiles, fetchFriends, tileStatus, type FriendItem, type Role, type TileCacheStatus } from './cloud';
import { DAY_OPTIONS } from './presets/mapStyle';
import type { LngLat } from './types';
import type { WorkspaceProps } from './Workspace';

const labels = { owner: '所有者', editor: '可编辑', viewer: '只读' };
function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试';
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CloudBar({
  workspace,
  selected,
  viewport,
  hasContent,
  children,
}: {
  workspace: WorkspaceProps;
  selected: string | null;
  viewport: { center: LngLat; zoom: number };
  hasContent: boolean;
  children: (status: ReactNode, actions: ReactNode) => ReactNode;
}) {
  const { session, library, online, open } = workspace;
  const { doc } = session;
  const [panel, setPanel] = useState<'share' | 'links' | 'members'>();
  const [friends, setFriends] = useState<FriendItem[]>([]);
  useEffect(() => {
    if (panel !== 'members') return;
    let current = true;
    void fetchFriends().then(result => { if (current) setFriends(result.friends); })
      .catch(() => { if (current) setFriends([]); });
    return () => { current = false; };
  }, [panel, library, online]);
  // The document detail omits the creator. The library summary includes it.
  const creator = library.projects.find(project => project.id === doc.id)?.creator;
  const availableFriends = friends.filter(friend => friend.username !== creator
    && friend.username !== library.username && !doc.members.some(member => member.username === friend.username));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
  const graph = session.draft;
  const names = new Map(graph.nodes.map(n => [n.id, n.name]));
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [account, setAccount] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const [link, setLink] = useState('');
  const [day, setDay] = useState('');
  const conflict = session.status === '版本冲突';
  const linked = library.projects.filter(p => p.shared);
  async function submit(path: string, body: object) {
    setBusy(true);
    setError('');
    try {
      if (!(await session.flush())) { setError(session.message || '请先保存行程'); return; }
      const result = await api<{ id?: string }>(session.path + path, { ...body, base: session.doc.revision });
      if (result.id) {
        await session.refresh();
        await open(result.id);
      }
      else {
        setAccount('');
        await session.refresh();
      }
    } catch (err) { setError(problem(err)); }
    finally { setBusy(false); }
  }
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (panel) dialogRef.current?.showModal();
  }, [panel]);

  const saveFailed = session.status === '保存失败';
  const status = (
    <div className="flex shrink-0 items-center gap-1 text-xs text-[var(--ui-text-muted)]">
      {(doc.shared || doc.role === 'viewer') && (
        <span className="sr-only rounded-md bg-[var(--ui-surface-2)] px-1.5 py-0.5 sm:not-sr-only">
          {doc.role === 'viewer' ? '只读' : '共享'}
        </span>
      )}
      <span className="flex items-center gap-1 whitespace-nowrap" role="status"
        title={[online ? '' : '同步重连中', session.status, session.message].filter(Boolean).join(' · ')}>
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: conflict || saveFailed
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
  );

  const syncing = cachingTiles || Boolean(tiles?.syncing);
  const tileLabel = syncing
    ? '同步底图' + (tiles?.syncing ? ` ${tiles.done ?? tiles.cached}/${tiles.total}` : '')
    : `底图 ${tiles?.cached ?? 0} 块 · ${formatBytes(tiles?.bytes ?? 0)}`;
  const actions = <>
    <button type="button" className="studio-button tabular-nums" disabled={syncing || doc.role === 'viewer'}
      title={doc.role === 'viewer' ? tileLabel : `${tileLabel} · 缓存当前视野`}
      aria-label={tileLabel} onClick={handleCacheTiles}>
      {syncing ? <Loader2 size={13} className="animate-spin" /> : <Database size={13} />}
      <span className="hidden lg:inline">{tileLabel}</span>
    </button>
    {!doc.shared && doc.role !== 'viewer' && <>
      <button className="studio-button" title={`引用路线 (${doc.links.length})`} aria-label="引用路线"
        onClick={() => { setError(''); setLink(linked[0]?.id ?? ''); setPanel('links'); }}>
        <Link2 size={14} className="sm:hidden" /><span className="hidden sm:inline">引用</span>
      </button>
      <button className="studio-button" title="共享路段" aria-label="共享路段" onClick={() => {
        setError('');
        setChosen(selected && graph.routes.some(r => r.id === selected) ? [selected] : []);
        setPanel('share');
      }}><Users size={14} className="sm:hidden" /><span className="hidden sm:inline">共享</span></button>
    </>}
    {doc.shared && doc.role === 'owner' && (
      <button className="studio-button" title="管理成员" aria-label="管理成员"
        onClick={() => { setError(''); setPanel('members'); }}>
        <Users size={14} className="sm:hidden" /><span className="hidden sm:inline">成员</span>
      </button>
    )}
  </>;

  return <>
    {children(status, actions)}
    {panel && <dialog ref={dialogRef} className="cloud-dialog studio-dialog" aria-label="路线协作"
      onCancel={() => setPanel(undefined)}>
      <div className="panel">
        <button aria-label="关闭" className="close" onClick={() => setPanel(undefined)}>×</button>
        {panel === 'share' && <>
          <h2>创建共享路线</h2>
          <p>选中的路段将转成共享引用。旅伴可查看所选站点和轨迹，其他路段仅自己可见。</p>
          <input placeholder="共享路线名称" maxLength={120} value={name} onChange={e => setName(e.target.value)}/>
          {!graph.routes.length && <p>请先在行程中连接两个站点。</p>}
          {graph.routes.map(r => <label key={r.id} className="check">
            <input type="checkbox" checked={chosen.includes(r.id)} onChange={e => setChosen(e.target.checked
              ? [...chosen, r.id] : chosen.filter(id => id !== r.id))}/>
            {names.get(r.fromId)} → {names.get(r.toId)}
          </label>)}
          <button className="studio-button-primary" disabled={busy || !chosen.length || !name.trim()}
            onClick={() => submit('/share', { name, ids: chosen })}>创建并打开 · {chosen.length} 段</button>
        </>}
        {panel === 'members' && <>
          <h2>管理成员</h2>
          <p>按用户名添加旅伴。对方登录后可在「共享路线」中打开。</p>
          {availableFriends.length > 0 && <div className="grid gap-1.5">
            <p>从好友中选择</p>
            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto" role="group" aria-label="从好友中选择">
              {availableFriends.map(friend => <button key={friend.id} type="button" disabled={busy}
                aria-pressed={account === friend.username}
                className="bg-[var(--ui-surface-2)] aria-pressed:bg-[var(--ui-accent-soft)]"
                onClick={() => setAccount(friend.username)}>+ {friend.username}</button>)}
            </div>
          </div>}
          <div className="row">
            <input placeholder="已注册的用户名" value={account} onChange={e => setAccount(e.target.value)}/>
            <select value={role} onChange={e => setRole(e.target.value as Role)}>
              <option value="editor">可编辑</option><option value="viewer">只读</option>
            </select>
            <button className="studio-button-primary" disabled={busy || !account.trim()}
              onClick={() => submit('/members', { username: account, role })}>添加</button>
          </div>
          {doc.members.map(m => <div key={m.username} className="row">
            <span>{m.username}</span>
            <select value={m.role} disabled={busy} onChange={e => submit('/members', { username: m.username, role: e.target.value })}>
              <option value="editor">可编辑</option><option value="viewer">只读</option>
            </select>
            <button disabled={busy} onClick={() => submit('/members', { username: m.username, role: null })}>移除</button>
          </div>)}
        </>}
        {panel === 'links' && <>
          <h2>引用共享路线</h2>
          <p>行程将同步显示共享路线。可为这段路线单独指定在你行程里的天数。</p>
          {linked.length > 0 ? <div className="row">
            <select aria-label="共享路线" value={link} onChange={e => setLink(e.target.value)}>
              {linked.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <select aria-label="天数" value={day} onChange={e => setDay(e.target.value)}>
              <option value="">原天数</option>
              {DAY_OPTIONS.map((d) => <option key={d} value={d}>Day {d}</option>)}
            </select>
            <button className="studio-button-primary" disabled={busy || !link} onClick={() => submit('/links', {
              id: link, day: day ? Number(day) : null,
            })}>应用</button>
          </div> : <p>还没有可引用的共享路线。</p>}
          {doc.links.map(l => <div key={l.id} className="row">
            <span>{l.data.title} {l.day && ' · Day ' + l.day}</span>
            <button onClick={() => open(l.id)}>打开</button>
            <button disabled={busy} onClick={() => submit('/links', { id: l.id, day: null, remove: true })}>取消引用</button>
          </div>)}
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </dialog>}
  </>;
}
