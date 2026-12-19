import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  Calendar,
  Check,
  ExternalLink,
  Footprints,
  Link2,
  Loader2,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { api, type Library, type Summary } from '../cloud';
import { fetchFootprints, type FootprintProject } from '../footprints';
import { ancestorPath, projectTreeIds } from './projectTree';
import './library-views.css';

type Phase = 'planning' | 'traveling' | 'completed';
type InvitationRole = 'viewer' | 'editor';

type Invitation = {
  id: string;
  projectId: string;
  title: string;
  from: string;
  to: string;
  role: InvitationRole;
};

type InvitationsPayload = { incoming: Invitation[]; outgoing: Invitation[] };
type Wish = { id: string; name: string; note: string };
type WishesPayload = { wishes: Wish[] };
type ScheduleFields = { phase?: unknown; startDate?: unknown; endDate?: unknown };
type TimelineItem = {
  project: Summary;
  title: string;
  path: string;
  phase: Phase | null;
  startDate: string | null;
  endDate: string | null;
};

export type LibraryViewsProps = {
  view: 'timeline' | 'stats' | 'wishes' | 'invites' | 'references';
  library: Library;
  liveTick: number;
  onRefresh: () => Promise<void>;
  onOpenProject: (id: string) => Promise<void>;
};

const PHASE_LABEL: Record<Phase, string> = {
  planning: '规划中',
  traveling: '旅行中',
  completed: '已完成',
};

const INVITE_ROLE_LABEL: Record<InvitationRole, string> = {
  viewer: '只读',
  editor: '可编辑',
};

function problem(error: unknown, fallback = '请求失败，请重试'): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

function projectTitle(project: Summary): string {
  return project.title || '未命名行程';
}

function buildProjectLabels(options: Summary[], context: Summary[]): Map<string, string> {
  const contextById = new Map(context.map((project) => [project.id, project]));
  const counts = new Map<string, number>();
  for (const project of context) {
    const name = projectTitle(project);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const project of options) {
    const name = projectTitle(project);
    if ((counts.get(name) ?? 0) <= 1) {
      labels.set(project.id, name);
      continue;
    }
    const details: string[] = [];
    const path = ancestorPath(project, contextById);
    if (path) details.push(path);
    if (project.creator) details.push(`@${project.creator}`);
    labels.set(project.id, details.length ? `${name}（${details.join(' · ')}）` : name);
  }
  return labels;
}

function asPhase(value: unknown): Phase | null {
  return value === 'planning' || value === 'traveling' || value === 'completed' ? value : null;
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toISOString().slice(0, 10) === value ? value : null;
}

function readSchedule(project: Summary) {
  const raw = project as Summary & ScheduleFields;
  return {
    phase: asPhase(raw.phase),
    startDate: dateOnly(raw.startDate),
    endDate: dateOnly(raw.endDate),
  };
}

function useMountedRef() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return mounted;
}

function useRemoteData<T>(load: () => Promise<T>, liveTick: number) {
  const mounted = useMountedRef();
  const seq = useRef(0);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    if (!mounted.current) return;
    const ticket = ++seq.current;
    setRefreshing(true);
    try {
      const next = await load();
      if (!mounted.current || ticket !== seq.current) return;
      setData(next);
      setError('');
    } catch (err) {
      if (!mounted.current || ticket !== seq.current) return;
      setError(problem(err));
    } finally {
      if (mounted.current && ticket === seq.current) setRefreshing(false);
    }
  }, [load, mounted]);

  useEffect(() => {
    void refresh();
    return () => { seq.current += 1; };
  }, [refresh, liveTick]);

  return { data, error, setError, refreshing, refresh, mounted };
}

function normalizeWishes(payload: unknown): Wish[] {
  const raw = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? (payload as { wishes?: unknown }).wishes
      : [];
  if (!Array.isArray(raw)) return [];
  const wishes: Wish[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as { id?: unknown; name?: unknown; note?: unknown };
    if (typeof row.id !== 'string' || !row.id) continue;
    wishes.push({
      id: row.id,
      name: typeof row.name === 'string' ? row.name : '',
      note: typeof row.note === 'string' ? row.note : '',
    });
  }
  return wishes;
}

function normalizeInvitationList(value: unknown): Invitation[] {
  if (!Array.isArray(value)) return [];
  const invitations: Invitation[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const row = item as {
      id?: unknown;
      projectId?: unknown;
      title?: unknown;
      from?: unknown;
      to?: unknown;
      role?: unknown;
    };
    if (typeof row.id !== 'string' || !row.id || typeof row.projectId !== 'string' || !row.projectId) continue;
    const role = row.role === 'editor' || row.role === 'viewer' ? row.role : null;
    if (!role) continue;
    invitations.push({
      id: row.id,
      projectId: row.projectId,
      title: typeof row.title === 'string' && row.title ? row.title : '未命名项目',
      from: typeof row.from === 'string' ? row.from : '',
      to: typeof row.to === 'string' ? row.to : '',
      role,
    });
  }
  return invitations;
}

function normalizeInvitations(payload: unknown): InvitationsPayload {
  const raw = payload && typeof payload === 'object'
    ? payload as { incoming?: unknown; outgoing?: unknown }
    : {};
  return {
    incoming: normalizeInvitationList(raw.incoming),
    outgoing: normalizeInvitationList(raw.outgoing),
  };
}

function validateWish(name: string, note: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '请输入愿望地点名称。';
  if (trimmed.length > 100) return '地点名称不能超过 100 个字符。';
  if (note.length > 500) return '备注不能超过 500 个字符。';
  return '';
}

function PhaseBadge({ phase }: { phase: Phase | null }) {
  return (
    <span className={`lv-badge ${phase ? `is-${phase}` : 'is-unset'}`}>
      {phase ? PHASE_LABEL[phase] : '未设阶段'}
    </span>
  );
}

function RoleBadge({ role }: { role: InvitationRole }) {
  return (
    <span className={`lv-badge ${role === 'editor' ? 'is-editor' : 'is-viewer'}`}>
      {INVITE_ROLE_LABEL[role]}
    </span>
  );
}

function DateRange({ startDate, endDate }: { startDate: string; endDate: string | null }) {
  return (
    <span className="lv-date">
      <Calendar size={16} strokeWidth={1.7} aria-hidden="true" />
      <time dateTime={startDate}>{startDate}</time>
      {endDate && endDate !== startDate ? (
        <>
          <span aria-hidden="true">→</span>
          <time dateTime={endDate}>{endDate}</time>
        </>
      ) : !endDate ? (
        <span>起</span>
      ) : null}
    </span>
  );
}

function TimelineView({
  library,
  onRefresh,
  onOpenProject,
}: {
  library: Library;
  onRefresh: () => Promise<void>;
  onOpenProject: (id: string) => Promise<void>;
}) {
  const mounted = useMountedRef();
  const openingRef = useRef(false);
  const refreshRef = useRef(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState('');

  const timeline = useMemo(() => {
    const byId = new Map(library.projects.map((project) => [project.id, project]));
    const items: TimelineItem[] = library.projects
      .filter((project) => !project.shared && project.role === 'owner')
      .map((project) => ({
        project,
        title: projectTitle(project),
        path: ancestorPath(project, byId),
        ...readSchedule(project),
      }));

    const dated = items
      .filter((item): item is TimelineItem & { startDate: string } => item.startDate !== null)
      .sort((a, b) =>
        a.startDate.localeCompare(b.startDate) ||
        (a.endDate ?? '').localeCompare(b.endDate ?? '') ||
        a.title.localeCompare(b.title, 'zh-CN'));

    const undated = items
      .filter((item) => item.startDate === null)
      .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));

    const years: Array<{
      year: string;
      months: Array<{ month: string; items: typeof dated }>;
    }> = [];

    for (const item of dated) {
      const year = item.startDate.slice(0, 4);
      const month = item.startDate.slice(5, 7);
      let yearGroup = years[years.length - 1];
      if (!yearGroup || yearGroup.year !== year) {
        yearGroup = { year, months: [] };
        years.push(yearGroup);
      }
      let monthGroup = yearGroup.months[yearGroup.months.length - 1];
      if (!monthGroup || monthGroup.month !== month) {
        monthGroup = { month, items: [] };
        yearGroup.months.push(monthGroup);
      }
      monthGroup.items.push(item);
    }

    return { datedCount: dated.length, undated, years };
  }, [library.projects]);

  const loadingLibrary = library.username === '' && library.projects.length === 0;

  async function openProject(id: string) {
    if (openingRef.current) return;
    openingRef.current = true;
    setActionError('');
    setOpeningId(id);
    try {
      await onOpenProject(id);
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      openingRef.current = false;
      if (mounted.current) setOpeningId(null);
    }
  }

  async function manualRefresh() {
    if (refreshRef.current) return;
    refreshRef.current = true;
    setRefreshing(true);
    setActionError('');
    try {
      await onRefresh();
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      refreshRef.current = false;
      if (mounted.current) setRefreshing(false);
    }
  }

  const openButton = (id: string, title: string) => (
    <button
      type="button"
      className="lv-btn"
      disabled={openingId !== null}
      onClick={() => void openProject(id)}
      aria-label={`打开 ${title}`}
    >
      {openingId === id
        ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
        : <ExternalLink size={16} strokeWidth={1.7} aria-hidden="true" />}
      打开
    </button>
  );

  return (
    <div className="library-views lv-wrap">
      {actionError && (
        <div role="alert" className="lv-banner lv-banner-error">
          <span>{actionError}</span>
        </div>
      )}
      <div className="lv-toolbar">
        <p className="lv-meta">
          已定日期 <span className="tabular-nums">{timeline.datedCount}</span> 个 · 未定日期{' '}
          <span className="tabular-nums">{timeline.undated.length}</span> 个
        </p>
        <button
          type="button"
          className="lv-btn lv-icon"
          aria-label="刷新时间轴"
          title="刷新时间轴"
          disabled={refreshing}
          onClick={() => void manualRefresh()}
        >
          <RefreshCw
            size={16}
            strokeWidth={1.7}
            className={refreshing ? 'animate-spin' : undefined}
            aria-hidden="true"
          />
        </button>
      </div>

      {loadingLibrary ? (
        <p className="lv-loading" role="status">
          <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
          正在加载行程…
        </p>
      ) : timeline.datedCount === 0 && timeline.undated.length === 0 ? (
        <p className="lv-empty">
          还没有个人完整项目。创建行程后，可在此按年/月查看阶段与日期。
        </p>
      ) : (
        <div className="lv-timeline">
          {timeline.years.map((yearGroup) => (
            <section key={yearGroup.year} aria-label={`${yearGroup.year} 年行程`}>
              <h2 className="lv-year-title">{yearGroup.year} 年</h2>
              {yearGroup.months.map((monthGroup) => (
                <div key={monthGroup.month} className="lv-month">
                  <h3 className="lv-month-title">{Number(monthGroup.month)} 月</h3>
                  <ul className="lv-list">
                    {monthGroup.items.map((item) => (
                      <li key={item.project.id} className="lv-row">
                        <div className="lv-row-main">
                          <div className="lv-row-title-line">
                            <h3 className="lv-item-title">{item.title}</h3>
                            <PhaseBadge phase={item.phase} />
                          </div>
                          <p className="lv-meta">
                            <DateRange startDate={item.startDate} endDate={item.endDate} />
                          </p>
                        </div>
                        <div className="lv-actions">
                          {openButton(item.project.id, item.title)}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ))}

          {timeline.undated.length > 0 && (
            <section className="lv-undated" aria-label="未定日期行程">
              <h2 className="lv-year-title">
                未定日期 <span className="lv-count">{timeline.undated.length}</span>
              </h2>
              <ul className="lv-list">
                {timeline.undated.map((item) => (
                  <li key={item.project.id} className="lv-row">
                    <div className="lv-row-main">
                      <div className="lv-row-title-line">
                        <h3 className="lv-item-title">{item.title}</h3>
                        <PhaseBadge phase={item.phase} />
                      </div>
                      <p className="lv-meta">
                        {item.path ? `上级：${item.path}` : '尚未填写行程日期'}
                      </p>
                    </div>
                    <div className="lv-actions">
                      {openButton(item.project.id, item.title)}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function StatsView({
  library,
  liveTick,
  onRefresh,
  onOpenProject,
}: {
  library: Library;
  liveTick: number;
  onRefresh: () => Promise<void>;
  onOpenProject: (id: string) => Promise<void>;
}) {
  const loadFootprintList = useCallback(async () => (await fetchFootprints()).projects, []);
  const { data, error, setError, refreshing, refresh, mounted } =
    useRemoteData<FootprintProject[]>(loadFootprintList, liveTick);
  const actionRef = useRef(false);
  const syncRef = useRef(false);
  const openingRef = useRef(false);
  const [syncRefreshing, setSyncRefreshing] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');

  const footprintStats = useMemo(() => {
    const projects = new Set<string>();
    const places = new Set<string>();
    const routes = new Set<string>();
    const projectMap = new Map<string, {
      id: string;
      title: string;
      nodes: Set<string>;
      routes: Set<string>;
    }>();

    for (const project of data ?? []) {
      if (!project || typeof project.id !== 'string' || !project.id) continue;
      for (const node of Array.isArray(project.nodes) ? project.nodes : []) {
        if (!node || typeof node.id !== 'string' || !node.id) continue;
        const key = `${project.id}\u0000${node.id}`;
        projects.add(project.id);
        places.add(key);
        let row = projectMap.get(project.id);
        if (!row) {
          row = {
            id: project.id,
            title: project.title || '未命名项目',
            nodes: new Set<string>(),
            routes: new Set<string>(),
          };
          projectMap.set(project.id, row);
        }
        row.nodes.add(key);
      }
      for (const route of Array.isArray(project.routes) ? project.routes : []) {
        if (!route || typeof route.id !== 'string' || !route.id) continue;
        const key = `${project.id}\u0000${route.id}`;
        projects.add(project.id);
        routes.add(key);
        let row = projectMap.get(project.id);
        if (!row) {
          row = {
            id: project.id,
            title: project.title || '未命名项目',
            nodes: new Set<string>(),
            routes: new Set<string>(),
          };
          projectMap.set(project.id, row);
        }
        row.routes.add(key);
      }
    }

    const projectRows = [...projectMap.values()]
      .map((row) => ({
        id: row.id,
        title: row.title,
        nodeCount: row.nodes.size,
        routeCount: row.routes.size,
      }))
      .filter((row) => row.nodeCount > 0 || row.routeCount > 0)
      .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));

    return {
      projectCount: projects.size,
      placeCount: places.size,
      routeCount: routes.size,
      projectRows,
    };
  }, [data]);

  const phaseCounts = useMemo(() => {
    const counts: Record<Phase | 'unset', number> = {
      planning: 0,
      traveling: 0,
      completed: 0,
      unset: 0,
    };
    for (const project of library.projects) {
      if (project.shared || project.role !== 'owner') continue;
      const phase = readSchedule(project).phase;
      counts[phase ?? 'unset'] += 1;
    }
    return counts;
  }, [library.projects]);

  async function manualRefresh() {
    if (syncRef.current || actionRef.current) return;
    syncRef.current = true;
    setSyncRefreshing(true);
    setActionError('');
    try {
      await Promise.all([refresh(), onRefresh()]);
    } catch (err) {
      if (mounted.current) setError(problem(err));
    } finally {
      syncRef.current = false;
      if (mounted.current) setSyncRefreshing(false);
    }
  }

  async function openProject(id: string) {
    if (openingRef.current || actionRef.current) return;
    openingRef.current = true;
    setActionError('');
    setOpeningId(id);
    try {
      await onOpenProject(id);
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      openingRef.current = false;
      if (mounted.current) setOpeningId(null);
    }
  }

  const busyRefresh = refreshing || syncRefreshing;

  return (
    <div className="library-views lv-wrap">
      {actionError && (
        <div role="alert" className="lv-banner lv-banner-error">
          <span>{actionError}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="lv-banner lv-banner-error">
          <span>{data === null ? '足迹加载失败：' : '刷新足迹失败：'}{error}</span>
          <button
            type="button"
            className="lv-btn"
            disabled={busyRefresh}
            onClick={() => void manualRefresh()}
          >
            <RefreshCw
              size={16}
              strokeWidth={1.7}
              className={busyRefresh ? 'animate-spin' : undefined}
              aria-hidden="true"
            />
            重试
          </button>
        </div>
      )}

      <section className="lv-section">
        <div className="lv-section-head">
          <h2 className="lv-section-title">
            <Footprints size={16} strokeWidth={1.7} aria-hidden="true" />已确认足迹
          </h2>
          <span className="lv-section-note">只统计主动确认</span>
          <button
            type="button"
            className="lv-btn lv-icon"
            aria-label="刷新旅行统计"
            title="刷新旅行统计"
            disabled={busyRefresh}
            onClick={() => void manualRefresh()}
          >
            <RefreshCw
              size={16}
              strokeWidth={1.7}
              className={busyRefresh ? 'animate-spin' : undefined}
              aria-hidden="true"
            />
          </button>
        </div>

        {data === null && !error && (
          <p className="lv-loading" role="status">
            <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
            正在加载足迹统计…
          </p>
        )}

        {data !== null && (
          <>
            <dl className="lv-metrics">
              <div className="lv-metric">
                <dt>项目</dt>
                <dd>{footprintStats.projectCount}<span>个</span></dd>
              </div>
              <div className="lv-metric">
                <dt>地点</dt>
                <dd>{footprintStats.placeCount}<span>个</span></dd>
              </div>
              <div className="lv-metric">
                <dt>路线</dt>
                <dd>{footprintStats.routeCount}<span>段</span></dd>
              </div>
            </dl>
            <p className="lv-hint">
              仅统计主动确认的足迹，同一地点和路线只计一次；共享或规划中行程不会自动算作到访，不估算里程。
            </p>

            <h3 className="lv-subheading">
              已确认项目 <span className="lv-count">{footprintStats.projectRows.length}</span>
            </h3>
            {footprintStats.projectRows.length === 0 ? (
              <p className="lv-empty">
                还没有主动确认的足迹。可在项目编辑器或「全球足迹」中确认到访地点与路线。
              </p>
            ) : (
              <ul className="lv-list">
                {footprintStats.projectRows.map((row) => (
                  <li key={row.id} className="lv-row">
                    <div className="lv-row-main">
                      <div className="lv-row-title-line">
                        <h3 className="lv-item-title">{row.title}</h3>
                      </div>
                      <p className="lv-meta">
                        {row.nodeCount} 个地点 · {row.routeCount} 段路线
                      </p>
                    </div>
                    <div className="lv-actions">
                      <button
                        type="button"
                        className="lv-btn"
                        disabled={openingId !== null}
                        onClick={() => void openProject(row.id)}
                        aria-label={`打开 ${row.title}`}
                      >
                        {openingId === row.id
                          ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
                          : <ExternalLink size={16} strokeWidth={1.7} aria-hidden="true" />}
                        打开
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section className="lv-section">
        <div className="lv-section-head">
          <h2 className="lv-section-title">本人项目阶段</h2>
          <span className="lv-section-note">阶段不代表到访</span>
        </div>
        <dl className="lv-metrics lv-metrics-4">
          <div className="lv-metric">
            <dt>规划中</dt>
            <dd>{phaseCounts.planning}<span>个</span></dd>
          </div>
          <div className="lv-metric">
            <dt>旅行中</dt>
            <dd>{phaseCounts.traveling}<span>个</span></dd>
          </div>
          <div className="lv-metric">
            <dt>已完成</dt>
            <dd>{phaseCounts.completed}<span>个</span></dd>
          </div>
          <div className="lv-metric">
            <dt>未设置</dt>
            <dd>{phaseCounts.unset}<span>个</span></dd>
          </div>
        </dl>
        <p className="lv-hint">
          仅统计你的完整项目；旧项目未设置，子项目按自身阶段统计。
        </p>
      </section>
    </div>
  );
}

function WishesView({ liveTick }: { liveTick: number }) {
  const loadWishes = useCallback(async () => normalizeWishes(await api<WishesPayload>('/wishes')), []);
  const { data, error, refreshing, refresh, mounted } =
    useRemoteData<Wish[]>(loadWishes, liveTick);
  const baseId = useId();
  const actionRef = useRef(false);
  const [wishName, setWishName] = useState('');
  const [wishNote, setWishNote] = useState('');
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editError, setEditError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  async function createWish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionRef.current) return;
    const name = wishName.trim();
    const invalid = validateWish(name, wishNote);
    if (invalid) {
      setFormError(invalid);
      return;
    }
    actionRef.current = true;
    setSaving(true);
    setFormError('');
    setActionError('');
    setNotice('');
    try {
      await api<{ ok: true }>('/wishes', { name, note: wishNote });
      if (!mounted.current) return;
      setWishName('');
      setWishNote('');
      setNotice('已添加愿望地点。');
      await refresh();
    } catch (err) {
      if (mounted.current) setFormError(problem(err));
    } finally {
      actionRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  function startEdit(wish: Wish) {
    if (saving) return;
    setEditingId(wish.id);
    setEditName(wish.name);
    setEditNote(wish.note);
    setEditError('');
    setConfirmDeleteId(null);
    setNotice('');
    setActionError('');
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (actionRef.current) return;
    const name = editName.trim();
    const invalid = validateWish(name, editNote);
    if (invalid) {
      setEditError(invalid);
      return;
    }
    actionRef.current = true;
    setSaving(true);
    setEditError('');
    setActionError('');
    setNotice('');
    try {
      await api<{ ok: true }>(`/wishes/${encodeURIComponent(id)}`, { name, note: editNote });
      if (!mounted.current) return;
      setEditingId(null);
      setNotice('已更新愿望地点。');
      await refresh();
    } catch (err) {
      if (mounted.current) setEditError(problem(err));
    } finally {
      actionRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  async function deleteWish(id: string) {
    if (actionRef.current) return;
    actionRef.current = true;
    setSaving(true);
    setActionError('');
    setNotice('');
    try {
      await api<{ ok: true }>(`/wishes/${encodeURIComponent(id)}`, undefined, 'DELETE');
      if (!mounted.current) return;
      setConfirmDeleteId(null);
      setNotice('已删除愿望地点。');
      await refresh();
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      actionRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  const busyRefresh = refreshing || saving;

  return (
    <div className="library-views lv-wrap">
      {notice && <p role="status" className="lv-banner lv-banner-notice">{notice}</p>}
      {actionError && (
        <div role="alert" className="lv-banner lv-banner-error">
          <span>{actionError}</span>
        </div>
      )}

      <section className="lv-section">
        <form className="lv-wish-create" onSubmit={createWish} aria-label="添加愿望地点">
          <div className="lv-field">
            <label className="lv-label" htmlFor={`${baseId}-wish-name`}>地点名称</label>
            <input
              id={`${baseId}-wish-name`}
              className="lv-input"
              value={wishName}
              maxLength={100}
              placeholder="想去的地方"
              disabled={saving}
              onChange={(event) => setWishName(event.target.value)}
            />
          </div>
          <div className="lv-field lv-field-wide">
            <label className="lv-label" htmlFor={`${baseId}-wish-note`}>备注</label>
            <input
              id={`${baseId}-wish-note`}
              className="lv-input"
              value={wishNote}
              maxLength={500}
              placeholder="可选，最多 500 字"
              disabled={saving}
              onChange={(event) => setWishNote(event.target.value)}
            />
          </div>
          <button
            type="submit"
            className="lv-btn lv-btn-primary"
            disabled={saving || !wishName.trim() || wishNote.length > 500}
          >
            <Plus size={16} strokeWidth={1.7} aria-hidden="true" />添加
          </button>
        </form>
        {formError && <p role="alert" className="lv-inline-error">{formError}</p>}
      </section>

      <section className="lv-section">
        <div className="lv-section-head">
          <h2 className="lv-section-title">
            <Star size={16} strokeWidth={1.7} aria-hidden="true" />我的愿望地点
            <span className="lv-count">{data?.length ?? 0}</span>
          </h2>
          <span className="lv-section-note">仅自己可见</span>
          <button
            type="button"
            className="lv-btn lv-icon"
            aria-label="刷新愿望地点"
            title="刷新愿望地点"
            disabled={busyRefresh}
            onClick={() => void refresh()}
          >
            <RefreshCw
              size={16}
              strokeWidth={1.7}
              className={refreshing ? 'animate-spin' : undefined}
              aria-hidden="true"
            />
          </button>
        </div>

        {error && (
          <div role="alert" className="lv-banner lv-banner-error">
            <span>{data === null ? '加载失败：' : '刷新失败：'}{error}</span>
            <button
              type="button"
              className="lv-btn"
              disabled={busyRefresh}
              onClick={() => void refresh()}
            >
              <RefreshCw
                size={16}
                strokeWidth={1.7}
                className={refreshing ? 'animate-spin' : undefined}
                aria-hidden="true"
              />
              重试
            </button>
          </div>
        )}
        {data === null && !error && (
          <p className="lv-loading" role="status">
            <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
            正在加载愿望地点…
          </p>
        )}
        {data && data.length === 0 && (
          <p className="lv-empty">还没有愿望地点，先记下一个想去的地方。</p>
        )}
        {data && data.length > 0 && (
          <ul className="lv-list">
            {data.map((wish) => (
              <li key={wish.id} className="lv-row">
                {editingId === wish.id ? (
                  <form
                    className="lv-wish-edit"
                    onSubmit={(event) => void saveEdit(event, wish.id)}
                    aria-label={`编辑 ${wish.name || '愿望地点'}`}
                  >
                    <div className="lv-wish-edit-fields">
                      <div className="lv-field">
                        <label className="lv-label" htmlFor={`${baseId}-edit-name-${wish.id}`}>地点名称</label>
                        <input
                          id={`${baseId}-edit-name-${wish.id}`}
                          className="lv-input"
                          value={editName}
                          maxLength={100}
                          disabled={saving}
                          onChange={(event) => setEditName(event.target.value)}
                        />
                      </div>
                      <div className="lv-field lv-field-wide">
                        <label className="lv-label" htmlFor={`${baseId}-edit-note-${wish.id}`}>备注</label>
                        <input
                          id={`${baseId}-edit-note-${wish.id}`}
                          className="lv-input"
                          value={editNote}
                          maxLength={500}
                          disabled={saving}
                          onChange={(event) => setEditNote(event.target.value)}
                        />
                      </div>
                    </div>
                    {editError && <p role="alert" className="lv-inline-error">{editError}</p>}
                    <div className="lv-actions">
                      <button
                        type="submit"
                        className="lv-btn lv-btn-primary"
                        disabled={saving || !editName.trim() || editNote.length > 500}
                      >
                        <Check size={16} strokeWidth={1.7} aria-hidden="true" />保存
                      </button>
                      <button
                        type="button"
                        className="lv-btn"
                        disabled={saving}
                        onClick={() => {
                          setEditingId(null);
                          setEditError('');
                        }}
                      >
                        <X size={16} strokeWidth={1.7} aria-hidden="true" />取消
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="lv-row-main">
                      <div className="lv-row-title-line">
                        <Star size={16} strokeWidth={1.7} aria-hidden="true" className="lv-muted-icon" />
                        <h3 className="lv-item-title">{wish.name}</h3>
                      </div>
                      {wish.note
                        ? <p className="lv-note">{wish.note}</p>
                        : <p className="lv-meta">无备注</p>}
                    </div>
                    <div className="lv-actions">
                      <button
                        type="button"
                        className="lv-btn"
                        disabled={saving}
                        aria-label={`编辑 ${wish.name}`}
                        onClick={() => startEdit(wish)}
                      >
                        <Pencil size={16} strokeWidth={1.7} aria-hidden="true" />编辑
                      </button>
                      {confirmDeleteId === wish.id ? (
                        <>
                          <button
                            type="button"
                            className="lv-btn lv-btn-danger"
                            disabled={saving}
                            onClick={() => void deleteWish(wish.id)}
                          >
                            {saving
                              ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
                              : <Check size={16} strokeWidth={1.7} aria-hidden="true" />}
                            确认删除
                          </button>
                          <button
                            type="button"
                            className="lv-btn"
                            disabled={saving}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            <X size={16} strokeWidth={1.7} aria-hidden="true" />取消
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="lv-btn lv-btn-danger"
                          disabled={saving}
                          aria-label={`删除 ${wish.name}`}
                          onClick={() => {
                            setConfirmDeleteId(wish.id);
                            setEditingId(null);
                            setNotice('');
                          }}
                        >
                          <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" />删除
                        </button>
                      )}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function InvitesView({
  library,
  liveTick,
  onRefresh,
}: {
  library: Library;
  liveTick: number;
  onRefresh: () => Promise<void>;
}) {
  const loadInvitations = useCallback(
    async () => normalizeInvitations(await api<InvitationsPayload>('/invitations')),
    [],
  );
  const { data, error, refreshing, refresh, mounted } =
    useRemoteData<InvitationsPayload>(loadInvitations, liveTick);
  const baseId = useId();
  const actionRef = useRef(false);
  const refreshRef = useRef(false);
  const [projectId, setProjectId] = useState('');
  const [username, setUsername] = useState('');
  const [inviteRole, setInviteRole] = useState<InvitationRole>('viewer');
  const [formError, setFormError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState('');

  const ownedProjects = useMemo(
    () => library.projects
      .filter((project) => !project.shared && project.role === 'owner')
      .sort((a, b) => projectTitle(a).localeCompare(projectTitle(b), 'zh-CN')),
    [library.projects],
  );
  const ownedProjectLabels = useMemo(
    () => buildProjectLabels(ownedProjects, library.projects),
    [ownedProjects, library.projects],
  );
  const effectiveProject = ownedProjects.find((project) => project.id === projectId) ?? ownedProjects[0];

  async function manualRefresh() {
    if (refreshRef.current || actionRef.current) return;
    refreshRef.current = true;
    setActionError('');
    try {
      await Promise.all([refresh(), onRefresh()]);
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      refreshRef.current = false;
    }
  }

  async function sendInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionRef.current) return;
    const targetProjectId = effectiveProject?.id ?? '';
    const targetUsername = username.trim();
    if (!targetProjectId) {
      setFormError('没有可邀请的完整项目。');
      return;
    }
    if (!targetUsername) {
      setFormError('请输入对方用户名。');
      return;
    }
    actionRef.current = true;
    setSaving(true);
    setFormError('');
    setActionError('');
    setNotice('');
    try {
      await api<{ ok: true }>('/invitations', {
        projectId: targetProjectId,
        username: targetUsername,
        role: inviteRole,
      });
      if (!mounted.current) return;
      setUsername('');
      setNotice('已发出项目邀请；对方接受前不会获得项目访问权限。');
      await refresh();
    } catch (err) {
      if (mounted.current) setFormError(problem(err));
    } finally {
      actionRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  async function respond(
    invitation: Invitation,
    action: 'accept' | 'decline' | 'cancel',
  ) {
    if (actionRef.current) return;
    actionRef.current = true;
    setSaving(true);
    setPending(`${invitation.id}:${action}`);
    setActionError('');
    setNotice('');
    try {
      await api<{ ok: true }>(`/invitations/${encodeURIComponent(invitation.id)}`, { action });
      if (!mounted.current) return;
      if (action === 'accept') {
        setNotice('已接受邀请，正在刷新项目权限…');
        try {
          await onRefresh();
          if (mounted.current) setNotice('已接受邀请，项目权限已更新。');
        } catch (err) {
          if (mounted.current) {
            setActionError(`邀请已接受，但刷新项目列表失败：${problem(err)}`);
          }
        }
      } else if (action === 'decline') {
        setNotice('已拒绝项目邀请。');
      } else {
        setNotice('已取消项目邀请。');
      }
      if (!mounted.current) return;
      await refresh();
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      actionRef.current = false;
      if (mounted.current) {
        setSaving(false);
        setPending('');
      }
    }
  }

  const busyRefresh = refreshing || saving;

  return (
    <div className="library-views lv-wrap">
      {notice && <p role="status" className="lv-banner lv-banner-notice">{notice}</p>}
      {actionError && (
        <div role="alert" className="lv-banner lv-banner-error">
          <span>{actionError}</span>
        </div>
      )}

      <section className="lv-section">
        <div className="lv-section-head">
          <h2 className="lv-section-title">
            <Mail size={16} strokeWidth={1.7} aria-hidden="true" />收到的邀请
            <span className="lv-count">{data?.incoming.length ?? 0}</span>
          </h2>
          <button
            type="button"
            className="lv-btn lv-icon"
            aria-label="刷新项目邀请"
            title="刷新项目邀请"
            disabled={busyRefresh}
            onClick={() => void manualRefresh()}
          >
            <RefreshCw
              size={16}
              strokeWidth={1.7}
              className={refreshing ? 'animate-spin' : undefined}
              aria-hidden="true"
            />
          </button>
        </div>
        <p className="lv-desc">接受前不会获得项目访问权限。</p>

        {error && (
          <div role="alert" className="lv-banner lv-banner-error">
            <span>{data === null ? '加载失败：' : '刷新失败：'}{error}</span>
            <button
              type="button"
              className="lv-btn"
              disabled={busyRefresh}
              onClick={() => void refresh()}
            >
              <RefreshCw
                size={16}
                strokeWidth={1.7}
                className={refreshing ? 'animate-spin' : undefined}
                aria-hidden="true"
              />
              重试
            </button>
          </div>
        )}
        {data === null && !error && (
          <p className="lv-loading" role="status">
            <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
            正在加载项目邀请…
          </p>
        )}
        {data && data.incoming.length === 0 && (
          <p className="lv-empty">暂无收到的项目邀请。</p>
        )}
        {data && data.incoming.length > 0 && (
          <ul className="lv-list">
            {data.incoming.map((invitation) => (
              <li key={invitation.id} className="lv-row">
                <div className="lv-row-main">
                  <div className="lv-row-title-line">
                    <h3 className="lv-item-title">{invitation.title}</h3>
                    <RoleBadge role={invitation.role} />
                  </div>
                  <p className="lv-meta">
                    来自 @{invitation.from || '未知用户'} · 接受后{invitation.role === 'editor' ? '可编辑' : '仅可查看'}
                  </p>
                </div>
                <div className="lv-actions">
                  <button
                    type="button"
                    className="lv-btn lv-btn-primary"
                    disabled={saving}
                    onClick={() => void respond(invitation, 'accept')}
                  >
                    {pending === `${invitation.id}:accept`
                      ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
                      : <Check size={16} strokeWidth={1.7} aria-hidden="true" />}
                    接受
                  </button>
                  <button
                    type="button"
                    className="lv-btn"
                    disabled={saving}
                    onClick={() => void respond(invitation, 'decline')}
                  >
                    {pending === `${invitation.id}:decline`
                      ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
                      : <X size={16} strokeWidth={1.7} aria-hidden="true" />}
                    拒绝
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="lv-section">
        <div className="lv-section-head">
          <h2 className="lv-section-title">
            <Send size={16} strokeWidth={1.7} aria-hidden="true" />发出的邀请
            <span className="lv-count">{data?.outgoing.length ?? 0}</span>
          </h2>
        </div>

        <form className="lv-invite-form" onSubmit={sendInvitation} aria-label="发起项目邀请">
          <div className="lv-field">
            <label className="lv-label" htmlFor={`${baseId}-invite-project`}>完整项目</label>
            <select
              id={`${baseId}-invite-project`}
              className="lv-select"
              value={effectiveProject?.id ?? ''}
              disabled={saving || ownedProjects.length === 0}
              onChange={(event) => setProjectId(event.target.value)}
            >
              {ownedProjects.length > 0 ? ownedProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {ownedProjectLabels.get(project.id) ?? projectTitle(project)}
                </option>
              )) : (
                <option value="">暂无可邀请项目</option>
              )}
            </select>
          </div>
          <div className="lv-field">
            <label className="lv-label" htmlFor={`${baseId}-invite-username`}>对方用户名</label>
            <input
              id={`${baseId}-invite-username`}
              className="lv-input"
              value={username}
              placeholder="已注册用户名"
              autoComplete="off"
              disabled={saving || ownedProjects.length === 0}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className="lv-field lv-field-narrow">
            <label className="lv-label" htmlFor={`${baseId}-invite-role`}>角色</label>
            <select
              id={`${baseId}-invite-role`}
              className="lv-select"
              value={inviteRole}
              disabled={saving || ownedProjects.length === 0}
              onChange={(event) => setInviteRole(event.target.value as InvitationRole)}
            >
              <option value="viewer">只读</option>
              <option value="editor">可编辑</option>
            </select>
          </div>
          <button
            type="submit"
            className="lv-btn lv-btn-primary"
            disabled={saving || !effectiveProject || !username.trim()}
          >
            <Send size={16} strokeWidth={1.7} aria-hidden="true" />发送邀请
          </button>
        </form>
        {!ownedProjects.length && (
          <p className="lv-hint">仅完整项目的所有者可以发起邀请。</p>
        )}
        {ownedProjects.length > 0 && (
          <p className="lv-hint">
            仅所有者可发起；接受后权限覆盖该项目及现有和未来新增的子项目。既有成员仍按原方式直接管理。
          </p>
        )}
        {formError && <p role="alert" className="lv-inline-error">{formError}</p>}

        {data && data.outgoing.length === 0 && (
          <p className="lv-empty lv-empty-spaced">暂无待对方确认的项目邀请。</p>
        )}
        {data && data.outgoing.length > 0 && (
          <ul className="lv-list lv-list-spaced">
            {data.outgoing.map((invitation) => (
              <li key={invitation.id} className="lv-row">
                <div className="lv-row-main">
                  <div className="lv-row-title-line">
                    <h3 className="lv-item-title">{invitation.title}</h3>
                    <RoleBadge role={invitation.role} />
                  </div>
                  <p className="lv-meta">
                    发给 @{invitation.to || '未知用户'} · 等待对方接受（尚未授权）
                  </p>
                </div>
                <div className="lv-actions">
                  <button
                    type="button"
                    className="lv-btn"
                    disabled={saving}
                    onClick={() => void respond(invitation, 'cancel')}
                  >
                    {pending === `${invitation.id}:cancel`
                      ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
                      : <X size={16} strokeWidth={1.7} aria-hidden="true" />}
                    取消邀请
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ReferencesView({
  library,
  liveTick,
  onRefresh,
  onOpenProject,
}: {
  library: Library;
  liveTick: number;
  onRefresh: () => Promise<void>;
  onOpenProject: (id: string) => Promise<void>;
}) {
  const mounted = useMountedRef();
  const baseId = useId();
  const actionRef = useRef(false);
  const refreshRef = useRef(false);
  const openingRef = useRef(false);
  const [targetId, setTargetId] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);

  useEffect(() => {
    setConfirmRemove(null);
  }, [liveTick]);

  const referenceRows = useMemo(() => {
    const byId = new Map(library.projects.map((project) => [project.id, project]));
    const seen = new Set<string>();
    const rows: Array<{ key: string; owner: Summary; source: Summary }> = [];
    for (const owner of library.projects) {
      if (owner.shared) continue;
      const ids = Array.isArray(owner.referenceIds) ? owner.referenceIds : [];
      for (const referencedId of ids) {
        if (typeof referencedId !== 'string' || !referencedId || referencedId === owner.id) continue;
        const key = `${owner.id}\u0000${referencedId}`;
        if (seen.has(key)) continue;
        const source = byId.get(referencedId);
        if (!source || source.shared || source.id === owner.id) continue;
        seen.add(key);
        rows.push({ key, owner, source });
      }
    }
    rows.sort((a, b) =>
      projectTitle(a.owner).localeCompare(projectTitle(b.owner), 'zh-CN') ||
      projectTitle(a.source).localeCompare(projectTitle(b.source), 'zh-CN'));
    return rows;
  }, [library.projects]);

  const visibleComplete = useMemo(
    () => library.projects.filter((project) => !project.shared),
    [library.projects],
  );
  const referenceRowLabels = useMemo(
    () => buildProjectLabels(visibleComplete, library.projects),
    [visibleComplete, library.projects],
  );
  const ownedProjects = useMemo(
    () => library.projects
      .filter((project) => !project.shared && project.role === 'owner')
      .sort((a, b) => projectTitle(a).localeCompare(projectTitle(b), 'zh-CN')),
    [library.projects],
  );
  const ownedProjectLabels = useMemo(
    () => buildProjectLabels(ownedProjects, library.projects),
    [ownedProjects, library.projects],
  );
  const effectiveTarget = ownedProjects.find((project) => project.id === targetId) ?? ownedProjects[0];
  const existingReferenceIds = useMemo(
    () => new Set(Array.isArray(effectiveTarget?.referenceIds) ? effectiveTarget.referenceIds : []),
    [effectiveTarget],
  );
  const sameTreeIds = useMemo(() => {
    if (!effectiveTarget) return new Set<string>();
    return projectTreeIds(effectiveTarget.id, visibleComplete);
  }, [effectiveTarget, visibleComplete]);
  const cycleSourceIds = useMemo(() => {
    const targetId = effectiveTarget?.id;
    if (!targetId) return new Set<string>();
    const reverse = new Map<string, string[]>();
    const addEdge = (from: string, to: string) => {
      const list = reverse.get(to);
      if (list) list.push(from);
      else reverse.set(to, [from]);
    };
    for (const project of library.projects) {
      if (project.shared) continue;
      if (project.parentId) addEdge(project.parentId, project.id);
      if (Array.isArray(project.referenceIds)) {
        for (const referencedId of project.referenceIds) {
          if (typeof referencedId !== 'string' || !referencedId) continue;
          addEdge(project.id, referencedId);
        }
      }
    }
    const reached = new Set<string>();
    const stack = [targetId];
    while (stack.length) {
      const current = stack.pop()!;
      if (reached.has(current)) continue;
      reached.add(current);
      for (const previous of reverse.get(current) ?? []) {
        if (!reached.has(previous)) stack.push(previous);
      }
    }
    reached.delete(targetId);
    return reached;
  }, [library.projects, effectiveTarget?.id]);
  const sourceCandidates = useMemo(() => {
    if (!effectiveTarget) return [];
    return library.projects
      .filter((project) =>
        !project.shared &&
        project.id !== effectiveTarget.id &&
        !existingReferenceIds.has(project.id) &&
        !sameTreeIds.has(project.id) &&
        !cycleSourceIds.has(project.id))
      .sort((a, b) => projectTitle(a).localeCompare(projectTitle(b), 'zh-CN'));
  }, [library.projects, effectiveTarget, existingReferenceIds, sameTreeIds, cycleSourceIds]);
  const sourceLabels = useMemo(
    () => buildProjectLabels(sourceCandidates, library.projects),
    [sourceCandidates, library.projects],
  );
  const effectiveSource = sourceCandidates.find((project) => project.id === sourceId) ?? sourceCandidates[0];

  const loadingLibrary = library.username === '' && library.projects.length === 0;
  const busyRefresh = refreshing || saving;

  async function manualRefresh() {
    if (refreshRef.current || actionRef.current) return;
    refreshRef.current = true;
    setRefreshing(true);
    setActionError('');
    try {
      await onRefresh();
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      refreshRef.current = false;
      if (mounted.current) setRefreshing(false);
    }
  }

  async function openProject(projectId: string, key: string) {
    if (openingRef.current || actionRef.current) return;
    openingRef.current = true;
    setActionError('');
    setOpeningKey(key);
    try {
      await onOpenProject(projectId);
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      openingRef.current = false;
      if (mounted.current) setOpeningKey(null);
    }
  }

  async function addReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionRef.current || !effectiveTarget || !effectiveSource) return;
    actionRef.current = true;
    setSaving(true);
    setNotice('');
    setActionError('');
    setConfirmRemove(null);
    try {
      await api<{ ok: true }>(
        `/projects/${encodeURIComponent(effectiveTarget.id)}/references`,
        { id: effectiveSource.id, remove: false },
      );
      if (!mounted.current) return;
      setSourceId('');
      setNotice('已添加引用。');
      try {
        await onRefresh();
      } catch (err) {
        if (mounted.current) setActionError(`引用已添加，但刷新列表失败：${problem(err)}`);
      }
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      actionRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  async function removeReference(ownerId: string, referencedId: string) {
    if (actionRef.current) return;
    actionRef.current = true;
    setSaving(true);
    setNotice('');
    setActionError('');
    try {
      await api<{ ok: true }>(
        `/projects/${encodeURIComponent(ownerId)}/references`,
        { id: referencedId, remove: true },
      );
      if (!mounted.current) return;
      setConfirmRemove(null);
      setNotice('已移除引用；来源行程未被删除。');
      try {
        await onRefresh();
      } catch (err) {
        if (mounted.current) setActionError(`引用已移除，但刷新列表失败：${problem(err)}`);
      }
    } catch (err) {
      if (mounted.current) setActionError(problem(err));
    } finally {
      actionRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return (
    <div className="library-views lv-wrap">
      {notice && <p role="status" className="lv-banner lv-banner-notice">{notice}</p>}
      {actionError && (
        <div role="alert" className="lv-banner lv-banner-error">
          <span>{actionError}</span>
        </div>
      )}

      {loadingLibrary ? (
        <p className="lv-loading" role="status">
          <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
          正在加载项目引用…
        </p>
      ) : (
        <>
          <section className="lv-section">
            <div className="lv-section-head">
              <h2 className="lv-section-title">
                <Link2 size={16} strokeWidth={1.7} aria-hidden="true" />可见项目引用
                <span className="lv-count">{referenceRows.length}</span>
              </h2>
              <button
                type="button"
                className="lv-btn lv-icon"
                aria-label="刷新项目引用"
                title="刷新项目引用"
                disabled={busyRefresh}
                onClick={() => void manualRefresh()}
              >
                <RefreshCw
                  size={16}
                  strokeWidth={1.7}
                  className={refreshing ? 'animate-spin' : undefined}
                  aria-hidden="true"
                />
              </button>
            </div>
            <p className="lv-desc">仅列出双方都可见的引用，引用方与来源均可打开。</p>

            {referenceRows.length === 0 ? (
              <p className="lv-empty">暂无可见的项目引用。</p>
            ) : (
              <ul className="lv-list">
                {referenceRows.map((row) => {
                  const ownerKey = `owner:${row.owner.id}`;
                  const sourceKey = `source:${row.source.id}`;
                  const ownerLabel = referenceRowLabels.get(row.owner.id) ?? projectTitle(row.owner);
                  const sourceLabel = referenceRowLabels.get(row.source.id) ?? projectTitle(row.source);
                  return (
                    <li key={row.key} className="lv-row">
                      <div className="lv-row-main">
                        <div className="lv-ref-pair">
                          <div className="lv-ref-end">
                            <span className="lv-ref-side">引用方</span>
                            <button
                              type="button"
                              className="lv-title-button"
                              disabled={openingKey !== null}
                              title={ownerLabel}
                              onClick={() => void openProject(row.owner.id, ownerKey)}
                              aria-label={`打开引用方项目 ${ownerLabel}`}
                            >
                              <span>{ownerLabel}</span>
                              {openingKey === ownerKey
                                ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
                                : <ExternalLink size={16} strokeWidth={1.7} aria-hidden="true" />}
                            </button>
                          </div>
                          <span className="lv-ref-arrow" aria-hidden="true">→</span>
                          <div className="lv-ref-end">
                            <span className="lv-ref-side">来源</span>
                            <button
                              type="button"
                              className="lv-title-button"
                              disabled={openingKey !== null}
                              title={sourceLabel}
                              onClick={() => void openProject(row.source.id, sourceKey)}
                              aria-label={`打开来源项目 ${sourceLabel}`}
                            >
                              <span>{sourceLabel}</span>
                              {openingKey === sourceKey
                                ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
                                : <ExternalLink size={16} strokeWidth={1.7} aria-hidden="true" />}
                            </button>
                          </div>
                        </div>
                      </div>
                      {row.owner.role === 'owner' && (
                        <div className="lv-actions">
                          {confirmRemove === row.key ? (
                            <>
                              <button
                                type="button"
                                className="lv-btn lv-btn-danger"
                                disabled={saving}
                                aria-label={`确认仅移除 ${ownerLabel} 对 ${sourceLabel} 的引用`}
                                onClick={() => void removeReference(row.owner.id, row.source.id)}
                              >
                                {saving
                                  ? <Loader2 size={16} strokeWidth={1.7} className="animate-spin" aria-hidden="true" />
                                  : <Check size={16} strokeWidth={1.7} aria-hidden="true" />}
                                确认仅移除引用
                              </button>
                              <button
                                type="button"
                                className="lv-btn"
                                disabled={saving}
                                onClick={() => setConfirmRemove(null)}
                              >
                                <X size={16} strokeWidth={1.7} aria-hidden="true" />取消
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="lv-btn"
                              disabled={saving}
                              aria-label={`移除 ${ownerLabel} 对 ${sourceLabel} 的引用`}
                              onClick={() => {
                                setConfirmRemove(row.key);
                                setNotice('');
                                setActionError('');
                              }}
                            >
                              <X size={16} strokeWidth={1.7} aria-hidden="true" />移除引用
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="lv-hint">
              移除引用只解除关联，不会删除引用方或来源行程。
            </p>
          </section>

          <section className="lv-section">
            <div className="lv-section-head">
              <h2 className="lv-section-title">
                <Link2 size={16} strokeWidth={1.7} aria-hidden="true" />添加引用
              </h2>
            </div>

            {ownedProjects.length === 0 ? (
              <p className="lv-empty">仅完整项目的所有者可以添加或移除引用。</p>
            ) : (
              <form className="lv-ref-form" onSubmit={addReference} aria-label="添加项目引用">
                <div className="lv-field">
                  <label className="lv-label" htmlFor={`${baseId}-ref-target`}>引用方（你拥有的完整项目）</label>
                  <select
                    id={`${baseId}-ref-target`}
                    className="lv-select"
                    value={effectiveTarget?.id ?? ''}
                    disabled={saving}
                    onChange={(event) => setTargetId(event.target.value)}
                  >
                    {ownedProjects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {ownedProjectLabels.get(project.id) ?? projectTitle(project)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lv-field">
                  <label className="lv-label" htmlFor={`${baseId}-ref-source`}>来源项目（可见完整项目）</label>
                  <select
                    id={`${baseId}-ref-source`}
                    className="lv-select"
                    value={effectiveSource?.id ?? ''}
                    disabled={saving || sourceCandidates.length === 0}
                    onChange={(event) => setSourceId(event.target.value)}
                  >
                    {sourceCandidates.length > 0 ? sourceCandidates.map((project) => (
                      <option key={project.id} value={project.id}>
                        {sourceLabels.get(project.id) ?? projectTitle(project)}
                      </option>
                    )) : (
                      <option value="">暂无可引用的其他行程</option>
                    )}
                  </select>
                </div>
                <button
                  type="submit"
                  className="lv-btn lv-btn-primary"
                  disabled={saving || !effectiveTarget || !effectiveSource}
                >
                  <Plus size={16} strokeWidth={1.7} aria-hidden="true" />添加引用
                </button>
              </form>
            )}
            {ownedProjects.length > 0 && sourceCandidates.length === 0 && (
              <p className="lv-hint">暂无可引用的其他行程</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function LibraryViews({
  view,
  library,
  liveTick,
  onRefresh,
  onOpenProject,
}: LibraryViewsProps) {
  switch (view) {
    case 'timeline':
      return <TimelineView library={library} onRefresh={onRefresh} onOpenProject={onOpenProject} />;
    case 'stats':
      return (
        <StatsView
          library={library}
          liveTick={liveTick}
          onRefresh={onRefresh}
          onOpenProject={onOpenProject}
        />
      );
    case 'wishes':
      return <WishesView liveTick={liveTick} />;
    case 'invites':
      return <InvitesView library={library} liveTick={liveTick} onRefresh={onRefresh} />;
    case 'references':
      return (
        <ReferencesView
          library={library}
          liveTick={liveTick}
          onRefresh={onRefresh}
          onOpenProject={onOpenProject}
        />
      );
    default:
      return null;
  }
}

export default LibraryViews;
