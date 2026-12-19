import React, { useState } from 'react';
import {
  Download,
  FileCode2,
  Palette,
  Sliders,
  Map as MapIcon,
  Type,
  Upload,
  KeyRound,
  Loader2,
  Crop,
  LayoutTemplate,
  Plus,
  ChevronRight,
  X,
} from 'lucide-react';
import type {
  AspectRatio,
  CustomThemePreset,
  HudCorner,
  HudFontPreference,
  MapHudConfig,
  StyleConfig,
} from '../types';
import { FONT_PRESETS, THEME_PRESETS } from '../presets/mapStyle';
import type { CropRect } from '../engine/exporter';

const GROUPS = [
  { id: 'hud', title: '画幅与图例', Icon: LayoutTemplate },
  { id: 'style', title: '风格与光效', Icon: Sliders },
  { id: 'typography', title: '排版与底图', Icon: Type },
  { id: 'export', title: '导出成品', Icon: Download },
] as const;

export type InspectorGroup = (typeof GROUPS)[number]['id'];

interface RightPanelProps {
  zenMode: boolean;
  activeGroup: InspectorGroup | null;
  onChangeGroup: (group: InspectorGroup | null) => void;
  styleConfig: StyleConfig;
  cropRect: CropRect;
  customThemes: CustomThemePreset[];
  customFonts: string[];
  onChangeStyle: (patch: Partial<StyleConfig>) => void;
  onChangeHud: (patch: Partial<MapHudConfig>) => void;
  onSaveCustomTheme: (name: string) => void;
  onDeleteCustomTheme: (id: string) => void;
  onExportPng: (scale: number) => Promise<void>;
  onExportSvg: (includeBasemap: boolean) => Promise<void>;
  onUploadFont: (file: File) => Promise<void>;
  onRemoveCustomFont: (name: string) => Promise<void>;
}

const RATIOS: Array<{ id: AspectRatio; label: string }> = [
  { id: '1:1', label: '1:1' },
  { id: '4:5', label: '4:5' },
  { id: '3:4', label: '3:4' },
  { id: '16:9', label: '16:9' },
  { id: 'free', label: '自由' },
];

const CORNERS: Array<{ id: HudCorner; label: string }> = [
  { id: 'top-left', label: '左上' },
  { id: 'top-right', label: '右上' },
  { id: 'bottom-left', label: '左下' },
  { id: 'bottom-right', label: '右下' },
];

const HUD_FONT_OPTIONS: Array<{ id: HudFontPreference; label: string; title: string }> = [
  { id: 'auto', label: '自动', title: '中文角标自动匹配霞鹜文楷，避免日文字体缺字' },
  { id: 'LXGW WenKai', label: '文楷', title: '统一使用霞鹜文楷' },
  { id: 'Irohamaru', label: '日明', title: '使用いろはマル圆角明朝' },
  { id: 'Fraunces Soft', label: '英文', title: '使用 Fraunces Soft（中文自动回退文楷）' },
];

export const RightPanel: React.FC<RightPanelProps> = ({
  zenMode,
  activeGroup,
  onChangeGroup,
  styleConfig,
  cropRect,
  customThemes,
  customFonts,
  onChangeStyle,
  onChangeHud,
  onSaveCustomTheme,
  onDeleteCustomTheme,
  onExportPng,
  onExportSvg,
  onUploadFont,
  onRemoveCustomFont,
}) => {
  const [exportingPng, setExportingPng] = useState(false);
  const [exportingSvg, setExportingSvg] = useState(false);
  const [pngScale, setPngScale] = useState<number>(2);
  const [svgIncludeBasemap, setSvgIncludeBasemap] = useState<boolean>(true);
  const [showMapboxConfig, setShowMapboxConfig] = useState<boolean>(false);
  const [savingTheme, setSavingTheme] = useState<boolean>(false);
  const [themeNameDraft, setThemeNameDraft] = useState<string>('');

  const hud = styleConfig.hud;
  const activeHudFont: HudFontPreference = hud.hudFont ?? 'auto';
  const titleFontSize = hud.titleFontSize ?? 22;
  const outW = Math.round(cropRect.width * pngScale);
  const outH = Math.round(cropRect.height * pngScale);

  const handlePng = async () => {
    setExportingPng(true);
    try {
      await onExportPng(pngScale);
    } finally {
      setExportingPng(false);
    }
  };

  const handleSvg = async () => {
    setExportingSvg(true);
    try {
      await onExportSvg(svgIncludeBasemap);
    } finally {
      setExportingSvg(false);
    }
  };

  const submitNewTheme = () => {
    const trimmed = themeNameDraft.trim();
    if (!trimmed) return;
    onSaveCustomTheme(trimmed);
    setThemeNameDraft('');
    setSavingTheme(false);
  };

  if (zenMode) return null;
  const group = GROUPS.find(({ id }) => id === activeGroup);

  return (
    <aside aria-label="编辑工具" className="relative z-40 flex h-full shrink-0">
      {group && (
        <div id="studio-inspector" className="absolute inset-y-0 right-10 flex w-[292px] max-w-[calc(100vw-40px)] flex-col border-l border-[var(--ui-border)] bg-[var(--ui-surface)] md:static">
          <div className="flex h-[38px] shrink-0 items-center justify-between border-b border-[var(--ui-border)] px-3">
            <h2 className="text-xs font-semibold">{group.title}</h2>
            <button className="studio-button studio-icon" title="收起工具" aria-label="收起工具"
              onClick={() => onChangeGroup(null)}><X size={15} /></button>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-3">
            {activeGroup === 'hud' && (
              <section className="space-y-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1 text-[11px] text-[var(--ui-text-muted)]">
                      <Crop className="w-3 h-3" />
                      <span>裁剪画幅</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeGroup('typography')}
                      className="studio-button min-h-6 shrink-0 px-1.5 text-[11px]"
                      title="调整字体、站名标签与底图肌理"
                    >
                      <span>排版与底图</span>
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {RATIOS.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => onChangeStyle({ aspectRatio: r.id })}
                        className={`py-1.5 rounded text-[11px] border transition ${
                          styleConfig.aspectRatio === r.id
                            ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)] font-medium'
                            : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text)]">
                    <LayoutTemplate className="w-3.5 h-3.5 text-[var(--ui-primary)]" />
                    <span>角标、图例与极简装饰</span>
                  </div>
                  <button
                    onClick={() => onChangeHud({ showPosterHud: !hud.showPosterHud })}
                    className={`text-[10px] px-2 py-0.5 rounded-full border transition ${
                      hud.showPosterHud
                        ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
                        : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)]'
                    }`}
                  >
                    {hud.showPosterHud ? '显示角标' : '已隐藏'}
                  </button>
                </div>

                {hud.showPosterHud && (
                  <div className="space-y-2 bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded-lg p-2.5">
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={hud.subtitle}
                        onChange={(e) => onChangeHud({ subtitle: e.target.value })}
                        placeholder="副标题（如 HONG KONG）"
                        className="bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-2 py-1 text-[11px] text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none focus:border-[var(--ui-primary)]"
                      />
                      <input
                        type="text"
                        value={hud.dateRange}
                        onChange={(e) => onChangeHud({ dateRange: e.target.value })}
                        placeholder="日期（如 2026.05.01-03）"
                        className="bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-2 py-1 text-[11px] text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none focus:border-[var(--ui-primary)]"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <div className="grid grid-cols-4 gap-1 flex-1">
                        {CORNERS.map((c) => (
                          <button
                            key={c.id}
                            onClick={() => onChangeHud({ corner: c.id })}
                            className={`py-1 rounded text-[10px] border transition ${
                              hud.corner === c.id
                                ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
                                : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                            }`}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex rounded border border-[var(--ui-border)] overflow-hidden shrink-0">
                        {(['zh', 'en'] as const).map((lang) => (
                          <button
                            key={lang}
                            onClick={() => onChangeHud({ language: lang })}
                            className={`px-2 py-1 text-[10px] transition ${
                              hud.language === lang
                                ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-primary)]'
                                : 'bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)]'
                            }`}
                          >
                            {lang === 'zh' ? '中' : 'EN'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Independent HUD font + Title font size */}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[10px] text-[var(--ui-text-muted)] shrink-0">角标字体</span>
                      <div className="grid grid-cols-4 gap-1 flex-1">
                        {HUD_FONT_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.title}
                            onClick={() => onChangeHud({ hudFont: opt.id })}
                            className={`py-0.5 rounded text-[10px] border transition ${
                              activeHudFont === opt.id
                                ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
                                : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--ui-text-muted)]">
                      <span className="shrink-0">标题字号</span>
                      <input
                        type="range"
                        min={16}
                        max={34}
                        step={1}
                        value={titleFontSize}
                        onChange={(e) => onChangeHud({ titleFontSize: parseInt(e.target.value, 10) })}
                        className="flex-1 accent-[var(--ui-primary)]"
                      />
                      <span className="font-mono text-[var(--ui-text)] w-7 text-right">{titleFontSize}</span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[var(--ui-text-muted)]">
                      <span>自定义总天数（留空自动）</span>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={hud.daysOverride ?? ''}
                        onChange={(e) =>
                          onChangeHud({
                            daysOverride: e.target.value ? parseInt(e.target.value, 10) : undefined,
                          })
                        }
                        placeholder="自动"
                        className="w-16 bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-2 py-0.5 text-[11px] text-right text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none focus:border-[var(--ui-primary)]"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 pt-0.5 text-[11px]">
                      <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={hud.showStats}
                          onChange={(e) => onChangeHud({ showStats: e.target.checked })}
                          className="accent-[var(--ui-primary)]"
                        />
                        <span>天数/总里程</span>
                      </label>
                      <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={hud.showLegend}
                          onChange={(e) => onChangeHud({ showLegend: e.target.checked })}
                          className="accent-[var(--ui-primary)]"
                        />
                        <span>显示图例</span>
                      </label>
                      <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(hud.showCoordinates)}
                          onChange={(e) => onChangeHud({ showCoordinates: e.target.checked })}
                          className="accent-[var(--ui-primary)]"
                        />
                        <span>经纬度坐标</span>
                      </label>
                      <label className="flex items-center gap-1.5 text-[var(--ui-text)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(hud.showScaleBar)}
                          onChange={(e) => onChangeHud({ showScaleBar: e.target.checked })}
                          className="accent-[var(--ui-primary)]"
                        />
                        <span>极简比例尺</span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Clean route visualization toggles */}
                <div className="grid grid-cols-1 gap-1.5 text-[11px]">
                  <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--ui-surface-2)] border border-[var(--ui-border)] text-[var(--ui-text)] cursor-pointer hover:border-[var(--ui-border)] transition">
                    <span>沿途微弱方向箭头（适合环线/往返）</span>
                    <input
                      type="checkbox"
                      checked={Boolean(hud.showDirectionArrows)}
                      onChange={(e) => onChangeHud({ showDirectionArrows: e.target.checked })}
                      className="accent-[var(--ui-primary)]"
                    />
                  </label>
                  <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--ui-surface-2)] border border-[var(--ui-border)] text-[var(--ui-text)] cursor-pointer hover:border-[var(--ui-border)] transition">
                    <span>区分 6 种交通线型（公路/公交/铁路/步行…）</span>
                    <input
                      type="checkbox"
                      checked={hud.differentiateModes}
                      onChange={(e) => onChangeHud({ differentiateModes: e.target.checked })}
                      className="accent-[var(--ui-primary)]"
                    />
                  </label>
                  <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--ui-surface-2)] border border-[var(--ui-border)] text-[var(--ui-text)] cursor-pointer hover:border-[var(--ui-border)] transition">
                    <span>按天数微调路线色阶（20 天独立色板）</span>
                    <input
                      type="checkbox"
                      checked={hud.colorByDay}
                      onChange={(e) => onChangeHud({ colorByDay: e.target.checked })}
                      className="accent-[var(--ui-primary)]"
                    />
                  </label>
                  <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--ui-surface-2)] border border-[var(--ui-border)] text-[var(--ui-text)] cursor-pointer hover:border-[var(--ui-border)] transition">
                    <span>在路线旁显示分段里程 (km)</span>
                    <input
                      type="checkbox"
                      checked={hud.showRouteDistances}
                      onChange={(e) => onChangeHud({ showRouteDistances: e.target.checked })}
                      className="accent-[var(--ui-primary)]"
                    />
                  </label>
                </div>
              </section>
            )}
            {activeGroup === 'style' && (
              <>
                <section className="space-y-2 pt-1 border-t border-[var(--ui-border)]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text)]">
                      <Palette className="w-3.5 h-3.5 text-[var(--ui-primary)]" />
                      <span>风格主题</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSavingTheme((v) => !v)}
                      className="flex items-center gap-0.5 text-[11px] text-[var(--ui-primary)] hover:text-[var(--ui-primary)] transition"
                      title="将当前配色、线宽、光晕与底图样式保存至应用内预设"
                    >
                      <Plus className="w-3 h-3" />
                      <span>存为预设</span>
                    </button>
                  </div>

                  {savingTheme && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        autoFocus
                        value={themeNameDraft}
                        onChange={(e) => setThemeNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') submitNewTheme();
                          if (e.key === 'Escape') setSavingTheme(false);
                        }}
                        placeholder="输入自定义风格名…"
                        className="flex-1 min-w-0 bg-[var(--ui-surface-2)] border border-[var(--ui-primary)] rounded-md px-2 py-1 text-[11px] text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={submitNewTheme}
                        className="px-2.5 py-1 rounded-md bg-[var(--ui-accent-soft)] hover:bg-[var(--ui-accent-soft)] border border-[var(--ui-primary)] text-[var(--ui-primary)] text-[11px] transition shrink-0"
                      >
                        保存
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-1.5">
                    {THEME_PRESETS.map((theme) => {
                      const active = styleConfig.themeId === theme.id;
                      return (
                        <button
                          key={theme.id}
                          onClick={() => onChangeStyle(theme.patch)}
                          className={`text-left p-2 rounded-lg border transition ${
                            active
                              ? 'bg-[var(--ui-surface-2)] border-[var(--ui-primary)]'
                              : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] hover:border-[var(--ui-border)]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 mb-1">
                            <span
                              className="w-3 h-3 rounded-full border border-white/15 shrink-0"
                              style={{ background: theme.patch.basemapLandColor }}
                            />
                            <span
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{
                                background: theme.patch.routeColor,
                                boxShadow: `0 0 6px ${theme.patch.routeGlowColor}`,
                              }}
                            />
                            <span className="text-xs font-medium text-[var(--ui-text)] truncate">
                              {theme.name}
                            </span>
                          </div>
                          <div className="text-[10px] text-[var(--ui-text-muted)] truncate">{theme.subtitle}</div>
                        </button>
                      );
                    })}

                    {customThemes.map((ct) => {
                      const active = styleConfig.themeId === ct.id;
                      return (
                        <div
                          key={ct.id}
                          onClick={() => onChangeStyle({ ...ct.patch, themeId: ct.id })}
                          className={`group relative text-left p-2 rounded-lg border cursor-pointer transition ${
                            active
                              ? 'bg-[var(--ui-surface-2)] border-[var(--ui-primary)]'
                              : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] hover:border-[var(--ui-border)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteCustomTheme(ct.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 absolute top-1 right-1 p-0.5 rounded bg-[var(--ui-surface-2)] text-[var(--ui-text-muted)] hover:text-red-300 transition"
                            title="删除此自定义风格"
                          >
                            <X className="w-3 h-3" />
                          </button>
                          <div className="flex items-center gap-1.5 mb-1 pr-3">
                            <span
                              className="w-3 h-3 rounded-full border border-white/15 shrink-0"
                              style={{ background: ct.patch.basemapLandColor ?? '#191919' }}
                            />
                            <span
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{
                                background: ct.patch.routeColor ?? '#F5EBC8',
                                boxShadow: `0 0 6px ${ct.patch.routeGlowColor ?? '#F0A63E'}`,
                              }}
                            />
                            <span className="text-xs font-medium text-[var(--ui-text)] truncate">{ct.name}</span>
                          </div>
                          <div className="text-[10px] text-[var(--ui-primary)] truncate">自定义预设</div>
                        </div>
                      );
                    })}
                  </div>
                </section>
                <section className="space-y-3 pt-1 border-t border-[var(--ui-border)]">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text)]">
                    <Sliders className="w-3.5 h-3.5 text-[var(--ui-primary)]" />
                    <span>有机曲线与光效</span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--ui-text-muted)]">曲线平滑度（钢笔手绘感）</span>
                      <span className="font-mono text-[var(--ui-primary)]">
                        {Math.round(styleConfig.smoothness * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={styleConfig.smoothness}
                      onChange={(e) => onChangeStyle({ smoothness: parseFloat(e.target.value) })}
                      className="w-full accent-[var(--ui-primary)]"
                    />
                    <div className="flex justify-between text-[10px] text-[var(--ui-text-muted)]">
                      <span>精准轨道/路网</span>
                      <span>城市建议 55%</span>
                      <span>极简弧线</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                        <span>线宽</span>
                        <span className="font-mono text-[var(--ui-text)]">
                          {styleConfig.routeWidth.toFixed(1)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={4.5}
                        step={0.1}
                        value={styleConfig.routeWidth}
                        onChange={(e) => onChangeStyle({ routeWidth: parseFloat(e.target.value) })}
                        className="w-full accent-[var(--ui-primary)]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                        <span>光晕强度</span>
                        <span className="font-mono text-[var(--ui-text)]">
                          {Math.round(styleConfig.routeGlowStrength * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1.4}
                        step={0.05}
                        value={styleConfig.routeGlowStrength}
                        onChange={(e) =>
                          onChangeStyle({ routeGlowStrength: parseFloat(e.target.value) })
                        }
                        className="w-full accent-[var(--ui-primary)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-0.5">
                    <label className="flex flex-col gap-1 text-[10px] text-[var(--ui-text-muted)]">
                      <span>路线主色</span>
                      <div className="flex items-center gap-1.5 bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-1.5 py-1">
                        <input
                          type="color"
                          value={styleConfig.routeColor}
                          onChange={(e) => onChangeStyle({ routeColor: e.target.value })}
                          className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                        />
                        <span className="font-mono text-[10px] text-[var(--ui-text)] uppercase">
                          {styleConfig.routeColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                    <label className="flex flex-col gap-1 text-[10px] text-[var(--ui-text-muted)]">
                      <span>发光色调</span>
                      <div className="flex items-center gap-1.5 bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-1.5 py-1">
                        <input
                          type="color"
                          value={styleConfig.routeGlowColor}
                          onChange={(e) =>
                            onChangeStyle({
                              routeGlowColor: e.target.value,
                              nodeGlowColor: e.target.value,
                            })
                          }
                          className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                        />
                        <span className="font-mono text-[10px] text-[var(--ui-text)] uppercase">
                          {styleConfig.routeGlowColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                    <label className="flex flex-col gap-1 text-[10px] text-[var(--ui-text-muted)]">
                      <span>文字颜色</span>
                      <div className="flex items-center gap-1.5 bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-1.5 py-1">
                        <input
                          type="color"
                          value={styleConfig.labelColor}
                          onChange={(e) => onChangeStyle({ labelColor: e.target.value })}
                          className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                        />
                        <span className="font-mono text-[10px] text-[var(--ui-text)] uppercase">
                          {styleConfig.labelColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                  </div>
                </section>
              </>
            )}
            {activeGroup === 'typography' && (
              <>
                <section className="space-y-3 pt-1 border-t border-[var(--ui-border)]">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text)]">
                      <Type className="w-3.5 h-3.5 text-[var(--ui-primary)]" />
                      <span>标注与字体</span>
                    </div>
                    <label className="flex items-center gap-1 text-[11px] text-[var(--ui-primary)] hover:text-[var(--ui-primary)] cursor-pointer transition">
                      <Upload className="w-3 h-3" />
                      <span>导入字体</span>
                      <input
                        type="file"
                        accept=".ttf,.otf,.woff,.woff2"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onUploadFont(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    {FONT_PRESETS.map((fp) => {
                      const active = styleConfig.fontFamily === fp.family;
                      return (
                        <button
                          key={fp.id}
                          onClick={() => onChangeStyle({ fontFamily: fp.family })}
                          className={`w-full text-left px-2.5 py-2 rounded-lg border transition flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-[var(--ui-surface-2)] border-[var(--ui-primary)] text-[var(--ui-text)]'
                              : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text)] hover:border-[var(--ui-border)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-[10px] px-1.5 py-0.2 rounded ${
                                  active
                                    ? 'bg-[var(--ui-accent-soft)] text-[var(--ui-primary)]'
                                    : 'bg-[var(--ui-surface-3)] text-[var(--ui-text-muted)]'
                                }`}
                              >
                                {fp.langTag}
                              </span>
                              <span className="text-xs font-medium truncate">{fp.label}</span>
                            </div>
                            <div className="text-[10px] text-[var(--ui-text-muted)] mt-0.5 truncate">
                              {fp.description}
                            </div>
                          </div>
                          <span
                            className="text-sm text-[var(--ui-primary)] shrink-0"
                            style={{ fontFamily: `"${fp.family}", serif` }}
                          >
                            {fp.preview}
                          </span>
                        </button>
                      );
                    })}

                    {customFonts.map((fontName) => {
                      const active = styleConfig.fontFamily === fontName;
                      return (
                        <div
                          key={fontName}
                          onClick={() => onChangeStyle({ fontFamily: fontName })}
                          className={`group w-full text-left px-2.5 py-2 rounded-lg border cursor-pointer transition flex items-center justify-between gap-2 ${
                            active
                              ? 'bg-[var(--ui-surface-2)] border-[var(--ui-primary)] text-[var(--ui-text)]'
                              : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text)] hover:border-[var(--ui-border)]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-sky-400/20 text-sky-200 shrink-0">
                              自定义
                            </span>
                            <span className="text-xs font-medium truncate">{fontName}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className="text-sm text-[var(--ui-primary)]"
                              style={{ fontFamily: `"${fontName}", serif` }}
                            >
                              Aa 旅
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRemoveCustomFont(fontName);
                              }}
                              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--ui-surface-3)] text-[var(--ui-text-muted)] hover:text-red-300 transition"
                              title="移除此自定义字体"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                        <span>主要字号</span>
                        <span className="font-mono text-[var(--ui-text)]">{styleConfig.majorFontSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={14}
                        max={30}
                        step={1}
                        value={styleConfig.majorFontSize}
                        onChange={(e) => onChangeStyle({ majorFontSize: parseInt(e.target.value, 10) })}
                        className="w-full accent-[var(--ui-primary)]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                        <span>次要字号</span>
                        <span className="font-mono text-[var(--ui-text)]">{styleConfig.minorFontSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={22}
                        step={1}
                        value={styleConfig.minorFontSize}
                        onChange={(e) => onChangeStyle({ minorFontSize: parseInt(e.target.value, 10) })}
                        className="w-full accent-[var(--ui-primary)]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                        <span>主要光点</span>
                        <span className="font-mono text-[var(--ui-text)]">
                          {styleConfig.majorDotRadius.toFixed(1)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={3}
                        max={9}
                        step={0.2}
                        value={styleConfig.majorDotRadius}
                        onChange={(e) => onChangeStyle({ majorDotRadius: parseFloat(e.target.value) })}
                        className="w-full accent-[var(--ui-primary)]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[var(--ui-text-muted)]">
                        <span>次要光点</span>
                        <span className="font-mono text-[var(--ui-text)]">
                          {styleConfig.minorDotRadius.toFixed(1)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={2.2}
                        max={7}
                        step={0.2}
                        value={styleConfig.minorDotRadius}
                        onChange={(e) => onChangeStyle({ minorDotRadius: parseFloat(e.target.value) })}
                        className="w-full accent-[var(--ui-primary)]"
                      />
                    </div>
                  </div>
                </section>
                <section className="space-y-3 pt-1 border-t border-[var(--ui-border)]">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text)]">
                    <MapIcon className="w-3.5 h-3.5 text-[var(--ui-primary)]" />
                    <span>底图肌理</span>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-[var(--ui-text-muted)]">
                        <span>路网</span>
                        <span className="font-mono text-[var(--ui-text)]">
                          {Math.round(styleConfig.basemapRoadOpacity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={styleConfig.basemapRoadOpacity}
                        onChange={(e) =>
                          onChangeStyle({ basemapRoadOpacity: parseFloat(e.target.value) })
                        }
                        className="w-full accent-[var(--ui-primary)]"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-[var(--ui-text-muted)]">
                        <span>铁轨/地铁</span>
                        <span className="font-mono text-[var(--ui-text)]">
                          {Math.round((styleConfig.basemapRailOpacity ?? 0.65) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={styleConfig.basemapRailOpacity ?? 0.65}
                        onChange={(e) =>
                          onChangeStyle({ basemapRailOpacity: parseFloat(e.target.value) })
                        }
                        className="w-full accent-emerald-300"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-[var(--ui-text-muted)]">
                        <span>海岸线</span>
                        <span className="font-mono text-[var(--ui-text)]">
                          {Math.round((styleConfig.basemapCoastlineOpacity ?? 0.45) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={styleConfig.basemapCoastlineOpacity ?? 0.45}
                        onChange={(e) =>
                          onChangeStyle({ basemapCoastlineOpacity: parseFloat(e.target.value) })
                        }
                        className="w-full accent-sky-300"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] text-[var(--ui-text-muted)]">
                        <span>边界线</span>
                        <span className="font-mono text-[var(--ui-text)]">
                          {Math.round(styleConfig.basemapBoundaryOpacity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={styleConfig.basemapBoundaryOpacity}
                        onChange={(e) =>
                          onChangeStyle({ basemapBoundaryOpacity: parseFloat(e.target.value) })
                        }
                        className="w-full accent-[var(--ui-primary)]"
                      />
                    </div>
                  </div>

                  {/* Basemap Land & Water color pickers */}
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center justify-between bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-2 py-1 text-[10px] text-[var(--ui-text-muted)]">
                      <span>陆地底色</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="color"
                          value={styleConfig.basemapLandColor}
                          onChange={(e) => onChangeStyle({ basemapLandColor: e.target.value })}
                          className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                        />
                        <span className="font-mono text-[var(--ui-text)] uppercase">
                          {styleConfig.basemapLandColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                    <label className="flex items-center justify-between bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-2 py-1 text-[10px] text-[var(--ui-text-muted)]">
                      <span>水体底色</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="color"
                          value={styleConfig.basemapWaterColor}
                          onChange={(e) => onChangeStyle({ basemapWaterColor: e.target.value })}
                          className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                        />
                        <span className="font-mono text-[var(--ui-text)] uppercase">
                          {styleConfig.basemapWaterColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                  </div>

                  <div className="rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-2)] overflow-hidden">
                    <button
                      onClick={() => setShowMapboxConfig((v) => !v)}
                      className="w-full flex items-center justify-between px-2.5 py-2 text-[11px] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition"
                    >
                      <span className="flex items-center gap-1.5">
                        <KeyRound className="w-3 h-3 text-[var(--ui-text-muted)]" />
                        <span>
                          底图源：{styleConfig.basemapProvider === 'mapbox' ? 'Mapbox' : 'OpenFreeMap（免费）'}
                        </span>
                      </span>
                      <span className="text-[10px] text-[var(--ui-text-muted)]">
                        {showMapboxConfig ? '收起' : '配置'}
                      </span>
                    </button>
                    {showMapboxConfig && (
                      <div className="px-2.5 pb-2.5 space-y-2 border-t border-[var(--ui-border)] pt-2">
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            onClick={() => onChangeStyle({ basemapProvider: 'openfreemap' })}
                            className={`py-1 rounded text-[11px] border transition ${
                              styleConfig.basemapProvider === 'openfreemap'
                                ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
                                : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)]'
                            }`}
                          >
                            OpenFreeMap
                          </button>
                          <button
                            onClick={() => onChangeStyle({ basemapProvider: 'mapbox' })}
                            className={`py-1 rounded text-[11px] border transition ${
                              styleConfig.basemapProvider === 'mapbox'
                                ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
                                : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)]'
                            }`}
                          >
                            Mapbox Token
                          </button>
                        </div>
                        {styleConfig.basemapProvider === 'mapbox' && (
                          <input
                            type="password"
                            value={styleConfig.mapboxToken}
                            onChange={(e) => onChangeStyle({ mapboxToken: e.target.value })}
                            placeholder="粘贴你的 pk.eyJ1... Token"
                            className="w-full bg-[var(--ui-surface-2)] border border-[var(--ui-border)] rounded px-2 py-1.5 text-[11px] text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:outline-none focus:border-[var(--ui-primary)]"
                          />
                        )}
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}
            {activeGroup === 'export' && (
              <div className="p-3.5 border-t border-[var(--ui-border)] bg-[var(--ui-surface)] space-y-2.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--ui-text-muted)]">
                  <div className="flex items-center gap-1.5">
                    <span>PNG 倍率</span>
                    <span className="font-mono text-[10px] text-[var(--ui-text-muted)]">
                      {outW} × {outH}
                    </span>
                  </div>
                  <div className="flex gap-1">
                    {[2, 3, 4].map((s) => (
                      <button
                        key={s}
                        onClick={() => setPngScale(s)}
                        className={`px-2 py-0.5 rounded text-[11px] border transition ${
                          pngScale === s
                            ? 'bg-[var(--ui-accent-soft)] border-[var(--ui-primary)] text-[var(--ui-primary)]'
                            : 'bg-[var(--ui-surface-2)] border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                        }`}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  onClick={handlePng}
                  disabled={exportingPng}
                  className="w-full py-2.5 rounded-lg bg-gradient-to-r from-amber-200 to-amber-300 hover:from-amber-100 hover:to-amber-200 text-[var(--ui-text-muted)] font-medium text-xs flex items-center justify-center gap-2 shadow-lg shadow-amber-500/10 transition disabled:opacity-60"
                >
                  {exportingPng ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>{exportingPng ? '正在渲染高清底图…' : '导出超清 PNG 成品图'}</span>
                </button>

                <div className="space-y-1.5">
                  <button
                    onClick={handleSvg}
                    disabled={exportingSvg}
                    className="w-full py-2 rounded-lg bg-[var(--ui-surface-2)] hover:bg-[var(--ui-surface-3)] border border-[var(--ui-border)] text-[var(--ui-text)] text-xs font-medium flex items-center justify-center gap-2 transition disabled:opacity-60"
                  >
                    {exportingSvg ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5 text-[var(--ui-primary)]" />
                    )}
                    <span>导出分层 SVG（Figma / AI）</span>
                  </button>
                  <label className="flex items-center justify-center gap-1.5 text-[11px] text-[var(--ui-text-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={svgIncludeBasemap}
                      onChange={(e) => setSvgIncludeBasemap(e.target.checked)}
                      className="accent-[var(--ui-primary)] rounded"
                    />
                    <span>SVG 内嵌暗色底图图层</span>
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      <nav aria-label="工具分组" className="flex w-10 shrink-0 flex-col items-stretch border-l border-[var(--ui-border)] bg-[var(--ui-surface)]">
        {GROUPS.map(({ id, title, Icon }) => {
          const active = id === activeGroup;
          return (
            <button key={id} title={title} aria-label={title} aria-expanded={active}
              onClick={() => onChangeGroup(active ? null : id)}
              className="relative grid h-10 w-full shrink-0 place-items-center text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)] aria-expanded:bg-[var(--ui-accent-soft)] aria-expanded:text-[var(--ui-primary)]">
              {active && <span className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-[var(--ui-primary)]" />}
              <Icon size={17} />
            </button>
          );
        })}
      </nav>
    </aside>
  );
};
