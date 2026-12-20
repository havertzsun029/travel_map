import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Search, X } from 'lucide-react';
import type { RouteEdge, TransitOption, TransitPreference } from '../types';
import { formatDistanceCompact } from '../engine/distance';

const TRANSIT_PREFS: Array<{ id: TransitPreference; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'rail', label: '地铁/轨交' },
  { id: 'bus', label: '巴士' },
  { id: 'ferry', label: '渡轮' },
];

function translateTransitModeLabel(mode: string): string {
  switch (mode.toUpperCase()) {
    case 'SUBWAY':
    case 'METRO':
      return '地铁';
    case 'RAIL':
    case 'TRAIN':
    case 'HEAVY_RAIL':
    case 'COMMUTER_TRAIN':
    case 'REGIONAL_RAIL':
    case 'LONG_DISTANCE':
    case 'HIGH_SPEED_TRAIN':
    case 'HIGHSPEED_RAIL':
    case 'HIGH_SPEED_RAIL':
    case 'NIGHT_RAIL':
      return '铁路';
    case 'TRAM':
      return '电车';
    case 'BUS':
    case 'COACH':
      return '巴士';
    case 'FERRY':
      return '渡轮';
    case 'FUNICULAR':
    case 'CABLE_CAR':
    case 'GONDOLA':
    case 'AERIAL_LIFT':
      return '缆车';
    case 'WALK':
      return '步行';
    default:
      return '';
  }
}

type TransitOptionWithBrowsePreference = TransitOption & {
  browsePreference?: TransitPreference;
};

function getOptionBrowsePreference(
  option: TransitOption | undefined,
  fallback: TransitPreference
): TransitPreference {
  return (option as TransitOptionWithBrowsePreference | undefined)?.browsePreference ?? fallback;
}

interface TransitChoicesProps {
  route: RouteEdge;
  onFetch: (preference: TransitPreference) => void;
  onSelect: (option: TransitOption) => void;
}

export const TransitChoices: React.FC<TransitChoicesProps> = ({
  route,
  onFetch,
  onSelect,
}) => {
  const options = route.transitOptions;
  const loading = Boolean(route.loading);
  const hasViaPoints = route.viaPoints.length > 0;
  const fallbackPreference = route.transitPreference ?? 'all';
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [preference, setPreference] = useState<TransitPreference>(() =>
    getOptionBrowsePreference(options?.[0], fallbackPreference)
  );
  const routeIdRef = useRef(route.id);
  const pendingRouteResetRef = useRef(false);

  useEffect(() => {
    setPendingId(null);
  }, [route.id, options]);

  useEffect(() => {
    if (routeIdRef.current !== route.id) {
      routeIdRef.current = route.id;
      pendingRouteResetRef.current = true;
      setPendingId(null);
    }
    if (loading) return;
    const first = options?.[0] as TransitOptionWithBrowsePreference | undefined;
    if (options && options.length > 0) {
      if (pendingRouteResetRef.current || first?.browsePreference) {
        pendingRouteResetRef.current = false;
        setPreference(first?.browsePreference ?? route.transitPreference ?? 'all');
      }
      return;
    }
    if (pendingRouteResetRef.current) {
      pendingRouteResetRef.current = false;
      setPreference(route.transitPreference ?? 'all');
    }
  }, [route.id, loading, options, route.transitPreference]);

  const pendingOption = useMemo(
    () => (pendingId ? options?.find((opt) => opt.id === pendingId) ?? null : null),
    [options, pendingId]
  );

  const appliedId = useMemo(() => {
    if (!options) return route.selectedTransitOptionId ?? null;
    return (
      options.find((opt) => opt.id === route.selectedTransitOptionId)?.id ??
      options.find((opt) => opt.summary === route.transitSummary)?.id ??
      route.selectedTransitOptionId ??
      null
    );
  }, [options, route.selectedTransitOptionId, route.transitSummary]);

  const canApply = Boolean(pendingOption) && pendingOption?.id !== appliedId;

  const requestOptions = (pref: TransitPreference) => {
    setPreference(pref);
    setPendingId(null);
    onFetch(pref);
  };

  const applyPending = (option: TransitOption) => {
    if (pendingId !== option.id || option.id === appliedId) return;
    onSelect(option);
    setPendingId(null);
  };

  return (
    <section className="ei-transit" aria-label="公交候选方案">
      <div className="ei-transit-head">
        <span className="ei-transit-title">公交方案</span>
        {!hasViaPoints && options !== undefined && (
          <button
            type="button"
            className="rms-link-btn"
            onClick={() => requestOptions(preference)}
            disabled={loading}
            title="重新获取可选公共交通方案"
          >
            {loading ? (
              <Loader2 size={14} className="ei-spin" aria-hidden="true" />
            ) : (
              <Search size={14} aria-hidden="true" />
            )}
            <span>查候选方案</span>
          </button>
        )}
      </div>

      <div className="ei-transit-prefs" role="group" aria-label="公交偏好">
        {TRANSIT_PREFS.map((pref) => {
          const active = preference === pref.id;
          return (
            <button
              key={pref.id}
              type="button"
              onClick={() => requestOptions(pref.id)}
              disabled={loading}
              aria-pressed={active}
              className={`ei-transit-pref${active ? ' is-active' : ''}`}
            >
              {pref.label}
            </button>
          );
        })}
      </div>

      {hasViaPoints ? (
        <p className="ei-transit-note">
          已添加 {route.viaPoints.length} 个途经控制点，按分段自动衔接。清除控制点后可浏览直达候选方案。
        </p>
      ) : loading ? (
        <div className="ei-transit-loading" role="status">
          <Loader2 size={16} className="ei-spin" aria-hidden="true" />
          <span>正在查询可选方案…</span>
        </div>
      ) : options && options.length > 0 ? (
        <div className="ei-transit-list">
          {options.map((opt) => {
            const isPending = pendingId === opt.id;
            const isApplied = appliedId === opt.id;
            const modeLabels = Array.from(
              new Set(opt.modes.map(translateTransitModeLabel).filter(Boolean))
            ).slice(0, 2);
            return (
              <div
                key={opt.id}
                className="ei-transit-item"
                style={{ display: 'grid', gap: 8, minWidth: 0 }}
              >
                <button
                  type="button"
                  onClick={() =>
                    setPendingId((current) =>
                      current === opt.id || opt.id === appliedId ? null : opt.id
                    )
                  }
                  aria-pressed={isPending || isApplied}
                  className={`ei-transit-card${isPending ? ' is-pending' : ''}${isApplied ? ' is-applied' : ''}`}
                >
                  <span className="ei-transit-card-top">
                    <span className="ei-transit-card-time">约 {opt.durationMin} 分钟</span>
                    <span className="ei-transit-card-transfer">
                      {opt.transfers === 0 ? '直达' : `换乘 ${opt.transfers} 次`}
                    </span>
                    {(isPending || isApplied) && (
                      <span className="ei-transit-card-state">
                        {isApplied && <Check size={13} aria-hidden="true" />}
                        {isPending ? '待应用' : '当前'}
                      </span>
                    )}
                  </span>
                  <span className="ei-transit-card-route">
                    <span className="ei-transit-card-summary">{opt.summary}</span>
                    <span className="ei-transit-card-distance">
                      {formatDistanceCompact(opt.distanceKm)}
                    </span>
                  </span>
                  {modeLabels.length > 0 && (
                    <span className="ei-transit-card-modes">{modeLabels.join(' · ')}</span>
                  )}
                </button>
                {isPending && (
                  <div className="ei-transit-apply">
                    <div className="ei-transit-apply-actions">
                      <button
                        type="button"
                        className="rms-btn rms-btn-primary ei-transit-apply-btn"
                        disabled={!canApply || loading}
                        onClick={(e) => {
                          e.stopPropagation();
                          applyPending(opt);
                        }}
                      >
                        应用方案
                      </button>
                      <button
                        type="button"
                        className="rms-icon-btn"
                        title="取消选择"
                        aria-label="取消选择"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingId(null);
                        }}
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : options === undefined ? (
        <button
          type="button"
          className="rms-btn ei-transit-fetch-btn"
          onClick={() => requestOptions(preference)}
        >
          查找候选方案
        </button>
      ) : (
        <p className="ei-transit-note">
          暂无候选方案，可切换偏好，或双击地图路线插入控制点改道。
        </p>
      )}
    </section>
  );
};
