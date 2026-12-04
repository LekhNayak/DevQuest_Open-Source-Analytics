import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';
import { formatCompact, formatInt } from './statsFormat';

interface StatTileProps {
  /** Sentence case, no trailing colon. */
  label: string;
  /** Numbers are auto-compacted (1,284 / 12.9K); strings are shown as given. */
  value: number | string;
  /** One short line under the value: a period, a comparison, or what to do next. */
  hint?: ReactNode;
  icon?: ReactNode;
  /** Shows a placeholder instead of the value while data loads. */
  loading?: boolean;
  /** Dims the value (e.g. "—" for an unranked user). */
  muted?: boolean;
  /** Brand-coloured tile for the one number the view leads with. */
  accent?: boolean;
  className?: string;
}

/**
 * A figure, not a chart: label, value, optional hint. The value uses proportional figures
 * (no tabular-nums) because it is a large standalone number.
 */
export default function StatTile({ label, value, hint, icon, loading, muted, accent, className }: StatTileProps) {
  const display = typeof value === 'number' ? formatCompact(value) : value;
  const full = typeof value === 'number' ? formatInt(value) : undefined;

  return (
    <div
      className={cn(
        'border-[3px] border-black rounded-[12px] neo-shadow p-4 flex flex-col min-w-0',
        accent ? 'bg-brand' : 'bg-white',
        className,
      )}
    >
      <div className="flex items-center gap-1.5 text-xs font-bold text-black/70 font-body">
        {icon && <span className="flex-shrink-0" aria-hidden="true">{icon}</span>}
        <span className="truncate">{label}</span>
      </div>
      {loading ? (
        <div className="h-9 w-20 bg-gray-200 rounded animate-pulse mt-2" aria-label="Loading" />
      ) : (
        <p
          className={cn(
            'mt-1 text-3xl sm:text-4xl font-black font-display leading-tight break-words',
            muted ? 'text-black/40' : 'text-black',
          )}
          title={full !== undefined && full !== display ? full : undefined}
        >
          {display}
        </p>
      )}
      {hint && <p className="mt-1 text-xs font-bold text-black/60 font-body">{hint}</p>}
    </div>
  );
}
