import type { NodeIcon } from '../types';

/**
 * Refined editorial vector paths centered at (0, 0) within a ~[-5.2, 5.2] design grid,
 * rendered inside a crisp dark-backed luminous medallion so routes underneath never
 * visually tangle with the glyph.
 */

// Sleek swept-wing airplane pointing North (rotated +42deg NE when rendered)
export const AIRPORT_SVG_PATH =
  'M 0 -5.1 C 0.42 -5.1 0.68 -4.45 0.68 -3.55 L 0.72 -1.35 L 4.95 1.15 L 4.95 2.05 L 0.72 0.85 L 0.6 3.15 L 2.25 4.25 L 2.25 4.95 L 0 4.2 L -2.25 4.95 L -2.25 4.25 L -0.6 3.15 L -0.72 0.85 L -4.95 2.05 L -4.95 1.15 L -0.72 -1.35 L -0.68 -3.55 C -0.68 -4.45 -0.42 -5.1 0 -5.1 Z';

// Editorial 4-point compass star for destination / end badge
export const END_STAR_SVG_PATH =
  'M 0 -4.4 Q 0.42 -0.42 4.4 0 Q 0.42 0.42 0 4.4 Q -0.42 0.42 -4.4 0 Q -0.42 -0.42 0 -4.4 Z';

// Minimalist maritime anchor lower arc + flukes
export const PORT_ANCHOR_ARC_PATH =
  'M -3.55 0.85 C -3.45 3.15 -1.75 4.1 0 4.1 C 1.75 4.1 3.45 3.15 3.55 0.85';
export const PORT_ANCHOR_FLUKES_PATH =
  'M -4.2 1.65 L -3.55 0.65 L -2.65 1.45 M 4.2 1.65 L 3.55 0.65 L 2.65 1.45';

export function getMarkerOuterRadius(r: number, icon: NodeIcon | undefined): number {
  const kind: NodeIcon = icon ?? 'dot';
  if (kind === 'airport' || kind === 'station' || kind === 'port') {
    return Math.max(8.2, r * 1.98);
  }
  if (kind === 'end') {
    return Math.max(7.2, r * 1.76);
  }
  if (kind === 'start') {
    return Math.max(6.2, r * 1.56);
  }
  return r * 1.12;
}

/**
 * Draw a crisp, editorial node marker onto Canvas 2D at (x, y) matching the live SVG canvas.
 */
export function drawNodeMarkerCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  isMajor: boolean,
  icon: NodeIcon | undefined,
  coreColor: string,
  glowHex: string,
  glowStrength: number,
  bgColor: string
) {
  const kind: NodeIcon = icon ?? 'dot';
  const outerR = getMarkerOuterRadius(r, kind);
  const haloR = kind === 'dot' ? r * (isMajor ? 3.2 : 2.7) : outerR * 1.95;

  // Soft ambient radial glow
  const grad = ctx.createRadialGradient(x, y, outerR * 0.3, x, y, haloR);
  grad.addColorStop(0, glowHex);
  grad.addColorStop(0.42, `${glowHex}AA`);
  grad.addColorStop(1, `${glowHex}00`);
  ctx.save();
  ctx.globalAlpha = Math.min(1, 0.42 + 0.52 * glowStrength);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, haloR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(x, y);

  if (kind === 'airport' || kind === 'station' || kind === 'port') {
    const badgeR = outerR;
    const gs = badgeR / 8.8;

    // 1. Clean dark/paper backing disc to isolate glyph from underlying route stroke
    ctx.beginPath();
    ctx.arc(0, 0, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = bgColor;
    ctx.fill();

    // 2. Crisp luminous ring border
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = glowHex;
    ctx.stroke();

    // Subtle inner rim highlight
    ctx.beginPath();
    ctx.arc(0, 0, badgeR - 1.15, 0, Math.PI * 2);
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = coreColor;
    ctx.globalAlpha = 0.22;
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.scale(gs, gs);

    if (kind === 'airport') {
      ctx.rotate((42 * Math.PI) / 180);
      ctx.fillStyle = coreColor;
      ctx.fill(new Path2D(AIRPORT_SVG_PATH));
    } else if (kind === 'station') {
      // Crisp front-facing high-speed rail / metro cab
      ctx.fillStyle = coreColor;
      ctx.beginPath();
      ctx.roundRect(-3.1, -4.3, 6.2, 6.5, 1.65);
      ctx.fill();

      // Panoramic windshield cutout
      ctx.fillStyle = bgColor;
      ctx.beginPath();
      ctx.roundRect(-2.05, -3.15, 4.1, 2.35, 0.65);
      ctx.fill();

      // Dual headlights
      ctx.beginPath();
      ctx.arc(-1.45, 0.85, 0.56, 0, Math.PI * 2);
      ctx.arc(1.45, 0.85, 0.56, 0, Math.PI * 2);
      ctx.fill();

      // Subtle rail perspective tracks underneath
      ctx.strokeStyle = coreColor;
      ctx.lineWidth = 0.95;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-1.85, 2.75);
      ctx.lineTo(-2.85, 4.55);
      ctx.moveTo(1.85, 2.75);
      ctx.lineTo(2.85, 4.55);
      ctx.moveTo(-2.25, 3.85);
      ctx.lineTo(2.25, 3.85);
      ctx.stroke();
    } else {
      // Minimalist maritime anchor
      ctx.strokeStyle = coreColor;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Top ring
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.arc(0, -3.45, 0.95, 0, Math.PI * 2);
      ctx.stroke();

      // Crossbar + vertical shank
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-1.9, -1.65);
      ctx.lineTo(1.9, -1.65);
      ctx.moveTo(0, -2.45);
      ctx.lineTo(0, 4.0);
      ctx.stroke();

      // Curved lower crescent + flukes
      ctx.lineWidth = 1.12;
      ctx.stroke(new Path2D(PORT_ANCHOR_ARC_PATH));
      ctx.lineWidth = 0.95;
      ctx.stroke(new Path2D(PORT_ANCHOR_FLUKES_PATH));
    }
  } else if (kind === 'start') {
    const ringR = outerR;
    // Delicate outer whisper halo ring
    ctx.beginPath();
    ctx.arc(0, 0, ringR + 2.4, 0, Math.PI * 2);
    ctx.lineWidth = 0.85;
    ctx.strokeStyle = glowHex;
    ctx.globalAlpha = 0.45;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Dark moat + crisp bright ring
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = coreColor;
    ctx.stroke();

    // Warm luminous inner origin dot
    ctx.beginPath();
    ctx.arc(0, 0, ringR * 0.44, 0, Math.PI * 2);
    ctx.fillStyle = glowHex;
    ctx.fill();
  } else if (kind === 'end') {
    const badgeR = outerR;
    const gs = badgeR / 7.8;

    // Outer double ring
    ctx.beginPath();
    ctx.arc(0, 0, badgeR + 2.1, 0, Math.PI * 2);
    ctx.lineWidth = 0.85;
    ctx.strokeStyle = glowHex;
    ctx.globalAlpha = 0.45;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Dark medallion + crisp ring
    ctx.beginPath();
    ctx.arc(0, 0, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = glowHex;
    ctx.stroke();

    // Crisp 4-point compass star
    ctx.scale(gs, gs);
    ctx.fillStyle = coreColor;
    ctx.fill(new Path2D(END_STAR_SVG_PATH));
  } else {
    // Classic glowing dot
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2);
    ctx.fillStyle = glowHex;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.fillStyle = coreColor;
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Render a crisp minimalist node marker as SVG markup string for layered SVG export.
 */
export function buildNodeMarkerSvgMarkup(
  x: number,
  y: number,
  r: number,
  isMajor: boolean,
  icon: NodeIcon | undefined,
  coreColor: string,
  glowHex: string,
  glowStrength: number,
  bgColor: string,
  idLabel: string
): string {
  const kind: NodeIcon = icon ?? 'dot';
  const outerR = getMarkerOuterRadius(r, kind);
  const haloR = (kind === 'dot' ? r * (isMajor ? 3.2 : 2.7) : outerR * 1.95).toFixed(2);
  const haloOp = Math.min(0.45, 0.32 * glowStrength).toFixed(2);
  const fx = x.toFixed(2);
  const fy = y.toFixed(2);

  let inner = '';
  if (kind === 'airport' || kind === 'station' || kind === 'port') {
    const badgeR = outerR;
    const gs = (badgeR / 8.8).toFixed(3);
    const medallion = `      <circle cx="${fx}" cy="${fy}" r="${badgeR.toFixed(2)}" fill="${bgColor}" stroke="${glowHex}" stroke-width="1.3" />
      <circle cx="${fx}" cy="${fy}" r="${(badgeR - 1.15).toFixed(2)}" fill="none" stroke="${coreColor}" stroke-width="0.5" opacity="0.22" />`;

    if (kind === 'airport') {
      inner = `${medallion}
      <path d="${AIRPORT_SVG_PATH}" transform="translate(${fx}, ${fy}) scale(${gs}) rotate(42)" fill="${coreColor}" />`;
    } else if (kind === 'station') {
      inner = `${medallion}
      <g transform="translate(${fx}, ${fy}) scale(${gs})">
        <rect x="-3.1" y="-4.3" width="6.2" height="6.5" rx="1.65" fill="${coreColor}" />
        <rect x="-2.05" y="-3.15" width="4.1" height="2.35" rx="0.65" fill="${bgColor}" />
        <circle cx="-1.45" cy="0.85" r="0.56" fill="${bgColor}" />
        <circle cx="1.45" cy="0.85" r="0.56" fill="${bgColor}" />
        <path d="M -1.85 2.75 L -2.85 4.55 M 1.85 2.75 L 2.85 4.55 M -2.25 3.85 L 2.25 3.85" fill="none" stroke="${coreColor}" stroke-width="0.95" stroke-linecap="round" />
      </g>`;
    } else {
      inner = `${medallion}
      <g transform="translate(${fx}, ${fy}) scale(${gs})" fill="none" stroke="${coreColor}" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="0" cy="-3.45" r="0.95" stroke-width="1.05" />
        <path d="M -1.9 -1.65 L 1.9 -1.65 M 0 -2.45 L 0 4.0" stroke-width="1.1" />
        <path d="${PORT_ANCHOR_ARC_PATH}" stroke-width="1.12" />
        <path d="${PORT_ANCHOR_FLUKES_PATH}" stroke-width="0.95" />
      </g>`;
    }
  } else if (kind === 'start') {
    const ringR = outerR;
    inner = `      <circle cx="${fx}" cy="${fy}" r="${(ringR + 2.4).toFixed(2)}" fill="none" stroke="${glowHex}" stroke-width="0.85" opacity="0.45" />
      <circle cx="${fx}" cy="${fy}" r="${ringR.toFixed(2)}" fill="${bgColor}" stroke="${coreColor}" stroke-width="1.6" />
      <circle cx="${fx}" cy="${fy}" r="${(ringR * 0.44).toFixed(2)}" fill="${glowHex}" />`;
  } else if (kind === 'end') {
    const badgeR = outerR;
    const gs = (badgeR / 7.8).toFixed(3);
    inner = `      <circle cx="${fx}" cy="${fy}" r="${(badgeR + 2.1).toFixed(2)}" fill="none" stroke="${glowHex}" stroke-width="0.85" opacity="0.45" />
      <circle cx="${fx}" cy="${fy}" r="${badgeR.toFixed(2)}" fill="${bgColor}" stroke="${glowHex}" stroke-width="1.3" />
      <path d="${END_STAR_SVG_PATH}" transform="translate(${fx}, ${fy}) scale(${gs})" fill="${coreColor}" />`;
  } else {
    inner = `      <circle cx="${fx}" cy="${fy}" r="${(r * 1.12).toFixed(2)}" fill="${glowHex}" />
      <circle cx="${fx}" cy="${fy}" r="${(r * 0.72).toFixed(2)}" fill="${coreColor}" />`;
  }

  return `    <g id="${idLabel}">
      <circle cx="${fx}" cy="${fy}" r="${haloR}" fill="${glowHex}" opacity="${haloOp}" filter="url(#routeGlow)" />
${inner}
    </g>`;
}
