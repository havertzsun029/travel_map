import { useCallback, useEffect, useRef, useState } from 'react';
import App from './App';
import { api, ApiError, EditorSession, setToken, token, type CloudDoc, type Library } from './cloud';
import { createBlankProject, createHongKongSample } from './presets/samples';
import CoverShowcase from './components/CoverShowcase';
import Dashboard, { type WorkbenchMemory } from './components/Dashboard';
import { withProjectPreviews } from './components/projectTree';
import { anchorNodeIdOf, type EditorSnapshot } from './components/placeFlow';
import { useUiTheme } from './theme';
import './workspace.css';
import FootprintsView from './components/FootprintsView';

function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试';
}

type HistoryEntry = { id: string; title: string; snapshot?: EditorSnapshot };
const dirtyNotice = '存在未保存的本地修改，已留在当前页面；可在文件菜单「导出 JSON」备份。';
function confirmDiscard(action = '离开') {
  return window.confirm(`当前有未保存的本地修改，可在文件菜单「导出 JSON」备份。确定放弃这些修改并${action}吗？`);
}

export type WorkspaceProps = {
  session: EditorSession;
  library: Library;
  online: boolean;
  open: (id?: string) => Promise<void>;
  refreshList: () => Promise<void>;
  backTitle?: string;
  goBack?: () => Promise<void>;
  toolRequest?: WorkspaceToolRequest;
  liveTick?: number;
  ensureSaved?: (expectedProjectId: string) => Promise<boolean>;
  restore?: EditorSnapshot;
  registerSnapshot?: (capture: (() => EditorSnapshot) | null) => void;
  quietEnter?: boolean;
  spatialNav?: 'enter' | 'return';
};

export type WorkspaceTool = 'route' | 'style' | 'hud' | 'export';
export type WorkspaceToolRequest = { id: string; tool: WorkspaceTool; nonce: number };

export default function Workspace() {
  useUiTheme();
  const [loggedIn, setLoggedIn] = useState(Boolean(token()));
  const [library, setLibrary] = useState<Library>({ username: '', projects: [] });
  const [session, setSession] = useState<EditorSession>();
  const active = useRef<EditorSession>();
  const navVersion = useRef(0);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [footprintsOpen, setFootprintsOpen] = useState(false);
  const [liveTick, setLiveTick] = useState(0);
  const [toolRequest, setToolRequest] = useState<WorkspaceToolRequest>();
  const toolNonce = useRef(0);
  const [, redraw] = useState(0);
  const listVersion = useRef(0);
  const [backTitle, setBackTitle] = useState<string>();
  const [restore, setRestore] = useState<EditorSnapshot>();
  const [quietEnter, setQuietEnter] = useState(false);
  const [spatialNav, setSpatialNav] = useState<'enter' | 'return'>();
  const snapshotRef = useRef<(() => EditorSnapshot) | null>(null);
  const historyRef = useRef<HistoryEntry[]>([]);
  const openRef = useRef<(id?: string, fromBack?: boolean, tool?: WorkspaceTool) => Promise<void>>();
  const workbenchMemory = useRef<WorkbenchMemory | null>(null);

  const registerSnapshot = useCallback((capture: (() => EditorSnapshot) | null) => {
    snapshotRef.current = capture;
  }, []);

  const refreshList = useCallback(async () => {
    const version = ++listVersion.current;
    try {
      const result = await api<Library>('/projects');
      if (listVersion.current === version) {
        setLibrary({ ...result, projects: withProjectPreviews(result.projects) });
      }
    } catch (err) {
      if (listVersion.current === version) setError(problem(err));
    }
  }, []);

  const closeEditor = useCallback(() => {
    active.current?.dispose();
    active.current = undefined;
    snapshotRef.current = null;
    setSession(undefined);
    setToolRequest(undefined);
    setRestore(undefined);
    setQuietEnter(false);
    setSpatialNav(undefined);
    historyRef.current = [];
    setBackTitle(undefined);
  }, []);

  const signOut = useCallback(() => {
    ++listVersion.current;
    ++navVersion.current;
    closeEditor();
    workbenchMemory.current = null;
    setToken();
    setLibrary({ username: '', projects: [] });
    setLoggedIn(false);
    setOnline(false);
    setFootprintsOpen(false);
    setBusy(false);
    setError('');
  }, [closeEditor]);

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
        if (stopped) return;
        setOnline(true);
        setLiveTick(value => value + 1);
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
  }, [loggedIn, refreshList, signOut]);

  async function open(id?: string, fromBack = false, tool?: WorkspaceTool) {
    setError('');
    setToolRequest(undefined);
    const current = active.current;
    const fromId = current?.doc.id;
    const attempt = ++navVersion.current;
    setBusy(true);
    try {
      let discard = false;
      if (current) {
        const saved = await current.flush();
        if (!saved && current.dirty) {
          if (!confirmDiscard()) {
            setError(dirtyNotice);
            return;
          }
          discard = true;
        }
      }
      if (attempt !== navVersion.current) return;
      if (id) {
        const doc = await api<CloudDoc>('/projects/' + encodeURIComponent(id));
        if (!token() || attempt !== navVersion.current) return;
        if (current?.dirty && !discard) {
          const saved = await current.flush();
          if (!saved) {
            if (!confirmDiscard()) {
              setError(dirtyNotice);
              return;
            }
            discard = true;
          }
        }
        if (!token() || attempt !== navVersion.current) return;
        const editor = new EditorSession(doc);
        editor.onChange = () => redraw(n => n + 1);
        editor.onClosed = () => {
          if (active.current !== editor) return;
          closeEditor();
          setError('访问权限已变更，请重新打开路线');
          void refreshList();
        };
        // Capture the parent editor's transient UI state right before leaving it.
        const fromSnapshot = current ? snapshotRef.current?.() : undefined;
        let restoredSnapshot: EditorSnapshot | undefined;
        let nextQuietEnter = false;
        let nextSpatialNav: 'enter' | 'return' | undefined;
        const reducedMotion = typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (fromBack) {
          const top = historyRef.current.at(-1);
          if (top?.id === id) {
            historyRef.current.pop();
            restoredSnapshot = top.snapshot;
          } else {
            const backIndex = historyRef.current.findIndex(entry => entry.id === id);
            if (backIndex >= 0) {
              restoredSnapshot = historyRef.current[backIndex].snapshot;
              historyRef.current = historyRef.current.slice(0, backIndex);
            }
          }
        } else if (fromId && fromId !== id) {
          const backIndex = historyRef.current.findIndex(entry => entry.id === id);
          if (backIndex >= 0) {
            restoredSnapshot = historyRef.current[backIndex].snapshot;
            historyRef.current = historyRef.current.slice(0, backIndex);
          } else {
            const title = current?.doc.data.title ||
              library.projects.find(project => project.id === fromId)?.title || '来源项目';
            historyRef.current.push({ id: fromId, title, snapshot: fromSnapshot });
            if (historyRef.current.length > 50) historyRef.current.shift();
            if (!reducedMotion && anchorNodeIdOf(doc) && doc.parentId === fromId) {
              nextQuietEnter = true;
            }
          }
          if (!reducedMotion && anchorNodeIdOf(doc) && doc.parentId === fromId) {
            nextSpatialNav = 'enter';
          }
        }
        if (!reducedMotion && current && anchorNodeIdOf(current.doc) &&
          current.doc.parentId === id) {
          nextSpatialNav = 'return';
        }
        active.current?.dispose();
        active.current = editor;
        setRestore(restoredSnapshot);
        setQuietEnter(nextQuietEnter);
        setSpatialNav(nextSpatialNav);
        setSession(editor);
        if (tool) setToolRequest({ id, tool, nonce: ++toolNonce.current });
        setBackTitle(historyRef.current.at(-1)?.title);
        void editor.refresh();
      } else {
        closeEditor();
        await refreshList();
      }
    } catch (err) {
      if (attempt === navVersion.current) setError(problem(err));
    } finally {
      if (attempt === navVersion.current) setBusy(false);
    }
  }
  openRef.current = open;
  const goBack = useCallback(async () => {
    const prev = historyRef.current.at(-1);
    if (!prev) return;
    setError('');
    await openRef.current?.(prev.id, true);
  }, []);

  async function create(kind: 'blank' | 'hk') {
    setError('');
    setBusy(true);
    const attempt = ++navVersion.current;
    const data = kind === 'hk' ? createHongKongSample() : createBlankProject();
    try {
      const result = await api<{ id: string }>('/projects', data);
      if (attempt === navVersion.current) await open(result.id);
    } catch (err) {
      if (attempt !== navVersion.current) return;
      if (err instanceof ApiError && err.status === 413) {
        if (err.storage) setLibrary(current => ({ ...current, storage: err.storage }));
        setError(err.message);
      } else {
        setError(problem(err));
      }
    } finally {
      if (attempt === navVersion.current) setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    try {
      const current = active.current;
      if (current) {
        const saved = await current.flush();
        if (!saved && current.dirty &&
          !confirmDiscard('退出登录')) {
          setError(dirtyNotice);
          return;
        }
      }
      await api('/logout', {});
      signOut();
    } catch (err) {
      if (token()) setError(problem(err));
    } finally {
      setBusy(false);
    }
  }

  async function openFootprintSource(id: string) {
    setError('');
    await open(id);
    if (active.current?.doc.id === id) {
      setFootprintsOpen(false);
      return true;
    }
    return false;
  }

  const ensureSaved = useCallback(async (expectedProjectId: string) => {
    const current = active.current;
    if (!current || current.doc.id !== expectedProjectId) return false;
    if (current.doc.shared || current.revoked || current.readOnly) return false;
    const version = navVersion.current;
    const saved = await current.flush();
    return saved && active.current === current &&
      current.doc.id === expectedProjectId && navVersion.current === version &&
      !current.doc.shared && !current.revoked && !current.readOnly;
  }, []);

  if (!loggedIn) return <CoverShowcase onAuthenticated={() => setLoggedIn(true)} />;
  if (session) return <>
    <App key={session.doc.id} workspace={{
      session, library, online, open, refreshList, backTitle, goBack, toolRequest,
      liveTick, ensureSaved, restore, registerSnapshot, quietEnter, spatialNav,
    }} />
    {error && <button type="button" role="alert"
      className="fixed inset-x-[5%] bottom-[5%] z-[100] rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 text-[var(--ui-danger)]"
      onClick={() => setError('')}>{error} ×</button>}
  </>;
  if (footprintsOpen) return <FootprintsView
    library={library}
    online={online}
    liveTick={liveTick}
    error={error}
    onClearError={() => setError('')}
    onBack={() => { setFootprintsOpen(false); setError(''); }}
    onRefreshLibrary={refreshList}
    onOpenSource={openFootprintSource} />;

  return <Dashboard library={library} online={online} busy={busy} error={error}
    liveTick={liveTick}
    onClearError={() => setError('')} onRefresh={refreshList} onOpenProject={open}
    onCreateTool={(id, tool) => open(id, false, tool)}
    onCreateBlank={() => create('blank')} onCreateSample={() => create('hk')} onLogout={logout}
    onOpenFootprints={() => { setError(''); setFootprintsOpen(true); }}
    workbenchMemory={workbenchMemory} />;
}
