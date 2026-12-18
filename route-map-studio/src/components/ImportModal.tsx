import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  FolderOpen,
  Layers,
  Route,
  ListPlus,
  Loader2,
  Upload,
} from 'lucide-react';
import type { RouteMode } from '../types';
import { ROUTE_MODE_META, ROUTE_MODE_ORDER } from '../presets/mapStyle';

type ImportTab = 'open' | 'merge' | 'track' | 'batch';

interface ImportModalProps {
  open: boolean;
  defaultRouteMode: RouteMode;
  onClose: () => void;
  onOpenProjectFile: (file: File) => Promise<void>;
  onMergeProjectFiles: (
    files: File[],
    options: { appendDays: boolean; dedupeNearbyStops: boolean }
  ) => Promise<void>;
  onImportTrackFiles: (files: File[], mode: RouteMode) => Promise<void>;
  onBatchImportPlaces: (
    rawText: string,
    options: { mode: RouteMode; autoConnect: boolean },
    onProgress: (done: number, total: number, currentName: string) => void
  ) => Promise<void>;
}

const TABS: Array<{ id: ImportTab; label: string; icon: React.ReactNode }> = [
  { id: 'open', label: '打开工程', icon: <FolderOpen className="w-3.5 h-3.5" /> },
  { id: 'merge', label: '合并工程', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 'track', label: '轨迹文件', icon: <Route className="w-3.5 h-3.5" /> },
  { id: 'batch', label: '批量地名', icon: <ListPlus className="w-3.5 h-3.5" /> },
];

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  defaultRouteMode,
  onClose,
  onOpenProjectFile,
  onMergeProjectFiles,
  onImportTrackFiles,
  onBatchImportPlaces,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<ImportTab>('open');
  const [appendDays, setAppendDays] = useState(true);
  const [dedupeNearbyStops, setDedupeNearbyStops] = useState(true);
  const [trackMode, setTrackMode] = useState<RouteMode>('road');
  const [batchText, setBatchText] = useState('');
  const [batchMode, setBatchMode] = useState<RouteMode>(defaultRouteMode);
  const [batchConnect, setBatchConnect] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; name: string } | null>(
    null
  );

  useEffect(() => {
    if (open) dialogRef.current?.showModal();
  }, [open]);

  if (!open) return null;

  const handleBatchSubmit = async () => {
    if (!batchText.trim() || busy) return;
    setBusy(true);
    setProgress({ done: 0, total: 1, name: '解析地名列表…' });
    try {
      await onBatchImportPlaces(
        batchText,
        { mode: batchMode, autoConnect: batchConnect },
        (done, total, name) => setProgress({ done, total, name })
      );
      setBatchText('');
      onClose();
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="studio-import-title"
      className="m-auto w-[min(92vw,28rem)] bg-transparent p-0 text-[var(--ui-text)] backdrop:bg-black/65 backdrop:backdrop-blur-sm"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="w-full rounded-xl bg-[var(--ui-surface)] border border-[var(--ui-border)] shadow-[var(--ui-shadow)] overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--ui-border)] flex items-center justify-between">
          <h2 id="studio-import-title" className="text-xs font-medium">导入工程与批量建图</h2>
          <button
            type="button"
            aria-label="关闭导入"
            disabled={busy}
            onClick={onClose}
            className="p-1 rounded-md text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-surface-3)] transition disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Minimal 4-Tab Bar */}
        <div className="grid grid-cols-4 border-b border-[var(--ui-border)] bg-[var(--ui-surface-2)] text-[11px]">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              disabled={busy}
              onClick={() => setTab(t.id)}
              className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
                tab === t.id
                  ? 'border-[var(--ui-primary)] text-[var(--ui-primary)] bg-[var(--ui-surface-2)] font-medium'
                  : 'border-transparent text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="p-4 space-y-3 text-xs">
          {tab === 'open' && (
            <div className="space-y-3">
              <p className="text-[11px] text-[var(--ui-text-muted)] leading-relaxed">
                打开已保存的 <code className="text-[var(--ui-text)]">.json</code> 工程文件，替换当前画布内容（向下兼容所有旧版工程）。
              </p>
              <label className="flex flex-col items-center justify-center gap-2 py-8 rounded-xl border border-dashed border-[var(--ui-border)] hover:border-[var(--ui-primary)] bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-2)] cursor-pointer transition">
                <Upload className="w-5 h-5 text-[var(--ui-primary)]" />
                <span className="text-xs text-[var(--ui-text)]">点击选择工程文件 (.json)</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setBusy(true);
                    try {
                      await onOpenProjectFile(file);
                      onClose();
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </label>
            </div>
          )}

          {tab === 'merge' && (
            <div className="space-y-3">
              <p className="text-[11px] text-[var(--ui-text-muted)] leading-relaxed">
                选择一个或多个 <code className="text-[var(--ui-text)]">.json</code> 工程合并叠加入当前地图，适合制作年度足迹或跨区域合集。
              </p>
              <div className="space-y-1.5 text-[11px]">
                <label className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--ui-surface-2)] border border-[var(--ui-border)] text-[var(--ui-text)] cursor-pointer">
                  <span>顺延行程天数（自动接在当前最大天数后）</span>
                  <input
                    type="checkbox"
                    checked={appendDays}
                    onChange={(e) => setAppendDays(e.target.checked)}
                    className="accent-[var(--ui-primary)]"
                  />
                </label>
                <label className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--ui-surface-2)] border border-[var(--ui-border)] text-[var(--ui-text)] cursor-pointer">
                  <span>自动合并同名且相邻站点</span>
                  <input
                    type="checkbox"
                    checked={dedupeNearbyStops}
                    onChange={(e) => setDedupeNearbyStops(e.target.checked)}
                    className="accent-[var(--ui-primary)]"
                  />
                </label>
              </div>
              <label className="flex flex-col items-center justify-center gap-2 py-6 rounded-xl border border-dashed border-[var(--ui-border)] hover:border-[var(--ui-primary)] bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-2)] cursor-pointer transition">
                <Layers className="w-5 h-5 text-[var(--ui-primary)]" />
                <span className="text-xs text-[var(--ui-text)]">选择要合并的 .json（可多选）</span>
                <input
                  type="file"
                  multiple
                  accept=".json,application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    if (files.length === 0) return;
                    setBusy(true);
                    try {
                      await onMergeProjectFiles(files, { appendDays, dedupeNearbyStops });
                      onClose();
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </label>
            </div>
          )}

          {tab === 'track' && (
            <div className="space-y-3">
              <p className="text-[11px] text-[var(--ui-text-muted)] leading-relaxed">
                直接导入户外/导航导出的 <code className="text-[var(--ui-text)]">.gpx / .kml / .geojson</code> 轨迹，自动生成发光有机曲线与起终点。
              </p>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--ui-text-muted)]">导入轨迹的线型模式</span>
                <select
                  value={trackMode}
                  onChange={(e) => setTrackMode(e.target.value as RouteMode)}
                  className="bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-md px-2.5 py-1 text-[var(--ui-text)] focus:outline-none focus:border-[var(--ui-primary)]"
                >
                  {(['road', 'walking', 'rail', 'transit'] as RouteMode[]).map((m) => (
                    <option key={m} value={m}>
                      {ROUTE_MODE_META[m].label}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex flex-col items-center justify-center gap-2 py-6 rounded-xl border border-dashed border-[var(--ui-border)] hover:border-[var(--ui-primary)] bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-2)] cursor-pointer transition">
                <Route className="w-5 h-5 text-[var(--ui-primary)]" />
                <span className="text-xs text-[var(--ui-text)]">选择轨迹文件（可多选）</span>
                <input
                  type="file"
                  multiple
                  accept=".gpx,.kml,.geojson,.json"
                  className="hidden"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = '';
                    if (files.length === 0) return;
                    setBusy(true);
                    try {
                      await onImportTrackFiles(files, trackMode);
                      onClose();
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </label>
            </div>
          )}

          {tab === 'batch' && (
            <div className="space-y-3">
              <p className="text-[11px] text-[var(--ui-text-muted)] leading-relaxed">
                粘贴行程地名清单（一行一个或用 <code className="text-[var(--ui-text)]">-&gt;</code> 分隔，支持 <code className="text-[var(--ui-text)]">D1:</code> 天数前缀），将依次自动地理编码并连线。
              </p>
              <textarea
                rows={5}
                value={batchText}
                disabled={busy}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={'D1: 仁川机场 -> 首尔\nD2: 大邱\nD3: 釜山 -> 海云台'}
                className="w-full bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-xl p-2.5 text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none focus:border-[var(--ui-primary)] resize-none leading-relaxed"
              />

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={batchConnect}
                    disabled={busy}
                    onChange={(e) => setBatchConnect(e.target.checked)}
                    className="accent-[var(--ui-primary)]"
                  />
                  <span>自动顺序连线</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <span className="text-[var(--ui-text-muted)]">交通</span>
                  <select
                    value={batchMode}
                    disabled={busy}
                    onChange={(e) => setBatchMode(e.target.value as RouteMode)}
                    className="bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-md px-2 py-1 text-[var(--ui-text)] focus:outline-none focus:border-[var(--ui-primary)]"
                  >
                    {ROUTE_MODE_ORDER.map((m) => (
                      <option key={m} value={m}>
                        {ROUTE_MODE_META[m].shortLabel}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {progress && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-[var(--ui-primary)]">
                    <span className="flex items-center gap-1.5 truncate">
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      <span className="truncate">正在解析：{progress.name}</span>
                    </span>
                    <span className="font-mono shrink-0">
                      {progress.done}/{progress.total}
                    </span>
                  </div>
                  <div className="h-1 rounded-full bg-[var(--ui-surface-3)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--ui-accent-soft)] transition-all"
                      style={{
                        width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                disabled={busy || !batchText.trim()}
                onClick={handleBatchSubmit}
                className="w-full py-2 rounded-lg bg-[var(--ui-accent-soft)] hover:bg-[var(--ui-accent-soft)] text-[var(--ui-text-muted)] font-medium text-xs transition disabled:opacity-45"
              >
                {busy ? '正在批量定位并生成路线…' : '开始批量导入'}
              </button>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
};
