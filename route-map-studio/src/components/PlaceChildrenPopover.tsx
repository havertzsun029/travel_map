import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Layers, Plus } from 'lucide-react';
import './place-children.css';

type PlaceChildProject = { id: string; title: string };

interface PlacePickerProps {
  id?: string;
  items: readonly PlaceChildProject[];
  canCreate: boolean;
  onOpen: (childId: string) => void;
  onCreate: () => void;
  onClose: () => void;
}

export const PlacePicker: React.FC<PlacePickerProps> = ({
  id,
  items,
  canCreate,
  onOpen,
  onCreate,
  onClose,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    first?.focus();
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    const menuItems = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []
    );
    if (menuItems.length === 0) return;
    event.preventDefault();
    const current = menuItems.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? menuItems.length - 1
          : current < 0
            ? event.key === 'ArrowUp'
              ? menuItems.length - 1
              : 0
            : event.key === 'ArrowDown'
              ? (current + 1) % menuItems.length
              : (current - 1 + menuItems.length) % menuItems.length;
    menuItems[nextIndex]?.focus();
  };

  return (
    <div
      ref={menuRef}
      id={id}
      className="rms-place-picker"
      role="menu"
      aria-label="子项目"
      onKeyDown={handleKeyDown}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      {items.map((item) => {
        const title = item.title || '未命名行程';
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            className="rms-place-picker-item"
            title={title}
            onClick={() => onOpen(item.id)}
          >
            <span className="rms-place-picker-item-title">{title}</span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </button>
        );
      })}
      {canCreate && (
        <>
          {items.length > 0 && <div className="rms-place-picker-sep" role="separator" />}
          <button
            type="button"
            role="menuitem"
            className="rms-place-picker-item is-create"
            onClick={onCreate}
          >
            <Plus size={16} aria-hidden="true" />
            <span className="rms-place-picker-item-title">新建子项目</span>
          </button>
        </>
      )}
    </div>
  );
};

interface PlaceContextToolbarProps {
  nodeId: string;
  nodeName: string;
  anchor: [number, number];
  anchorRadius?: number;
  viewportWidth: number;
  viewportHeight: number;
  childProjects: readonly PlaceChildProject[];
  canCreate: boolean;
  pickerOpen: boolean;
  onPickerOpenChange: (open: boolean) => void;
  onCreate: (nodeId: string) => void;
  onOpen: (childId: string) => void;
  onDismiss: () => void;
}

const EDGE_MARGIN = 8;
const ANCHOR_GAP = 10;

export const PlaceContextToolbar: React.FC<PlaceContextToolbarProps> = ({
  nodeId,
  nodeName,
  anchor,
  anchorRadius = 6,
  viewportWidth,
  viewportHeight,
  childProjects,
  canCreate,
  pickerOpen,
  onPickerOpenChange,
  onCreate,
  onOpen,
  onDismiss,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pickerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pickerId = useId();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const pickerOpenRef = useRef(pickerOpen);
  pickerOpenRef.current = pickerOpen;
  const callbacksRef = useRef({ onPickerOpenChange, onDismiss });
  callbacksRef.current = { onPickerOpenChange, onDismiss };

  const childCount = childProjects.length;
  const displayName = nodeName || '未命名地点';
  const singleChild = childCount === 1 ? childProjects[0] : null;
  const hasActions = childCount > 0 || canCreate;

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const measure = () => {
      const nextWidth = element.offsetWidth;
      const nextHeight = element.offsetHeight;
      setSize((previous) =>
        previous.width === nextWidth && previous.height === nextHeight
          ? previous
          : { width: nextWidth, height: nextHeight }
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [pickerOpen, childCount, canCreate, nodeId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable="true"], dialog, [role="dialog"]')
      ) {
        return;
      }
      if (pickerOpenRef.current) {
        event.preventDefault();
        callbacksRef.current.onPickerOpenChange(false);
        pickerTriggerRef.current?.focus();
      } else {
        event.preventDefault();
        callbacksRef.current.onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const availableWidth = Math.max(0, viewportWidth - EDGE_MARGIN * 2);
  const availableHeight = Math.max(0, viewportHeight - EDGE_MARGIN * 2);
  const width = Math.min(size.width, availableWidth);
  const height = Math.min(size.height, availableHeight);

  let left = anchor[0] - width / 2;
  left = Math.max(
    EDGE_MARGIN,
    Math.min(left, Math.max(EDGE_MARGIN, viewportWidth - EDGE_MARGIN - width))
  );

  let top = anchor[1] - anchorRadius - ANCHOR_GAP - height;
  if (top < EDGE_MARGIN) {
    const below = anchor[1] + anchorRadius + ANCHOR_GAP;
    top = below + height <= viewportHeight - EDGE_MARGIN ? below : EDGE_MARGIN;
  }
  top = Math.max(
    EDGE_MARGIN,
    Math.min(top, Math.max(EDGE_MARGIN, viewportHeight - EDGE_MARGIN - height))
  );

  return (
    <div
      ref={rootRef}
      className="rms-place-popover"
      role="group"
      aria-label={`${displayName} 的地点操作`}
      style={{
        left: Math.round(left),
        top: Math.round(top),
        maxWidth: availableWidth || undefined,
        maxHeight: availableHeight || undefined,
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <div className="rms-place-toolbar">
        <span className="rms-place-toolbar-name" title={displayName}>
          {displayName}
        </span>
        {hasActions && <span className="rms-place-toolbar-sep" aria-hidden="true" />}
        {childCount === 0 && canCreate && (
          <button
            type="button"
            className="rms-place-action"
            onClick={() => onCreate(nodeId)}
            aria-label={`为「${displayName}」新建子项目`}
            title="新建子项目"
          >
            <Plus size={16} aria-hidden="true" />
            <span>子项目</span>
          </button>
        )}
        {singleChild && (
          <button
            type="button"
            className="rms-place-action is-primary"
            onClick={() => {
              onPickerOpenChange(false);
              onOpen(singleChild.id);
            }}
            aria-label={`进入子项目：${singleChild.title || '未命名行程'}`}
            title={`进入项目：${singleChild.title || '未命名行程'}`}
          >
            <span>进入项目</span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </button>
        )}
        {singleChild && canCreate && (
          <button
            type="button"
            className="rms-place-icon-btn"
            onClick={() => onCreate(nodeId)}
            aria-label={`为「${displayName}」新建子项目`}
            title="新建子项目"
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        )}
        {childCount > 1 && (
          <button
            ref={pickerTriggerRef}
            type="button"
            className="rms-place-action"
            aria-haspopup="menu"
            aria-expanded={pickerOpen}
            aria-controls={pickerOpen ? pickerId : undefined}
            onClick={(event) => {
              event.stopPropagation();
              onPickerOpenChange(!pickerOpen);
            }}
            aria-label={`查看「${displayName}」的 ${childCount} 个子项目`}
            title={`子项目 (${childCount})`}
          >
            <Layers size={16} aria-hidden="true" />
            <span>子项目 ({childCount})</span>
          </button>
        )}
      </div>
      {pickerOpen && childCount > 1 && (
        <PlacePicker
          id={pickerId}
          items={childProjects}
          canCreate={canCreate}
          onOpen={(childId) => {
            onPickerOpenChange(false);
            onOpen(childId);
          }}
          onCreate={() => {
            onPickerOpenChange(false);
            onCreate(nodeId);
          }}
          onClose={() => {
            onPickerOpenChange(false);
            pickerTriggerRef.current?.focus();
          }}
        />
      )}
    </div>
  );
};
