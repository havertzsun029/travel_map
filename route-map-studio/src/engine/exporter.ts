import maplibregl from 'maplibre-gl';
import type { AspectRatio, MapNode, Point2D, RouteEdge, RouteMode, StyleConfig } from '../types';
import {
  buildOrganicRoutePath,
  computeRouteParallelOffsets,
  type RouteArrowSample,
} from './smoothing';
import {
  authorizeTileRequest,
  buildFontStack,
  buildHudFontStack,
  buildSubtitleFontStack,
  createBasemapStyle,
  DAY_PALETTE,
  getRouteDashArray,
  getRouteVisualColors,
  isLightColor,
  ROUTE_MODE_META,
  ROUTE_MODE_ORDER,
} from '../presets/mapStyle';
import { buildNodeMarkerSvgMarkup, drawNodeMarkerCanvas } from '../presets/nodeMarkers';
import {
  computeScaleBar,
  computeTripStats,
  formatDistance,
  formatDistanceCompact,
  formatEditorialCoords,
  getEdgeDistanceKm,
} from './distance';
import { computeHiddenOverlayLabelIds } from './overlayLabels';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type TileAccess = { cloudTileBase?: string; cloudToken?: string };

export function sanitizeFilename(raw: string, fallback = 'route-map'): string {
  const cleaned = (raw || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function computeCropRect(
  viewportW: number,
  viewportH: number,
  ratio: AspectRatio
): CropRect {
  if (ratio === 'free' || viewportW <= 0 || viewportH <= 0) {
    return { x: 0, y: 0, width: viewportW, height: viewportH };
  }
  const [rw, rh] = ratio.split(':').map(Number);
  const targetRatio = rw / rh;
  const padding = 44;
  const availW = Math.max(100, viewportW - padding * 2);
  const availH = Math.max(100, viewportH - padding * 2);

  let width = availW;
  let height = width / targetRatio;
  if (height > availH) {
    height = availH;
    width = height * targetRatio;
  }

  return {
    x: Math.round((viewportW - width) / 2),
    y: Math.round((viewportH - height) / 2),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildStatsLine(
  nodes: MapNode[],
  routes: RouteEdge[],
  style: StyleConfig
): string {
  const stats = computeTripStats(nodes, routes, style.hud.daysOverride);
  const lang = style.hud.language;
  const parts: string[] = [];
  if (stats.totalDays > 0) {
    parts.push(lang === 'zh' ? `${stats.totalDays} 天` : `${stats.totalDays} DAYS`);
  }
  if (stats.totalDistanceKm > 0.05) {
    parts.push(formatDistance(stats.totalDistanceKm, lang));
  }
  if (stats.stopCount > 0) {
    parts.push(lang === 'zh' ? `${stats.stopCount} 站` : `${stats.stopCount} STOPS`);
  }
  return parts.join('  ·  ');
}

function getActiveModes(routes: RouteEdge[]): RouteMode[] {
  const present = new Set(routes.map((r) => r.mode));
  return ROUTE_MODE_ORDER.filter((m) => present.has(m));
}

function getActiveDays(routes: RouteEdge[]): number[] {
  const set = new Set<number>();
  for (const r of routes) {
    if (r.day && r.day > 0) set.add(r.day);
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Render the WebGL basemap at native high resolution (offscreen MapLibre instance)
 * with reference labels automatically stripped, so 2x/3x/4x exports have razor-sharp
 * road networks and coastlines instead of blurry upscaled screen pixels.
 */
async function captureCrispBasemapCanvas(
  sourceMap: maplibregl.Map,
  style: StyleConfig,
  crop: CropRect,
  scale: number,
  tileAccess: TileAccess,
  requireNativeResolution = false
): Promise<HTMLCanvasElement | null> {
  const srcCanvas = sourceMap.getCanvas();
  const rect = srcCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  // At zero pitch, moving the camera to the crop midpoint preserves world-to-pixel
  // alignment. Rendering only that area bounds GPU memory by the PNG dimensions.
  const useCropViewport = requireNativeResolution && sourceMap.getPitch() === 0;
  const sourceArea = useCropViewport ? { ...crop, x: 0, y: 0 } : crop;
  const viewportWidth = Math.round(useCropViewport ? crop.width : rect.width);
  const viewportHeight = Math.round(useCropViewport ? crop.height : rect.height);
  const center = useCropViewport
    ? sourceMap.unproject([crop.x + crop.width / 2, crop.y + crop.height / 2])
    : sourceMap.getCenter();
  const outW = Math.round(crop.width * scale);
  const outH = Math.round(crop.height * scale);
  const maxDim = Math.max(rect.width, rect.height);
  const maxSafeRatio = Math.floor((7600 / maxDim) * 10) / 10;
  const targetRatio = requireNativeResolution
    ? scale
    : Math.max(1, Math.min(scale, maxSafeRatio, 4));

  const currentRatio = srcCanvas.width / rect.width;
  // If on-screen canvas already has sufficient resolution AND reference labels are off, reuse directly
  if (!requireNativeResolution && !style.showReferenceLabels && currentRatio >= targetRatio * 0.96) {
    return null;
  }

  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '-99999px';
  host.style.width = `${viewportWidth}px`;
  host.style.height = `${viewportHeight}px`;
  host.style.pointerEvents = 'none';
  host.style.visibility = 'hidden';
  document.body.appendChild(host);

  let offscreen: maplibregl.Map | null = null;
  try {
    const exportStyle = createBasemapStyle({ ...style, showReferenceLabels: false }, tileAccess.cloudTileBase);
    offscreen = new maplibregl.Map({
      container: host,
      style: exportStyle,
      center,
      zoom: sourceMap.getZoom(),
      bearing: sourceMap.getBearing(),
      pitch: sourceMap.getPitch(),
      // The painter floors its backing dimensions. Avoid rounding down an exact
      // integer long edge after floating-point division above.
      pixelRatio: requireNativeResolution ? targetRatio + 1e-6 : targetRatio,
      ...(requireNativeResolution ? {
        maxCanvasSize: useCropViewport ? [4097, 4097] : [7600, 7600],
      } : {}),
      interactive: false,
      attributionControl: false,
      preserveDrawingBuffer: true,
      fadeDuration: 0,
      antialias: true,
      transformRequest: (url: string) => authorizeTileRequest(url, tileAccess.cloudTileBase, tileAccess.cloudToken),
    } as any);

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => resolve(), 8500);
      offscreen!.once('idle', () => {
        window.clearTimeout(timeout);
        resolve();
      });
      offscreen!.once('error', (e) => {
        // Ignore non-fatal tile warnings; only reject if style completely fails
        if (!offscreen?.isStyleLoaded()) {
          window.clearTimeout(timeout);
          reject(e);
        }
      });
    });

    await new Promise<void>((resolve) => {
      offscreen!.once('render', () => resolve());
      offscreen!.triggerRepaint();
    });

    const hiCanvas = offscreen.getCanvas();
    const hiScaleX = hiCanvas.width / (useCropViewport ? viewportWidth : rect.width);
    const hiScaleY = hiCanvas.height / (useCropViewport ? viewportHeight : rect.height);
    // The shorter edge may round up by one pixel in the final PNG.
    if (requireNativeResolution &&
      (Math.round(sourceArea.width * hiScaleX) + Number(outW < outH) < outW ||
        Math.round(sourceArea.height * hiScaleY) + Number(outH < outW) < outH)) {
      throw new Error('Native PNG resolution exceeds the available WebGL buffer');
    }
    const snap = document.createElement('canvas');
    snap.width = outW;
    snap.height = outH;
    const sctx = snap.getContext('2d');
    if (!sctx) return null;

    sctx.fillStyle = style.basemapWaterColor;
    sctx.fillRect(0, 0, outW, outH);
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(
      hiCanvas,
      sourceArea.x * hiScaleX,
      sourceArea.y * hiScaleY,
      sourceArea.width * hiScaleX,
      sourceArea.height * hiScaleY,
      0,
      0,
      outW,
      outH
    );
    return snap;
  } catch (error) {
    if (requireNativeResolution) throw error;
    return null;
  } finally {
    try {
      offscreen?.remove();
    } catch {
      // ignore
    }
    host.remove();
  }
}

/**
 * Draw crisp minimalist direction chevron on Canvas 2D
 */
function drawChevronCanvas(
  ctx: CanvasRenderingContext2D,
  arrow: RouteArrowSample,
  color: string,
  haloColor: string,
  routeWidth: number
) {
  const size = Math.max(3.6, routeWidth * 2.05);
  ctx.save();
  ctx.translate(arrow.x, arrow.y);
  ctx.rotate((arrow.angleDeg * Math.PI) / 180);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(-size * 0.72, -size * 0.62);
  ctx.lineTo(size * 0.35, 0);
  ctx.lineTo(-size * 0.72, size * 0.62);

  ctx.strokeStyle = haloColor;
  ctx.lineWidth = Math.max(3.2, routeWidth * 1.9);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.35, routeWidth * 0.78);
  ctx.stroke();
  ctx.restore();
}

/**
 * Draw editorial Poster HUD + minimalist cartographic scale bar onto Canvas 2D.
 */
function drawPosterHudCanvas(
  ctx: CanvasRenderingContext2D,
  title: string,
  nodes: MapNode[],
  routes: RouteEdge[],
  style: StyleConfig,
  cropW: number,
  cropH: number,
  mapCenter: { lng: number; lat: number },
  mapZoom: number
) {
  const hud = style.hud;
  const lightBg = isLightColor(style.basemapLandColor);
  const textMain = style.labelColor;
  const textMuted = lightBg ? 'rgba(40,36,32,0.65)' : 'rgba(240,239,234,0.62)';
  const accent = style.routeColor;
  const halo = lightBg ? 'rgba(239,236,230,0.88)' : 'rgba(8,8,10,0.82)';

  const padX = 26;
  const padY = 24;

  const drawCrispText = (
    text: string,
    x: number,
    y: number,
    font: string,
    color: string,
    letterSpacingPx = 0
  ) => {
    ctx.save();
    ctx.font = font;
    if ('letterSpacing' in ctx) {
      (ctx as any).letterSpacing = `${letterSpacingPx}px`;
    }
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3.5;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  if (hud.showPosterHud) {
    const isRight = hud.corner === 'top-right' || hud.corner === 'bottom-right';
    const isBottom = hud.corner === 'bottom-left' || hud.corner === 'bottom-right';
    const anchorX = isRight ? cropW - padX : padX;
    const titleSize = hud.titleFontSize ?? 22;
    const titleFontStack = buildHudFontStack(style, 'title');
    const metaFontStack = buildHudFontStack(style, 'meta');
    const subFontStack = buildSubtitleFontStack();

    const statsLine = hud.showStats ? buildStatsLine(nodes, routes, style) : '';
    const rawSubParts = [hud.subtitle.trim(), hud.dateRange.trim()].filter(Boolean);
    const metaSub = rawSubParts.join('  ·  ').toUpperCase();
    const coordsLine = hud.showCoordinates ? formatEditorialCoords(mapCenter.lng, mapCenter.lat) : '';

    const activeDays = hud.colorByDay ? getActiveDays(routes) : [];
    const activeModes = !hud.colorByDay && hud.differentiateModes ? getActiveModes(routes) : [];
    const hasLegend = hud.showLegend && (activeDays.length > 0 || activeModes.length > 0);

    type LegendEntry = { label: string; color: string; dash?: number[]; width: number };
    const legendRows: LegendEntry[][] = [];
    const maxLegendW = Math.max(180, Math.min(360, cropW - padX * 2));

    if (hasLegend) {
      const rawItems =
        activeDays.length > 0
          ? activeDays.map((d) => ({
              label: hud.language === 'zh' ? `第${d}天` : `Day ${d}`,
              color: DAY_PALETTE[(d - 1) % DAY_PALETTE.length].stroke,
              dash: undefined as number[] | undefined,
            }))
          : activeModes.map((m) => ({
              label:
                hud.language === 'zh'
                  ? ROUTE_MODE_META[m].shortLabel
                  : ROUTE_MODE_META[m].enLabel,
              color: style.routeColor,
              dash: getRouteDashArray(m, true),
            }));

      ctx.save();
      ctx.font = `400 11px ${metaFontStack}`;
      let currentRow: LegendEntry[] = [];
      let rowW = 0;
      for (const it of rawItems) {
        const w = 22 + ctx.measureText(it.label).width + 14;
        if (currentRow.length > 0 && rowW + w - 14 > maxLegendW) {
          legendRows.push(currentRow);
          currentRow = [];
          rowW = 0;
        }
        currentRow.push({ ...it, width: w });
        rowW += w;
      }
      if (currentRow.length > 0) legendRows.push(currentRow);
      ctx.restore();
    }

    const titleLineH = Math.round(titleSize * 1.26);
    let blockH = titleLineH;
    if (metaSub) blockH += 17;
    if (coordsLine) blockH += 15;
    if (statsLine) blockH += 21;
    if (legendRows.length > 0) blockH += 7 + legendRows.length * 18;

    let curY = isBottom ? cropH - padY - blockH : padY;

    ctx.save();
    ctx.textAlign = isRight ? 'right' : 'left';
    ctx.textBaseline = 'top';

    // Title
    drawCrispText(
      title || '旅行路线',
      anchorX,
      curY,
      `500 ${titleSize}px ${titleFontStack}`,
      textMain,
      0.5
    );
    curY += titleLineH;

    // Subtitle + Date range (matches uppercase tracking-widest live HUD)
    if (metaSub) {
      drawCrispText(
        metaSub,
        anchorX,
        curY,
        `400 10.5px ${subFontStack}`,
        textMuted,
        1.1
      );
      curY += 17;
    }

    // Minimalist Center Coordinates
    if (coordsLine) {
      drawCrispText(
        coordsLine,
        anchorX,
        curY,
        `400 9.5px ${subFontStack}`,
        textMuted,
        0.9
      );
      curY += 15;
    }

    // Stats summary
    if (statsLine) {
      drawCrispText(
        statsLine,
        anchorX,
        curY,
        `400 12.5px ${metaFontStack}`,
        accent
      );
      curY += 21;
    }

    // Legend rows
    if (legendRows.length > 0) {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      let ly = curY + 8;
      for (const row of legendRows) {
        const totalW = row.reduce((a, b) => a + b.width, 0) - 14;
        let lx = isRight ? anchorX - totalW : anchorX;
        for (const it of row) {
          ctx.save();
          ctx.strokeStyle = it.color;
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          if (it.dash) ctx.setLineDash(it.dash);
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + 16, ly);
          ctx.stroke();
          ctx.restore();

          drawCrispText(
            it.label,
            lx + 21,
            ly,
            `400 11px ${metaFontStack}`,
            textMuted
          );
          lx += it.width;
        }
        ly += 18;
      }
    }

    ctx.restore();
  }

  // Minimalist Scale Bar (always placed cleanly at the opposite bottom corner from HUD)
  if (hud.showScaleBar) {
    const scaleInfo = computeScaleBar(mapCenter.lat, mapZoom, 84);
    const placeLeft = hud.showPosterHud && hud.corner === 'bottom-right';
    const sx = placeLeft ? padX : cropW - padX - scaleInfo.widthPx;
    const sy = cropH - padY - 3;

    ctx.save();
    // Hairline shadow halo
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(sx, sy - 4);
    ctx.lineTo(sx, sy);
    ctx.lineTo(sx + scaleInfo.widthPx, sy);
    ctx.lineTo(sx + scaleInfo.widthPx, sy - 4);
    ctx.stroke();

    // Crisp hairline
    ctx.strokeStyle = textMuted;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 4);
    ctx.lineTo(sx, sy);
    ctx.lineTo(sx + scaleInfo.widthPx, sy);
    ctx.lineTo(sx + scaleInfo.widthPx, sy - 4);
    ctx.stroke();

    ctx.textAlign = placeLeft ? 'left' : 'right';
    ctx.textBaseline = 'bottom';
    drawCrispText(
      scaleInfo.label,
      placeLeft ? sx : sx + scaleInfo.widthPx,
      sy - 6,
      `400 9.5px ${buildSubtitleFontStack()}`,
      textMuted,
      0.6
    );
    ctx.restore();
  }
}

/**
 * High-resolution PNG export (2x/3x/4x) with native high-DPI basemap capture,
 * complete font preloading, distinct multi-modal styles, node markers, direction arrows,
 * minimalist cartographic decorations, and WYSIWYG Poster HUD.
 */
export async function exportHighResPng(params: {
  map: maplibregl.Map;
  title: string;
  nodes: MapNode[];
  routes: RouteEdge[];
  style: StyleConfig;
  crop: CropRect;
  scale: number;
  requireNativeResolution?: boolean;
  filename: string;
} & TileAccess): Promise<void> {
  const { map, title, nodes, routes, style, crop, scale, filename } = params;
  const titleSize = style.hud.titleFontSize ?? 22;

  // Preload all active + fallback fonts & weights so Canvas never hits a missing-face race
  await Promise.allSettled([
    document.fonts.load(`400 ${style.majorFontSize}px "${style.fontFamily}"`),
    document.fonts.load(`400 ${style.minorFontSize}px "${style.fontFamily}"`),
    document.fonts.load(`500 ${titleSize}px "${style.fontFamily}"`),
    document.fonts.load(`400 ${titleSize}px "LXGW WenKai"`),
    document.fonts.load(`500 ${titleSize}px "LXGW WenKai"`),
    document.fonts.load(`400 12px "Fraunces Soft"`),
    document.fonts.load(`400 ${titleSize}px "Irohamaru"`),
    document.fonts.load(`500 ${titleSize}px "Irohamaru"`),
    document.fonts.ready,
  ]);

  const outW = Math.round(crop.width * scale);
  const outH = Math.round(crop.height * scale);

  const crispBasemap = await captureCrispBasemapCanvas(map, style, crop, scale, params, params.requireNativeResolution);
  if (params.requireNativeResolution && !crispBasemap) {
    throw new Error('Unable to render a native-resolution PNG basemap');
  }

  // Reuse the basemap canvas for overlays to avoid allocating a second full-sized bitmap.
  const canvas = crispBasemap ?? document.createElement('canvas');
  if (!crispBasemap) {
    canvas.width = outW;
    canvas.height = outH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // The desktop exporter falls back to the live canvas if offline rendering is unavailable.
  if (!crispBasemap) {
    await new Promise<void>((resolve) => {
      map.once('render', () => resolve());
      map.triggerRepaint();
    });
    const glCanvas = map.getCanvas();
    const mapRect = glCanvas.getBoundingClientRect();
    const glScaleX = glCanvas.width / mapRect.width;
    const glScaleY = glCanvas.height / mapRect.height;

    ctx.fillStyle = style.basemapWaterColor;
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      glCanvas,
      crop.x * glScaleX,
      crop.y * glScaleY,
      crop.width * glScaleX,
      crop.height * glScaleY,
      0,
      0,
      outW,
      outH
    );
  }

  ctx.save();
  ctx.scale(scale, scale);

  // World-to-cropped coordinate transform
  ctx.save();
  ctx.translate(-crop.x, -crop.y);

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const parallelOffsets = computeRouteParallelOffsets(routes);
  const project = (coord: [number, number]): Point2D => {
    const p = map.project(coord);
    return [p.x, p.y];
  };
  const hiddenOverlayLabelIds = computeHiddenOverlayLabelIds({
    nodes,
    project,
    majorFontSize: style.majorFontSize,
    minorFontSize: style.minorFontSize,
  });

  const builtEntries: Array<{
    edge: RouteEdge;
    path: Path2D;
    midpoint: Point2D;
    arrows: RouteArrowSample[];
    colors: { stroke: string; glow: string };
    dash?: number[];
    distKm: number;
  }> = [];

  for (const edge of routes) {
    const from = nodeMap.get(edge.fromId);
    const to = nodeMap.get(edge.toId);
    if (!from || !to) continue;
    const built = buildOrganicRoutePath(
      edge,
      [from.lng, from.lat],
      [to.lng, to.lat],
      style.smoothness,
      project,
      parallelOffsets.get(edge.id) ?? 0
    );
    if (!built.svgPath) continue;
    builtEntries.push({
      edge,
      path: new Path2D(built.svgPath),
      midpoint: built.midpoint,
      arrows: built.arrows,
      colors: getRouteVisualColors(style, edge.day),
      dash: getRouteDashArray(edge.mode, style.hud.differentiateModes),
      distKm: getEdgeDistanceKm(edge, nodeMap),
    });
  }

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 2. Routes glow & core
  for (const item of builtEntries) {
    if (style.routeGlowStrength > 0.02) {
      ctx.save();
      ctx.strokeStyle = item.colors.glow;
      ctx.globalAlpha = Math.min(0.45, 0.28 * style.routeGlowStrength);
      ctx.lineWidth = style.routeWidth * 2.5;
      ctx.shadowColor = item.colors.glow;
      ctx.shadowBlur = 11 * style.routeGlowStrength * scale;
      if (item.dash) ctx.setLineDash(item.dash);
      ctx.stroke(item.path);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = item.colors.glow;
      ctx.globalAlpha = Math.min(0.75, 0.45 * style.routeGlowStrength);
      ctx.lineWidth = style.routeWidth * 1.3;
      ctx.shadowColor = item.colors.glow;
      ctx.shadowBlur = 4.5 * style.routeGlowStrength * scale;
      if (item.dash) ctx.setLineDash(item.dash);
      ctx.stroke(item.path);
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = item.colors.stroke;
    ctx.lineWidth = style.routeWidth;
    if (item.dash) ctx.setLineDash(item.dash);
    ctx.stroke(item.path);
    ctx.restore();
  }

  const lightBg = isLightColor(style.basemapLandColor);
  const haloColor = lightBg ? 'rgba(239, 236, 230, 0.88)' : 'rgba(10, 10, 12, 0.84)';

  // 2b. Optional subtle direction chevrons
  if (style.hud.showDirectionArrows) {
    for (const item of builtEntries) {
      for (const arrow of item.arrows) {
        drawChevronCanvas(ctx, arrow, item.colors.stroke, haloColor, style.routeWidth);
      }
    }
  }

  // Optional subtle per-route distance tags
  if (style.hud.showRouteDistances) {
    for (const item of builtEntries) {
      const txt = formatDistanceCompact(item.distKm);
      if (!txt) continue;
      ctx.save();
      ctx.font = `400 10px ${buildSubtitleFontStack()}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = haloColor;
      ctx.strokeText(txt, item.midpoint[0], item.midpoint[1] - 8);
      ctx.fillStyle = item.colors.stroke;
      ctx.globalAlpha = 0.85;
      ctx.fillText(txt, item.midpoint[0], item.midpoint[1] - 8);
      ctx.restore();
    }
  }

  // 3. Glowing destination nodes (with airport/station/port/start/end markers)
  const sortedNodes = [...nodes].sort(
    (a, b) => (a.tier === 'major' ? 1 : -1) - (b.tier === 'major' ? 1 : -1)
  );
  for (const node of sortedNodes) {
    const [x, y] = project([node.lng, node.lat]);
    const isMajor = node.tier === 'major';
    const r = isMajor ? style.majorDotRadius : style.minorDotRadius;
    const nodeColors = getRouteVisualColors(style, node.day);
    const glowHex = style.hud.colorByDay && node.day ? nodeColors.glow : style.nodeGlowColor;

    drawNodeMarkerCanvas(
      ctx,
      x,
      y,
      r,
      isMajor,
      node.icon,
      style.nodeCoreColor,
      glowHex,
      style.routeGlowStrength,
      style.basemapLandColor
    );
  }

  // 4. Typography labels
  for (const node of sortedNodes) {
    if (node.hideLabel || hiddenOverlayLabelIds.has(node.id)) continue;
    const [x, y] = project([node.lng, node.lat]);
    const isMajor = node.tier === 'major';
    const fontSize = isMajor ? style.majorFontSize : style.minorFontSize;
    const lx = x + node.labelOffset[0];
    const ly = y + node.labelOffset[1];

    ctx.save();
    ctx.font = `400 ${fontSize}px ${buildFontStack(style.fontFamily)}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign =
      node.labelAnchor === 'start' ? 'left' : node.labelAnchor === 'end' ? 'right' : 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = isMajor ? 4.2 : 3.4;
    ctx.strokeStyle = haloColor;
    ctx.strokeText(node.name, lx, ly);

    ctx.fillStyle = style.labelColor;
    ctx.fillText(node.name, lx, ly);
    ctx.restore();
  }

  ctx.restore(); // back to cropped 0..cropW, 0..cropH

  // 5. Editorial Poster HUD + Scale Bar inside the crop frame
  const center = map.getCenter();
  drawPosterHudCanvas(
    ctx,
    title,
    nodes,
    routes,
    style,
    crop.width,
    crop.height,
    { lng: center.lng, lat: center.lat },
    map.getZoom()
  );

  ctx.restore();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png', 1.0)
  );
  if (!blob) throw new Error('Failed to encode PNG');
  downloadBlob(blob, sanitizeFilename(filename, 'route-map.png'));
}

/**
 * Layered Figma / Illustrator SVG exporter with full HUD + Legend + Scale Bar + Node Markers.
 */
export async function exportLayeredSvg(params: {
  map: maplibregl.Map;
  title: string;
  nodes: MapNode[];
  routes: RouteEdge[];
  style: StyleConfig;
  crop: CropRect;
  includeBasemap: boolean;
  filename: string;
} & TileAccess): Promise<void> {
  const { map, title, nodes, routes, style, crop, includeBasemap, filename } = params;

  let basemapDataUrl = '';
  if (includeBasemap) {
    const crisp = await captureCrispBasemapCanvas(map, style, crop, 2, params);
    if (crisp) {
      basemapDataUrl = crisp.toDataURL('image/png');
    } else {
      await new Promise<void>((resolve) => {
        map.once('render', () => resolve());
        map.triggerRepaint();
      });
      const glCanvas = map.getCanvas();
      const mapRect = glCanvas.getBoundingClientRect();
      const glScaleX = glCanvas.width / mapRect.width;
      const glScaleY = glCanvas.height / mapRect.height;

      const bgCanvas = document.createElement('canvas');
      bgCanvas.width = Math.round(crop.width * 2);
      bgCanvas.height = Math.round(crop.height * 2);
      const ctx = bgCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = style.basemapWaterColor;
        ctx.fillRect(0, 0, bgCanvas.width, bgCanvas.height);
        ctx.drawImage(
          glCanvas,
          crop.x * glScaleX,
          crop.y * glScaleY,
          crop.width * glScaleX,
          crop.height * glScaleY,
          0,
          0,
          bgCanvas.width,
          bgCanvas.height
        );
        basemapDataUrl = bgCanvas.toDataURL('image/png');
      }
    }
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const parallelOffsets = computeRouteParallelOffsets(routes);
  const projectScreen = (coord: [number, number]): Point2D => {
    const p = map.project(coord);
    return [p.x, p.y];
  };
  const hiddenOverlayLabelIds = computeHiddenOverlayLabelIds({
    nodes,
    project: projectScreen,
    majorFontSize: style.majorFontSize,
    minorFontSize: style.minorFontSize,
  });
  const projectCropped = (coord: [number, number]): Point2D => {
    const p = projectScreen(coord);
    return [p[0] - crop.x, p[1] - crop.y];
  };

  const builtRoutes: Array<{
    id: string;
    label: string;
    d: string;
    midpoint: Point2D;
    arrows: RouteArrowSample[];
    stroke: string;
    glow: string;
    dash?: string;
    distText: string;
  }> = [];

  for (const edge of routes) {
    const from = nodeMap.get(edge.fromId);
    const to = nodeMap.get(edge.toId);
    if (!from || !to) continue;
    const built = buildOrganicRoutePath(
      edge,
      [from.lng, from.lat],
      [to.lng, to.lat],
      style.smoothness,
      projectCropped,
      parallelOffsets.get(edge.id) ?? 0
    );
    if (!built.svgPath) continue;
    const colors = getRouteVisualColors(style, edge.day);
    const dashArr = getRouteDashArray(edge.mode, style.hud.differentiateModes);
    builtRoutes.push({
      id: edge.id,
      label: `${from.name}-${to.name}`,
      d: built.svgPath,
      midpoint: built.midpoint,
      arrows: built.arrows,
      stroke: colors.stroke,
      glow: colors.glow,
      dash: dashArr ? dashArr.join(' ') : undefined,
      distText: formatDistanceCompact(getEdgeDistanceKm(edge, nodeMap)),
    });
  }

  const lightBg = isLightColor(style.basemapLandColor);
  const haloColor = lightBg ? '#EFECE6' : '#0A0A0C';
  const mutedFill = lightBg ? '#4A453F' : '#A8A6A0';
  const fontStack = escapeXml(buildFontStack(style.fontFamily));
  const hudTitleFont = escapeXml(buildHudFontStack(style, 'title'));
  const hudMetaFont = escapeXml(buildHudFontStack(style, 'meta'));
  const subFont = escapeXml(buildSubtitleFontStack());
  const glowStd = (3.6 * Math.max(0.2, style.routeGlowStrength)).toFixed(2);
  const minorNodes = nodes.filter((n) => n.tier === 'minor');
  const majorNodes = nodes.filter((n) => n.tier === 'major');
  const center = map.getCenter();
  const zoom = map.getZoom();

  const renderNodeSvg = (n: MapNode) => {
    const [x, y] = projectCropped([n.lng, n.lat]);
    const isMajor = n.tier === 'major';
    const r = isMajor ? style.majorDotRadius : style.minorDotRadius;
    const colors = getRouteVisualColors(style, n.day);
    const glowHex = style.hud.colorByDay && n.day ? colors.glow : style.nodeGlowColor;
    return buildNodeMarkerSvgMarkup(
      x,
      y,
      r,
      isMajor,
      n.icon,
      style.nodeCoreColor,
      glowHex,
      style.routeGlowStrength,
      style.basemapLandColor,
      `node-${escapeXml(n.name)}`
    );
  };

  const renderLabelSvg = (n: MapNode) => {
    if (n.hideLabel || hiddenOverlayLabelIds.has(n.id)) return '';
    const [x, y] = projectCropped([n.lng, n.lat]);
    const isMajor = n.tier === 'major';
    const fontSize = isMajor ? style.majorFontSize : style.minorFontSize;
    const lx = (x + n.labelOffset[0]).toFixed(2);
    const ly = (y + n.labelOffset[1]).toFixed(2);
    return `    <text x="${lx}" y="${ly}" font-family="${fontStack}" font-size="${fontSize}" fill="${style.labelColor}" text-anchor="${n.labelAnchor}" dominant-baseline="central" paint-order="stroke" stroke="${haloColor}" stroke-width="${isMajor ? 3.8 : 3.0}" stroke-linejoin="round">${escapeXml(n.name)}</text>`;
  };

  // Direction arrows SVG layer
  let arrowsSvg = '';
  if (style.hud.showDirectionArrows) {
    const sz = Math.max(3.6, style.routeWidth * 2.05);
    const chevronPath = `M ${(-sz * 0.72).toFixed(2)} ${(-sz * 0.62).toFixed(2)} L ${(sz * 0.35).toFixed(2)} 0 L ${(-sz * 0.72).toFixed(2)} ${(sz * 0.62).toFixed(2)}`;
    const lines: string[] = [];
    for (const r of builtRoutes) {
      for (const a of r.arrows) {
        const tf = `translate(${a.x.toFixed(2)}, ${a.y.toFixed(2)}) rotate(${a.angleDeg.toFixed(1)})`;
        lines.push(
          `    <path d="${chevronPath}" transform="${tf}" stroke="${haloColor}" stroke-width="${Math.max(3.2, style.routeWidth * 1.9).toFixed(2)}" />`,
          `    <path d="${chevronPath}" transform="${tf}" stroke="${r.stroke}" stroke-width="${Math.max(1.35, style.routeWidth * 0.78).toFixed(2)}" />`
        );
      }
    }
    if (lines.length > 0) {
      arrowsSvg = `  <g id="Route_Arrows" fill="none" stroke-linecap="round" stroke-linejoin="round">\n${lines.join('\n')}\n  </g>`;
    }
  }

  // Poster HUD + Legend SVG layer
  let hudSvg = '';
  const padX = 26;
  const padY = 24;
  if (style.hud.showPosterHud) {
    const hud = style.hud;
    const isRight = hud.corner === 'top-right' || hud.corner === 'bottom-right';
    const isBottom = hud.corner === 'bottom-left' || hud.corner === 'bottom-right';
    const anchorX = isRight ? crop.width - padX : padX;
    const textAnchor = isRight ? 'end' : 'start';
    const titleSize = hud.titleFontSize ?? 22;
    const titleLineH = Math.round(titleSize * 1.26);

    const metaSub = [hud.subtitle.trim(), hud.dateRange.trim()]
      .filter(Boolean)
      .join('  ·  ')
      .toUpperCase();
    const coordsLine = hud.showCoordinates ? formatEditorialCoords(center.lng, center.lat) : '';
    const statsLine = hud.showStats ? buildStatsLine(nodes, routes, style) : '';

    const activeDays = hud.colorByDay ? getActiveDays(routes) : [];
    const activeModes = !hud.colorByDay && hud.differentiateModes ? getActiveModes(routes) : [];
    const legendItems = hud.showLegend
      ? activeDays.length > 0
        ? activeDays.map((d) => ({
            label: hud.language === 'zh' ? `第${d}天` : `Day ${d}`,
            color: DAY_PALETTE[(d - 1) % DAY_PALETTE.length].stroke,
            dash: undefined as string | undefined,
          }))
        : activeModes.map((m) => {
            const d = getRouteDashArray(m, true);
            return {
              label:
                hud.language === 'zh'
                  ? ROUTE_MODE_META[m].shortLabel
                  : ROUTE_MODE_META[m].enLabel,
              color: style.routeColor,
              dash: d ? d.join(' ') : undefined,
            };
          })
      : [];

    // Wrap legend items cleanly into rows (~max 360px)
    const maxLegendW = Math.max(180, Math.min(360, crop.width - padX * 2));
    const legendRows: Array<Array<{ label: string; color: string; dash?: string; estW: number }>> = [];
    if (legendItems.length > 0) {
      let row: Array<{ label: string; color: string; dash?: string; estW: number }> = [];
      let rowW = 0;
      for (const it of legendItems) {
        // Approximate label width (11px for CJK, 6.5px for ASCII)
        let textW = 0;
        for (const ch of it.label) textW += ch.charCodeAt(0) > 255 ? 11.2 : 6.5;
        const estW = 22 + textW + 14;
        if (row.length > 0 && rowW + estW - 14 > maxLegendW) {
          legendRows.push(row);
          row = [];
          rowW = 0;
        }
        row.push({ ...it, estW });
        rowW += estW;
      }
      if (row.length > 0) legendRows.push(row);
    }

    let blockH = titleLineH;
    if (metaSub) blockH += 17;
    if (coordsLine) blockH += 15;
    if (statsLine) blockH += 21;
    if (legendRows.length > 0) blockH += 7 + legendRows.length * 18;

    let curY = isBottom ? crop.height - padY - blockH : padY;
    const hudLines: string[] = [];

    hudLines.push(
      `    <text x="${anchorX}" y="${(curY + titleSize * 0.85).toFixed(1)}" font-family="${hudTitleFont}" font-size="${titleSize}" font-weight="500" letter-spacing="0.5" fill="${style.labelColor}" text-anchor="${textAnchor}" paint-order="stroke" stroke="${haloColor}" stroke-width="3.5" stroke-linejoin="round">${escapeXml(title || '旅行路线')}</text>`
    );
    curY += titleLineH;

    if (metaSub) {
      hudLines.push(
        `    <text x="${anchorX}" y="${(curY + 10).toFixed(1)}" font-family="${subFont}" font-size="10.5" letter-spacing="1.1" fill="${mutedFill}" text-anchor="${textAnchor}" paint-order="stroke" stroke="${haloColor}" stroke-width="3" stroke-linejoin="round">${escapeXml(metaSub)}</text>`
      );
      curY += 17;
    }

    if (coordsLine) {
      hudLines.push(
        `    <text x="${anchorX}" y="${(curY + 9).toFixed(1)}" font-family="${subFont}" font-size="9.5" letter-spacing="0.9" fill="${mutedFill}" text-anchor="${textAnchor}" paint-order="stroke" stroke="${haloColor}" stroke-width="2.8" stroke-linejoin="round">${escapeXml(coordsLine)}</text>`
      );
      curY += 15;
    }

    if (statsLine) {
      hudLines.push(
        `    <text x="${anchorX}" y="${(curY + 12).toFixed(1)}" font-family="${hudMetaFont}" font-size="12.5" fill="${style.routeColor}" text-anchor="${textAnchor}" paint-order="stroke" stroke="${haloColor}" stroke-width="3" stroke-linejoin="round">${escapeXml(statsLine)}</text>`
      );
      curY += 21;
    }

    if (legendRows.length > 0) {
      let ly = curY + 8;
      for (const row of legendRows) {
        const totalW = row.reduce((a, b) => a + b.estW, 0) - 14;
        let lx = isRight ? anchorX - totalW : anchorX;
        for (const it of row) {
          hudLines.push(
            `    <line x1="${lx.toFixed(1)}" y1="${ly.toFixed(1)}" x2="${(lx + 16).toFixed(1)}" y2="${ly.toFixed(1)}" stroke="${it.color}" stroke-width="2" stroke-linecap="round"${it.dash ? ` stroke-dasharray="${it.dash}"` : ''} />`,
            `    <text x="${(lx + 21).toFixed(1)}" y="${ly.toFixed(1)}" font-family="${hudMetaFont}" font-size="11" fill="${mutedFill}" text-anchor="start" dominant-baseline="central" paint-order="stroke" stroke="${haloColor}" stroke-width="2.8" stroke-linejoin="round">${escapeXml(it.label)}</text>`
          );
          lx += it.estW;
        }
        ly += 18;
      }
    }

    hudSvg = `  <g id="Poster_HUD">\n${hudLines.join('\n')}\n  </g>`;
  }

  // Minimalist Scale Bar SVG layer
  let scaleSvg = '';
  if (style.hud.showScaleBar) {
    const scaleInfo = computeScaleBar(center.lat, zoom, 84);
    const placeLeft = style.hud.showPosterHud && style.hud.corner === 'bottom-right';
    const sx = placeLeft ? padX : crop.width - padX - scaleInfo.widthPx;
    const sy = crop.height - padY - 3;
    const barPath = `M ${sx} ${sy - 4} L ${sx} ${sy} L ${sx + scaleInfo.widthPx} ${sy} L ${sx + scaleInfo.widthPx} ${sy - 4}`;
    scaleSvg = `  <g id="Scale_Bar">
    <path d="${barPath}" fill="none" stroke="${haloColor}" stroke-width="3.2" stroke-linecap="square" />
    <path d="${barPath}" fill="none" stroke="${mutedFill}" stroke-width="1.1" stroke-linecap="square" />
    <text x="${placeLeft ? sx : sx + scaleInfo.widthPx}" y="${sy - 7}" font-family="${subFont}" font-size="9.5" letter-spacing="0.6" fill="${mutedFill}" text-anchor="${placeLeft ? 'start' : 'end'}" paint-order="stroke" stroke="${haloColor}" stroke-width="2.8" stroke-linejoin="round">${escapeXml(scaleInfo.label)}</text>
  </g>`;
  }

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${crop.width}" height="${crop.height}" viewBox="0 0 ${crop.width} ${crop.height}">
  <defs>
    <filter id="routeGlow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="${glowStd}" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>
${
  includeBasemap && basemapDataUrl
    ? `  <g id="Basemap">
    <image x="0" y="0" width="${crop.width}" height="${crop.height}" href="${basemapDataUrl}" preserveAspectRatio="none" />
  </g>`
    : `  <g id="Background">
    <rect width="${crop.width}" height="${crop.height}" fill="${style.basemapWaterColor}" />
  </g>`
}
  <g id="Routes_Glow" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="${Math.min(0.65, 0.45 * style.routeGlowStrength).toFixed(2)}" filter="url(#routeGlow)">
${builtRoutes
  .map(
    (r) =>
      `    <path id="glow-${escapeXml(r.label)}" d="${r.d}" stroke="${r.glow}" stroke-width="${(
        style.routeWidth * 2.1
      ).toFixed(2)}"${r.dash ? ` stroke-dasharray="${r.dash}"` : ''} />`
  )
  .join('\n')}
  </g>
  <g id="Routes_Core" fill="none" stroke-linecap="round" stroke-linejoin="round">
${builtRoutes
  .map(
    (r) =>
      `    <path id="route-${escapeXml(r.label)}" d="${r.d}" stroke="${r.stroke}" stroke-width="${style.routeWidth.toFixed(2)}"${r.dash ? ` stroke-dasharray="${r.dash}"` : ''} />`
  )
  .join('\n')}
  </g>
${arrowsSvg}
${
  style.hud.showRouteDistances
    ? `  <g id="Route_Distances">
${builtRoutes
  .filter((r) => r.distText)
  .map(
    (r) =>
      `    <text x="${r.midpoint[0].toFixed(2)}" y="${(r.midpoint[1] - 8).toFixed(
        2
      )}" font-family="${subFont}" font-size="10" fill="${r.stroke}" text-anchor="middle" paint-order="stroke" stroke="${haloColor}" stroke-width="3">${escapeXml(
        r.distText
      )}</text>`
  )
  .join('\n')}
  </g>`
    : ''
}
  <g id="Nodes_Minor">
${minorNodes.map(renderNodeSvg).join('\n')}
  </g>
  <g id="Nodes_Major">
${majorNodes.map(renderNodeSvg).join('\n')}
  </g>
  <g id="Labels_Minor">
${minorNodes.map(renderLabelSvg).filter(Boolean).join('\n')}
  </g>
  <g id="Labels_Major">
${majorNodes.map(renderLabelSvg).filter(Boolean).join('\n')}
  </g>
${hudSvg}
${scaleSvg}
</svg>`;

  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  downloadBlob(blob, sanitizeFilename(filename, 'route-map_layered.svg'));
}
