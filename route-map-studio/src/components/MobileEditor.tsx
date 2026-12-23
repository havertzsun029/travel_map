import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Download, ListOrdered, MapPin, Palette, Plus, Route, Search, X } from 'lucide-react';
import type { InspectorGroup } from './RightPanel';
import './mobile-editor.css';

export type Sheet = InspectorGroup | 'trip' | 'add' | null;
export type MobileCommand = 'point' | 'connect' | 'search' | 'fit' | 'labels';
const titles = { trip:'行程', add:'添加', object:'编辑详情', layers:'图层', hud:'设计', style:'设计', typography:'设计', export:'导出成品' };

export function usePhoneLayout() {
  const [phone, setPhone] = useState(() => window.matchMedia('(max-width: 599px)').matches);
  useLayoutEffect(() => {
    const query = window.matchMedia('(max-width: 599px)');
    const update = () => setPhone(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return phone;
}

interface DockProps {
  sheet: Sheet;
  open: (next: Sheet) => void;
  command: (type: MobileCommand) => void;
  onMove?: () => void;
  onHeight: (px: number) => void;
  viewer: boolean;
  count: number;
  day: number | null;
  children: ReactNode;
}

export function MobileDock({sheet, open, command, onMove, onHeight, viewer, count, day, children}: DockProps) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<number>();
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => { setExpanded(false); }, [sheet]);
  useLayoutEffect(() => {
    const el = ref.current!;
    const update = () => onHeight(el.offsetHeight);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, [onHeight]);
  const design = sheet === 'hud' || sheet === 'style' || sheet === 'typography';
  return <div ref={ref} className="phone-dock" data-sheet={sheet ?? 'closed'} data-expanded={expanded}>
    <div className="phone-grip"
      onPointerDown={e => {
        if ((e.target as Element).closest('button')) return;
        start.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerCancel={() => {start.current = undefined;}}
      onPointerUp={e => {
        if (start.current === undefined) return;
        const dy = e.clientY - start.current;
        start.current = undefined;
        if (dy > 32) expanded ? setExpanded(false) : open(null);
        else if (dy < -32 || Math.abs(dy) < 6) sheet ? setExpanded(!expanded) : open('trip');
      }}>
      {sheet && <>
        <button aria-label={expanded ? '缩小面板' : '展开面板'} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown/> : <ChevronUp/>}
        </button>
        <strong>{titles[sheet]}</strong>
        {onMove && <button onClick={onMove}>移动</button>}
        {design && <button className="phone-next" onClick={() => open('export')}>导出</button>}
        <button aria-label="收起面板" onClick={() => open(null)}><X/></button>
      </>}
    </div>
    {!sheet ? <nav aria-label="地图操作">
      <button onClick={() => open('trip')}><ListOrdered/>{day ? '第 '+day+' 天' : '行程'} · {count} 站</button>
      {!viewer && <>
        <button className="phone-primary" onClick={() => open('add')}><Plus/>添加</button>
        <button onClick={() => open('hud')}><Palette/>设计</button>
        <button onClick={() => open('export')}><Download/>导出</button>
      </>}
    </nav> : sheet === 'add' ? <div className="phone-add">
      <button onClick={() => command('search')}><Search/>搜索地点</button>
      <button onClick={() => command('point')}><MapPin/>地图选点</button>
      <button onClick={() => command('connect')}><Route/>连接已有地点</button>
    </div> : children}
  </div>;
}
