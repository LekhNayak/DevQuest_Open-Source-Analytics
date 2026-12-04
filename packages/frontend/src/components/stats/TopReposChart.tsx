import { useMemo } from 'react';
import { ExternalLink } from 'lucide-react';
import type { UserRepoStat } from '../../types';
import ChartCard from './ChartCard';
import { CHART } from './chartTheme';
import { formatInt, pluralize } from './statsFormat';

interface TopReposChartProps {
  /** From /users/:username/repos; already ordered by points, but sorted again here. */
  repos: UserRepoStat[] | undefined;
  limit?: number;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  dimmed?: boolean;
  className?: string;
}

/**
 * Ranked horizontal bars: one nominal series, so every bar takes the same hue; the value
 * is printed at the bar tip and the repo name carries identity.
 */
export default function TopReposChart({
  repos,
  limit = 8,
  isLoading,
  isError,
  error,
  onRetry,
  retrying,
  dimmed,
  className,
}: TopReposChartProps) {
  const top = useMemo(
    () => [...(repos ?? [])].sort((a, b) => b.points - a.points || b.prs - a.prs).slice(0, limit),
    [repos, limit],
  );
  const max = Math.max(1, ...top.map((r) => r.points));
  const hidden = Math.max(0, (repos?.length ?? 0) - top.length);

  const table = {
    caption: 'Repositories contributed to, ranked by points',
    columns: ['Repository', 'Merged PRs', 'Points'],
    rows: (repos ?? []).map((r) => [r.fullName, r.prs, r.points]),
    emptyText: 'No merged PRs yet.',
  };

  return (
    <ChartCard
      title="Top repositories"
      subtitle={
        top.length > 0
          ? `Points by repository${hidden > 0 ? ` · top ${top.length} of ${(repos ?? []).length}` : ''}`
          : 'Where your points come from'
      }
      className={className}
      table={table}
      dimmed={dimmed}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={onRetry}
      retrying={retrying}
      minHeight={180}
    >
      {top.length === 0 ? (
        <p className="text-sm font-bold text-[#666666] py-6 text-center">
          No repositories yet. Merged PRs to repositories you don&apos;t own will show up here.
        </p>
      ) : (
        <ol className="space-y-3" aria-label="Top repositories by points">
          {top.map((r) => (
            <li key={r.fullName}>
              <div className="flex items-baseline justify-between gap-3 mb-1">
                <a
                  href={`https://github.com/${r.fullName}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="group inline-flex items-center gap-1 min-w-0 text-xs font-bold text-black hover:underline"
                  title={`${r.fullName} on GitHub`}
                >
                  <span className="truncate">{r.fullName}</span>
                  <ExternalLink className="h-3 w-3 flex-shrink-0 opacity-0 group-hover:opacity-60 group-focus-visible:opacity-60" aria-hidden="true" />
                </a>
                <span className="flex-shrink-0 text-xs text-[#666666] font-bold">
                  <span className="text-sm font-black text-black font-display">{formatInt(r.points)}</span> pts ·{' '}
                  {formatInt(r.prs)} {pluralize(r.prs, 'PR')}
                </span>
              </div>
              <div className="h-2 rounded-full" style={{ backgroundColor: CHART.empty }} aria-hidden="true">
                <div
                  className="h-2 rounded-full"
                  style={{ width: `${r.points === 0 ? 0 : Math.max(3, (r.points / max) * 100)}%`, backgroundColor: CHART.series }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </ChartCard>
  );
}
