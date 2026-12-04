import { useId, useState, type ReactNode } from 'react';
import { Table2, BarChart3 } from 'lucide-react';
import { cn } from '../../utils/cn';
import ErrorState from '../ui/ErrorState';

export interface ChartTable {
  caption: string;
  columns: string[];
  rows: (string | number)[][];
  /** Shown instead of the table body when there are no rows. */
  emptyText?: string;
}

interface ChartCardProps {
  title: string;
  subtitle?: ReactNode;
  /** Controls that belong to this chart (e.g. a metric switch). */
  actions?: ReactNode;
  /** Accessible equivalent of the chart; adds a "Table" toggle. */
  table?: ChartTable;
  /** Holds the previous render at reduced opacity while a refetch is in flight. */
  dimmed?: boolean;
  /** First load: shows a placeholder of `minHeight` px instead of the chart. */
  isLoading?: boolean;
  /** Load failure: shows an inline error with a retry instead of an empty chart. */
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  minHeight?: number;
  className?: string;
  children: ReactNode;
}

/**
 * Card chrome shared by every chart: title, subtitle, optional actions, and a chart/table
 * toggle so each chart has a screen-reader- and keyboard-friendly twin.
 */
export default function ChartCard({
  title,
  subtitle,
  actions,
  table,
  dimmed,
  isLoading,
  isError,
  error,
  onRetry,
  retrying,
  minHeight = 160,
  className,
  children,
}: ChartCardProps) {
  const [showTable, setShowTable] = useState(false);
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className={cn('bg-white border-[3px] border-black rounded-[12px] neo-shadow p-4 sm:p-5 min-w-0', className)}
    >
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <div className="min-w-0">
          <h2 id={headingId} className="text-sm font-black text-black font-display">{title}</h2>
          {subtitle && <p className="text-xs font-bold text-[#666666] mt-0.5 font-body">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {actions}
          {table && !isLoading && !isError && (
            <button
              type="button"
              onClick={() => setShowTable((v) => !v)}
              aria-pressed={showTable}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-white border-2 border-black rounded-full neo-shadow-sm hover:bg-surface focus:outline-none focus-visible:ring-4 focus-visible:ring-brand"
            >
              {showTable ? <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" /> : <Table2 className="h-3.5 w-3.5" aria-hidden="true" />}
              {showTable ? 'Chart' : 'Table'}
            </button>
          )}
        </div>
      </div>

      <div className={cn('transition-opacity', dimmed && 'opacity-60')}>
        {isError ? (
          <ErrorState
            title={`Could not load ${title.toLowerCase()}`}
            error={error}
            onRetry={onRetry}
            retrying={retrying}
            className="py-8"
          />
        ) : isLoading ? (
          <div
            className="rounded-[8px] bg-gray-100 animate-pulse"
            style={{ minHeight }}
            role="status"
            aria-label={`Loading ${title.toLowerCase()}`}
          />
        ) : table && showTable ? (
          <DataTable table={table} />
        ) : (
          children
        )}
      </div>
    </section>
  );
}

function DataTable({ table }: { table: ChartTable }) {
  if (table.rows.length === 0) {
    return <p className="text-sm font-bold text-[#666666] py-6 text-center">{table.emptyText ?? 'No data.'}</p>;
  }
  return (
    <div className="max-h-72 overflow-auto border-2 border-black rounded-[8px]">
      <table className="w-full text-xs font-body">
        <caption className="sr-only">{table.caption}</caption>
        <thead className="sticky top-0 bg-surface">
          <tr>
            {table.columns.map((c, i) => (
              <th
                key={c}
                scope="col"
                className={cn('px-3 py-2 font-black text-black border-b-2 border-black', i === 0 ? 'text-left' : 'text-right')}
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri} className="border-b border-[#e7e7e7] last:border-b-0">
              {row.map((cell, ci) => (
                <td
                  key={ci}
                  className={cn('px-3 py-1.5', ci === 0 ? 'text-left font-bold text-black' : 'text-right tabular-nums text-black')}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
