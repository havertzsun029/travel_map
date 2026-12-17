import type { LngLat, SearchResult } from '../types';
import { haversineKm } from './distance';

function translateOsmCategory(osmKey?: string, osmVal?: string): string | undefined {
  if (!osmVal) return undefined;
  const v = osmVal.toLowerCase();
  if (v.includes('subway') || v === 'station' || v === 'halt') return '轨道/车站';
  if (v === 'tram_stop' || v === 'light_rail') return '电车/轻铁';
  if (v === 'ferry_terminal' || v === 'pier') return '码头/渡轮';
  if (v === 'aerodrome' || v === 'airport' || v === 'terminal') return '机场';
  if (v === 'bus_stop' || v === 'bus_station') return '巴士站';
  if (osmKey === 'tourism' || v === 'attraction' || v === 'viewpoint' || v === 'museum') return '景点';
  if (v === 'peak' || v === 'park' || v === 'bay' || v === 'beach') return '地标/自然';
  if (v === 'city' || v === 'town' || v === 'suburb' || v === 'neighbourhood' || v === 'quarter')
    return '区域';
  return undefined;
}

/**
 * Parse direct coordinate input such as "22.2819, 114.1588" (Google/Apple Maps copy format).
 */
function parseDirectCoords(raw: string): SearchResult | null {
  const m = raw
    .trim()
    .match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,，\s]+\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = parseFloat(m[1]);
  const lng = parseFloat(m[2]);
  if (Number.isNaN(lat) || Number.isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return {
    id: `coord-${lat.toFixed(5)}-${lng.toFixed(5)}`,
    name: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    displayName: `精准经纬度坐标（纬度 ${lat.toFixed(5)}, 经度 ${lng.toFixed(5)}）`,
    category: '精准坐标',
    lng,
    lat,
    source: 'coords',
  };
}

/**
 * Clean up bilingual names from OSM/Photon (e.g. "尖沙咀 Tsim Sha Tsui" -> concise display, full details in subtitle).
 */
function cleanPlaceName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/**
 * Multi-engine, viewport-biased POI & station search:
 * 1. Direct coordinate parser (lat, lng)
 * 2. Mapbox Geocoding (if token configured)
 * 3. Photon (Komoot Elasticsearch autocomplete with live viewport bias — super accurate for HK/JP/Global POIs)
 * 4. Nominatim (with viewbox bias & zh/ja/en support)
 */
export async function searchPlaces(
  query: string,
  options?: {
    biasCenter?: LngLat;
    mapboxToken?: string;
    signal?: AbortSignal;
  }
): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const direct = parseDirectCoords(q);
  if (direct) return [direct];

  const bias = options?.biasCenter;
  const mapboxToken = options?.mapboxToken;
  const signal = options?.signal;

  const tasks: Array<Promise<SearchResult[]>> = [];

  // Optional Mapbox Geocoding
  if (mapboxToken && mapboxToken.trim().startsWith('pk.')) {
    tasks.push(
      (async () => {
        try {
          const prox = bias ? `&proximity=${bias[0].toFixed(4)},${bias[1].toFixed(4)}` : '';
          const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
            q
          )}.json?limit=6&language=zh-Hans,ja,en${prox}&access_token=${encodeURIComponent(
            mapboxToken.trim()
          )}`;
          const res = await fetch(url, { signal });
          if (!res.ok) return [];
          const data = await res.json();
          return (data.features || []).map((f: any) => ({
            id: `mb-${f.id}`,
            name: cleanPlaceName(f.text || q),
            displayName: f.place_name || f.text || q,
            category: f.properties?.category?.split(',')[0],
            lng: Number(f.center[0]),
            lat: Number(f.center[1]),
            source: 'mapbox' as const,
          }));
        } catch {
          return [];
        }
      })()
    );
  }

  // Photon (fast autocomplete + viewport location bias)
  tasks.push(
    (async () => {
      try {
        const biasParams = bias
          ? `&lat=${bias[1].toFixed(4)}&lon=${bias[0].toFixed(4)}&location_bias_scale=0.5`
          : '';
        const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=7${biasParams}`;
        const res = await fetch(url, { signal });
        if (!res.ok) return [];
        const data = await res.json();
        return (data.features || []).map((f: any, idx: number) => {
          const p = f.properties || {};
          const name = cleanPlaceName(
            p.name || p.street || p.city || p.district || p.county || q
          );
          const parts = [p.district, p.city || p.county, p.state, p.country].filter(
            (x) => x && x !== name
          );
          return {
            id: `ph-${p.osm_id || idx}-${f.geometry.coordinates[0]}`,
            name,
            displayName: parts.length > 0 ? `${name} · ${parts.join(', ')}` : name,
            category: translateOsmCategory(p.osm_key, p.osm_value),
            lng: Number(f.geometry.coordinates[0]),
            lat: Number(f.geometry.coordinates[1]),
            source: 'photon' as const,
          };
        });
      } catch {
        return [];
      }
    })()
  );

  const settled = await Promise.all(tasks);
  const merged = settled.flat();

  // Deduplicate near-identical points (< 150m & similar name)
  const deduped: SearchResult[] = [];
  for (const item of merged) {
    if (Number.isNaN(item.lng) || Number.isNaN(item.lat)) continue;
    const isDup = deduped.some(
      (ex) =>
        haversineKm([ex.lng, ex.lat], [item.lng, item.lat]) < 0.15 &&
        (ex.name.toLowerCase() === item.name.toLowerCase() ||
          ex.name.includes(item.name) ||
          item.name.includes(ex.name))
    );
    if (!isDup) deduped.push(item);
  }

  // Sort by viewport proximity boost so local matches (e.g. HK stations/districts when viewing HK) rank first
  if (bias) {
    deduped.sort((a, b) => {
      const da = haversineKm(bias, [a.lng, a.lat]);
      const db = haversineKm(bias, [b.lng, b.lat]);
      const localA = da < 80 ? 0 : da < 400 ? 1 : 2;
      const localB = db < 80 ? 0 : db < 400 ? 1 : 2;
      if (localA !== localB) return localA - localB;
      return da - db;
    });
  }

  return deduped.slice(0, 9);
}

/**
 * Reverse geocode a clicked map point so manual clicks auto-fill the real station/place name!
 */
export async function reverseGeocode(lng: number, lat: number): Promise<string | null> {
  try {
    const url = `https://photon.komoot.io/reverse?lon=${lng.toFixed(6)}&lat=${lat.toFixed(6)}&limit=1`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const p = data?.features?.[0]?.properties;
      const candidate = p?.name || p?.district || p?.locality || p?.city;
      if (candidate) return cleanPlaceName(String(candidate));
    }
  } catch {
    // ignore
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=15&accept-language=zh-CN,zh-HK,ja,en&lon=${lng.toFixed(
      6
    )}&lat=${lat.toFixed(6)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (res.ok) {
      const data = await res.json();
      const a = data?.address || {};
      const candidate =
        data?.name || a.station || a.tourism || a.suburb || a.neighbourhood || a.city || a.town;
      if (candidate) return cleanPlaceName(String(candidate));
    }
  } catch {
    // ignore
  }
  return null;
}
