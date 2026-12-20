import { ChevronRight } from 'lucide-react';
import '../spatial-trail.css';

export type SpatialCrumb = {
  id: string;
  title: string;
};

export function SpatialBreadcrumb({
  ancestors,
  busy,
  onOpen,
}: {
  ancestors: readonly SpatialCrumb[];
  busy?: boolean;
  onOpen: (id: string) => void;
}) {
  if (ancestors.length === 0) return null;
  return (
    <nav className="spatial-breadcrumb" aria-label="上级项目">
      {ancestors.map((item, index) => (
        <span key={item.id} className="spatial-crumb">
          {index > 0 && <ChevronRight size={14} className="spatial-crumb-sep" aria-hidden="true" />}
          <button
            type="button"
            className="spatial-crumb-btn"
            disabled={busy}
            title={`打开上级项目：${item.title}`}
            aria-label={`打开上级项目：${item.title}`}
            onClick={() => onOpen(item.id)}
          >
            {item.title}
          </button>
        </span>
      ))}
      <ChevronRight size={14} className="spatial-crumb-sep spatial-crumb-tail" aria-hidden="true" />
    </nav>
  );
}
