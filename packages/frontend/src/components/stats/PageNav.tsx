import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../utils/cn';

interface PageNavProps {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
  /** Left-hand summary, e.g. "Page 2 of 9 · 214 members". */
  summary?: string;
  className?: string;
}

/** Page numbers to show: first, last, and a window around the current page, with gaps as null. */
export function pageWindow(page: number, totalPages: number, radius = 1): (number | null)[] {
  const pages = new Set<number>([1, totalPages]);
  for (let p = page - radius; p <= page + radius; p++) {
    if (p >= 1 && p <= totalPages) pages.add(p);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (i > 0 && prev !== undefined && p - prev > 1) out.push(null);
    out.push(p);
  });
  return out;
}

const btn =
  'min-w-[2rem] h-8 px-2 inline-flex items-center justify-center text-xs font-bold bg-white border-2 border-black rounded-[10px] neo-shadow-sm ' +
  'hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-4 focus-visible:ring-brand';

export default function PageNav({ page, totalPages, onChange, summary, className }: PageNavProps) {
  if (totalPages <= 1) {
    return summary ? <p className={cn('text-xs font-bold text-gray-500', className)}>{summary}</p> : null;
  }

  return (
    <nav
      aria-label="Pagination"
      className={cn('flex items-center justify-between gap-3 flex-wrap', className)}
    >
      <span className="text-xs font-bold text-gray-500">{summary ?? `Page ${page} of ${totalPages}`}</span>
      <div className="flex items-center gap-1.5 flex-wrap">
        <button type="button" className={btn} disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="Previous page">
          <ChevronLeft className="h-4 w-4" />
        </button>
        {pageWindow(page, totalPages).map((p, i) =>
          p === null ? (
            <span key={`gap-${i}`} className="px-1 text-xs font-bold text-gray-500" aria-hidden="true">…</span>
          ) : (
            <button
              key={p}
              type="button"
              className={cn(btn, p === page && 'bg-brand hover:bg-brand')}
              aria-current={p === page ? 'page' : undefined}
              aria-label={`Page ${p}`}
              onClick={() => onChange(p)}
            >
              {p}
            </button>
          ),
        )}
        <button type="button" className={btn} disabled={page >= totalPages} onClick={() => onChange(page + 1)} aria-label="Next page">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );
}
