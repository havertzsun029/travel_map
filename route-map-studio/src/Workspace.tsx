import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Compass, LogOut, Plus, Users, Route } from 'lucide-react';
import App from './App';
import { api, EditorSession, setToken, token, type CloudDoc, type Library, type Role } from './cloud';
import { createBlankProject, createHongKongSample } from './presets/samples';
import './workspace.css';

const labels = { owner: '所有者', editor: '可编辑', viewer: '只读' };
function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试';
}

function Login({ enter }: { enter: () => void }) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <main className="workspace login">
    <form className="login-box" onSubmit={async event => {
      event.preventDefault();
      setError('');
      setBusy(true);
      try {
        const form = new FormData(event.currentTarget);
        const result = await api<{ token: string }>(signup ? '/register' : '/login', Object.fromEntries(form));
        setToken(result.token);
        enter();
      } catch (err) { setError(problem(err)); }
      finally { setBusy(false); }
    }}>
      <div className="wordmark"><Compass size={22}/> RouteMap Studio</div>
      <h1>{signup ? '创建账号' : '登录路线图工坊'}</h1>
      <label>用户名<input required name="username" autoComplete="username" minLength={2} maxLength={32}
        placeholder="2–32 个字，可含中文、数字、_ 或 -"/></label>
      <label>密码<input type="password" required name="password" minLength={8} maxLength={128}
        autoComplete={signup ? 'new-password' : 'current-password'} placeholder="至少 8 位"/></label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{signup ? '注册并进入' : '登录'}</button>
      <button type="button" className="quiet" onClick={() => { setSignup(!signup); setError(''); }}>
        {signup ? '已有账号，去登录' : '第一次使用？注册账号'}</button>
    </form>
  </main>;
}

export type WorkspaceProps = {
  session: EditorSession;
  library: Library;
  online: boolean;
  open: (id?: string) => Promise<void>;
};

export default function Workspace() {
  const [loggedIn, setLoggedIn] = useState(Boolean(token()));
  const [library, setLibrary] = useState<Library>({ username: '', projects: [] });
  const [session, setSession] = useState<EditorSession>();
  const active = useRef<EditorSession>();
  const navVersion = useRef(0);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [, redraw] = useState(0);
  const listVersion = useRef(0);

  const refreshList = useCallback(async () => {
    const version = ++listVersion.current;
    try {
      const result = await api<Library>('/projects');
      if (listVersion.current === version) setLibrary(result);
    } catch (err) { setError(problem(err)); }
  }, []);

  const closeEditor = useCallback(() => {
    active.current?.dispose();
    active.current = undefined;
    setSession(undefined);
  }, []);

  function signOut() {
    ++listVersion.current;
    ++navVersion.current;
    closeEditor();
    setToken();
    setLibrary({ username: '', projects: [] });
    setLoggedIn(false);
    setError('');
  }

  useEffect(() => {
    if (!loggedIn) return;
    let stopped = false;
    let retry: number;
    let socket: WebSocket;
    function connect() {
      const url = new URL('/live', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
      socket.onopen = () => socket.send(token() ?? '');
      socket.onmessage = () => {
        setOnline(true);
        void refreshList();
        void active.current?.refresh();
      };
      socket.onclose = event => {
        if (stopped) return;
        setOnline(false);
        if (event.code === 4001) signOut();
        else retry = window.setTimeout(connect, 1800);
      };
    }
    connect();
    void refreshList();
    window.addEventListener('signedOut', signOut);
    function warn(event: BeforeUnloadEvent) {
      if (active.current?.dirty) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener('beforeunload', warn);
    return () => {
      stopped = true;
      window.removeEventListener('signedOut', signOut);
      window.removeEventListener('beforeunload', warn);
      window.clearTimeout(retry);
      socket.close();
    };
  }, [loggedIn, refreshList]);

  async function open(id?: string) {
    setError('');
    const current = active.current;
    const attempt = ++navVersion.current;
    if (current && !(await current.flush())) return;
    if (attempt !== navVersion.current) return;
    setBusy(true);
    try {
      if (id) {
        const doc = await api<CloudDoc>('/projects/' + id);
        if (!token() || attempt !== navVersion.current) return;
        if (current?.dirty && !(await current.flush())) return;
        const editor = new EditorSession(doc);
        editor.onChange = () => redraw(n => n + 1);
        editor.onClosed = () => {
          if (active.current !== editor) return;
          closeEditor();
          setError('访问权限已变更，请重新打开路线');
          void refreshList();
        };
        active.current?.dispose();
        active.current = editor;
        setSession(editor);
        void editor.refresh();
      } else {
        closeEditor();
        await refreshList();
      }
    } catch (err) { setError(problem(err)); }
    finally { setBusy(false); }
  }

  async function create(kind: 'blank' | 'hk') {
    setBusy(true);
    const data = kind === 'hk' ? createHongKongSample() : createBlankProject();
    try {
      const result = await api<{ id: string }>('/projects', data);
      await open(result.id);
    } catch (err) { setError(problem(err)); }
    finally { setBusy(false); }
  }

  if (!loggedIn) return <Login enter={() => setLoggedIn(true)}/>;
  if (session) return <>
    <App key={session.doc.id} workspace={{ session, library, online, open }}/>
    {error && <button className="cloud-error" onClick={() => setError('')}>{error} ×</button>}
  </>;
  return <main className="workspace">
    <div className="shelf">
      <header>
        <div className="wordmark"><Compass size={24}/> RouteMap Studio</div>
        <span>{library.username}</span>
        <button className="quiet" onClick={async () => {
          try { await api('/logout', {}); signOut(); } catch (err) { setError(problem(err)); }
        }}><LogOut size={15}/>退出</button>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="shelf-title">
        <h1>我的行程</h1>
        <button disabled={busy} onClick={() => create('hk')}>香港示例</button>
        <button disabled={busy} className="primary" onClick={() => create('blank')}><Plus size={16}/>新建行程</button>
      </div>
      {[false, true].map(shared => {
        const list = library.projects.filter(p => p.shared === shared);
        return <section key={String(shared)}>
          {shared && <h2>共享路线</h2>}
          {list.length === 0 && <p className="empty">{shared
            ? '在个人行程中选择路段创建共享路线，或请旅伴用你的用户名邀请你。'
            : '新建行程后可以添加站点、打开 JSON 工程，或从示例开始。'}</p>}
          <div className="trip-grid">{list.map(p => (
            <button className="trip" key={p.id} disabled={busy} onClick={() => open(p.id)}>
              {shared ? <Users size={19}/> : <Route size={19}/>}
              <strong>{p.title || '未命名行程'}</strong>
              <span>{shared ? p.creator + ' · ' + labels[p.role] : '私人'} · {new Date(p.updated_at).toLocaleDateString()}</span>
              <ArrowUpRight size={16}/>
            </button>
          ))}</div>
        </section>;
      })}
    </div>
  </main>;
}
