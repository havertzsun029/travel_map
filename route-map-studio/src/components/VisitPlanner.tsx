import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  CalendarDays,
  Check,
  Loader2,
  LocateFixed,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError } from '../cloud';
import type { MapNode } from '../types';
import './visit-planner.css';

type Visit = {
  id: string;
  revision: number;
  nodeId: string | null;
  title: string;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  note: string;
  done: boolean;
};

type VisitDraft = Omit<Visit, 'id' | 'revision'>;

type FormFields = {
  nodeId: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  note: string;
  done: boolean;
};

type WishOption = { id: string; name: string };

type SaveOutcome =
  | { ok: true; visit: Visit }
  | { ok: false; status?: number; conflict?: boolean; message: string };

type ActionResult =
  | { ok: true }
  | { ok: false; status?: number; conflict?: boolean; message: string };

type RefreshResult = {
  status: 'ok' | 'denied' | 'error' | 'stale';
  visits?: Visit[];
  message?: string;
};

export type VisitPlannerProps = {
  projectId: string;
  nodes: MapNode[];
  selectedNodeId: string | null;
  readOnly: boolean;
  liveTick: number;
  startDate?: string | null;
  endDate?: string | null;
  onLocate: (node: MapNode) => void;
  ensureSaved: () => Promise<boolean>;
};

const TITLE_LIMIT = 100;
const NOTE_LIMIT = 2000;

function problem(error: unknown, fallback = '请求失败，请重试'): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

function isLimitConflict(error: ApiError): boolean {
  const text = `${error.code ?? ''} ${error.message ?? ''}`;
  return /(上限|数量|最多|限制|限额|配额|已满|达到|超出|过多|limit|quota|exceed|too many|full|capacity|max)/i.test(text);
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time)) return false;
  return new Date(time).toISOString().slice(0, 10) === value;
}

function isClock(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function useMountedRef() {
  const ref = useRef(true);
  useEffect(() => {
    ref.current = true;
    return () => {
      ref.current = false;
    };
  }, []);
  return ref;
}

function normalizeVisit(raw: unknown): Visit | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id) return null;
  if (typeof row.revision !== 'number' || !Number.isFinite(row.revision)) return null;
  return {
    id: row.id,
    revision: row.revision,
    nodeId: typeof row.nodeId === 'string' && row.nodeId ? row.nodeId : null,
    title: typeof row.title === 'string' ? row.title : '',
    date: typeof row.date === 'string' && row.date ? row.date : null,
    startTime: typeof row.startTime === 'string' && row.startTime ? row.startTime : null,
    endTime: typeof row.endTime === 'string' && row.endTime ? row.endTime : null,
    note: typeof row.note === 'string' ? row.note : '',
    done: row.done === true,
  };
}

function normalizeVisits(payload: unknown): Visit[] {
  const raw = payload && typeof payload === 'object'
    ? (payload as { visits?: unknown }).visits
    : [];
  if (!Array.isArray(raw)) return [];
  const visits: Visit[] = [];
  for (const item of raw) {
    const visit = normalizeVisit(item);
    if (visit) visits.push(visit);
  }
  return visits;
}

// Only keep the private wish name for title prefill; never read or copy its note.
function normalizeWishes(payload: unknown): WishOption[] {
  const raw = payload && typeof payload === 'object'
    ? (payload as { wishes?: unknown }).wishes
    : [];
  if (!Array.isArray(raw)) return [];
  const wishes: WishOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as { id?: unknown; name?: unknown };
    if (typeof row.id !== 'string' || !row.id) continue;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (!name) continue;
    wishes.push({ id: row.id, name });
  }
  return wishes;
}

function fieldsFromVisit(visit: Visit): FormFields {
  return {
    nodeId: visit.nodeId ?? '',
    title: visit.title,
    date: visit.date ?? '',
    startTime: visit.startTime ?? '',
    endTime: visit.endTime ?? '',
    note: visit.note,
    done: visit.done,
  };
}

function sameFields(a: FormFields, b: FormFields): boolean {
  return a.nodeId === b.nodeId &&
    a.title === b.title &&
    a.date === b.date &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    a.note === b.note &&
    a.done === b.done;
}

function validateFields(
  fields: FormFields,
  validNodeIds: Set<string>,
  allowedStaleNodeId?: string | null,
): { draft?: VisitDraft; error?: string } {
  const title = fields.title.trim();
  if (!title) return { error: '请输入活动名称。' };
  if (title.length > TITLE_LIMIT) return { error: `活动名称不能超过 ${TITLE_LIMIT} 个字符。` };
  if (fields.note.length > NOTE_LIMIT) return { error: `笔记不能超过 ${NOTE_LIMIT} 个字符。` };
  if (fields.date && !isRealDate(fields.date)) return { error: '日期无效，请选择真实日期。' };
  if (fields.startTime && !isClock(fields.startTime)) return { error: '开始时间格式无效。' };
  if (fields.endTime && !isClock(fields.endTime)) return { error: '结束时间格式无效。' };
  if (fields.endTime && !fields.startTime) return { error: '填写结束时间前需先填写开始时间。' };
  if (fields.startTime && fields.endTime && fields.endTime <= fields.startTime) {
    return { error: '结束时间需晚于开始时间。' };
  }
  const nodeId = fields.nodeId || null;
  if (nodeId && !validNodeIds.has(nodeId) && nodeId !== allowedStaleNodeId) {
    return { error: '关联地点已移除，请改选有效地点或留空。' };
  }
  return {
    draft: {
      nodeId,
      title,
      date: fields.date || null,
      startTime: fields.startTime || null,
      endTime: fields.endTime || null,
      note: fields.note,
      done: fields.done,
    },
  };
}

function timeRangeLabel(visit: Visit): string {
  if (visit.startTime && visit.endTime) return `${visit.startTime}–${visit.endTime}`;
  if (visit.startTime) return `${visit.startTime} 起`;
  if (visit.endTime) return `至 ${visit.endTime}`;
  return '未定时间';
}

function scheduleHint(startDate?: string | null, endDate?: string | null): string {
  const start = startDate && isRealDate(startDate) ? startDate : null;
  const end = endDate && isRealDate(endDate) ? endDate : null;
  if (!start && !end) return '';
  if (start && end) return `项目日程 ${start} – ${end}（仅提示）`;
  if (start) return `项目日程 ${start} 起（仅提示）`;
  return `项目日程 至 ${end}（仅提示）`;
}

function isOutsideSchedule(
  date: string,
  startDate?: string | null,
  endDate?: string | null,
): boolean {
  if (!date || !isRealDate(date)) return false;
  const start = startDate && isRealDate(startDate) ? startDate : null;
  const end = endDate && isRealDate(endDate) ? endDate : null;
  return Boolean((start && date < start) || (end && date > end));
}

function compareVisits(a: Visit, b: Visit): number {
  if (a.startTime && b.startTime) {
    const byStart = a.startTime.localeCompare(b.startTime);
    if (byStart) return byStart;
    const byEnd = (a.endTime ?? '').localeCompare(b.endTime ?? '');
    if (byEnd) return byEnd;
  } else if (a.startTime) {
    return -1;
  } else if (b.startTime) {
    return 1;
  }
  return a.title.localeCompare(b.title, 'zh-CN') || a.id.localeCompare(b.id);
}

type VisitRowProps = {
  visit: Visit;
  node: MapNode | null;
  brokenNode: boolean;
  outsideSchedule: boolean;
  readOnly: boolean;
  busy: boolean;
  onLocate: (node: MapNode) => void;
  onToggle: (visit: Visit) => void;
  onEdit: (visit: Visit) => void;
  onDelete: (visit: Visit) => void;
};

function VisitRow({
  visit,
  node,
  brokenNode,
  outsideSchedule,
  readOnly,
  busy,
  onLocate,
  onToggle,
  onEdit,
  onDelete,
}: VisitRowProps) {
  const label = visit.title || '未命名活动';
  const doneLabel = visit.done ? `撤销完成 ${label}` : `完成 ${label}`;
  return (
    <li className={`vp-row${visit.done ? ' is-done' : ''}`}>
      <button
        type="button"
        className="vp-check"
        aria-label={doneLabel}
        aria-pressed={visit.done}
        title={doneLabel}
        disabled={readOnly || busy}
        onClick={() => onToggle(visit)}
      >
        {visit.done
          ? <Check size={15} aria-hidden="true" />
          : null}
      </button>

      <div className="vp-row-body">
        <div className="vp-row-title">{visit.title || '未命名活动'}</div>
        <div className="vp-row-meta">
          <span className="vp-meta-item">
            <span className="vp-time">{timeRangeLabel(visit)}</span>
          </span>
          <span
            className={`vp-meta-item${brokenNode ? ' is-broken' : node ? '' : ' is-empty'}`}
            title={brokenNode ? '地点已移除' : node?.name ?? '未关联地点'}
          >
            <MapPin size={14} aria-hidden="true" />
            <span>{brokenNode ? '地点已移除' : node?.name ?? '未关联地点'}</span>
          </span>
          {outsideSchedule && <span className="vp-badge-warn">超出项目日程</span>}
        </div>
        {visit.note && (
          <p className="vp-note" title={visit.note}>{visit.note}</p>
        )}
      </div>

      <div className="vp-row-tools">
        <button
          type="button"
          className="vp-icon-btn"
          aria-label={`定位 ${label}`}
          title={node ? `定位 ${label}` : '没有可定位的关联地点'}
          disabled={!node}
          onClick={() => { if (node) onLocate(node); }}
        >
          <LocateFixed size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="vp-icon-btn"
          aria-label={`编辑 ${label}`}
          title={`编辑 ${label}`}
          disabled={readOnly || busy}
          onClick={() => onEdit(visit)}
        >
          <Pencil size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="vp-icon-btn is-danger"
          aria-label={`删除 ${label}`}
          title={`删除 ${label}`}
          disabled={readOnly || busy}
          onClick={() => onDelete(visit)}
        >
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

type VisitEditorDialogProps = {
  mode: 'create' | 'edit';
  initial: FormFields;
  visitId?: string;
  revision?: number;
  removedNodeId?: string | null;
  nodes: MapNode[];
  readOnly: boolean;
  startDate?: string | null;
  endDate?: string | null;
  onClose: () => void;
  onSave: (
    mode: 'create' | 'edit',
    id: string | null,
    revision: number | null,
    draft: VisitDraft,
  ) => Promise<SaveOutcome>;
  onReload: (id: string) => Promise<{ visit?: Visit; message?: string }>;
};

function VisitEditorDialog({
  mode,
  initial,
  visitId,
  revision: initialRevision,
  removedNodeId: initialRemovedNodeId,
  nodes,
  readOnly,
  startDate,
  endDate,
  onClose,
  onSave,
  onReload,
}: VisitEditorDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useMountedRef();
  const titleId = useId();
  const baseId = useId();

  const [fields, setFields] = useState<FormFields>(() => ({ ...initial }));
  const [baseline, setBaseline] = useState<FormFields>(() => ({ ...initial }));
  const [revision, setRevision] = useState(initialRevision ?? 1);
  const [removedNodeId, setRemovedNodeId] = useState<string | null>(initialRemovedNodeId ?? null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [discardPrompt, setDiscardPrompt] = useState(false);
  const [wishes, setWishes] = useState<WishOption[]>([]);
  const [wishLoading, setWishLoading] = useState(mode === 'create');
  const [wishPick, setWishPick] = useState('');

  const validNodeIds = useMemo(() => new Set(nodes.map((node) => node.id)), [nodes]);
  const dirty = useMemo(() => !sameFields(fields, baseline), [fields, baseline]);
  const locked = saving || readOnly;
  const hint = useMemo(() => scheduleHint(startDate, endDate), [startDate, endDate]);
  const dateOutside = fields.date ? isOutsideSchedule(fields.date, startDate, endDate) : false;
  const selectingStaleNode = Boolean(fields.nodeId && !validNodeIds.has(fields.nodeId));
  const staleOptionId = selectingStaleNode
    ? fields.nodeId
    : removedNodeId && !validNodeIds.has(removedNodeId)
      ? removedNodeId
      : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    titleInputRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    if (mode !== 'create') return;
    let cancelled = false;
    api<{ wishes: WishOption[] }>('/wishes')
      .then((result) => {
        if (!cancelled) setWishes(normalizeWishes(result));
      })
      .catch(() => {
        if (!cancelled) setWishes([]);
      })
      .finally(() => {
        if (!cancelled) setWishLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  function updateField<K extends keyof FormFields>(key: K, value: FormFields[K]) {
    setFields((previous) => ({ ...previous, [key]: value }));
    setError('');
    setDiscardPrompt(false);
  }

  function requestClose() {
    if (saving) return;
    if (dirty) {
      setDiscardPrompt(true);
      return;
    }
    onClose();
  }

  async function submitWith(kind: 'save' | 'asNew') {
    if (saving || readOnly) return;
    if (kind === 'save' && conflict) return;
    const allowedStale = mode === 'edit'
      ? (selectingStaleNode ? fields.nodeId : removedNodeId)
      : null;
    const check = validateFields(fields, validNodeIds, allowedStale);
    if (check.error || !check.draft) {
      setError(check.error ?? '请检查填写内容。');
      return;
    }
    const draftForSave: VisitDraft = kind === 'asNew' &&
      check.draft.nodeId && !validNodeIds.has(check.draft.nodeId)
      ? { ...check.draft, nodeId: null }
      : check.draft;
    setSaving(true);
    setError('');
    setNotice('');
    setDiscardPrompt(false);
    try {
      let outcome: SaveOutcome;
      if (kind === 'asNew') {
        outcome = await onSave('create', null, null, draftForSave);
      } else if (mode === 'edit' && visitId) {
        outcome = await onSave('edit', visitId, revision, draftForSave);
      } else {
        outcome = await onSave('create', null, null, draftForSave);
      }
      if (!mountedRef.current) return;
      if (outcome.ok) {
        onClose();
        return;
      }
      if (outcome.conflict && kind === 'save' && mode === 'edit') {
        setConflict(true);
      } else {
        setError(outcome.message);
      }
    } catch (err) {
      if (mountedRef.current) setError(problem(err));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }

  async function reloadLatest() {
    if (saving || !visitId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await onReload(visitId);
      if (!mountedRef.current) return;
      if (!result.visit) {
        setError(result.message ?? '加载最新内容失败，请重试。');
        return;
      }
      const latest = result.visit;
      const next = fieldsFromVisit(latest);
      setFields(next);
      setBaseline(next);
      setRevision(latest.revision);
      setRemovedNodeId(latest.nodeId && !validNodeIds.has(latest.nodeId) ? latest.nodeId : null);
      setConflict(false);
      setDiscardPrompt(false);
      setNotice('已加载最新内容，请核对后保存。');
    } catch (err) {
      if (mountedRef.current) setError(problem(err));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitWith('save');
  }

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog vp-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (discardPrompt) setDiscardPrompt(false);
        else requestClose();
      }}
    >
      <div className="vp-dialog-head">
        <h2 id={titleId}>
          {mode === 'create'
            ? <Plus size={16} aria-hidden="true" />
            : <Pencil size={16} aria-hidden="true" />}
          {mode === 'create' ? '新建活动' : '编辑活动'}
        </h2>
        <button
          type="button"
          className="vp-icon-btn"
          aria-label="关闭"
          title="关闭"
          disabled={saving}
          onClick={requestClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <form
        className="vp-form"
        aria-label={mode === 'create' ? '新建活动' : '编辑活动'}
        onSubmit={handleSubmit}
      >
        <div className="vp-field">
          <label htmlFor={`${baseId}-title`}>活动名称</label>
          <input
            ref={titleInputRef}
            id={`${baseId}-title`}
            type="text"
            className="vp-input"
            value={fields.title}
            maxLength={TITLE_LIMIT}
            placeholder="如：维多利亚港夜景"
            autoComplete="off"
            disabled={locked}
            onChange={(event) => updateField('title', event.target.value)}
          />
        </div>

        {mode === 'create' && (wishLoading || wishes.length > 0) && (
          <div className="vp-field">
            <label htmlFor={`${baseId}-wish`}>从愿望预填</label>
            <select
              id={`${baseId}-wish`}
              className="vp-select"
              value={wishPick}
              disabled={locked || wishLoading}
              onChange={(event) => {
                const id = event.target.value;
                setWishPick('');
                if (!id) return;
                const wish = wishes.find((item) => item.id === id);
                if (wish) updateField('title', wish.name.slice(0, TITLE_LIMIT));
              }}
            >
              <option value="">{wishLoading ? '加载愿望…' : '选择愿望…'}</option>
              {wishes.map((wish) => (
                <option key={wish.id} value={wish.id}>{wish.name}</option>
              ))}
            </select>
            <p className="vp-hint">只预填标题，不复制私人备注。</p>
          </div>
        )}

        <div className="vp-field">
          <label htmlFor={`${baseId}-node`}>关联地点</label>
          <select
            id={`${baseId}-node`}
            className="vp-select"
            value={fields.nodeId}
            disabled={locked}
            onChange={(event) => {
              setRemovedNodeId(null);
              updateField('nodeId', event.target.value);
            }}
          >
            <option value="">不关联地点</option>
            {staleOptionId && (
              <option value={staleOptionId}>地点已移除</option>
            )}
            {nodes.map((node) => (
              <option key={node.id} value={node.id}>{node.name || '未命名地点'}</option>
            ))}
          </select>
          {selectingStaleNode && (
            <p className="vp-hint is-warn">原关联地点已移除，可保留或改选、留空。</p>
          )}
        </div>

        <div className="vp-field">
          <label htmlFor={`${baseId}-date`}>日期</label>
          <div className="vp-date-row">
            <input
              id={`${baseId}-date`}
              type="date"
              className="vp-input"
              value={fields.date}
              disabled={locked}
              onChange={(event) => updateField('date', event.target.value)}
            />
            {fields.date && (
              <button
                type="button"
                className="vp-mini-btn"
                aria-label="清空日期"
                disabled={locked}
                onClick={() => updateField('date', '')}
              >
                清空
              </button>
            )}
          </div>
          {dateOutside && (
            <p className="vp-hint is-warn">日期超出项目日程（仅提醒）</p>
          )}
          {hint && <p className="vp-hint">{hint}</p>}
        </div>

        <div className="vp-grid-2">
          <div className="vp-field">
            <label htmlFor={`${baseId}-start`}>开始时间</label>
            <input
              id={`${baseId}-start`}
              type="time"
              className="vp-input"
              value={fields.startTime}
              disabled={locked}
              onChange={(event) => updateField('startTime', event.target.value)}
            />
          </div>
          <div className="vp-field">
            <label htmlFor={`${baseId}-end`}>结束时间</label>
            <input
              id={`${baseId}-end`}
              type="time"
              className="vp-input"
              value={fields.endTime}
              disabled={locked}
              onChange={(event) => updateField('endTime', event.target.value)}
            />
          </div>
        </div>

        <div className="vp-field">
          <label htmlFor={`${baseId}-note`}>笔记</label>
          <textarea
            id={`${baseId}-note`}
            className="vp-textarea"
            rows={3}
            maxLength={NOTE_LIMIT}
            value={fields.note}
            placeholder="可选，最多 2000 字"
            disabled={locked}
            onChange={(event) => updateField('note', event.target.value)}
          />
        </div>

        <p className="vp-hint">保存后本项目成员可见</p>

        {readOnly && (
          <p role="status" className="vp-banner is-warn">只读权限，填写内容已保留但无法保存。</p>
        )}
        {conflict && (
          <p role="alert" className="vp-error">
            记录已被其他成员修改（版本冲突）。请重新加载最新内容，或另存为新活动。
          </p>
        )}
        {error && <p role="alert" className="vp-error">{error}</p>}
        {notice && <p role="status" className="vp-notice">{notice}</p>}

        {discardPrompt && (
          <div className="vp-confirm-inline" role="alert">
            <span>有未保存的修改，确定放弃？</span>
            <div className="vp-confirm-actions">
              <button
                type="button"
                className="vp-btn"
                onClick={() => setDiscardPrompt(false)}
              >
                继续编辑
              </button>
              <button
                type="button"
                className="vp-btn vp-btn-danger"
                disabled={saving}
                onClick={onClose}
              >
                放弃修改
              </button>
            </div>
          </div>
        )}

        <div className="vp-dialog-actions">
          <button type="button" className="vp-btn" disabled={saving} onClick={requestClose}>
            取消
          </button>
          {conflict && (
            <>
              <button
                type="button"
                className="vp-btn"
                disabled={saving || readOnly}
                onClick={() => void reloadLatest()}
              >
                重新加载
              </button>
              <button
                type="button"
                className="vp-btn"
                disabled={saving || readOnly}
                onClick={() => void submitWith('asNew')}
              >
                另存为新活动
              </button>
            </>
          )}
          <button
            type="submit"
            className="vp-btn vp-btn-primary"
            aria-label="保存"
            disabled={saving || readOnly || conflict}
          >
            {saving
              ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              : null}
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

type DeleteVisitDialogProps = {
  visit: Visit;
  readOnly: boolean;
  onClose: () => void;
  onConfirm: (id: string, revision: number) => Promise<ActionResult>;
  onReload: () => Promise<{ ok: boolean; message?: string }>;
};

function DeleteVisitDialog({
  visit,
  readOnly,
  onClose,
  onConfirm,
  onReload,
}: DeleteVisitDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useMountedRef();
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  async function confirm() {
    if (saving || readOnly || conflict) return;
    setSaving(true);
    setError('');
    try {
      const outcome = await onConfirm(visit.id, visit.revision);
      if (!mountedRef.current) return;
      if (outcome.ok) {
        onClose();
        return;
      }
      if (outcome.conflict) {
        setConflict(true);
      } else {
        setError(outcome.message);
      }
    } catch (err) {
      if (mountedRef.current) setError(problem(err));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }

  async function reload() {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await onReload();
      if (!mountedRef.current || result.ok) return;
      setError(result.message ?? '加载最新日程失败，请重试。');
    } catch (err) {
      if (mountedRef.current) setError(problem(err));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog vp-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <div className="vp-dialog-head">
        <h2 id={titleId}>
          <Trash2 size={16} aria-hidden="true" />删除活动
        </h2>
        <button
          type="button"
          className="vp-icon-btn"
          aria-label="关闭"
          title="关闭"
          disabled={saving}
          onClick={() => { if (!saving) onClose(); }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="vp-confirm-body">
        <p>
          确定删除活动「<strong>{visit.title || '未命名活动'}</strong>」吗？
        </p>
        <p className="vp-hint">删除后成员不可见且无法恢复，不影响地图或足迹。</p>
        {readOnly && (
          <p role="status" className="vp-banner is-warn">当前为只读权限，无法删除活动。</p>
        )}
        {conflict && (
          <p role="alert" className="vp-error">
            记录已被其他成员修改（版本冲突）。请重新加载最新日程后再删除。
          </p>
        )}
        {error && <p role="alert" className="vp-error">{error}</p>}
        <div className="vp-dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            className="vp-btn"
            disabled={saving}
            onClick={onClose}
          >
            取消
          </button>
          {conflict && (
            <button
              type="button"
              className="vp-btn"
              disabled={saving}
              onClick={() => void reload()}
            >
              重新加载
            </button>
          )}
          <button
            type="button"
            className="vp-btn vp-btn-danger"
            aria-label="确认删除"
            disabled={saving || readOnly || conflict}
            onClick={() => void confirm()}
          >
            {saving
              ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              : <Trash2 size={16} aria-hidden="true" />}
            {saving ? '删除中…' : '确认删除'}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export default function VisitPlanner({
  projectId,
  nodes,
  selectedNodeId,
  readOnly,
  liveTick,
  startDate,
  endDate,
  onLocate,
  ensureSaved,
}: VisitPlannerProps) {
  const mountedRef = useMountedRef();
  const seqRef = useRef(0);
  const busyIdsRef = useRef<Set<string>>(new Set<string>());
  const editorKeyRef = useRef(0);
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [accessDenied, setAccessDenied] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<'all' | 'node'>('all');
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set<string>());
  const [editor, setEditor] = useState<{
    key: number;
    mode: 'create' | 'edit';
    initial: FormFields;
    visitId?: string;
    revision?: number;
    removedNodeId?: string | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Visit | null>(null);

  const effectiveReadOnly = readOnly || accessDenied;
  const readOnlyRef = useRef(effectiveReadOnly);
  readOnlyRef.current = effectiveReadOnly;
  const deniedRef = useRef(accessDenied);
  deniedRef.current = accessDenied;

  const projectNodes = useMemo(
    () => nodes.filter((node) => node.id && !node.id.startsWith('link:')),
    [nodes],
  );
  const nodeMap = useMemo(
    () => new Map(projectNodes.map((node) => [node.id, node])),
    [projectNodes],
  );
  const validNodeIds = useMemo(
    () => new Set(projectNodes.map((node) => node.id)),
    [projectNodes],
  );
  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null;

  const visitsPath = useMemo(
    () => `/projects/${encodeURIComponent(projectId)}/visits`,
    [projectId],
  );

  const failAccess = useCallback(() => {
    seqRef.current += 1;
    setVisits([]);
    setAccessDenied(true);
    setLoadError('');
    setActionError('');
    setNotice('');
    setLoading(false);
  }, []);

  const refreshVisits = useCallback(async (): Promise<RefreshResult> => {
    const seq = ++seqRef.current;
    try {
      const result = await api<{ visits: Visit[] }>(visitsPath);
      if (!mountedRef.current || seq !== seqRef.current) return { status: 'stale' };
      const next = normalizeVisits(result);
      setVisits(next);
      setAccessDenied(false);
      setLoadError('');
      return { status: 'ok', visits: next };
    } catch (err) {
      if (!mountedRef.current || seq !== seqRef.current) return { status: 'stale' };
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
        failAccess();
        return { status: 'denied', message: '无权访问本项目日程，内容已清空。' };
      }
      const message = problem(err);
      setLoadError(message);
      return { status: 'error', message };
    } finally {
      if (mountedRef.current && seq === seqRef.current) setLoading(false);
    }
  }, [visitsPath, failAccess, mountedRef]);

  const prevProjectRef = useRef(projectId);
  useEffect(() => {
    if (prevProjectRef.current === projectId) return;
    prevProjectRef.current = projectId;
    seqRef.current += 1;
    setVisits(null);
    setLoading(true);
    setLoadError('');
    setAccessDenied(false);
    setActionError('');
    setNotice('');
    setFilter('all');
    setEditor(null);
    setDeleteTarget(null);
  }, [projectId]);

  useEffect(() => {
    void refreshVisits();
  }, [refreshVisits, liveTick]);

  useEffect(() => {
    if (!accessDenied) return;
    setEditor(null);
    setDeleteTarget(null);
    setFilter('all');
  }, [accessDenied]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const totalCount = visits?.length ?? 0;
  const doneCount = useMemo(
    () => (visits ?? []).filter((visit) => visit.done).length,
    [visits],
  );

  const groups = useMemo(() => {
    const list = visits ?? [];
    const filtered = list.filter((visit) =>
      filter === 'all' || (selectedNodeId !== null && visit.nodeId === selectedNodeId));
    const dated = new Map<string, Visit[]>();
    const undated: Visit[] = [];
    for (const visit of filtered) {
      const date = visit.date && isRealDate(visit.date) ? visit.date : null;
      if (!date) {
        undated.push(visit);
        continue;
      }
      const bucket = dated.get(date);
      if (bucket) bucket.push(visit);
      else dated.set(date, [visit]);
    }
    const result: Array<{ date: string | null; items: Visit[] }> = [];
    for (const date of [...dated.keys()].sort()) {
      result.push({ date, items: (dated.get(date) ?? []).slice().sort(compareVisits) });
    }
    if (undated.length > 0) {
      result.push({ date: null, items: undated.slice().sort(compareVisits) });
    }
    return result;
  }, [visits, filter, selectedNodeId]);

  async function persist(
    mode: 'create' | 'edit',
    id: string | null,
    revision: number | null,
    draft: VisitDraft,
    successNotice?: string,
  ): Promise<SaveOutcome> {
    if (readOnlyRef.current || deniedRef.current) {
      return { ok: false, status: 403, message: '当前为只读权限，无法保存活动。' };
    }
    const nodeId = draft.nodeId || null;
    if (nodeId && validNodeIds.has(nodeId)) {
      let saved = false;
      try {
        saved = await ensureSaved();
      } catch {
        saved = false;
      }
      if (!mountedRef.current) return { ok: false, message: '操作已取消。' };
      if (!saved) {
        return { ok: false, message: '关联地点尚未保存到地图，请先处理地图保存后再提交。' };
      }
      if (readOnlyRef.current || deniedRef.current) {
        return { ok: false, status: 403, message: '访问权限已变更，无法保存活动。' };
      }
    }
    const payload: VisitDraft = {
      nodeId,
      title: draft.title.trim(),
      date: draft.date || null,
      startTime: draft.startTime || null,
      endTime: draft.endTime || null,
      note: draft.note,
      done: Boolean(draft.done),
    };
    try {
      let raw: unknown;
      if (mode === 'create') {
        const result = await api<{ visit: Visit }>(visitsPath, payload);
        raw = result?.visit;
      } else {
        if (!id || revision === null) {
          return { ok: false, message: '缺少活动版本信息，请重新加载。' };
        }
        const result = await api<{ visit: Visit }>(
          `${visitsPath}/${encodeURIComponent(id)}`,
          { ...payload, revision },
        );
        raw = result?.visit;
      }
      const savedVisit = normalizeVisit(raw);
      if (!savedVisit) return { ok: false, message: '服务器返回的活动数据无效，请重试。' };
      if (!mountedRef.current) return { ok: false, message: '操作已取消。' };
      seqRef.current += 1;
      setVisits((previous) => {
        const list = previous ?? [];
        const index = list.findIndex((item) => item.id === savedVisit.id);
        if (index === -1) return [...list, savedVisit];
        const next = list.slice();
        next[index] = savedVisit;
        return next;
      });
      setLoading(false);
      setAccessDenied(false);
      setLoadError('');
      setActionError('');
      if (successNotice) setNotice(successNotice);
      else setNotice(mode === 'create' ? '已添加活动' : '已保存活动');
      return { ok: true, visit: savedVisit };
    } catch (err) {
      if (!mountedRef.current) return { ok: false, message: problem(err) };
      if (err instanceof ApiError) {
        if (err.status === 403 || err.status === 404) {
          const result = await refreshVisits();
          if (result.status === 'denied') {
            return { ok: false, status: err.status, message: '访问权限已变更。' };
          }
          return {
            ok: false,
            status: err.status,
            message: err.status === 404 ? '活动不存在或已被删除。' : problem(err, '访问权限已变更。'),
          };
        }
        if (err.status === 409) {
          if (isLimitConflict(err) || mode === 'create') {
            return { ok: false, status: 409, conflict: false, message: problem(err) };
          }
          return {
            ok: false,
            status: 409,
            conflict: true,
            message: problem(err, '记录已被其他成员修改（版本冲突）。'),
          };
        }
        return { ok: false, status: err.status, message: problem(err) };
      }
      return { ok: false, message: problem(err) };
    }
  }

  async function removeVisit(id: string, revision: number): Promise<ActionResult> {
    if (readOnlyRef.current || deniedRef.current) {
      return { ok: false, status: 403, message: '当前为只读权限，无法删除活动。' };
    }
    try {
      await api<{ ok: true }>(
        `${visitsPath}/${encodeURIComponent(id)}`,
        { revision },
        'DELETE',
      );
      if (!mountedRef.current) return { ok: false, message: '操作已取消。' };
      seqRef.current += 1;
      setVisits((previous) => (previous ?? []).filter((item) => item.id !== id));
      setLoading(false);
      setAccessDenied(false);
      setLoadError('');
      setActionError('');
      setNotice('已删除活动。');
      return { ok: true };
    } catch (err) {
      if (!mountedRef.current) return { ok: false, message: problem(err) };
      if (err instanceof ApiError) {
        if (err.status === 403 || err.status === 404) {
          const result = await refreshVisits();
          if (result.status === 'denied') {
            return { ok: false, status: err.status, message: '访问权限已变更。' };
          }
          return {
            ok: false,
            status: err.status,
            message: err.status === 404 ? '活动不存在或已被删除。' : problem(err, '访问权限已变更。'),
          };
        }
        if (err.status === 409) {
          if (isLimitConflict(err)) {
            return { ok: false, status: 409, conflict: false, message: problem(err) };
          }
          return {
            ok: false,
            status: 409,
            conflict: true,
            message: '活动已被其他成员修改，请重新加载后再试。',
          };
        }
        return { ok: false, status: err.status, message: problem(err) };
      }
      return { ok: false, message: problem(err) };
    }
  }

  async function reloadVisitForEdit(
    id: string,
  ): Promise<{ visit?: Visit; message?: string }> {
    const result = await refreshVisits();
    if (result.status === 'ok') {
      const latest = result.visits?.find((item) => item.id === id) ?? null;
      return latest ? { visit: latest } : { message: '活动不存在或已被删除，可另存为新活动。' };
    }
    if (result.status === 'stale') return { message: '已有新的刷新在进行，请重试。' };
    return { message: result.message ?? '加载最新内容失败，请重试。' };
  }

  async function reloadForDelete(): Promise<{ ok: boolean; message?: string }> {
    const result = await refreshVisits();
    if (result.status === 'ok') {
      setDeleteTarget(null);
      setNotice('已加载最新日程，请重新确认删除。');
      return { ok: true };
    }
    if (result.status === 'stale') return { ok: false, message: '已有新的刷新在进行，请重试。' };
    return { ok: false, message: result.message ?? '加载最新日程失败，请重试。' };
  }

  function retryLoad() {
    setLoading(true);
    setLoadError('');
    setActionError('');
    void refreshVisits();
  }

  function openCreate() {
    if (effectiveReadOnly) return;
    const defaultNodeId = selectedNodeId && validNodeIds.has(selectedNodeId) ? selectedNodeId : '';
    const start = startDate && isRealDate(startDate) ? startDate : '';
    setNotice('');
    setActionError('');
    setEditor({
      key: ++editorKeyRef.current,
      mode: 'create',
      initial: {
        nodeId: defaultNodeId,
        title: '',
        date: start,
        startTime: '',
        endTime: '',
        note: '',
        done: false,
      },
    });
  }

  function openEdit(visit: Visit) {
    if (effectiveReadOnly) return;
    setNotice('');
    setActionError('');
    setEditor({
      key: ++editorKeyRef.current,
      mode: 'edit',
      visitId: visit.id,
      revision: visit.revision,
      initial: fieldsFromVisit(visit),
      removedNodeId: visit.nodeId && !validNodeIds.has(visit.nodeId) ? visit.nodeId : null,
    });
  }

  function openDelete(visit: Visit) {
    if (effectiveReadOnly) return;
    setNotice('');
    setActionError('');
    setDeleteTarget(visit);
  }

  async function toggleDone(visit: Visit) {
    if (effectiveReadOnly || busyIdsRef.current.has(visit.id)) return;
    busyIdsRef.current.add(visit.id);
    setBusyIds(new Set(busyIdsRef.current));
    setActionError('');
    setNotice('');
    try {
      const draft: VisitDraft = {
        nodeId: visit.nodeId,
        title: visit.title,
        date: visit.date,
        startTime: visit.startTime,
        endTime: visit.endTime,
        note: visit.note,
        done: !visit.done,
      };
      const outcome = await persist('edit', visit.id, visit.revision, draft);
      if (!mountedRef.current) return;
      if (!outcome.ok) {
        setActionError(
          outcome.conflict
            ? '活动已被其他成员修改，请重新加载后再试。'
            : outcome.message,
        );
        return;
      }
      if (outcome.visit.done) setNotice('已标记完成，不计入个人足迹。');
      else setNotice('已撤销完成。');
    } catch (err) {
      if (mountedRef.current) setActionError(problem(err));
    } finally {
      busyIdsRef.current.delete(visit.id);
      if (mountedRef.current) setBusyIds(new Set(busyIdsRef.current));
    }
  }

  const scheduleStart = startDate ?? null;
  const scheduleEnd = endDate ?? null;

  return (
    <section className="visit-planner" aria-label="日程" aria-busy={loading && visits === null}>
      <div className="vp-head">
        <div className="vp-progress">
          <div className="vp-progress-line">
            <span>已完成</span>
            <strong>{doneCount}/{totalCount}</strong>
          </div>
          <div
            className="vp-progress-track"
            role="progressbar"
            aria-label="活动完成进度"
            aria-valuemin={0}
            aria-valuemax={Math.max(totalCount, 1)}
            aria-valuenow={doneCount}
            aria-valuetext={`已完成 ${doneCount}/${totalCount}`}
          >
            <div
              className="vp-progress-fill"
              style={{ width: totalCount > 0 ? `${(doneCount / totalCount) * 100}%` : '0%' }}
            />
          </div>
        </div>
        <button
          type="button"
          className="vp-add"
          aria-label="添加活动"
          disabled={effectiveReadOnly}
          onClick={openCreate}
        >
          <Plus size={16} aria-hidden="true" />
          <span>添加活动</span>
        </button>
      </div>

      <div className="vp-filterbar">
        <div className="vp-seg" role="group" aria-label="地点筛选">
          <button
            type="button"
            aria-pressed={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            全部
          </button>
          <button
            type="button"
            aria-pressed={filter === 'node'}
            onClick={() => setFilter('node')}
          >
            仅选中地点
          </button>
        </div>
        <span
          className="vp-filter-note"
          title={filter === 'node'
            ? (selectedNode?.name ?? '未选中地点')
            : `共 ${totalCount} 项`}
        >
          {filter === 'node'
            ? (selectedNode?.name ?? '未选中地点')
            : `共 ${totalCount} 项`}
        </span>
      </div>

      <div className="vp-scroll">
        {accessDenied && (
          <div role="alert" className="vp-banner is-error">
            <span>无权访问本项目日程，内容已清空。</span>
            <button
              type="button"
              className="vp-mini-btn"
              disabled={loading}
              onClick={retryLoad}
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} aria-hidden="true" />
              重试
            </button>
          </div>
        )}

        {!accessDenied && effectiveReadOnly && (
          <p role="status" className="vp-banner is-warn">只读权限：仅可查看日程，无法新增或修改。</p>
        )}

        {!accessDenied && actionError && (
          <div role="alert" className="vp-banner is-error">
            <span>{actionError}</span>
            <button
              type="button"
              className="vp-mini-btn"
              onClick={() => {
                setActionError('');
                void refreshVisits();
              }}
            >
              重新加载
            </button>
          </div>
        )}

        {!accessDenied && loadError && (
          <div role="alert" className="vp-banner is-error">
            <span>{visits === null ? '日程加载失败：' : '刷新日程失败：'}{loadError}</span>
            <button
              type="button"
              className="vp-mini-btn"
              disabled={loading}
              onClick={retryLoad}
            >
              重试
            </button>
          </div>
        )}

        {!accessDenied && loading && visits === null && (
          <p className="vp-loading" role="status">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            正在加载日程…
          </p>
        )}

        {!accessDenied && visits !== null && groups.length === 0 && (
          <p className="vp-empty">
            {totalCount === 0
              ? '暂无活动。点击「添加活动」安排停留、活动与笔记。'
              : filter === 'node'
                ? (selectedNode
                  ? '选中地点暂无活动，可切回「全部」查看。'
                  : '请先在地图或目的地列表选中地点，或切回「全部」。')
                : '暂无活动。'}
          </p>
        )}

        {!accessDenied && visits !== null && groups.map((group) => (
          <section
            key={group.date ?? 'undated'}
            className={`vp-group${group.date ? '' : ' is-undated'}`}
            aria-label={group.date ?? '未定日期'}
          >
            <div className="vp-group-head">
              {group.date && <CalendarDays size={15} aria-hidden="true" />}
              <span className="vp-group-date">{group.date ?? '未定日期'}</span>
              <span className="vp-group-count">{group.items.length} 项</span>
            </div>
            <ul className="vp-list">
              {group.items.map((visit) => {
                const node = visit.nodeId ? nodeMap.get(visit.nodeId) ?? null : null;
                const brokenNode = Boolean(visit.nodeId && !node);
                const outsideSchedule = Boolean(
                  visit.date && isOutsideSchedule(visit.date, scheduleStart, scheduleEnd),
                );
                return (
                  <VisitRow
                    key={visit.id}
                    visit={visit}
                    node={node}
                    brokenNode={brokenNode}
                    outsideSchedule={outsideSchedule}
                    readOnly={effectiveReadOnly}
                    busy={busyIds.has(visit.id)}
                    onLocate={onLocate}
                    onToggle={(item) => void toggleDone(item)}
                    onEdit={openEdit}
                    onDelete={openDelete}
                  />
                );
              })}
            </ul>
          </section>
        ))}

        {!accessDenied && (
          <p className="vp-footnote">完成状态不计入个人足迹</p>
        )}
      </div>

      {!accessDenied && (
        <div className="vp-status-region" role="status" aria-live="polite" aria-atomic="true">
          {notice && <p className="vp-toast">{notice}</p>}
        </div>
      )}

      {editor && !accessDenied && (
        <VisitEditorDialog
          key={editor.key}
          mode={editor.mode}
          initial={editor.initial}
          visitId={editor.visitId}
          revision={editor.revision}
          removedNodeId={editor.removedNodeId}
          nodes={projectNodes}
          readOnly={effectiveReadOnly}
          startDate={scheduleStart}
          endDate={scheduleEnd}
          onClose={() => setEditor(null)}
          onSave={persist}
          onReload={reloadVisitForEdit}
        />
      )}

      {deleteTarget && !accessDenied && (
        <DeleteVisitDialog
          key={deleteTarget.id}
          visit={deleteTarget}
          readOnly={effectiveReadOnly}
          onClose={() => setDeleteTarget(null)}
          onConfirm={removeVisit}
          onReload={reloadForDelete}
        />
      )}
    </section>
  );
}
