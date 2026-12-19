import { Compass, Map as MapIcon, Share2, Users } from 'lucide-react';
import './library-nav.css';

export type MapTool = 'route' | 'style' | 'hud' | 'export';
export type LibraryViewId = 'timeline' | 'stats' | 'wishes' | 'invites' | 'references';
export type DashboardView =
  | 'owned' | 'shared' | 'legacy' | 'friends' | 'admin'
  | 'planning' | 'traveling' | 'completed' | 'children'
  | LibraryViewId | MapTool;

export type LibraryNavCounts = Partial<Record<DashboardView, number>>;
export type WorkbenchSection = 'projects' | 'shared' | 'world' | 'companions' | 'tools' | 'admin';

type Icon = typeof MapIcon;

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

export function sectionForView(view: DashboardView): WorkbenchSection {
  if (view === 'owned' || view === 'planning' || view === 'traveling'
    || view === 'completed' || view === 'children') return 'projects';
  if (view === 'shared' || view === 'legacy') return 'shared';
  if (view === 'timeline' || view === 'stats' || view === 'wishes') return 'world';
  if (view === 'friends' || view === 'invites' || view === 'references') return 'companions';
  if (isMapToolView(view)) return 'tools';
  return 'admin';
}

const NAV_ITEMS: {
  section: Exclude<WorkbenchSection, 'tools' | 'admin'>;
  label: string;
  icon: Icon;
  target: DashboardView;
  title: string;
}[] = [
  { section: 'projects', label: '我的项目', icon: MapIcon, target: 'owned', title: '本人完整项目' },
  { section: 'shared', label: '与我共享', icon: Share2, target: 'shared', title: '他人共享给我的完整项目' },
  { section: 'world', label: '我的世界', icon: Compass, target: 'timeline', title: '旅行时间轴与旅行记录' },
  { section: 'companions', label: '旅伴', icon: Users, target: 'friends', title: '好友与项目邀请' },
];

export interface LibraryNavProps {
  view: DashboardView;
  onSelect: (view: DashboardView) => void;
  onOpenFootprints?: () => void;
  isAdmin?: boolean;
  counts?: LibraryNavCounts;
  highlightFriends?: boolean;
}

export function LibraryNav({
  view, onSelect, counts = {}, highlightFriends = false,
}: LibraryNavProps) {
  const section = sectionForView(view);
  const activeSection = section === 'tools' ? 'projects' : section;
  const companionPending = (counts.friends ?? 0) + (counts.invites ?? 0);

  return <nav aria-label="个人工作台" className="library-nav">
    {NAV_ITEMS.map(item => {
      const active = activeSection === item.section;
      const Icon = item.icon;
      const pending = item.section === 'companions' && companionPending > 0 ? companionPending : undefined;
      return <button key={item.section} type="button"
        className={`library-nav-item${active ? ' is-active' : ''}`}
        aria-label={item.label}
        aria-current={active ? 'page' : undefined}
        title={item.title}
        onClick={() => onSelect(item.target)}>
        <Icon size={16} strokeWidth={1.7} aria-hidden="true" />
        <span className="library-nav-label">{item.label}</span>
        {pending !== undefined && <span className={`library-nav-count${highlightFriends || pending > 0 ? ' is-alert' : ''}`}
          aria-hidden="true">{pending}</span>}
      </button>;
    })}
  </nav>;
}
