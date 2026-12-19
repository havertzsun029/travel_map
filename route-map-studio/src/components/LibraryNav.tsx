import { useEffect, useState } from 'react';
import {
  CalendarDays, Check, ChevronDown, ChevronRight, Compass, Download, ExternalLink, Footprints, GitBranch,
  Layers, Link2, Map as MapIcon, MapPin, Milestone, Palette, Plane, Route as RouteIcon, Share2, Shield, Users,
} from 'lucide-react';
import './library-nav.css';

export type MapTool = 'route' | 'style' | 'hud' | 'export';
export type LibraryViewId = 'timeline' | 'stats' | 'wishes' | 'invites' | 'references';
export type DashboardView =
  | 'owned' | 'shared' | 'legacy' | 'friends' | 'admin'
  | 'planning' | 'traveling' | 'completed' | 'children'
  | LibraryViewId | MapTool;

export type LibraryNavCounts = Partial<Record<DashboardView, number>>;

type NavGroupId = 'world' | 'projects' | 'collaboration' | 'creation';
type Icon = typeof MapIcon;

type Entry =
  | { kind: 'footprints'; label: string; icon: Icon; title?: string }
  | { kind: 'view'; view: DashboardView; label: string; icon: Icon; title?: string; count?: boolean };

type Group = { id: NavGroupId; label: string; icon: Icon; entries: Entry[] };

const GROUPS: Group[] = [
  {
    id: 'world', label: '我的世界', icon: Compass, entries: [
      { kind: 'footprints', label: '全球足迹', icon: Footprints, title: '打开全球足迹' },
      { kind: 'view', view: 'timeline', label: '旅行时间轴', icon: CalendarDays, title: '按日期查看旅行记录' },
      { kind: 'view', view: 'stats', label: '旅行统计', icon: Milestone, title: '查看旅行数据统计' },
      { kind: 'view', view: 'wishes', label: '愿望地点', icon: MapPin, title: '个人愿望清单' },
    ],
  },
  {
    id: 'projects', label: '旅行项目', icon: Layers, entries: [
      { kind: 'view', view: 'owned', label: '我的项目', icon: MapIcon, count: true, title: '本人完整项目' },
      { kind: 'view', view: 'planning', label: '规划中', icon: CalendarDays, count: true, title: '状态为规划中的本人项目' },
      { kind: 'view', view: 'traveling', label: '旅行中', icon: Plane, count: true, title: '状态为旅行中的本人项目' },
      { kind: 'view', view: 'completed', label: '已完成', icon: Check, count: true, title: '状态为已完成的本人项目' },
      { kind: 'view', view: 'children', label: '多级子项目', icon: GitBranch, count: true, title: '定位所有层级的子项目' },
    ],
  },
  {
    id: 'collaboration', label: '旅伴协作', icon: Users, entries: [
      { kind: 'view', view: 'friends', label: '好友列表', icon: Users, count: true, title: '好友与好友请求' },
      { kind: 'view', view: 'shared', label: '与我共享', icon: Share2, count: true, title: '他人共享给我的完整项目' },
      { kind: 'view', view: 'invites', label: '项目邀请', icon: ExternalLink, count: true, title: '收到的与发出的项目邀请' },
      { kind: 'view', view: 'references', label: '项目引用', icon: Link2, title: '查看项目引用关系' },
      { kind: 'view', view: 'legacy', label: '共享路段', icon: RouteIcon, count: true, title: '旧版单独共享路段' },
    ],
  },
  {
    id: 'creation', label: '地图创作', icon: Palette, entries: [
      { kind: 'view', view: 'route', label: '路线编辑', icon: RouteIcon, title: '打开已有项目的路线编辑工具' },
      { kind: 'view', view: 'style', label: '地图样式', icon: Palette, title: '打开已有项目的地图样式工具' },
      { kind: 'view', view: 'hud', label: '海报制作', icon: Layers, title: '打开已有项目的海报 HUD 工具' },
      { kind: 'view', view: 'export', label: '图片与矢量导出', icon: Download, title: '打开已有项目的 PNG / SVG 导出工具' },
    ],
  },
];

const ALL_VIEWS = new Set<string>([
  'owned', 'shared', 'legacy', 'friends', 'admin',
  'planning', 'traveling', 'completed', 'children',
  'timeline', 'stats', 'wishes', 'invites', 'references',
  'route', 'style', 'hud', 'export',
]);

export function isDashboardView(value: string | null): value is DashboardView {
  return value !== null && ALL_VIEWS.has(value);
}

export function isLibraryView(view: DashboardView): view is LibraryViewId {
  return view === 'timeline' || view === 'stats' || view === 'wishes'
    || view === 'invites' || view === 'references';
}

export function isMapToolView(view: DashboardView): view is MapTool {
  return view === 'route' || view === 'style' || view === 'hud' || view === 'export';
}

function groupForView(view: DashboardView): NavGroupId | null {
  if (view === 'timeline' || view === 'stats' || view === 'wishes') return 'world';
  if (view === 'owned' || view === 'planning' || view === 'traveling'
    || view === 'completed' || view === 'children') return 'projects';
  if (view === 'friends' || view === 'shared' || view === 'invites'
    || view === 'references' || view === 'legacy') return 'collaboration';
  if (isMapToolView(view)) return 'creation';
  return null;
}

export interface LibraryNavProps {
  view: DashboardView;
  onSelect: (view: DashboardView) => void;
  onOpenFootprints: () => void;
  isAdmin: boolean;
  counts?: LibraryNavCounts;
  highlightFriends?: boolean;
}

export function LibraryNav({
  view, onSelect, onOpenFootprints, isAdmin, counts = {}, highlightFriends = false,
}: LibraryNavProps) {
  const [expanded, setExpanded] = useState<Set<NavGroupId>>(() => {
    const next = new Set<NavGroupId>(['world', 'projects']);
    const activeGroup = groupForView(view);
    if (activeGroup) next.add(activeGroup);
    return next;
  });

  useEffect(() => {
    const group = groupForView(view);
    if (!group) return;
    setExpanded(previous => {
      if (previous.has(group)) return previous;
      const next = new Set(previous);
      next.add(group);
      return next;
    });
  }, [view]);

  function toggle(id: NavGroupId) {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return <nav aria-label="个人工作台" className="library-nav">
    {GROUPS.map(group => {
      const open = expanded.has(group.id);
      const Icon = group.icon;
      const groupBadge = group.id === 'collaboration' && counts.invites ? counts.invites : undefined;
      return <section key={group.id} className="library-nav-group">
        <button type="button" className="library-nav-group-toggle" aria-expanded={open}
          aria-controls={`library-group-${group.id}`} aria-label={group.label}
          title={`${open ? '折叠' : '展开'}${group.label}`}
          onClick={() => toggle(group.id)}>
          {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
          <Icon size={14} aria-hidden="true" />
          <span className="library-nav-group-label">{group.label}</span>
          {groupBadge !== undefined && <span className="library-nav-count">{groupBadge}</span>}
        </button>
        <div id={`library-group-${group.id}`} className="library-nav-items" hidden={!open}>
          {group.entries.map(entry => {
            const active = entry.kind === 'view' && entry.view === view;
            const Icon = entry.icon;
            const count = entry.kind === 'view' && entry.count ? counts[entry.view] : undefined;
            const alert = entry.kind === 'view' && entry.view === 'friends' && highlightFriends && Boolean(count);
            const isInvites = entry.kind === 'view' && entry.view === 'invites';
            const showCount = count !== undefined && (!isInvites || count > 0);
            return <button key={entry.kind === 'view' ? entry.view : entry.kind} type="button"
              className={`library-nav-item${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined} title={entry.title}
              onClick={() => {
                if (entry.kind === 'footprints') onOpenFootprints();
                else onSelect(entry.view);
              }}>
              <Icon size={15} aria-hidden="true" />
              <span className="library-nav-label">{entry.label}</span>
              {showCount && <span className={`library-nav-count${alert ? ' is-alert' : ''}`}>{count}</span>}
            </button>;
          })}
        </div>
      </section>;
    })}
    {isAdmin && <div className="library-admin">
      <button type="button" className={`library-nav-item${view === 'admin' ? ' is-active' : ''}`}
        aria-current={view === 'admin' ? 'page' : undefined} title="管理员控制台"
        onClick={() => onSelect('admin')}>
        <Shield size={15} aria-hidden="true" />
        <span className="library-nav-label">管理员控制台</span>
      </button>
    </div>}
  </nav>;
}
