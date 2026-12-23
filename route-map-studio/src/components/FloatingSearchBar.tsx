import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Loader2,
  X,
  Star,
  Circle,
  LocateFixed,
  Eye,
  EyeOff,
  Crosshair,
} from 'lucide-react';
import type { LngLat, SearchResult } from '../types';
import { searchPlaces } from '../engine/geocoding';

interface FloatingSearchBarProps {
  hidden?: boolean;
  mobile?: boolean;
  focusSequence?: number;
  onFitRoute?: () => void;
  biasCenter: LngLat;
  mapboxToken: string;
  showReferenceLabels: boolean;
  onToggleReferenceLabels: () => void;
  onPreviewResult: (result: SearchResult | null) => void;
  onFlyToResult: (result: SearchResult) => void;
  onAddNodeFromSearch: (result: SearchResult, tier: 'major' | 'minor') => void;
}

export const FloatingSearchBar: React.FC<FloatingSearchBarProps> = ({
  hidden = false,
  mobile = false,
  focusSequence,
  onFitRoute,
  biasCenter,
  mapboxToken,
  showReferenceLabels,
  onToggleReferenceLabels,
  onPreviewResult,
  onFlyToResult,
  onAddNodeFromSearch,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [isComposing, setIsComposing] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastFocusSequence = useRef<number>();
  const biasRef = useRef(biasCenter);
  biasRef.current = biasCenter;

  useEffect(() => {
    if (hidden || focusSequence === undefined || lastFocusSequence.current === focusSequence) return;
    lastFocusSequence.current = focusSequence;
    inputRef.current?.focus({ preventScroll: true });
  }, [focusSequence, hidden]);

  // Cmd/Ctrl + K focuses the map search bar immediately
  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hidden]);

  useEffect(() => {
    if (hidden) {
      setOpen(false);
      onPreviewResult(null);
    }
  }, [hidden, onPreviewResult]);

  // Close dropdown on outside click
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
        onPreviewResult(null);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [onPreviewResult]);

  // Debounced live autocomplete search (paused during IME composition to avoid Nominatim rate limits)
  useEffect(() => {
    if (isComposing) return;
    const q = query.trim();
    if (!q) {
      setResults([]);
      setLoading(false);
      setActiveIndex(-1);
      onPreviewResult(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      try {
        const list = await searchPlaces(q, {
          biasCenter: biasRef.current,
          mapboxToken,
          signal: ctrl.signal,
        });
        if (!ctrl.signal.aborted) {
          setResults(list);
          setActiveIndex(list.length > 0 ? 0 : -1);
          setOpen(true);
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 320);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, mapboxToken, isComposing]);

  const handleSelectAdd = (r: SearchResult, tier: 'major' | 'minor') => {
    onAddNodeFromSearch(r, tier);
    setQuery('');
    setResults([]);
    setActiveIndex(-1);
    setOpen(false);
    if (mobile) inputRef.current?.blur();
    onPreviewResult(null);
  };

  const handleFlyTo = (result: SearchResult) => {
    if (mobile) {
      setOpen(false);
      inputRef.current?.blur();
    }
    onFlyToResult(result);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isComposing) return;
    if (e.key === 'Escape') {
      setOpen(false);
      setActiveIndex(-1);
      onPreviewResult(null);
      inputRef.current?.blur();
      return;
    }
    if (!open || results.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % results.length;
      setActiveIndex(next);
      onPreviewResult(results[next]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const next = (activeIndex - 1 + results.length) % results.length;
      setActiveIndex(next);
      onPreviewResult(results[next]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[activeIndex >= 0 ? activeIndex : 0];
      if (!target) return;
      if (e.altKey) {
        handleFlyTo(target);
      } else {
        handleSelectAdd(target, e.shiftKey ? 'major' : 'minor');
      }
    }
  };

  return (
    <div
      ref={containerRef}
      className={`absolute left-1/2 -translate-x-1/2 z-[25] flex items-start gap-2 w-[min(520px,calc(100%-24px))] ${mobile ? 'top-2' : 'top-3.5'}`}
    >
      <div className="relative min-w-0 flex-1">
        <div className={`flex items-center bg-[var(--ui-glass)] backdrop-blur-md border border-[var(--ui-border-strong)] focus-within:border-[var(--ui-primary)] rounded-md shadow-[var(--ui-shadow)] px-3 py-2 transition ${mobile ? 'min-h-11' : ''}`}>
          {loading ? (
            <Loader2 className="w-4 h-4 text-[var(--ui-primary)] animate-spin shrink-0 mr-2" />
          ) : (
            <Search className="w-4 h-4 text-[var(--ui-text-muted)] shrink-0 mr-2" />
          )}
          <input
            ref={inputRef}
            type="text"
            aria-label="搜索地点或经纬度"
            value={query}
            onFocus={() => {
              if (results.length > 0) setOpen(true);
            }}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={(e) => {
              setIsComposing(false);
              setQuery(e.currentTarget.value);
            }}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={mobile ? '搜索地点或坐标' : '搜索地铁站 / 景点 / 机场，或粘贴经纬度 (⌘K · ↑↓选定 · Enter添加)'}
            className={`w-full bg-transparent ${mobile ? 'text-base' : 'text-xs'} text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none`}
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => {
                setQuery('');
                setResults([]);
                setActiveIndex(-1);
                onPreviewResult(null);
              }}
              className="p-0.5 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition ml-1"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Live Autocomplete Results */}
        {open && query.trim() && (
          <div className="mt-1.5 rounded-md bg-[var(--ui-glass)] backdrop-blur-xl border border-[var(--ui-border)] shadow-[var(--ui-shadow)] overflow-hidden max-h-80 overflow-y-auto divide-y divide-[var(--ui-border)]">
            {results.length === 0 && !loading ? (
              <div className="px-4 py-4 text-xs text-[var(--ui-text-muted)] text-center">
                未找到匹配地点，可尝试输入英文/繁体地名，或直接粘贴坐标（如 22.2819, 114.1588）
              </div>
            ) : (
              results.map((r, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <div
                    key={r.id}
                    onMouseEnter={() => {
                      setActiveIndex(idx);
                      onPreviewResult(r);
                    }}
                    onMouseLeave={() => onPreviewResult(null)}
                    className={`px-3 py-2.5 transition flex items-center justify-between gap-2.5 ${
                      isActive ? 'bg-[var(--ui-surface-2)]' : 'hover:bg-[var(--ui-surface-2)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleFlyTo(r)}
                      className="min-w-0 flex-1 text-left"
                      title="点击定位到该处查看位置"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-[var(--ui-text)] truncate">
                          {r.name}
                        </span>
                        {r.category && !mobile && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-[var(--ui-surface-3)] text-[var(--ui-primary)] shrink-0">
                            {r.category}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-[var(--ui-text-muted)] truncate mt-0.5">
                        {r.displayName}
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {!mobile && <button
                        type="button"
                        onClick={() => handleFlyTo(r)}
                        className="p-1.5 rounded-md bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-3)] border border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition"
                        title="仅定位查看 (Alt+Enter)"
                      >
                        <LocateFixed className="w-3.5 h-3.5" />
                      </button>}
                      <button
                        type="button"
                        onClick={() => handleSelectAdd(r, 'major')}
                        className="px-2 py-1 rounded-md bg-[var(--ui-accent-soft)] hover:bg-[var(--ui-accent-soft)] border border-[var(--ui-primary)] text-[var(--ui-primary)] text-[11px] font-medium flex items-center gap-1 transition"
                        title="标记为主要目的地 (Shift+Enter)"
                      >
                        <Star className="w-3 h-3 fill-current" />
                        <span>主要</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectAdd(r, 'minor')}
                        className="px-2 py-1 rounded-md bg-[var(--ui-surface-3)] hover:bg-[var(--ui-surface-3)] border border-[var(--ui-border)] text-[var(--ui-text)] text-[11px] flex items-center gap-1 transition"
                        title="标记为次要目的地 (Enter)"
                      >
                        <Circle className="w-2.5 h-2.5 fill-current" />
                        <span>次要</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Quick Reference Labels Toggle */}
      <button
        type="button"
        onClick={onToggleReferenceLabels}
        aria-pressed={showReferenceLabels}
        aria-label={mobile ? '参考地名' : undefined}
        className={`shrink-0 flex items-center justify-center gap-1.5 rounded-md border text-xs backdrop-blur-md shadow-[var(--ui-shadow)] transition whitespace-nowrap ${mobile ? 'size-11' : 'px-3 py-2'} ${
          showReferenceLabels
            ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
            : 'bg-[var(--ui-glass)] border-[var(--ui-border-strong)] text-[var(--ui-text)] hover:text-[var(--ui-text)] hover:border-[var(--ui-border-strong)]'
        }`}
        title="开启后在底图显示地铁站与区域参考名，方便精准打点（导出时会自动隐藏）"
      >
        {showReferenceLabels ? (
          <Eye className="w-3.5 h-3.5 text-[var(--ui-primary)]" />
        ) : (
          <EyeOff className="w-3.5 h-3.5 text-[var(--ui-text-muted)]" />
        )}
        {!mobile && <span>参考地名</span>}
      </button>
      {onFitRoute && (
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            inputRef.current?.blur();
            onPreviewResult(null);
            onFitRoute();
          }}
          aria-label="查看全路线"
          title="查看全路线"
          className="grid size-11 shrink-0 place-items-center rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-glass)] text-[var(--ui-text)] shadow-[var(--ui-shadow)] backdrop-blur-md"
        >
          <Crosshair className="size-4" />
        </button>
      )}
    </div>
  );
};
