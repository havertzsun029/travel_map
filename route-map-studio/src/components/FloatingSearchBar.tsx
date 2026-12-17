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
} from 'lucide-react';
import type { LngLat, SearchResult } from '../types';
import { searchPlaces } from '../engine/geocoding';

interface FloatingSearchBarProps {
  hidden?: boolean;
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
  const inputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Cmd/Ctrl + K focuses the map search bar immediately
  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.cloud-dialog[open]')) return;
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
        onPreviewResult(null);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [onPreviewResult]);

  // Debounced live autocomplete search biased to current viewport center
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setLoading(false);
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
          biasCenter,
          mapboxToken,
          signal: ctrl.signal,
        });
        if (!ctrl.signal.aborted) {
          setResults(list);
          setOpen(true);
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 280);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, mapboxToken]);

  const handleSelectAdd = (r: SearchResult, tier: 'major' | 'minor') => {
    onAddNodeFromSearch(r, tier);
    setQuery('');
    setResults([]);
    setOpen(false);
    onPreviewResult(null);
  };

  return (
    <div
      ref={containerRef}
      className="absolute top-3.5 left-1/2 -translate-x-1/2 z-[25] flex items-start gap-2 w-[min(520px,calc(100%-24px))]"
    >
      <div className="relative min-w-0 flex-1">
        <div className="flex items-center bg-[var(--ui-glass)] backdrop-blur-md border border-[var(--ui-border-strong)] focus-within:border-[var(--ui-primary)] rounded-md shadow-[var(--ui-shadow)] px-3 py-2 transition">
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
            onChange={(e) => setQuery(e.target.value)}
            placeholder="精准搜索地铁站 / 景点 / 地名，或粘贴经纬度 (⌘K)"
            className="w-full bg-transparent text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => {
                setQuery('');
                setResults([]);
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
              results.map((r) => (
                <div
                  key={r.id}
                  onMouseEnter={() => onPreviewResult(r)}
                  onMouseLeave={() => onPreviewResult(null)}
                  className="px-3 py-2.5 hover:bg-[var(--ui-surface-2)] transition flex items-center justify-between gap-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onFlyToResult(r)}
                    className="min-w-0 flex-1 text-left"
                    title="点击定位到该处查看位置"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-[var(--ui-text)] truncate">
                        {r.name}
                      </span>
                      {r.category && (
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
                    <button
                      type="button"
                      onClick={() => onFlyToResult(r)}
                      className="p-1.5 rounded-md bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-3)] border border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition"
                      title="仅定位查看"
                    >
                      <LocateFixed className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectAdd(r, 'major')}
                      className="px-2 py-1 rounded-md bg-[var(--ui-accent-soft)] hover:bg-[var(--ui-primary)] border border-[var(--ui-primary)] text-[var(--ui-primary)] hover:text-[var(--ui-primary-fg)] text-[11px] font-medium flex items-center gap-1 transition"
                      title="标记为主要目的地"
                    >
                      <Star className="w-3 h-3 fill-current" />
                      <span>主要</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectAdd(r, 'minor')}
                      className="px-2 py-1 rounded-md bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-3)] border border-[var(--ui-border-strong)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] text-[11px] flex items-center gap-1 transition"
                      title="标记为次要目的地"
                    >
                      <Circle className="w-2.5 h-2.5 fill-current" />
                      <span>次要</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Quick Reference Labels Toggle (Super handy for HK MTR/Streets pinning!) */}
      <button
        type="button"
        onClick={onToggleReferenceLabels}
        aria-pressed={showReferenceLabels}
        className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-md border text-xs backdrop-blur-md shadow-[var(--ui-shadow)] transition whitespace-nowrap ${
          showReferenceLabels
            ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
            : 'bg-[var(--ui-glass)] border-[var(--ui-border-strong)] text-[var(--ui-text)] hover:text-[var(--ui-text)] hover:border-[var(--ui-border-strong)]'
        }`}
        title="开启后在底图显示地铁站与区域参考名，方便精准打点（导出时建议关闭）"
      >
        {showReferenceLabels ? (
          <Eye className="w-3.5 h-3.5 text-[var(--ui-primary)]" />
        ) : (
          <EyeOff className="w-3.5 h-3.5 text-[var(--ui-text-muted)]" />
        )}
        <span>参考地名</span>
      </button>
    </div>
  );
};
