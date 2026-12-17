import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Maximize2, Moon, MoreHorizontal, PanelLeft, Sun, Undo2 } from 'lucide-react';
import type { UiTheme } from '../theme';

interface TopBarProps {
  viewer: boolean;
  shared: boolean;
  title: string;
  onChangeTitle: (title: string) => void;
  leftOpen: boolean;
  onToggleLeft: () => void;
  onToggleZen: () => void;
  theme: UiTheme;
  onToggleTheme: () => void;
  onBack?: () => void;
  cloudStatus?: ReactNode;
  cloudActions?: ReactNode;
  canUndo: boolean;
  onUndo: () => void;
  onLoadSample: () => void;
  onClearAll: () => void;
  onSaveJson: () => void;
  onLoadJson: (file: File) => void;
}

export function TopBar({
  viewer, shared, title, onChangeTitle, leftOpen, onToggleLeft, onToggleZen,
  theme, onToggleTheme, onBack, cloudStatus, cloudActions, canUndo, onUndo, onLoadSample,
  onClearAll, onSaveJson, onLoadJson,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const themeLabel = theme === 'dark' ? '切换至日间主题' : '切换至夜间主题';

  useEffect(() => {
    if (!menuOpen) return;
    function closeOutside(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    window.addEventListener('mousedown', closeOutside);
    return () => window.removeEventListener('mousedown', closeOutside);
  }, [menuOpen]);

  function runFileAction(action: () => void) {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
    action();
  }

  return (
    <header className="z-50 flex h-11 shrink-0 items-center justify-between gap-1 border-b border-[var(--ui-border)] bg-[var(--ui-surface)] px-1 sm:gap-2 sm:px-2">
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {onBack && (
          <button className="studio-button studio-icon" title="我的行程" aria-label="我的行程" onClick={onBack}>
            <ArrowLeft size={16} />
          </button>
        )}
        <button className="studio-button studio-icon" title="展开/收起行程栏 [" aria-label="展开/收起行程栏"
          aria-expanded={leftOpen} aria-controls="studio-itinerary" onClick={onToggleLeft}>
          <PanelLeft size={16} />
        </button>
        {!onBack && <span className="hidden shrink-0 px-1 text-xs font-semibold sm:inline">RouteMap Studio</span>}
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--ui-border-strong)]" />
        <input
          type="text"
          aria-label="项目标题"
          value={title}
          readOnly={viewer}
          maxLength={256}
          onChange={(e) => onChangeTitle(e.target.value)}
          className="w-full min-w-0 max-w-60 truncate rounded-md border border-transparent bg-transparent px-1.5 py-1 text-xs font-medium placeholder:text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] focus:border-[var(--ui-border)] focus:bg-[var(--ui-surface-2)]"
          placeholder="未命名旅行路线"
        />
        {cloudStatus}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        {cloudActions}
        {!viewer && (
          <button className="studio-button studio-icon" title="撤销 (Ctrl/⌘+Z)" aria-label="撤销" onClick={onUndo} disabled={!canUndo}>
            <Undo2 size={16} />
          </button>
        )}
        <div ref={menuRef} className="relative" onKeyDown={(e) => {
          if (e.key !== 'Escape' || !menuOpen) return;
          e.stopPropagation();
          setMenuOpen(false);
          menuButtonRef.current?.focus();
        }}>
          <button ref={menuButtonRef} className="studio-button studio-icon" title="文件菜单" aria-label="文件菜单"
            aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            <MoreHorizontal size={17} />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 grid w-32 gap-0.5 rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] p-1 shadow-[var(--ui-shadow)]">
              {!viewer && !shared && <>
                <button className="studio-button justify-start" onClick={() => runFileAction(onClearAll)}>新建空白</button>
                <button className="studio-button justify-start" onClick={() => runFileAction(onLoadSample)}>加载示例</button>
              </>}
              <button className="studio-button justify-start" onClick={() => runFileAction(onSaveJson)}>导出 JSON</button>
              {!viewer && !shared && (
                <button className="studio-button justify-start" onClick={() => runFileAction(() => fileRef.current?.click())}>打开 JSON</button>
              )}
            </div>
          )}
          <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onLoadJson(file);
            e.target.value = '';
          }} />
        </div>
        <button className="studio-button studio-icon" title={themeLabel} aria-label={themeLabel} onClick={onToggleTheme}>
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="studio-button studio-icon" title="净空画布 (Tab)" aria-label="净空画布" onClick={onToggleZen}>
          <Maximize2 size={15} />
        </button>
      </div>
    </header>
  );
}
