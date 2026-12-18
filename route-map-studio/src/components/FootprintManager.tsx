import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Loader2, X } from 'lucide-react';
import { ApiError, type Library, type Summary } from '../cloud';
import {
  fetchFootprintSource,
  footprintSourceDetail,
  saveFootprint,
  type FootprintProject,
  type FootprintSourceDetail,
} from '../footprints';

type SavedSelection = { nodeIds: string[]; routeIds: string[] };
type Baseline = { revision: number; nodeIds: string[]; routeIds: string[] };

function problem(error: unknown) {
  return error instanceof Error ? error.message : '请求失败，请重试';
}

function sourceRoleLabel(project: Summary) {
  const role = project.role === 'owner' ? '所有者' : project.role === 'editor' ? '可编辑' : '只读';
  return project.shared ? `共享路段 · ${role}` : role;
}

function sameIds(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const set = new Set(b);
  return a.every((id) => set.has(id));
}

function normalizeIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  return ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
}

export default function FootprintManager({
  library,
  confirmedProjects,
  onClose,
  onSaved,
  onRefresh,
}: {
  library: Library;
  confirmedProjects: FootprintProject[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const mountedRef = useRef(true);
  const detailSeqRef = useRef(0);
  const savingRef = useRef(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<FootprintSourceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState('');
  const [staleItems, setStaleItems] = useState(false);
  const [draftNodes, setDraftNodes] = useState<Set<string>>(() => new Set());
  const [draftRoutes, setDraftRoutes] = useState<Set<string>>(() => new Set());
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  const [savedOverrides, setSavedOverrides] = useState<Record<string, SavedSelection>>({});

  const confirmed = useMemo(() => {
    const map = new Map<string, FootprintProject>();
    for (const project of confirmedProjects) map.set(project.id, project);
    return map;
  }, [confirmedProjects]);
  const projectTitles = useMemo(
    () => new Map(library.projects.map((project) => [project.id, project.title || '未命名项目'])),
    [library.projects],
  );
  const confirmedRef = useRef(confirmed);
  confirmedRef.current = confirmed;
  const overridesRef = useRef(savedOverrides);
  overridesRef.current = savedOverrides;

  const sourceSelection = useMemo(() => (id: string): SavedSelection | null => {
    const override = overridesRef.current[id];
    if (override) return override;
    const item = confirmedRef.current.get(id);
    return item
      ? { nodeIds: normalizeIds(item.nodeIds), routeIds: normalizeIds(item.routeIds) }
      : null;
  }, []);

  const dirty = useMemo(() => {
    if (!detail || !baseline) return false;
    if (draftNodes.size !== baseline.nodeIds.length || draftRoutes.size !== baseline.routeIds.length) {
      return true;
    }
    return baseline.nodeIds.some((id) => !draftNodes.has(id)) ||
      baseline.routeIds.some((id) => !draftRoutes.has(id));
  }, [detail, baseline, draftNodes, draftRoutes]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const baselineRef = useRef(baseline);
  baselineRef.current = baseline;

  const detailNames = useMemo(
    () => new Map((detail?.nodes ?? []).map((node) => [node.id, node.name])),
    [detail],
  );

  const selectionText = useMemo(() => {
    if (!detail) return '';
    const selected = draftNodes.size + draftRoutes.size;
    const total = detail.nodes.length + detail.routes.length;
    const counts = `地点 ${draftNodes.size}/${detail.nodes.length} · 路线 ${draftRoutes.size}/${detail.routes.length}`;
    if (total === 0) return `本级暂无可确认内容 · ${counts}`;
    if (selected === 0) return `未确认 · ${counts}`;
    if (selected === total) return `全选 · ${counts}`;
    return `部分确认 · ${counts}`;
  }, [detail, draftNodes, draftRoutes]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      detailSeqRef.current += 1;
    };
  }, []);

  const canDiscard = () => {
    if (!dirtyRef.current) return true;
    return window.confirm('当前来源有未保存的足迹选择，确定放弃这些修改吗？');
  };

  function clearSourceState() {
    detailSeqRef.current += 1;
    setActiveId(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError('');
    setBaseline(null);
    setDraftNodes(new Set());
    setDraftRoutes(new Set());
    setConflict(false);
    setSaveError('');
    setStaleItems(false);
  }

  // Permission revoke: remove the active source immediately when the refreshed
  // accessible project list no longer contains it.
  useEffect(() => {
    if (!activeId) return;
    if (library.projects.some((project) => project.id === activeId)) return;
    clearSourceState();
    setNotice('来源项目的访问权限已变更，已刷新可用来源。');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library.projects, activeId]);

  // Keep confirmed selections fresh from live refreshes without ever fetching
  // project details unprompted.
  const lastConfirmedRef = useRef(confirmedProjects);
  useEffect(() => {
    if (lastConfirmedRef.current === confirmedProjects) return;
    lastConfirmedRef.current = confirmedProjects;
    setSavedOverrides({});
    if (!activeId || !detail || saving || dirtyRef.current) return;
    const saved = sourceSelection(activeId);
    const nodeSet = new Set(detail.nodes.map((node) => node.id));
    const routeSet = new Set(detail.routes.map((route) => route.id));
    const nodeIds = normalizeIds(saved?.nodeIds).filter((id) => nodeSet.has(id));
    const routeIds = normalizeIds(saved?.routeIds).filter((id) => routeSet.has(id));
    const current = baselineRef.current;
    if (current && sameIds(current.nodeIds, nodeIds) && sameIds(current.routeIds, routeIds)) return;
    setBaseline({ revision: detail.revision, nodeIds, routeIds });
    setDraftNodes(new Set(nodeIds));
    setDraftRoutes(new Set(routeIds));
    setStaleItems(false);
  }, [confirmedProjects, activeId, detail, saving, sourceSelection]);

  function savedFor(id: string): SavedSelection | null {
    const override = savedOverrides[id];
    if (override) return override;
    const item = confirmed.get(id);
    return item
      ? { nodeIds: normalizeIds(item.nodeIds), routeIds: normalizeIds(item.routeIds) }
      : null;
  }

  async function openSource(sourceId: string) {
    if (saving) return;
    if (sourceId === activeId && (detail || detailLoading)) return;
    if (!canDiscard()) return;
    const seq = ++detailSeqRef.current;
    setActiveId(sourceId);
    setDetail(null);
    setDetailLoading(true);
    setDetailError('');
    setSaveError('');
    setConflict(false);
    setNotice('');
    setStaleItems(false);
    setBaseline(null);
    setDraftNodes(new Set());
    setDraftRoutes(new Set());
    try {
      const doc = await fetchFootprintSource(sourceId);
      if (!mountedRef.current || seq !== detailSeqRef.current) return;
      const nextDetail = footprintSourceDetail(doc);
      const saved = sourceSelection(sourceId);
      const nodeSet = new Set(nextDetail.nodes.map((node) => node.id));
      const routeSet = new Set(nextDetail.routes.map((route) => route.id));
      const nodeIds = normalizeIds(saved?.nodeIds).filter((id) => nodeSet.has(id));
      const routeIds = normalizeIds(saved?.routeIds).filter((id) => routeSet.has(id));
      const dropped = normalizeIds(saved?.nodeIds).length > nodeIds.length ||
        normalizeIds(saved?.routeIds).length > routeIds.length;
      setDetail(nextDetail);
      setBaseline({ revision: nextDetail.revision, nodeIds, routeIds });
      setDraftNodes(new Set(nodeIds));
      setDraftRoutes(new Set(routeIds));
      setStaleItems(dropped);
    } catch (err) {
      if (!mountedRef.current || seq !== detailSeqRef.current) return;
      setDetailError(problem(err));
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
        void onRefresh().catch(() => {});
      }
    } finally {
      if (mountedRef.current && seq === detailSeqRef.current) setDetailLoading(false);
    }
  }

  function leaveDetail() {
    if (saving) return;
    if (!canDiscard()) return;
    clearSourceState();
    setNotice('');
  }

  function requestClose() {
    if (saving) return;
    if (!canDiscard()) return;
    onClose();
  }

  function toggleNode(id: string) {
    if (saving) return;
    setDraftNodes((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setNotice('');
  }

  function toggleRoute(id: string) {
    if (saving) return;
    setDraftRoutes((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setNotice('');
  }

  function selectAll() {
    if (!detail || saving) return;
    setDraftNodes(new Set(detail.nodes.map((node) => node.id)));
    setDraftRoutes(new Set(detail.routes.map((route) => route.id)));
    setNotice('');
  }

  function clearSelection() {
    if (saving) return;
    setDraftNodes(new Set());
    setDraftRoutes(new Set());
    setNotice('');
  }

  async function save() {
    if (!activeId || !detail || !baseline || saving || savingRef.current || conflict) return;
    if (!library.projects.some((project) => project.id === activeId)) {
      setSaveError('访问权限已变更，无法保存该来源。');
      void onRefresh().catch(() => {});
      return;
    }
    const nodeIds = detail.nodes.filter((node) => draftNodes.has(node.id)).map((node) => node.id);
    const routeIds = detail.routes.filter((route) => draftRoutes.has(route.id)).map((route) => route.id);
    const targetId = activeId;
    const revision = detail.revision;
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    setNotice('');
    try {
      await saveFootprint(targetId, { revision, nodeIds, routeIds });
      if (!mountedRef.current) return;
      const cleared = nodeIds.length === 0 && routeIds.length === 0;
      setBaseline({ revision, nodeIds, routeIds });
      setDraftNodes(new Set(nodeIds));
      setDraftRoutes(new Set(routeIds));
      setStaleItems(false);
      setSavedOverrides((previous) => ({ ...previous, [targetId]: { nodeIds, routeIds } }));
      setNotice(cleared
        ? '已清除该来源的足迹确认。'
        : `已保存到全球足迹（${nodeIds.length} 个地点 · ${routeIds.length} 段路线）。`);
      void Promise.resolve(onSaved()).catch(() => {});
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiError && err.status === 409) {
        setConflict(true);
        setSaveError('来源项目已更新，请重新加载后再保存。');
      } else {
        setSaveError(problem(err));
        if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
          void onRefresh().catch(() => {});
        }
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  async function reloadConflict() {
    if (!activeId || !detail || saving) return;
    const targetId = activeId;
    const seq = ++detailSeqRef.current;
    setDetailLoading(true);
    setSaveError('');
    setConflict(false);
    setNotice('');
    try {
      const doc = await fetchFootprintSource(targetId);
      if (!mountedRef.current || seq !== detailSeqRef.current) return;
      const nextDetail = footprintSourceDetail(doc);
      const nodeSet = new Set(nextDetail.nodes.map((node) => node.id));
      const routeSet = new Set(nextDetail.routes.map((route) => route.id));
      const nextDraftNodes = new Set([...draftNodes].filter((id) => nodeSet.has(id)));
      const nextDraftRoutes = new Set([...draftRoutes].filter((id) => routeSet.has(id)));
      const saved = sourceSelection(targetId);
      const baseNodeIds = normalizeIds(saved?.nodeIds).filter((id) => nodeSet.has(id));
      const baseRouteIds = normalizeIds(saved?.routeIds).filter((id) => routeSet.has(id));
      setDetail(nextDetail);
      setBaseline({ revision: nextDetail.revision, nodeIds: baseNodeIds, routeIds: baseRouteIds });
      setDraftNodes(nextDraftNodes);
      setDraftRoutes(nextDraftRoutes);
      setStaleItems(false);
      setNotice('已加载最新来源内容，请核对后保存。');
    } catch (err) {
      if (!mountedRef.current || seq !== detailSeqRef.current) return;
      setSaveError(problem(err));
      setConflict(true);
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
        void onRefresh().catch(() => {});
      }
    } finally {
      if (mountedRef.current && seq === detailSeqRef.current) setDetailLoading(false);
    }
  }

  const sources = library.projects;
  const sourceAvailable = !activeId || sources.some((project) => project.id === activeId);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="studio-dialog fp-manager-dialog"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
    >
      <div className="fp-manager-panel">
        <div className="fp-manager-head">
          <h2 id={titleId}>管理足迹</h2>
          <button
            type="button"
            className="studio-button studio-icon"
            aria-label="关闭"
            title="关闭"
            disabled={saving}
            onClick={requestClose}
          >
            <X size={16} />
          </button>
        </div>
        <p className="fp-manager-hint">
          只记录你勾选的足迹，仅自己可见。子项目和引用需分别选择。
        </p>
        {notice && <p role="status" className="fp-manager-notice">{notice}</p>}
        <div className="fp-manager-body">
          <div className={`min-h-0 flex-col gap-1.5 ${activeId ? 'hidden sm:flex' : 'flex'}`}>
            <div className="fp-source-head">
              <span className="fp-kicker">来源项目</span>
            </div>
            {sources.length === 0 ? (
              <p className="fp-source-empty">暂无可访问的项目来源。</p>
            ) : (
              <div className="fp-source-list">
                {sources.map((source) => {
                  const title = source.title || '未命名项目';
                  const saved = savedFor(source.id);
                  const confirmedCount = (saved?.nodeIds.length ?? 0) + (saved?.routeIds.length ?? 0);
                  const parentTitle = source.parentId ? projectTitles.get(source.parentId) : undefined;
                  const meta = `${sourceRoleLabel(source)}${parentTitle ? ` · 上级 ${parentTitle}` : ''}`;
                  return (
                    <button
                      key={source.id}
                      type="button"
                      aria-pressed={source.id === activeId}
                      className={`fp-source-row ${source.id === activeId ? 'is-active' : ''}`}
                      disabled={saving}
                      onClick={() => void openSource(source.id)}
                    >
                      <span className="grid min-w-0 flex-1 gap-0.5 text-left">
                        <span className="fp-source-title truncate" title={title}>{title}</span>
                        <span className="fp-source-meta truncate" title={meta}>
                          {meta}
                        </span>
                      </span>
                      <span className={`fp-source-state ${confirmedCount > 0 ? 'is-confirmed' : ''}`}>
                        {confirmedCount > 0
                          ? <><Check size={11} />本级已确认</>
                          : '本级未确认'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className={`min-h-0 flex-col gap-2 ${activeId ? 'flex' : 'hidden sm:flex'}`}>
            {!activeId && (
              <div className="fp-detail-empty">
                <p>从左侧选择项目，按需加载本级地点与路线。</p>
              </div>
            )}
            {activeId && detailLoading && (
              <div className="fp-detail-status" role="status">
                <Loader2 size={14} className="animate-spin" />
                <span>正在读取来源项目本级内容…</span>
              </div>
            )}
            {activeId && !detailLoading && detailError && (
              <div className="fp-detail-empty" role="alert">
                <button
                  type="button"
                  className="studio-button fp-source-back sm:hidden"
                  onClick={leaveDetail}
                >
                  <ArrowLeft size={13} />来源
                </button>
                <p className="fp-detail-error-text">{detailError}</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="studio-button"
                    onClick={() => void openSource(activeId)}
                  >
                    重试
                  </button>
                  <button
                    type="button"
                    className="studio-button"
                    disabled={saving}
                    onClick={() => void onRefresh().catch(() => {})}
                  >
                    刷新来源
                  </button>
                </div>
              </div>
            )}
            {activeId && !detailLoading && !detailError && detail && (
              <>
                <div className="fp-detail-head">
                  <button
                    type="button"
                    className="studio-button fp-source-back sm:hidden"
                    disabled={saving}
                    onClick={leaveDetail}
                  >
                    <ArrowLeft size={13} />来源
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="fp-kicker">来源项目本级</p>
                    <h3 className="fp-detail-title" title={detail.title}>{detail.title}</h3>
                  </div>
                </div>
                {!sourceAvailable && (
                  <p className="fp-manager-error" role="alert">来源项目权限已变更，请刷新来源列表。</p>
                )}
                {staleItems && (
                  <p role="status" className="fp-manager-notice">
                    部分已确认内容已不在当前来源中，已按仍有效的选项显示。
                  </p>
                )}
                <div className="fp-pick-actions">
                  <button
                    type="button"
                    disabled={saving || (!detail.nodes.length && !detail.routes.length)}
                    onClick={selectAll}
                  >
                    全选
                  </button>
                  <button
                    type="button"
                    disabled={saving || (!draftNodes.size && !draftRoutes.size)}
                    onClick={clearSelection}
                  >
                    清空
                  </button>
                  <span className="fp-pick-status tabular-nums">{selectionText}</span>
                </div>
                <div className="fp-detail-scroll">
                  <section className="fp-check-section">
                    <h4>
                      <span>地点</span>
                      <span className="tabular-nums">{draftNodes.size}/{detail.nodes.length}</span>
                    </h4>
                    {detail.nodes.length === 0 ? (
                      <p className="fp-layer-none">本级没有地点。</p>
                    ) : (
                      <div className="fp-check-list">
                        {detail.nodes.map((node) => (
                          <label key={node.id} className="fp-check-row">
                            <input
                              type="checkbox"
                              checked={draftNodes.has(node.id)}
                              disabled={saving}
                              onChange={() => toggleNode(node.id)}
                            />
                            <span className="min-w-0 flex-1 truncate" title={node.name}>{node.name}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </section>
                  <section className="fp-check-section">
                    <h4>
                      <span>路线</span>
                      <span className="tabular-nums">{draftRoutes.size}/{detail.routes.length}</span>
                    </h4>
                    {detail.routes.length === 0 ? (
                      <p className="fp-layer-none">本级没有路线。</p>
                    ) : (
                      <div className="fp-check-list">
                        {detail.routes.map((route) => {
                          const from = detailNames.get(route.fromId) ?? route.fromId;
                          const to = detailNames.get(route.toId) ?? route.toId;
                          const label = `${from} → ${to}`;
                          return (
                            <label key={route.id} className="fp-check-row">
                              <input
                                type="checkbox"
                                checked={draftRoutes.has(route.id)}
                                disabled={saving}
                                onChange={() => toggleRoute(route.id)}
                              />
                              <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
                {saveError && (
                  <div className="fp-detail-error" role="alert">
                    <span className="min-w-0 flex-1">{saveError}</span>
                    {conflict ? (
                      <button
                        type="button"
                        className="shrink-0"
                        disabled={saving}
                        onClick={() => void reloadConflict()}
                      >
                        重新加载来源
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="shrink-0"
                        disabled={saving || !dirty}
                        onClick={() => void save()}
                      >
                        重试
                      </button>
                    )}
                  </div>
                )}
                <div className="fp-detail-foot">
                  <p className="fp-detail-hint">
                    选中路线会包含两端地点，新增路线需另行确认。
                  </p>
                  {draftNodes.size === 0 && draftRoutes.size === 0 && dirty && (
                    <p className="fp-detail-hint fp-clear-reminder">
                      地点与路线均为空，保存将清除该来源的已确认足迹。
                    </p>
                  )}
                  <div className="flex shrink-0 items-center justify-end gap-2">
                    <button type="button" disabled={saving} onClick={requestClose}>关闭</button>
                    <button
                      type="button"
                      className="studio-button-primary"
                      disabled={saving || !dirty || conflict || !sourceAvailable}
                      onClick={() => void save()}
                    >
                      {saving
                        ? '保存中…'
                        : draftNodes.size === 0 && draftRoutes.size === 0
                          ? '保存并清除'
                          : '保存'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
