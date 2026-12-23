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
  Layers,
  MousePointer2,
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
import { EditorInspector, type EditorContextProps } from './EditorInspector';
import './mobile-inspector.css';

export type { EditorContextProps } from './EditorInspector';

const GROUPS = [
  { id: 'layers', title: '图层', Icon: Layers },
  { id: 'object', title: '对象属性', Icon: MousePointer2 },
  { id: 'hud', title: '画幅与图例', Icon: LayoutTemplate },
  { id: 'style', title: '风格与光效', Icon: Sliders },
  { id: 'typography', title: '排版与底图', Icon: Type },
  { id: 'export', title: '导出成品', Icon: Download },
] as const;

export type InspectorGroup = (typeof GROUPS)[number]['id'];

const DESIGN_GROUPS = GROUPS.filter(({ id }) => id === 'hud' || id === 'style' || id === 'typography');
const PNG_LONG_EDGES = [1080, 2160, 4096];
const PNG_SCALES = [2, 3, 4];

interface RightPanelProps {
  zenMode: boolean;
  mobile?: boolean;
  activeGroup: InspectorGroup | null;
  onChangeGroup: (group: InspectorGroup | null) => void;
  editor: EditorContextProps;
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
  mobile = false,
  activeGroup,
  onChangeGroup,
  editor,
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
  const [pngLongEdge, setPngLongEdge] = useState(2160);
  const [svgIncludeBasemap, setSvgIncludeBasemap] = useState<boolean>(true);
  const [showMapboxConfig, setShowMapboxConfig] = useState<boolean>(false);
  const [savingTheme, setSavingTheme] = useState<boolean>(false);
  const [themeNameDraft, setThemeNameDraft] = useState<string>('');

  const hud = styleConfig.hud;
  const activeHudFont: HudFontPreference = hud.hudFont ?? 'auto';
  const titleFontSize = hud.titleFontSize ?? 22;
  const cropReady = cropRect.width > 0 && cropRect.height > 0;
  const outputScale = mobile && cropReady ? pngLongEdge / Math.max(cropRect.width, cropRect.height) : pngScale;
  const outW = Math.round(cropRect.width * outputScale);
  const outH = Math.round(cropRect.height * outputScale);

  const handlePng = async () => {
    setExportingPng(true);
    try {
      await onExportPng(outputScale);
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
  const hasSelection = Boolean(
    (editor.selectedNodeId &&
      !editor.selectedNodeId.startsWith('link:') &&
      editor.nodes.some((node) => node.id === editor.selectedNodeId)) ||
    (editor.selectedRouteId &&
      !editor.selectedRouteId.startsWith('link:') &&
      editor.routes.some((route) => route.id === editor.selectedRouteId))
  );

  return (
    <aside aria-label="编辑工具" className={`rms-inspector-shell${mobile ? ' rms-inspector-mobile' : ''}`}>
      {group && (
        <div id="studio-inspector" className={mobile ? 'rms-panel' : 'rms-panel absolute inset-y-0 right-11 md:static'}>
          {!mobile && (
            <div className="rms-panel-head">
              <h2 className="rms-panel-title">{group.title}</h2>
              <button className="rms-icon-btn" title="收起工具" aria-label="收起工具"
                onClick={() => onChangeGroup(null)}><X size={16} aria-hidden="true" /></button>
            </div>
          )}
          {mobile && DESIGN_GROUPS.some(({ id }) => id === activeGroup) && (
            <nav aria-label="设计分组" className="rms-mobile-design-tabs">
              {DESIGN_GROUPS.map(({ id, title }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={activeGroup === id}
                  className={`rms-option${activeGroup === id ? ' is-active' : ''}`}
                  onClick={() => onChangeGroup(id)}
                >
                  {title}
                </button>
              ))}
            </nav>
          )}
          <div className="rms-panel-scroll" key={mobile ? activeGroup : undefined}>
            {activeGroup === 'layers' && <EditorInspector mode="layers" editor={editor} />}
            {activeGroup === 'object' && <EditorInspector mode="object" editor={editor} />}
            {activeGroup === 'hud' && (
              <section className="rms-section">
                <div className="rms-field">
                  <div className="rms-section-head">
                    <div className="rms-field-label">
                      <Crop size={16} aria-hidden="true" />
                      <span>裁剪画幅</span>
                    </div>
                    {!mobile && <button
                      type="button"
                      onClick={() => onChangeGroup('typography')}
                      className="rms-btn rms-btn-soft"
                      title="调整字体、站名标签与底图肌理"
                    >
                      <span>排版与底图</span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>}
                  </div>
                  <div className="rms-option-grid grid-cols-5">
                    {RATIOS.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => onChangeStyle({ aspectRatio: r.id })}
                        aria-pressed={styleConfig.aspectRatio === r.id}
                        className={`rms-option${styleConfig.aspectRatio === r.id ? ' is-active' : ''}`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rms-section-head">
                  <div className="rms-section-title">
                    <LayoutTemplate size={16} aria-hidden="true" />
                    <span>角标、图例与极简装饰</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeHud({ showPosterHud: !hud.showPosterHud })}
                    aria-pressed={hud.showPosterHud}
                    className="rms-toggle-btn"
                  >
                    {hud.showPosterHud ? '显示角标' : '已隐藏'}
                  </button>
                </div>

                {hud.showPosterHud && (
                  <div className="rms-fieldset">
                    <div className="grid gap-2">
                      <input
                        type="text"
                        value={hud.subtitle}
                        onChange={(e) => onChangeHud({ subtitle: e.target.value })}
                        placeholder="副标题（如 HONG KONG）"
                        className="rms-input"
                      />
                      <input
                        type="text"
                        value={hud.dateRange}
                        onChange={(e) => onChangeHud({ dateRange: e.target.value })}
                        placeholder="日期（如 2026.05.01-03）"
                        className="rms-input"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="rms-option-grid flex-1 grid-cols-4">
                        {CORNERS.map((c) => (
                          <button
                            key={c.id}
                            onClick={() => onChangeHud({ corner: c.id })}
                            aria-pressed={hud.corner === c.id}
                            className={`rms-option${hud.corner === c.id ? ' is-active' : ''}`}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                      <div className="rms-seg shrink-0">
                        {(['zh', 'en'] as const).map((lang) => (
                          <button
                            key={lang}
                            type="button"
                            aria-pressed={hud.language === lang}
                            onClick={() => onChangeHud({ language: lang })}
                          >
                            {lang === 'zh' ? '中' : 'EN'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Independent HUD font + Title font size */}
                    <div className="flex items-center gap-2">
                      <span className="rms-meta shrink-0">角标字体</span>
                      <div className="rms-option-grid flex-1 grid-cols-4">
                        {HUD_FONT_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            title={opt.title}
                            onClick={() => onChangeHud({ hudFont: opt.id })}
                            aria-pressed={activeHudFont === opt.id}
                            className={`rms-option${activeHudFont === opt.id ? ' is-active' : ''}`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>标题字号</span>
                        <span>{titleFontSize}</span>
                      </div>
                      <input
                        type="range"
                        min={16}
                        max={34}
                        step={1}
                        value={titleFontSize}
                        onChange={(e) => onChangeHud({ titleFontSize: parseInt(e.target.value, 10) })}
                        className="rms-range"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="rms-meta">自定义总天数（留空自动）</span>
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
                        className="rms-input rms-num-input"
                      />
                    </div>

                    <div className="rms-check-grid">
                      <label className="rms-check-inline">
                        <input
                          type="checkbox"
                          checked={hud.showStats}
                          onChange={(e) => onChangeHud({ showStats: e.target.checked })}
                          className="rms-checkbox"
                        />
                        <span>天数/总里程</span>
                      </label>
                      <label className="rms-check-inline">
                        <input
                          type="checkbox"
                          checked={hud.showLegend}
                          onChange={(e) => onChangeHud({ showLegend: e.target.checked })}
                          className="rms-checkbox"
                        />
                        <span>显示图例</span>
                      </label>
                      <label className="rms-check-inline">
                        <input
                          type="checkbox"
                          checked={Boolean(hud.showCoordinates)}
                          onChange={(e) => onChangeHud({ showCoordinates: e.target.checked })}
                          className="rms-checkbox"
                        />
                        <span>经纬度坐标</span>
                      </label>
                      <label className="rms-check-inline">
                        <input
                          type="checkbox"
                          checked={Boolean(hud.showScaleBar)}
                          onChange={(e) => onChangeHud({ showScaleBar: e.target.checked })}
                          className="rms-checkbox"
                        />
                        <span>极简比例尺</span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Clean route visualization toggles */}
                <div className="rms-check-list">
                  <label className="rms-check-row">
                    <span>沿途微弱方向箭头（适合环线/往返）</span>
                    <input
                      type="checkbox"
                      checked={Boolean(hud.showDirectionArrows)}
                      onChange={(e) => onChangeHud({ showDirectionArrows: e.target.checked })}
                      className="rms-checkbox"
                    />
                  </label>
                  <label className="rms-check-row">
                    <span>区分 6 种交通线型（公路/公交/铁路/步行…）</span>
                    <input
                      type="checkbox"
                      checked={hud.differentiateModes}
                      onChange={(e) => onChangeHud({ differentiateModes: e.target.checked })}
                      className="rms-checkbox"
                    />
                  </label>
                  <label className="rms-check-row">
                    <span>按天数微调路线色阶（20 天独立色板）</span>
                    <input
                      type="checkbox"
                      checked={hud.colorByDay}
                      onChange={(e) => onChangeHud({ colorByDay: e.target.checked })}
                      className="rms-checkbox"
                    />
                  </label>
                  <label className="rms-check-row">
                    <span>在路线旁显示分段里程 (km)</span>
                    <input
                      type="checkbox"
                      checked={hud.showRouteDistances}
                      onChange={(e) => onChangeHud({ showRouteDistances: e.target.checked })}
                      className="rms-checkbox"
                    />
                  </label>
                </div>
              </section>
            )}
            {activeGroup === 'style' && (
              <>
                <section className="rms-section">
                  <div className="rms-section-head">
                    <div className="rms-section-title">
                      <Palette size={16} aria-hidden="true" />
                      <span>风格主题</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSavingTheme((v) => !v)}
                      className="rms-link-btn"
                      title="将当前配色、线宽、光晕与底图样式保存至应用内预设"
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>存为预设</span>
                    </button>
                  </div>

                  {savingTheme && (
                    <div className="flex items-center gap-2">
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
                        className="rms-input flex-1"
                      />
                      <button
                        type="button"
                        onClick={submitNewTheme}
                        className="rms-btn rms-btn-accent shrink-0"
                      >
                        保存
                      </button>
                    </div>
                  )}

                  <div className="rms-theme-grid">
                    {THEME_PRESETS.map((theme) => {
                      const active = styleConfig.themeId === theme.id;
                      return (
                        <button
                          key={theme.id}
                          onClick={() => onChangeStyle(theme.patch)}
                          aria-pressed={active}
                          className={`rms-theme-option${active ? ' is-selected' : ''}`}
                        >
                          <div className="rms-theme-main">
                            <span
                              className="rms-swatch"
                              style={{ background: theme.patch.basemapLandColor }}
                            />
                            <span
                              className="rms-swatch"
                              style={{ background: theme.patch.routeColor }}
                            />
                            <span className="rms-theme-name">
                              {theme.name}
                            </span>
                          </div>
                          <div className="rms-theme-sub">{theme.subtitle}</div>
                        </button>
                      );
                    })}

                    {customThemes.map((ct) => {
                      const active = styleConfig.themeId === ct.id;
                      return (
                        <div
                          key={ct.id}
                          onClick={() => onChangeStyle({ ...ct.patch, themeId: ct.id })}
                          className={`rms-theme-option group${active ? ' is-selected' : ''}`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteCustomTheme(ct.id);
                            }}
                            className="rms-icon-btn is-danger rms-hover-actions"
                            title="删除此自定义风格"
                          >
                            <X size={16} />
                          </button>
                          <div className="rms-theme-main">
                            <span
                              className="rms-swatch"
                              style={{ background: ct.patch.basemapLandColor ?? '#191919' }}
                            />
                            <span
                              className="rms-swatch"
                              style={{ background: ct.patch.routeColor ?? '#F5EBC8' }}
                            />
                            <span className="rms-theme-name">{ct.name}</span>
                          </div>
                          <div className="rms-theme-sub is-custom">自定义预设</div>
                        </div>
                      );
                    })}
                  </div>
                </section>
                <section className="rms-section">
                  <div className="rms-section-title">
                    <Sliders size={16} aria-hidden="true" />
                    <span>有机曲线与光效</span>
                  </div>

                  <div className="rms-range-field">
                    <div className="rms-range-head">
                      <span>曲线平滑度（钢笔手绘感）</span>
                      <span>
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
                      className="rms-range"
                    />
                    <div className="rms-range-scale">
                      <span>精准轨道/路网</span>
                      <span>城市建议 55%</span>
                      <span>极简弧线</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>线宽</span>
                        <span>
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
                        className="rms-range"
                      />
                    </div>

                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>光晕强度</span>
                        <span>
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
                        className="rms-range"
                      />
                    </div>
                  </div>

                  <div className="rms-color-list">
                    <label className="rms-color-row">
                      <span>路线主色</span>
                      <div className="rms-color-box">
                        <input
                          type="color"
                          value={styleConfig.routeColor}
                          onChange={(e) => onChangeStyle({ routeColor: e.target.value })}
                          className="rms-color-swatch"
                        />
                        <span className="rms-color-hex">
                          {styleConfig.routeColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                    <label className="rms-color-row">
                      <span>发光色调</span>
                      <div className="rms-color-box">
                        <input
                          type="color"
                          value={styleConfig.routeGlowColor}
                          onChange={(e) =>
                            onChangeStyle({
                              routeGlowColor: e.target.value,
                              nodeGlowColor: e.target.value,
                            })
                          }
                          className="rms-color-swatch"
                        />
                        <span className="rms-color-hex">
                          {styleConfig.routeGlowColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                    <label className="rms-color-row">
                      <span>文字颜色</span>
                      <div className="rms-color-box">
                        <input
                          type="color"
                          value={styleConfig.labelColor}
                          onChange={(e) => onChangeStyle({ labelColor: e.target.value })}
                          className="rms-color-swatch"
                        />
                        <span className="rms-color-hex">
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
                <section className="rms-section">
                  <div className="rms-section-head">
                    <div className="rms-section-title">
                      <Type size={16} aria-hidden="true" />
                      <span>标注与字体</span>
                    </div>
                    <label className="rms-upload-label">
                      <Upload size={16} aria-hidden="true" />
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

                  <div className="rms-font-list">
                    {FONT_PRESETS.map((fp) => {
                      const active = styleConfig.fontFamily === fp.family;
                      return (
                        <button
                          key={fp.id}
                          onClick={() => onChangeStyle({ fontFamily: fp.family })}
                          aria-pressed={active}
                          className={`rms-font-option${active ? ' is-selected' : ''}`}
                        >
                          <div className="rms-font-main">
                            <div className="rms-font-head">
                              <span className="rms-tag">
                                {fp.langTag}
                              </span>
                              <span className="rms-font-name">{fp.label}</span>
                            </div>
                            <div className="rms-font-desc">
                              {fp.description}
                            </div>
                          </div>
                          <span
                            className="rms-font-preview"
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
                          className={`rms-font-option group${active ? ' is-selected' : ''}`}
                        >
                          <div className="rms-font-main">
                            <div className="rms-font-head">
                              <span className="rms-tag">自定义</span>
                              <span className="rms-font-name">{fontName}</span>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <span
                              className="rms-font-preview"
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
                              className="rms-icon-btn is-danger rms-hover-actions"
                              title="移除此自定义字体"
                            >
                              <X size={16} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>主要字号</span>
                        <span>{styleConfig.majorFontSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={14}
                        max={30}
                        step={1}
                        value={styleConfig.majorFontSize}
                        onChange={(e) => onChangeStyle({ majorFontSize: parseInt(e.target.value, 10) })}
                        className="rms-range"
                      />
                    </div>

                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>次要字号</span>
                        <span>{styleConfig.minorFontSize}px</span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={22}
                        step={1}
                        value={styleConfig.minorFontSize}
                        onChange={(e) => onChangeStyle({ minorFontSize: parseInt(e.target.value, 10) })}
                        className="rms-range"
                      />
                    </div>

                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>主要光点</span>
                        <span>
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
                        className="rms-range"
                      />
                    </div>

                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>次要光点</span>
                        <span>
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
                        className="rms-range"
                      />
                    </div>
                  </div>
                </section>
                <section className="rms-section">
                  <div className="rms-section-title">
                    <MapIcon size={16} aria-hidden="true" />
                    <span>底图肌理</span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>路网</span>
                        <span>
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
                        className="rms-range"
                      />
                    </div>

                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>铁轨/地铁</span>
                        <span>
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
                        className="rms-range"
                      />
                    </div>

                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>海岸线</span>
                        <span>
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
                        className="rms-range"
                      />
                    </div>

                    <div className="rms-range-field">
                      <div className="rms-range-head">
                        <span>边界线</span>
                        <span>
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
                        className="rms-range"
                      />
                    </div>
                  </div>

                  {/* Basemap Land & Water color pickers */}
                  <div className="rms-color-list">
                    <label className="rms-color-row">
                      <span>陆地底色</span>
                      <div className="rms-color-box">
                        <input
                          type="color"
                          value={styleConfig.basemapLandColor}
                          onChange={(e) => onChangeStyle({ basemapLandColor: e.target.value })}
                          className="rms-color-swatch"
                        />
                        <span className="rms-color-hex">
                          {styleConfig.basemapLandColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                    <label className="rms-color-row">
                      <span>水体底色</span>
                      <div className="rms-color-box">
                        <input
                          type="color"
                          value={styleConfig.basemapWaterColor}
                          onChange={(e) => onChangeStyle({ basemapWaterColor: e.target.value })}
                          className="rms-color-swatch"
                        />
                        <span className="rms-color-hex">
                          {styleConfig.basemapWaterColor.slice(1, 7)}
                        </span>
                      </div>
                    </label>
                  </div>

                  <div className="rms-disclosure">
                    <button
                      onClick={() => setShowMapboxConfig((v) => !v)}
                      aria-expanded={showMapboxConfig}
                      className="rms-disclosure-btn"
                    >
                      <span>
                        <KeyRound size={16} aria-hidden="true" />
                        <span>
                          底图源：{styleConfig.basemapProvider === 'mapbox' ? 'Mapbox' : 'OpenFreeMap（免费）'}
                        </span>
                      </span>
                      <span className="rms-disclosure-state">
                        {showMapboxConfig ? '收起' : '配置'}
                      </span>
                    </button>
                    {showMapboxConfig && (
                      <div className="rms-disclosure-body">
                        <div className="rms-option-grid grid-cols-2">
                          <button
                            onClick={() => onChangeStyle({ basemapProvider: 'openfreemap' })}
                            aria-pressed={styleConfig.basemapProvider === 'openfreemap'}
                            className={`rms-option${styleConfig.basemapProvider === 'openfreemap' ? ' is-active' : ''}`}
                          >
                            OpenFreeMap
                          </button>
                          <button
                            onClick={() => onChangeStyle({ basemapProvider: 'mapbox' })}
                            aria-pressed={styleConfig.basemapProvider === 'mapbox'}
                            className={`rms-option${styleConfig.basemapProvider === 'mapbox' ? ' is-active' : ''}`}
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
                            className="rms-input"
                          />
                        )}
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}
            {activeGroup === 'export' && (
              <div className="rms-export">
                <div className="rms-export-scale">
                  <div className="rms-export-scale-label">
                    <span>{mobile ? 'PNG 长边' : 'PNG 倍率'}</span>
                    <span className="rms-export-dim">
                      {cropReady ? `${outW} × ${outH}${mobile ? ' px' : ''}` : '—'}
                    </span>
                  </div>
                  <div className="rms-export-scale-btns">
                    {(mobile ? PNG_LONG_EDGES : PNG_SCALES).map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => mobile ? setPngLongEdge(size) : setPngScale(size)}
                        aria-pressed={(mobile ? pngLongEdge : pngScale) === size}
                        className={`rms-option${(mobile ? pngLongEdge : pngScale) === size ? ' is-active' : ''}`}
                      >
                        {size}{mobile ? ' px' : 'x'}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  onClick={handlePng}
                  disabled={exportingPng || !cropReady}
                  className="rms-btn rms-btn-primary rms-export-primary"
                >
                  {exportingPng ? (
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Download size={16} aria-hidden="true" />
                  )}
                  <span>{exportingPng ? '正在渲染高清底图…' : mobile ? '导出 PNG' : '导出超清 PNG 成品图'}</span>
                </button>

                <div className={mobile ? 'rms-mobile-export-svg' : 'grid gap-3'}>
                  <button
                    onClick={handleSvg}
                    disabled={exportingSvg}
                    className="rms-btn rms-btn-soft rms-export-secondary"
                  >
                    {exportingSvg ? (
                      <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <FileCode2 size={16} aria-hidden="true" />
                    )}
                    <span>{mobile ? '导出 SVG' : '导出分层 SVG（Figma / AI）'}</span>
                  </button>
                  <label className="rms-export-note">
                    <input
                      type="checkbox"
                      checked={svgIncludeBasemap}
                      onChange={(e) => setSvgIncludeBasemap(e.target.checked)}
                      className="rms-checkbox"
                    />
                    <span>{mobile ? '内嵌底图' : 'SVG 内嵌暗色底图图层'}</span>
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {!mobile && <nav aria-label="工具分组" className="rms-rail">
        {GROUPS.map(({ id, title, Icon }) => {
          const active = id === activeGroup;
          const disabled = id === 'object' && !hasSelection;
          return (
            <button key={id} type="button"
              title={disabled ? '对象属性（需先选中地点或路线）' : title}
              aria-label={title} aria-expanded={active} disabled={disabled}
              onClick={() => onChangeGroup(active ? null : id)}>
              <Icon size={16} aria-hidden="true" />
            </button>
          );
        })}
      </nav>}
    </aside>
  );
};
