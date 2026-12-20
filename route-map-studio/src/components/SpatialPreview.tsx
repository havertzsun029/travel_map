import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import type { ProjectPreview } from '../cloud';
import type { LngLat, Point2D } from '../types';
import { layoutPreview } from './RouteThumbnail';
import type { PlaceChildProject } from './placeChildren';
import './spatial-preview.css';

const MIN_OVERLAY_ZOOM = 11;
const MAX_OVERLAY_ROUTES = 96;
const MAX_OVERLAY_ROUTE_POINTS = 48;
const MAX_OVERLAY_NODES = 96;
const OVERLAY_VIEWPORT_PADDING = 24;
const WORLD_SHIFTS = [0, -360, 360] as const;
const MAX_PREVIEW_ITEMS = 3;
const EDGE_MARGIN = 8;
const THUMB_WIDTH = 84;
const THUMB_HEIGHT = 48;

type SpatialRouteSource = { id: string; points: LngLat[] };
type SpatialNodeSource = { id: string; coord: LngLat; major: boolean };
type SpatialProjectSource = {
  latMin: number;
  latMax: number;
  lngStart: number;
  lngEnd: number;
  routes: SpatialRouteSource[];
  nodes: SpatialNodeSource[];
};

function toLngLat(value: unknown): LngLat | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lng = Number(value[0]);
  const lat = Number(value[1]);
  return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
}

function downsamplePoints(points: LngLat[], limit: number): LngLat[] {
  if (points.length <= limit) return points;
  const sampled: LngLat[] = [];
  const last = points.length - 1;
  for (let index = 0; index < limit; index += 1) {
    sampled.push(points[Math.round((index * last) / (limit - 1))]);
  }
  return sampled;
}

function unwrapPoints(points: LngLat[]): LngLat[] {
  if (points.length <= 1) return points;
  const unwrapped: LngLat[] = [points[0]];
  let previousLng = points[0][0];
  for (let index = 1; index < points.length; index += 1) {
    let lng = points[index][0];
    while (lng - previousLng > 180) lng -= 360;
    while (lng - previousLng < -180) lng += 360;
    unwrapped.push([lng, points[index][1]]);
    previousLng = lng;
  }
  return unwrapped;
}

function longitudeArc(values: number[]): { start: number; end: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (values.length <= 1 || max - min <= 180) return { start: min, end: max };
  const normalized = values
    .map(value => ((value + 180) % 360 + 360) % 360 - 180)
    .sort((a, b) => a - b);
  let gapIndex = normalized.length - 1;
  let largestGap = normalized[0] + 360 - normalized[normalized.length - 1];
  for (let index = 0; index < normalized.length - 1; index += 1) {
    const gap = normalized[index + 1] - normalized[index];
    if (gap > largestGap) {
      largestGap = gap;
      gapIndex = index;
    }
  }
  const start = normalized[(gapIndex + 1) % normalized.length];
  let end = normalized[gapIndex];
  if (end < start) end += 360;
  return { start, end };
}

function SpatialRouteThumb({ preview }: { preview?: ProjectPreview }) {
  const { style, nodes, routes, fit, empty } = useMemo(
    () => layoutPreview(preview, undefined, THUMB_WIDTH, THUMB_HEIGHT, 0.68),
    [preview],
  );
  return (
    <svg
      className="rms-spatial-thumb-svg"
      viewBox={`0 0 ${THUMB_WIDTH} ${THUMB_HEIGHT}`}
      role="img"
      aria-label="子项目路线缩略图"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width={THUMB_WIDTH} height={THUMB_HEIGHT} fill={style.basemapLandColor} />
      {!empty &&
        routes.map((route, index) => (
          <polyline
            key={`route-${index}`}
            points={route.map(point => fit(point).join(',')).join(' ')}
            fill="none"
            stroke={style.routeColor}
            strokeWidth={1.3}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.92}
          />
        ))}
      {!empty &&
        nodes.map((node, index) => {
          const [x, y] = fit([node.lng, node.lat]);
          return (
            <circle
              key={`node-${index}`}
              cx={x}
              cy={y}
              r={node.major ? 2.2 : 1.4}
              fill={style.nodeCoreColor}
              stroke={style.basemapLandColor}
              strokeWidth={node.major ? 1 : 0.7}
            />
          );
        })}
      {empty && (
        <line
          x1={THUMB_WIDTH * 0.24}
          y1={THUMB_HEIGHT * 0.5}
          x2={THUMB_WIDTH * 0.76}
          y2={THUMB_HEIGHT * 0.5}
          stroke={style.labelColor}
          strokeOpacity={0.22}
          strokeWidth={1}
          strokeDasharray="2 3"
        />
      )}
    </svg>
  );
}

function computePopoverPosition(
  anchor: Point2D,
  anchorRadius: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  _preferBelow?: boolean,
): { left: number; top: number } {
  const gap = anchorRadius + 22;
  const maxLeft = Math.max(EDGE_MARGIN, viewportWidth - EDGE_MARGIN - width);
  const maxTop = Math.max(EDGE_MARGIN, viewportHeight - EDGE_MARGIN - height);
  const left = Math.max(EDGE_MARGIN, Math.min(anchor[0] - width / 2, maxLeft));
  const aboveTop = anchor[1] - gap - height;
  const belowTop = anchor[1] + gap;
  let top: number;
  if (aboveTop >= EDGE_MARGIN) {
    top = aboveTop;
  } else if (belowTop + height <= viewportHeight - EDGE_MARGIN) {
    top = belowTop;
  } else {
    const spaceAbove = anchor[1] - gap - EDGE_MARGIN;
    const spaceBelow = viewportHeight - EDGE_MARGIN - (anchor[1] + gap);
    top = spaceBelow > spaceAbove ? belowTop : aboveTop;
  }
  top = Math.max(EDGE_MARGIN, Math.min(top, maxTop));
  return { left, top };
}

interface SpatialOverlayProps {
  projects: readonly PlaceChildProject[];
  project: (coord: LngLat) => Point2D;
  viewportWidth: number;
  viewportHeight: number;
  zoom: number;
  visible: boolean;
}

export function SpatialOverlay({
  projects,
  project,
  viewportWidth,
  viewportHeight,
  zoom,
  visible,
}: SpatialOverlayProps) {
  const sources = useMemo(() => {
    const result: SpatialProjectSource[] = [];
    for (const item of projects) {
      const preview = item.preview;
      if (!preview) continue;
      const previewRoutes = Array.isArray(preview.routes) ? preview.routes : [];
      const previewNodes = Array.isArray(preview.nodes) ? preview.nodes : [];
      if (previewRoutes.length === 0 && previewNodes.length === 0) continue;
      const routes: SpatialRouteSource[] = [];
      const nodes: SpatialNodeSource[] = [];
      const lngs: number[] = [];
      let latMin = Infinity;
      let latMax = -Infinity;
      const extendBounds = (coord: LngLat) => {
        lngs.push(coord[0]);
        if (coord[1] < latMin) latMin = coord[1];
        if (coord[1] > latMax) latMax = coord[1];
      };
      for (const route of previewRoutes) {
        if (!Array.isArray(route)) continue;
        const points: LngLat[] = [];
        for (const point of route) {
          const coord = toLngLat(point);
          if (coord) points.push(coord);
        }
        if (points.length < 2) continue;
        const unwrapped = unwrapPoints(points);
        for (const coord of unwrapped) extendBounds(coord);
        routes.push({
          id: `${item.id}:route:${routes.length}`,
          points: downsamplePoints(unwrapped, MAX_OVERLAY_ROUTE_POINTS),
        });
      }
      for (const node of previewNodes) {
        if (!node || !Number.isFinite(node.lng) || !Number.isFinite(node.lat)) continue;
        const coord: LngLat = [node.lng, node.lat];
        extendBounds(coord);
        nodes.push({
          id: `${item.id}:node:${nodes.length}`,
          coord,
          major: Boolean(node.major),
        });
      }
      if (lngs.length === 0) continue;
      const { start, end } = longitudeArc(lngs);
      result.push({ latMin, latMax, lngStart: start, lngEnd: end, routes, nodes });
    }
    return result;
  }, [projects]);

  const projected = useMemo(() => {
    if (!visible || zoom < MIN_OVERLAY_ZOOM) return null;
    const margin = OVERLAY_VIEWPORT_PADDING;
    const screenRoutes: Array<{ id: string; d: string }> = [];
    const screenNodes: Array<{ id: string; x: number; y: number; major: boolean }> = [];

    const isProjectInViewport = (source: SpatialProjectSource) => {
      for (const shift of WORLD_SHIFTS) {
        const [x1, y1] = project([source.lngStart + shift, source.latMin]);
        const [x2, y2] = project([source.lngEnd + shift, source.latMax]);
        if (
          !Number.isFinite(x1) ||
          !Number.isFinite(y1) ||
          !Number.isFinite(x2) ||
          !Number.isFinite(y2)
        ) {
          continue;
        }
        const minX = Math.min(x1, x2);
        const maxX = Math.max(x1, x2);
        const minY = Math.min(y1, y2);
        const maxY = Math.max(y1, y2);
        if (
          maxX >= -margin &&
          minX <= viewportWidth + margin &&
          maxY >= -margin &&
          minY <= viewportHeight + margin
        ) {
          return true;
        }
      }
      return false;
    };

    for (const source of sources) {
      if (!isProjectInViewport(source)) continue;

      for (const route of source.routes) {
        if (screenRoutes.length >= MAX_OVERLAY_ROUTES) break;
        let visiblePoints: Point2D[] | null = null;
        for (const shift of WORLD_SHIFTS) {
          const points: Point2D[] = [];
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const [lng, lat] of route.points) {
            const [x, y] = project([lng + shift, lat]);
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            points.push([x, y]);
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
          if (points.length < 2) continue;
          if (
            maxX < -margin ||
            minX > viewportWidth + margin ||
            maxY < -margin ||
            minY > viewportHeight + margin
          ) {
            continue;
          }
          visiblePoints = points;
          break;
        }
        if (!visiblePoints) continue;
        screenRoutes.push({
          id: route.id,
          d: visiblePoints
            .map(
              ([x, y], index) =>
                `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`,
            )
            .join(' '),
        });
      }

      for (const node of source.nodes) {
        if (screenNodes.length >= MAX_OVERLAY_NODES) break;
        for (const shift of WORLD_SHIFTS) {
          const [x, y] = project([node.coord[0] + shift, node.coord[1]]);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (
            x < -margin ||
            x > viewportWidth + margin ||
            y < -margin ||
            y > viewportHeight + margin
          ) {
            continue;
          }
          screenNodes.push({ id: node.id, x, y, major: node.major });
          break;
        }
      }
    }
    return { routes: screenRoutes, nodes: screenNodes };
  }, [visible, zoom, sources, project, viewportWidth, viewportHeight]);

  if (!projected || (projected.routes.length === 0 && projected.nodes.length === 0)) {
    return null;
  }

  return (
    <svg
      className="rms-spatial-overlay"
      width={viewportWidth}
      height={viewportHeight}
      aria-hidden="true"
      focusable="false"
    >
      {projected.routes.length > 0 && (
        <g className="rms-spatial-routes" fill="none">
          {projected.routes.map(route => (
            <path key={route.id} d={route.d} className="rms-spatial-route" />
          ))}
        </g>
      )}
      {projected.nodes.length > 0 && (
        <g className="rms-spatial-nodes">
          {projected.nodes.map(node => (
            <circle
              key={node.id}
              cx={node.x}
              cy={node.y}
              r={node.major ? 3 : 2.2}
              className={node.major ? 'rms-spatial-node is-major' : 'rms-spatial-node'}
            />
          ))}
        </g>
      )}
    </svg>
  );
}

interface SpatialHoverPreviewProps {
  nodeId: string;
  anchor: Point2D;
  anchorRadius: number;
  projects: readonly PlaceChildProject[];
  viewportWidth: number;
  viewportHeight: number;
  preferBelow?: boolean;
}

export function SpatialHoverPreview({
  nodeId,
  anchor,
  anchorRadius,
  projects,
  viewportWidth,
  viewportHeight,
  preferBelow = false,
}: SpatialHoverPreviewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 232, height: 132 });
  const visibleProjects = projects.slice(0, MAX_PREVIEW_ITEMS);
  const hiddenCount = Math.max(0, projects.length - visibleProjects.length);

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const measure = () => {
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      setSize(previous =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [nodeId, projects, viewportWidth, viewportHeight]);

  if (visibleProjects.length === 0) return null;
  const position = computePopoverPosition(
    anchor,
    anchorRadius,
    size.width,
    size.height,
    viewportWidth,
    viewportHeight,
    preferBelow,
  );

  return (
    <div
      ref={rootRef}
      className="rms-spatial-popover"
      role="tooltip"
      aria-label="子项目预览"
      style={{ left: Math.round(position.left), top: Math.round(position.top) }}
    >
      <div className="rms-spatial-popover-list">
        {visibleProjects.map(item => {
          const title = item.title || '未命名行程';
          return (
            <div className="rms-spatial-popover-item" key={item.id}>
              <span className="rms-spatial-thumb" aria-hidden="true">
                <SpatialRouteThumb preview={item.preview} />
              </span>
              <span className="rms-spatial-popover-title" title={title}>
                {title}
              </span>
            </div>
          );
        })}
      </div>
      {hiddenCount > 0 && (
        <div className="rms-spatial-popover-more">
          <Layers size={13} aria-hidden="true" />
          <span>+{hiddenCount}</span>
        </div>
      )}
    </div>
  );
}
