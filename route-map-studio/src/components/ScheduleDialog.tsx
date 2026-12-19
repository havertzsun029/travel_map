import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { api, type Summary } from '../cloud';
import { titleOf } from './projectTree';

export type ProjectPhase = NonNullable<Summary['phase']>;

export const PHASE_LABELS: Record<ProjectPhase, string> = {
  planning: '规划中',
  traveling: '旅行中',
  completed: '已完成',
};

function isPhase(value: string): value is ProjectPhase {
  return value === 'planning' || value === 'traveling' || value === 'completed';
}

export function projectScheduleLabel(
  project: Pick<Summary, 'phase' | 'startDate' | 'endDate'>,
): string | null {
  const phase = project.phase && isPhase(project.phase) ? PHASE_LABELS[project.phase] : null;
  const start = project.startDate?.trim() || '';
  const end = project.endDate?.trim() || '';
  const dates = start && end
    ? `${start} – ${end}`
    : start ? `${start} 起` : end ? `至 ${end}` : '';
  const text = [phase, dates].filter(Boolean).join(' · ');
  return text || null;
}

const field = 'min-h-8 min-w-0 rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-surface-2)] px-2.5 py-1 text-sm text-[var(--ui-text)] outline-none focus:ring-1 focus:ring-[var(--ui-primary)]';
const clearButton = 'studio-button min-h-8 border border-[var(--ui-border)] px-2';

export default function ScheduleDialog({
  project, busy = false, onClose, onSaved,
}: {
  project: Summary;
  busy?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const label = useId();
  const phaseId = useId();
  const startId = useId();
  const endId = useId();
  const [phase, setPhase] = useState<ProjectPhase | ''>(() =>
    project.phase && isPhase(project.phase) ? project.phase : '');
  const [startDate, setStartDate] = useState(project.startDate ?? '');
  const [endDate, setEndDate] = useState(project.endDate ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const locked = busy || saving;
  const dateError = endDate && !startDate ? '设置结束日期前请先填写开始日期' : '';

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  function close() {
    if (!locked) onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    if (dateError) {
      setError(dateError);
      return;
    }
    setError('');
    setSaving(true);
    try {
      await api<{ ok: true }>(`/projects/${encodeURIComponent(project.id)}/schedule`, {
        phase: phase || null,
        startDate: startDate.trim() || null,
        endDate: endDate.trim() || null,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  return <dialog ref={ref} aria-labelledby={label}
    onCancel={event => { event.preventDefault(); if (!locked) onClose(); }}
    className="studio-dialog">
    <div className="flex items-center justify-between gap-3 border-b border-[var(--ui-border)] pb-3">
      <h2 id={label} className="flex items-center gap-2"><CalendarDays size={15} aria-hidden="true" />状态与日期</h2>
      <button type="button" disabled={locked} aria-label="关闭" onClick={close}><X size={16} /></button>
    </div>
    <form onSubmit={submit} className="grid gap-3 pt-3 text-sm">
      <p className="min-w-0 truncate text-xs text-[var(--ui-text-muted)]" title={titleOf(project)}>
        项目：{titleOf(project)}
      </p>
      <label htmlFor={phaseId} className="grid gap-1.5 text-xs">旅行状态
        <select id={phaseId} className={field} value={phase} disabled={locked}
          onChange={event => {
            const value = event.target.value;
            setPhase(isPhase(value) ? value : '');
            setError('');
          }}>
          <option value="">未设置</option>
          <option value="planning">规划中</option>
          <option value="traveling">旅行中</option>
          <option value="completed">已完成</option>
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5 text-xs">
          <label htmlFor={startId}>开始日期</label>
          <span className="flex min-w-0 items-center gap-1.5">
            <input id={startId} type="date" className={`${field} min-w-0 flex-1`} value={startDate}
              disabled={locked} onChange={event => { setStartDate(event.target.value); setError(''); }} />
            <button type="button" className={clearButton} disabled={locked || !startDate}
              aria-label="清空开始日期" onClick={() => { setStartDate(''); setError(''); }}>清空</button>
          </span>
        </div>
        <div className="grid gap-1.5 text-xs">
          <label htmlFor={endId}>结束日期</label>
          <span className="flex min-w-0 items-center gap-1.5">
            <input id={endId} type="date" className={`${field} min-w-0 flex-1`} value={endDate}
              disabled={locked} onChange={event => { setEndDate(event.target.value); setError(''); }} />
            <button type="button" className={clearButton} disabled={locked || !endDate}
              aria-label="清空结束日期" onClick={() => { setEndDate(''); setError(''); }}>清空</button>
          </span>
        </div>
      </div>
      <p className="m-0 text-[11px] leading-relaxed text-[var(--ui-text-subtle)]">
        日期与状态仅适用于当前项目，子项目可单独设置。
      </p>
      {(error || dateError) && <p role="alert" className="m-0 rounded-md bg-[var(--ui-danger-soft)] px-2.5 py-1.5 text-xs text-[var(--ui-danger)]">
        {error || dateError}
      </p>}
      <div className="flex justify-end gap-2">
        <button type="button" disabled={locked} onClick={close}>取消</button>
        <button type="submit" className="studio-button-primary" disabled={locked || Boolean(dateError)}>
          {saving ? '保存中…' : '保存'}
        </button>
      </div>
    </form>
  </dialog>;
}
