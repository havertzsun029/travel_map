import type { LabelDirection, LngLat, MapNode, Point2D, RouteEdge } from '../types';
import { directionToOffset } from '../presets/samples';

function distSq(a: Point2D, b: Point2D): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function pointToSegmentDistSq(p: Point2D, v: Point2D, w: Point2D): number {
  const l2 = distSq(v, w);
  if (l2 === 0) return distSq(p, v);
  let t = ((p[0] - v[0]) * (w[0] - v[0]) + (p[1] - v[1]) * (w[1] - v[1])) / l2;
  t = Math.max(0, Math.min(1, t));
  const proj: Point2D = [v[0] + t * (w[0] - v[0]), v[1] + t * (w[1] - v[1])];
  return distSq(p, proj);
}

/**
 * Douglas-Peucker polyline simplification in 2D pixel space.
 */
export function simplifyDP(points: Point2D[], epsilon: number): Point2D[] {
  if (points.length <= 2 || epsilon <= 0) return points.slice();
  const epsSq = epsilon * epsilon;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxD = 0;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = pointToSegmentDistSq(points[i], points[start], points[end]);
      if (d > maxD) {
        maxD = d;
        maxIdx = i;
      }
    }
    if (maxD > epsSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: Point2D[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function mergeClosePoints(points: Point2D[], minSpacing: number): Point2D[] {
  if (points.length <= 2 || minSpacing <= 0) return points;
  const out: Point2D[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    if (dist(out[out.length - 1], points[i]) >= minSpacing) {
      out.push(points[i]);
    }
  }
  const last = points[points.length - 1];
  if (out.length > 1 && dist(out[out.length - 1], last) < minSpacing * 0.5) {
    out[out.length - 1] = last;
  } else {
    out.push(last);
  }
  return out;
}

function relaxInterior(points: Point2D[], iterations: number, factor: number): Point2D[] {
  if (points.length <= 2 || iterations <= 0 || factor <= 0) return points;
  let curr = points.map((p) => [p[0], p[1]] as Point2D);
  for (let iter = 0; iter < iterations; iter++) {
    const next: Point2D[] = [curr[0]];
    for (let i = 1; i < curr.length - 1; i++) {
      const prev = curr[i - 1];
      const p = curr[i];
      const nxt = curr[i + 1];
      const avgX = (prev[0] + nxt[0]) * 0.5;
      const avgY = (prev[1] + nxt[1]) * 0.5;
      next.push([p[0] + (avgX - p[0]) * factor, p[1] + (avgY - p[1]) * factor]);
    }
    next.push(curr[curr.length - 1]);
    curr = next;
  }
  return curr;
}

/**
 * Apply a gentle perpendicular offset along interior points (tapered smoothly to 0 at endpoints)
 * so bidirectional / round-trip routes sharing the same corridor stay visually legible.
 */
function applyTaperedLateralOffset(points: Point2D[], offsetPx: number): Point2D[] {
  if (Math.abs(offsetPx) < 0.05 || points.length < 2) return points;

  // For 2-point segments, insert a midpoint so the offset bows smoothly
  const src: Point2D[] =
    points.length === 2
      ? [points[0], [(points[0][0] + points[1][0]) * 0.5, (points[0][1] + points[1][1]) * 0.5], points[1]]
      : points;

  const cumLen: number[] = [0];
  for (let i = 1; i < src.length; i++) {
    cumLen.push(cumLen[i - 1] + dist(src[i - 1], src[i]));
  }
  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen < 1) return points;

  return src.map((p, i) => {
    if (i === 0 || i === src.length - 1) return p;
    const t = cumLen[i] / totalLen;
    // Smooth sin taper: 0 at both endpoints, full offset across middle 80%
    const taper = Math.sin(Math.min(1, t / 0.14) * (Math.PI / 2)) *
      Math.sin(Math.min(1, (1 - t) / 0.14) * (Math.PI / 2));

    const prev = src[i - 1];
    const next = src[i + 1];
    const tx = next[0] - prev[0];
    const ty = next[1] - prev[1];
    const len = Math.hypot(tx, ty);
    if (len < 1e-4) return p;
    const nx = -ty / len;
    const ny = tx / len;
    return [p[0] + nx * offsetPx * taper, p[1] + ny * offsetPx * taper] as Point2D;
  });
}

export function pointsToCatmullRomSvgPath(points: Point2D[], tension = 0.5): string {
  const n = points.length;
  if (n === 0) return '';
  if (n === 1) return `M ${points[0][0].toFixed(2)} ${points[0][1].toFixed(2)}`;
  if (n === 2) {
    return `M ${points[0][0].toFixed(2)} ${points[0][1].toFixed(2)} L ${points[1][0].toFixed(2)} ${points[1][1].toFixed(2)}`;
  }

  const pts: Point2D[] = [
    [2 * points[0][0] - points[1][0], 2 * points[0][1] - points[1][1]],
    ...points,
    [2 * points[n - 1][0] - points[n - 2][0], 2 * points[n - 1][1] - points[n - 2][1]],
  ];

  const alpha = 0.5;
  const fmt = (v: number) => v.toFixed(2);
  let d = `M ${fmt(points[0][0])} ${fmt(points[0][1])}`;

  for (let i = 1; i < pts.length - 2; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2];

    const d1 = Math.max(1e-3, Math.pow(dist(p0, p1), alpha));
    const d2 = Math.max(1e-3, Math.pow(dist(p1, p2), alpha));
    const d3 = Math.max(1e-3, Math.pow(dist(p2, p3), alpha));

    const m1x =
      tension *
      ((p2[0] - p1[0]) / d2 - (p2[0] - p0[0]) / (d1 + d2) + (p1[0] - p0[0]) / d1) *
      d2;
    const m1y =
      tension *
      ((p2[1] - p1[1]) / d2 - (p2[1] - p0[1]) / (d1 + d2) + (p1[1] - p0[1]) / d1) *
      d2;

    const m2x =
      tension *
      ((p3[0] - p2[0]) / d3 - (p3[0] - p1[0]) / (d2 + d3) + (p2[0] - p1[0]) / d2) *
      d2;
    const m2y =
      tension *
      ((p3[1] - p2[1]) / d3 - (p3[1] - p1[1]) / (d2 + d3) + (p2[1] - p1[1]) / d2) *
      d2;

    const c1x = p1[0] + m1x / 3;
    const c1y = p1[1] + m1y / 3;
    const c2x = p2[0] - m2x / 3;
    const c2y = p2[1] - m2y / 3;

    d += ` C ${fmt(c1x)} ${fmt(c1y)}, ${fmt(c2x)} ${fmt(c2y)}, ${fmt(p2[0])} ${fmt(p2[1])}`;
  }

  return d;
}

function buildFreeArc(from: Point2D, to: Point2D, arch = 0.16): {
  svgPath: string;
  sampled: Point2D[];
} {
  const fmt = (v: number) => v.toFixed(2);
  if (Math.abs(arch) < 0.005) {
    return {
      svgPath: `M ${fmt(from[0])} ${fmt(from[1])} L ${fmt(to[0])} ${fmt(to[1])}`,
      sampled: [from, [(from[0] + to[0]) * 0.5, (from[1] + to[1]) * 0.5], to],
    };
  }
  const mx = (from[0] + to[0]) * 0.5;
  const my = (from[1] + to[1]) * 0.5;
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const nx = -dy;
  const ny = dx;
  const cx = mx + nx * arch;
  const cy = my + ny * arch;
  const c1x = from[0] + (2 / 3) * (cx - from[0]);
  const c1y = from[1] + (2 / 3) * (cy - from[1]);
  const c2x = to[0] + (2 / 3) * (cx - to[0]);
  const c2y = to[1] + (2 / 3) * (cy - to[1]);

  // Sample quadratic curve evenly for accurate arc-length midpoint & arrow tangent
  const sampled: Point2D[] = [];
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    sampled.push([
      mt * mt * from[0] + 2 * mt * t * cx + t * t * to[0],
      mt * mt * from[1] + 2 * mt * t * cy + t * t * to[1],
    ]);
  }

  return {
    svgPath: `M ${fmt(from[0])} ${fmt(from[1])} C ${fmt(c1x)} ${fmt(c1y)}, ${fmt(c2x)} ${fmt(c2y)}, ${fmt(to[0])} ${fmt(to[1])}`,
    sampled,
  };
}

export interface RouteArrowSample {
  x: number;
  y: number;
  angleDeg: number;
}

export interface BuiltRoutePath {
  svgPath: string;
  controlPoints: Point2D[];
  midpoint: Point2D;
  arrows: RouteArrowSample[];
  pixelLength: number;
}

/**
 * Sample a point and tangent angle at fraction `frac` (0..1) of true arc length along a polyline.
 */
function samplePolylineAtArcFraction(
  pts: Point2D[],
  frac: number
): { point: Point2D; angleDeg: number; totalLength: number } {
  if (pts.length === 0) return { point: [0, 0], angleDeg: 0, totalLength: 0 };
  if (pts.length === 1) return { point: pts[0], angleDeg: 0, totalLength: 0 };

  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  }
  const totalLength = cum[cum.length - 1];
  if (totalLength < 1e-4) {
    return { point: pts[0], angleDeg: 0, totalLength: 0 };
  }

  const target = Math.max(0, Math.min(1, frac)) * totalLength;
  let idx = 1;
  while (idx < cum.length - 1 && cum[idx] < target) idx++;

  const segLen = Math.max(1e-4, cum[idx] - cum[idx - 1]);
  const localT = (target - cum[idx - 1]) / segLen;
  const a = pts[idx - 1];
  const b = pts[idx];
  const point: Point2D = [a[0] + (b[0] - a[0]) * localT, a[1] + (b[1] - a[1]) * localT];

  // Smooth tangent using neighboring points when available
  const prev = pts[Math.max(0, idx - 2)];
  const next = pts[Math.min(pts.length - 1, idx + 1)];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const sdx = next[0] - prev[0];
  const sdy = next[1] - prev[1];
  const useSmooth = Math.hypot(sdx, sdy) > 4 && Math.hypot(dx, dy) < 12;
  const angleDeg = (Math.atan2(useSmooth ? sdy : dy, useSmooth ? sdx : dx) * 180) / Math.PI;

  return { point, angleDeg, totalLength };
}

function buildArrowsFromSamples(pts: Point2D[]): {
  midpoint: Point2D;
  arrows: RouteArrowSample[];
  pixelLength: number;
} {
  const mid = samplePolylineAtArcFraction(pts, 0.5);
  const totalLen = mid.totalLength;
  const arrows: RouteArrowSample[] = [];

  if (totalLen >= 34) {
    const fracs = totalLen >= 220 ? [0.34, 0.66] : [0.5];
    for (const f of fracs) {
      const s = samplePolylineAtArcFraction(pts, f);
      arrows.push({ x: s.point[0], y: s.point[1], angleDeg: s.angleDeg });
    }
  }

  return { midpoint: mid.point, arrows, pixelLength: totalLen };
}

/**
 * Compute subtle lateral offsets for multiple / bidirectional routes connecting the same pair of nodes.
 * Ensures round-trip routes (A->B and B->A) remain visually distinct without leaving node centers.
 */
export function computeRouteParallelOffsets(routes: RouteEdge[]): Map<string, number> {
  const groups = new Map<string, RouteEdge[]>();
  for (const r of routes) {
    const pairKey = r.fromId < r.toId ? `${r.fromId}__${r.toId}` : `${r.toId}__${r.fromId}`;
    const list = groups.get(pairKey) ?? [];
    list.push(r);
    groups.set(pairKey, list);
  }

  const offsets = new Map<string, number>();
  for (const list of groups.values()) {
    if (list.length <= 1) {
      offsets.set(list[0].id, 0);
      continue;
    }
    const step = 4.6;
    const half = (list.length - 1) / 2;
    list.forEach((edge, i) => {
      const base = (i - half) * step;
      // Flip sign when edge direction is reversed relative to canonical pair order
      // so the normal vector always pushes each edge to its own side of the corridor
      const dirSign = edge.fromId < edge.toId ? 1 : -1;
      offsets.set(edge.id, base * dirSign);
    });
  }
  return offsets;
}

/**
 * Main organic curve builder: transforms a RouteEdge into a clean Illustrator-style
 * SVG cubic Bezier path in current viewport pixel coordinates.
 */
export function buildOrganicRoutePath(
  edge: RouteEdge,
  fromLngLat: LngLat,
  toLngLat: LngLat,
  globalSmoothness: number,
  project: (coord: LngLat) => Point2D,
  parallelOffsetPx = 0
): BuiltRoutePath {
  const pFrom = project(fromLngLat);
  const pTo = project(toLngLat);

  // Free Bezier Curve / Flight Arc mode
  if (edge.mode === 'free-curve' || edge.mode === 'flight' || edge.rawCoords.length < 2) {
    if (edge.viaPoints.length === 0) {
      const defaultArch = edge.mode === 'flight' ? 0.24 : edge.mode === 'free-curve' ? 0.16 : 0.08;
      // Gently bias arch when multiple parallel curves share the same node pair
      const archShift = parallelOffsetPx !== 0 ? Math.sign(parallelOffsetPx) * 0.09 : 0;
      const arch = (edge.curveArch ?? defaultArch) + archShift;
      const { svgPath, sampled } = buildFreeArc(pFrom, pTo, arch);
      const { midpoint, arrows, pixelLength } = buildArrowsFromSamples(sampled);
      return { svgPath, controlPoints: [pFrom, pTo], midpoint, arrows, pixelLength };
    }
    const rawPts: Point2D[] = [pFrom, ...edge.viaPoints.map(project), pTo];
    const pts = applyTaperedLateralOffset(rawPts, parallelOffsetPx);
    const svgPath = pointsToCatmullRomSvgPath(pts, 0.85);
    const { midpoint, arrows, pixelLength } = buildArrowsFromSamples(pts);
    return { svgPath, controlPoints: pts, midpoint, arrows, pixelLength };
  }

  // Real road/transit/rail/walk routing + organic smoothing
  const s = Math.max(0, Math.min(1, edge.smoothness ?? globalSmoothness));
  const projected = edge.rawCoords.map(project);
  projected[0] = pFrom;
  projected[projected.length - 1] = pTo;

  const chord = Math.max(1, dist(pFrom, pTo));

  if (s <= 0.02) {
    const simple = applyTaperedLateralOffset(simplifyDP(projected, 0.7), parallelOffsetPx);
    const d = simple
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`)
      .join(' ');
    const { midpoint, arrows, pixelLength } = buildArrowsFromSamples(simple);
    return { svgPath: d, controlPoints: simple, midpoint, arrows, pixelLength };
  }

  const maxEps = Math.min(28, Math.max(8, chord * 0.13));
  const epsilon = 0.9 + Math.pow(s, 2.05) * maxEps;

  let simplified: Point2D[];
  if (edge.viaPoints.length > 0) {
    const splitIndices: number[] = [0];
    const projectedVias = edge.viaPoints.map(project);
    let searchStart = 1;
    for (const vp of projectedVias) {
      let bestIdx = searchStart;
      let bestDist = Infinity;
      for (let i = searchStart; i < projected.length - 1; i++) {
        const d = distSq(projected[i], vp);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      splitIndices.push(bestIdx);
      searchStart = Math.min(projected.length - 2, bestIdx + 1);
    }
    splitIndices.push(projected.length - 1);

    simplified = [];
    for (let k = 0; k < splitIndices.length - 1; k++) {
      const seg = projected.slice(splitIndices[k], splitIndices[k + 1] + 1);
      const simpSeg = simplifyDP(seg, epsilon);
      if (k > 0) simpSeg.shift();
      simplified.push(...simpSeg);
    }
  } else {
    simplified = simplifyDP(projected, epsilon);
  }

  const minSpacing = Math.min(18, epsilon * 0.95);
  const spaced = mergeClosePoints(simplified, minSpacing);

  const relaxIters = s > 0.3 ? (s > 0.7 ? 2 : 1) : 0;
  const relaxFactor = s * 0.24;
  const relaxed = relaxInterior(spaced, relaxIters, relaxFactor);
  const organicPts = applyTaperedLateralOffset(relaxed, parallelOffsetPx);

  const tension = 0.55 + s * 0.4;
  const svgPath = pointsToCatmullRomSvgPath(organicPts, tension);
  const { midpoint, arrows, pixelLength } = buildArrowsFromSamples(organicPts);
  return { svgPath, controlPoints: organicPts, midpoint, arrows, pixelLength };
}

export function findInsertIndexForViaPoint(
  clickPx: Point2D,
  fromPx: Point2D,
  viaPxs: Point2D[],
  toPx: Point2D
): number {
  const chain: Point2D[] = [fromPx, ...viaPxs, toPx];
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < chain.length - 1; i++) {
    const d = pointToSegmentDistSq(clickPx, chain[i], chain[i + 1]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

const CANDIDATE_DIRS: Array<{ dir: LabelDirection; angle: number; bias: number }> = [
  { dir: 'right', angle: 0, bias: 0.14 },
  { dir: 'left', angle: Math.PI, bias: 0.12 },
  { dir: 'top', angle: -Math.PI / 2, bias: 0.08 },
  { dir: 'bottom', angle: Math.PI / 2, bias: 0.06 },
  { dir: 'top-right', angle: -Math.PI / 4, bias: 0.05 },
  { dir: 'top-left', angle: (-3 * Math.PI) / 4, bias: 0.04 },
  { dir: 'bottom-right', angle: Math.PI / 4, bias: 0.03 },
  { dir: 'bottom-left', angle: (3 * Math.PI) / 4, bias: 0.02 },
];

function angularDist(a: number, b: number): number {
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

/**
 * Smart label avoidance: picks the clearest of 8 standard directions for every node
 * by maximizing angular clearance away from incident routes and nearby sibling nodes.
 */
export function computeAutoLabelOffsets(
  nodes: MapNode[],
  routes: RouteEdge[],
  project: (coord: LngLat) => Point2D
): Map<string, { labelOffset: [number, number]; labelAnchor: 'start' | 'middle' | 'end' }> {
  const posMap = new Map<string, Point2D>();
  for (const n of nodes) posMap.set(n.id, project([n.lng, n.lat]));

  const result = new Map<
    string,
    { labelOffset: [number, number]; labelAnchor: 'start' | 'middle' | 'end' }
  >();

  for (const node of nodes) {
    const p = posMap.get(node.id)!;
    const obstacleAngles: Array<{ angle: number; weight: number }> = [];

    // Incident routes (prefer actual initial road geometry if available)
    for (const r of routes) {
      if (r.fromId !== node.id && r.toId !== node.id) continue;
      let targetPt: Point2D | null = null;
      if (r.rawCoords.length >= 2) {
        const idx =
          r.fromId === node.id
            ? Math.min(r.rawCoords.length - 1, Math.max(1, Math.floor(r.rawCoords.length * 0.08)))
            : Math.max(0, Math.min(r.rawCoords.length - 2, Math.floor(r.rawCoords.length * 0.92)));
        targetPt = project(r.rawCoords[idx]);
        if (dist(p, targetPt) < 4) {
          const otherId = r.fromId === node.id ? r.toId : r.fromId;
          targetPt = posMap.get(otherId) ?? null;
        }
      } else {
        const otherId = r.fromId === node.id ? r.toId : r.fromId;
        targetPt = posMap.get(otherId) ?? null;
      }
      if (targetPt && dist(p, targetPt) > 1) {
        obstacleAngles.push({
          angle: Math.atan2(targetPt[1] - p[1], targetPt[0] - p[0]),
          weight: 1.4,
        });
      }
    }

    // Nearby nodes within 120px
    for (const other of nodes) {
      if (other.id === node.id) continue;
      const op = posMap.get(other.id)!;
      const d = dist(p, op);
      if (d > 1 && d < 120) {
        obstacleAngles.push({
          angle: Math.atan2(op[1] - p[1], op[0] - p[0]),
          weight: (1 - d / 120) * 1.2,
        });
      }
    }

    let bestDir: LabelDirection = 'right';
    let bestScore = -Infinity;

    for (const cand of CANDIDATE_DIRS) {
      let minClearance = Math.PI;
      let penalty = 0;
      for (const obs of obstacleAngles) {
        const ad = angularDist(cand.angle, obs.angle);
        if (ad < minClearance) minClearance = ad;
        if (ad < Math.PI / 2) {
          penalty += obs.weight * Math.pow(1 - ad / (Math.PI / 2), 2);
        }
      }
      const score = minClearance - penalty + cand.bias;
      if (score > bestScore) {
        bestScore = score;
        bestDir = cand.dir;
      }
    }

    const { offset, anchor } = directionToOffset(
      bestDir,
      node.tier === 'major',
      Boolean(node.icon && node.icon !== 'dot')
    );
    result.set(node.id, { labelOffset: offset, labelAnchor: anchor });
  }

  return result;
}
