import { useState } from 'react';
import { ArrowLeft, Link2, Users } from 'lucide-react';
import { api, type Role } from './cloud';
import { DAY_OPTIONS } from './presets/mapStyle';
import type { WorkspaceProps } from './Workspace';

const labels = { owner: '所有者', editor: '可编辑', viewer: '只读' };
function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试';
}

export function CloudBar({ workspace, selected }: { workspace: WorkspaceProps; selected: string | null }) {
  const { session, library, online, open } = workspace;
  const { doc } = session;
  const [panel, setPanel] = useState<'share' | 'links' | 'members'>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
  return <div className="cloud">
    <nav>
      <button onClick={() => open()}><ArrowLeft size={15}/>我的行程</button>
      <span>{doc.shared ? '共享路线 · ' + labels[doc.role] : '私人行程'}</span>
      <span className="save-state" role="status">{online ? session.status : '同步重连中 · ' + session.status}</span>
      {session.message && <span role="alert">{session.message}</span>}
      {conflict && <button onClick={() => session.refresh(true)}>丢弃本地修改并加载最新版本</button>}
      {doc.role !== 'viewer' && !conflict && <button onClick={() => session.flush()}>立即保存</button>}
      <span className="account">{library.username}</span>
      {!doc.shared && <>
        <button onClick={() => { setError(''); setLink(linked[0]?.id ?? ''); setPanel('links'); }}>
          <Link2 size={14}/>引用路线 ({doc.links.length})</button>
        <button className="primary" onClick={() => {
          setError('');
          setChosen(selected && graph.routes.some(r => r.id === selected) ? [selected] : []);
          setPanel('share');
        }}><Users size={14}/>共享路段</button>
      </>}
      {doc.shared && doc.role === 'owner' && <button className="primary"
        onClick={() => { setError(''); setPanel('members'); }}><Users size={14}/>管理成员</button>}
    </nav>
    {panel && <dialog open className="cloud-dialog" aria-label="路线协作" onKeyDown={e => {
      if (e.key === 'Escape') setPanel(undefined);
      e.stopPropagation();
    }}>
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
          <button className="primary" disabled={busy || !chosen.length || !name.trim()}
            onClick={() => submit('/share', { name, ids: chosen })}>创建并打开 · {chosen.length} 段</button>
        </>}
        {panel === 'members' && <>
          <h2>管理成员</h2>
          <p>按用户名添加旅伴。对方登录后可在「共享路线」中打开。</p>
          <div className="row">
            <input placeholder="已注册的用户名" value={account} onChange={e => setAccount(e.target.value)}/>
            <select value={role} onChange={e => setRole(e.target.value as Role)}>
              <option value="editor">可编辑</option><option value="viewer">只读</option>
            </select>
            <button className="primary" disabled={busy || !account.trim()}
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
            <button className="primary" disabled={busy || !link} onClick={() => submit('/links', {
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
  </div>;
}
