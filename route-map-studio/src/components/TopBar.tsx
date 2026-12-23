import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Maximize2, Moon, MoreHorizontal, PanelLeft, Redo2, Sun, Undo2 } from 'lucide-react';
import type { UiTheme } from '../theme';

interface TopBarProps {
  mobile?: boolean;
  onLayout?: () => void;
  onLayers?: () => void;
  viewer: boolean;
  shared: boolean;
  collaborative?: boolean;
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
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onLoadSample: () => void;
  onClearAll: () => void;
  onSaveJson: () => void;
  onOpenImportModal: () => void;
}

export function TopBar({
  mobile, onLayout, onLayers, viewer, shared, collaborative = false, title, onChangeTitle, leftOpen, onToggleLeft, onToggleZen,
  theme, onToggleTheme, onBack, cloudStatus, cloudActions, canUndo, onUndo, onLoadSample,
  onClearAll, onSaveJson, onOpenImportModal, canRedo, onRedo,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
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
    <header className="rms-topbar z-50">
      <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1">
        {onBack && (
          <button className="studio-button studio-icon" title="我的行程" aria-label="我的行程" onClick={onBack}>
            <ArrowLeft size={16} />
          </button>
        )}
        {!mobile && <button className="studio-button studio-icon" title="展开/收起行程栏 [" aria-label="展开/收起行程栏"
          aria-expanded={leftOpen} aria-controls="studio-itinerary" onClick={onToggleLeft}>
          <PanelLeft size={16} />
        </button>}
        {!onBack && <span className="rms-brand hidden shrink-0 md:inline">RouteMap Studio</span>}
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--ui-border-strong)]" />
        <input
          type="text"
          aria-label="项目标题"
          value={title}
          readOnly={viewer}
          maxLength={256}
          onChange={(e) => onChangeTitle(e.target.value)}
          className="rms-title-input truncate"
          placeholder="未命名旅行路线"
        />
        {cloudStatus}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        {!mobile && cloudActions}
        {!viewer && (
          <button className="studio-button studio-icon" title="撤销 (Ctrl/⌘+Z)" aria-label="撤销" onClick={onUndo} disabled={!canUndo}>
            <Undo2 size={16} />
          </button>
        )}
        {!mobile && !viewer && !shared && !collaborative && (
          <button className="studio-button studio-icon" title="重做 (Ctrl/⌘+Shift+Z)" aria-label="重做" onClick={onRedo} disabled={!canRedo}>
            <Redo2 size={16} />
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
            <MoreHorizontal size={16} />
          </button>
          {menuOpen && (
            <div className="rms-file-menu">
              {onLayout && <button className="studio-button" onClick={() => runFileAction(onLayout)}>
                {mobile ? '切换至桌面布局' : '恢复手机布局'}
              </button>}
              {mobile && <>
                {onLayers && !viewer && <button className="studio-button" onClick={() => runFileAction(onLayers)}>图层与引用</button>}
                <div className="phone-cloud" onClick={() => setMenuOpen(false)}>{cloudActions}</div>
                <button className="studio-button" onClick={() => runFileAction(onToggleTheme)}>{themeLabel}</button>
                <button className="studio-button" onClick={() => runFileAction(onToggleZen)}>净空画布</button>
                {canRedo && <button className="studio-button" onClick={() => runFileAction(onRedo)}>重做</button>}
              </>}
              {!viewer && !shared && <>
                <button className="studio-button justify-start" onClick={() => runFileAction(onClearAll)}>新建空白</button>
                <button className="studio-button justify-start" onClick={() => runFileAction(onLoadSample)}>加载示例</button>
              </>}
              <button className="studio-button justify-start" onClick={() => runFileAction(onSaveJson)}>导出 JSON</button>
              {!viewer && !shared && (
                <button className="studio-button justify-start" onClick={() => runFileAction(onOpenImportModal)}>导入</button>
              )}
            </div>
          )}
        </div>
        {!mobile && <><button className="studio-button studio-icon" title={themeLabel} aria-label={themeLabel} onClick={onToggleTheme}>
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="studio-button studio-icon" title="净空画布 (Tab)" aria-label="净空画布" onClick={onToggleZen}>
          <Maximize2 size={16} />
        </button></>}
      </div>
    </header>
  );
}
