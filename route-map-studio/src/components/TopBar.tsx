import React from 'react';
import {
  Compass,
  FolderOpen,
  Save,
  Sparkles,
  FilePlus2,
  Undo2,
} from 'lucide-react';

interface TopBarProps {
  viewer: boolean;
  shared: boolean;
  title: string;
  onChangeTitle: (t: string) => void;
  canUndo: boolean;
  onUndo: () => void;
  onLoadSample: () => void;
  onClearAll: () => void;
  onSaveJson: () => void;
  onLoadJson: (file: File) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  viewer,
  shared,
  title,
  onChangeTitle,
  canUndo,
  onUndo,
  onLoadSample,
  onClearAll,
  onSaveJson,
  onLoadJson,
}) => {
  return (
    <header className="h-12 bg-[#0e0e11] border-b border-zinc-800/85 px-4 flex items-center justify-between shrink-0 z-20">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-200/20 to-amber-500/10 border border-amber-300/35 flex items-center justify-center">
            <Compass className="w-4 h-4 text-amber-200" />
          </div>
          <span className="brand-text text-xs font-semibold tracking-wider text-zinc-200 uppercase hidden sm:inline">
            RouteMap Studio <span className="text-amber-300">v2.2</span>
          </span>
        </div>

        <span className="text-zinc-700">/</span>

        <input
          type="text"
          value={title}
          readOnly={viewer}
          maxLength={256}
          onChange={(e) => onChangeTitle(e.target.value)}
          className="bg-transparent text-xs text-zinc-100 font-medium px-2 py-1 rounded hover:bg-zinc-900 focus:bg-zinc-900 focus:outline-none border border-transparent focus:border-zinc-700 w-48 sm:w-60 truncate"
          placeholder="未命名旅行路线"
        />
      </div>

      <div className="flex items-center gap-1.5">
        {!viewer && (
          <button
            onClick={onUndo}
            disabled={!canUndo}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-zinc-300 hover:text-white hover:bg-zinc-800/80 disabled:opacity-35 disabled:pointer-events-none transition"
            title="撤销 (Cmd+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">撤销</span>
          </button>
        )}

        {!viewer && !shared && <div className="w-px h-4 bg-zinc-800 mx-1" />}

        {!shared && (
          <>
            <button
              onClick={onClearAll}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-zinc-300 hover:text-white hover:bg-zinc-800/80 transition"
              title="新建空白画布"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>新建</span>
            </button>

            <button
              onClick={onLoadSample}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-amber-200/90 hover:text-amber-100 hover:bg-amber-300/10 transition"
              title="载入香港三日多交通示例路线"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>示例</span>
            </button>
          </>
        )}

        <div className="w-px h-4 bg-zinc-800 mx-1" />

        <button
          onClick={onSaveJson}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-zinc-300 hover:text-white hover:bg-zinc-800/80 transition"
          title="保存工程文件 (.json)"
        >
          <Save className="w-3.5 h-3.5" />
          <span>导出 JSON</span>
        </button>

        {!shared && (
          <label
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs text-zinc-300 hover:text-white hover:bg-zinc-800/80 cursor-pointer transition"
            title="读取工程文件 (.json)"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>打开</span>
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onLoadJson(f);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </div>
    </header>
  );
};
