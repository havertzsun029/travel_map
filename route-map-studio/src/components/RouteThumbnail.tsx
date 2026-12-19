import { useId } from 'react';
import type { ProjectPreview } from '../cloud';
import { THEME_PRESETS } from '../presets/mapStyle';
import './project-cards.css';

type Coordinate = [number, number];

export function layoutPreview(preview: ProjectPreview | undefined, themeId: string | undefined,
  width: number, height: number, coverage = 0.64) {
  const style = (THEME_PRESETS.find(preset => preset.id === themeId) ?? THEME_PRESETS[0]).patch;
  const nodes = (preview?.nodes ?? []).filter(node => Number.isFinite(node.lng) && Number.isFinite(node.lat));
  const routes = (preview?.routes ?? []).map(route =>
    route.filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat)),
  ).filter(route => route.length > 0);
  const origin = nodes[0]?.lng ?? routes[0]?.[0][0] ?? 0;
  const coordinates: Coordinate[] = [...nodes.map(({ lng, lat }): Coordinate => [lng, lat]), ...routes.flat()];
  const latitude = coordinates.reduce((sum, [, lat]) => sum + lat, 0) / (coordinates.length || 1);
  const longitudeScale = Math.max(0.01, Math.cos(latitude * Math.PI / 180));
  const project = ([lng, lat]: Coordinate): Coordinate => [
    ((((lng - origin + 180) % 360) + 360) % 360 - 180) * longitudeScale, -lat,
  ];
  const points = coordinates.map(project);
  const xs = points.length ? points.map(point => point[0]) : [0];
  const ys = points.length ? points.map(point => point[1]) : [0];
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const scale = coverage / Math.max((right - left) / width, (bottom - top) / height, 0.000001);
  const fit = (coordinate: Coordinate): Coordinate => {
    const [x, y] = project(coordinate);
    return [width / 2 + (x - (left + right) / 2) * scale, height / 2 + (y - (top + bottom) / 2) * scale];
  };

  return { style, nodes, routes, fit, empty: !points.length };
}

export default function RouteThumbnail({ preview, themeId, title }: {
  preview?: ProjectPreview;
  themeId?: string;
  title?: string;
}) {
  const id = useId();
  const width = 320, height = 180;
  const { style, nodes, routes, fit, empty } = layoutPreview(preview, themeId, width, height);
  return <svg viewBox="0 0 320 180" role="img" aria-label={title ? `${title} · 路线预览` : '路线预览'}
    className="rm-route-thumb">
    <defs>
      <pattern id={id + '-grid'} width="20" height="20" patternUnits="userSpaceOnUse">
        <path d="M20 0H0V20" fill="none" stroke={style.labelColor} strokeOpacity=".13" strokeWidth=".7" />
      </pattern>
      <filter id={id + '-glow'} x="-16" y="-16" width="352" height="212"
        filterUnits="userSpaceOnUse">
        <feGaussianBlur stdDeviation="2.4" />
      </filter>
    </defs>
    <rect width={width} height={height} fill={style.basemapLandColor} />
    <rect width={width} height={height} fill={`url(#${id}-grid)`} />
    {empty && <text x="160" y="94" textAnchor="middle" fontSize="12"
      letterSpacing="2" fill={style.labelColor} opacity=".72">空白画布</text>}
    {routes.map((route, index) => {
      const path = route.map(point => fit(point).join(',')).join(' ');
      return <g key={index} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <polyline points={path} stroke={style.routeGlowColor} strokeWidth="5"
          opacity={style.routeGlowStrength} filter={`url(#${id}-glow)`} />
        {route.length > 1
          ? <polyline points={path} stroke={style.routeColor} strokeWidth="1.8" />
          : <circle cx={fit(route[0])[0]} cy={fit(route[0])[1]} r="2" fill={style.routeColor} />}
      </g>;
    })}
    {nodes.map((node, index) => {
      const [x, y] = fit([node.lng, node.lat]);
      return <circle key={index} cx={x} cy={y} r={node.major ? 3.4 : 2}
        fill={style.nodeCoreColor} stroke={style.routeGlowColor} strokeWidth={node.major ? 1.3 : .7} />;
    })}
  </svg>;
}
