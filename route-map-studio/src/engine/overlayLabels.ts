export type OverlayLabelAnchor = 'start' | 'middle' | 'end';

export interface OverlayLabelNode {
  id: string;
  name: string;
  lng: number;
  lat: number;
  tier: string;
  hideLabel?: boolean;
  labelOffset: readonly [number, number];
  labelAnchor: OverlayLabelAnchor;
}

export interface OverlayLabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface OverlayLabelAvoidanceOptions {
  nodes: readonly OverlayLabelNode[];
  /** Actual screen projection from MapLibre (same pixels as on-screen SVG labels). */
  project: (coord: [number, number]) => [number, number];
  majorFontSize: number;
  minorFontSize: number;
  /** Extra screen-pixel clearance around each label box. */
  padding?: number;
}

const DEFAULT_PADDING = 4;
const SPATIAL_CELL = 64;

/** Lightweight, font-size-based text width estimate shared by canvas and SVG. */
export function estimateLabelWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x20) width += fontSize * 0.32;
    else if (code >= 0x2e80 || (code >= 0xff01 && code <= 0xff60)) width += fontSize;
    else if (code >= 0x2000) width += fontSize * 0.72;
    else if (ch >= 'A' && ch <= 'Z') width += fontSize * 0.66;
    else if ("ilI.,:;'`|!".includes(ch)) width += fontSize * 0.3;
    else width += fontSize * 0.56;
  }
  return width;
}

export function computeScreenLabelBox(
  node: OverlayLabelNode,
  project: (coord: [number, number]) => [number, number],
  majorFontSize: number,
  minorFontSize: number,
  padding = DEFAULT_PADDING
): OverlayLabelBox | null {
  const [px, py] = project([node.lng, node.lat]);
  const offset = node.labelOffset ?? [0, 0];
  const lx = px + offset[0];
  const ly = py + offset[1];
  // Ignore invalid coordinates before advancing integer cell indices.
  if (!Number.isSafeInteger(Math.floor(lx)) || !Number.isSafeInteger(Math.floor(ly))) return null;

  const fontSize = node.tier === 'major' ? majorFontSize : minorFontSize;
  if (!Number.isFinite(fontSize) || fontSize <= 0 || fontSize > 512) return null;
  const width = estimateLabelWidth(node.name ?? '', fontSize);
  const halfHeight = fontSize * 0.65;
  let left: number;
  let right: number;
  if (node.labelAnchor === 'start') {
    left = lx;
    right = lx + width;
  } else if (node.labelAnchor === 'end') {
    left = lx - width;
    right = lx;
  } else {
    left = lx - width / 2;
    right = lx + width / 2;
  }

  return {
    left: left - padding,
    right: right + padding,
    top: ly - halfHeight - padding,
    bottom: ly + halfHeight + padding,
  };
}

function boxesOverlap(a: OverlayLabelBox, b: OverlayLabelBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function cellRange(box: OverlayLabelBox): [number, number, number, number] {
  return [
    Math.floor(box.left / SPATIAL_CELL),
    Math.floor(box.right / SPATIAL_CELL),
    Math.floor(box.top / SPATIAL_CELL),
    Math.floor(box.bottom / SPATIAL_CELL),
  ];
}

/**
 * Returns ids of `link:` overlay labels that should be hidden.
 *
 * Current-project labels are reserved first and always win. Overlay labels are
 * then accepted greedily against the occupied cells; accepted overlays also
 * reserve space so overlay labels do not pile up on each other. A spatial hash
 * keeps collision checks local instead of scanning all labels quadratically.
 * Input nodes are never mutated.
 */
export function computeHiddenOverlayLabelIds(options: OverlayLabelAvoidanceOptions): Set<string> {
  const { nodes, project, majorFontSize, minorFontSize } = options;
  const padding = options.padding ?? DEFAULT_PADDING;
  const hidden = new Set<string>();

  let hasVisibleOverlay = false;
  for (const node of nodes) {
    if (!node.hideLabel && node.id.startsWith('link:')) {
      hasVisibleOverlay = true;
      break;
    }
  }
  if (!hasVisibleOverlay) return hidden;

  // Nested Maps avoid string-key allocation while keeping cells local.
  const columns = new Map<number, Map<number, OverlayLabelBox[]>>();

  const forEachCell = (
    box: OverlayLabelBox,
    visit: (bucket: OverlayLabelBox[] | undefined, cx: number, cy: number) => void
  ) => {
    const [minX, maxX, minY, maxY] = cellRange(box);
    for (let cx = minX; cx <= maxX; cx++) {
      const column = columns.get(cx);
      for (let cy = minY; cy <= maxY; cy++) {
        visit(column?.get(cy), cx, cy);
      }
    }
  };

  const reserve = (box: OverlayLabelBox) => {
    const [minX, maxX, minY, maxY] = cellRange(box);
    for (let cx = minX; cx <= maxX; cx++) {
      let column = columns.get(cx);
      if (!column) {
        column = new Map<number, OverlayLabelBox[]>();
        columns.set(cx, column);
      }
      for (let cy = minY; cy <= maxY; cy++) {
        let bucket = column.get(cy);
        if (!bucket) {
          bucket = [];
          column.set(cy, bucket);
        }
        bucket.push(box);
      }
    }
  };

  const collides = (box: OverlayLabelBox): boolean => {
    let hit = false;
    forEachCell(box, (bucket) => {
      if (hit || !bucket) return;
      for (const other of bucket) {
        if (boxesOverlap(box, other)) {
          hit = true;
          return;
        }
      }
    });
    return hit;
  };

  // 1. Current project labels take priority and reserve space first.
  for (const node of nodes) {
    if (node.hideLabel || node.id.startsWith('link:')) continue;
    const box = computeScreenLabelBox(node, project, majorFontSize, minorFontSize, padding);
    if (box) reserve(box);
  }

  // 2. Only conflicting link: overlay labels are suppressed.
  for (const node of nodes) {
    if (node.hideLabel || !node.id.startsWith('link:')) continue;
    const box = computeScreenLabelBox(node, project, majorFontSize, minorFontSize, padding);
    if (!box) continue;
    if (collides(box)) hidden.add(node.id);
    else reserve(box);
  }

  return hidden;
}
