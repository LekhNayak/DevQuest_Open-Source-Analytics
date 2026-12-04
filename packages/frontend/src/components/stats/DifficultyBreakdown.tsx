import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Difficulty } from '../../types';
import { useMeta } from '../../hooks/useMeta';
import ChartCard from './ChartCard';
import { CHART, DIFFICULTIES, DIFFICULTY_COLORS, DIFFICULTY_LABEL, FALLBACK_POINTS } from './chartTheme';
import { formatInt, pluralize } from './statsFormat';

interface DifficultyBreakdownProps {
  counts: Record<Difficulty, number> | undefined;
  /**
   * 'earned': catalog issues the user solved (bonus points earned = count x points).
   * 'available': open catalog issues up for grabs (points each is what solving one pays).
   */
  mode?: 'earned' | 'available';
  title?: string;
  subtitle?: ReactNode;
  emptyText?: ReactNode;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  dimmed?: boolean;
  className?: string;
}

/**
 * Catalog issues by difficulty. Difficulty is an ordered scale, so the bars use an ordinal
 * one-hue ramp (easy light, expert dark); the count and bonus points are printed, never colour-only.
 */
export default function DifficultyBreakdown({
  counts,
  mode = 'earned',
  title = 'Catalog issues by difficulty',
  subtitle,
  emptyText,
  isLoading,
  isError,
  error,
  onRetry,
  retrying,
  dimmed,
  className,
}: DifficultyBreakdownProps) {
  const { data: meta } = useMeta();
  const pointsFor = (d: Difficulty): number => meta?.points?.[d] ?? FALLBACK_POINTS[d];

  const total = counts ? DIFFICULTIES.reduce((sum, d) => sum + counts[d], 0) : 0;
  const max = counts ? Math.max(1, ...DIFFICULTIES.map((d) => counts[d])) : 1;
  const bonusTotal = counts ? DIFFICULTIES.reduce((sum, d) => sum + counts[d] * pointsFor(d), 0) : 0;

  const defaultSubtitle =
    mode === 'earned'
      ? total > 0
        ? `${formatInt(total)} solved · ${formatInt(bonusTotal)} bonus points`
        : 'Bonus points for PRs that close a catalog issue'
      : `${formatInt(total)} open ${pluralize(total, 'issue')} with a difficulty · points paid for solving one`;

  const table = {
    caption: mode === 'earned' ? 'Catalog issues solved by difficulty' : 'Open catalog issues by difficulty',
    columns: ['Difficulty', mode === 'earned' ? 'Solved' : 'Open', mode === 'earned' ? 'Bonus points' : 'Points each'],
    rows: counts
      ? DIFFICULTIES.map((d) => [DIFFICULTY_LABEL[d], counts[d], mode === 'earned' ? counts[d] * pointsFor(d) : pointsFor(d)])
      : [],
  };

  return (
    <ChartCard
      title={title}
      subtitle={subtitle ?? defaultSubtitle}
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
      {counts && total === 0 ? (
        <p className="text-sm font-bold text-[#666666] py-6 text-center">
          {emptyText ?? (
            <>
              No catalog issues solved yet.{' '}
              <Link to="/" className="text-black underline hover:text-brand-dark">
                Pick an issue from the catalog
              </Link>{' '}
              and close it with a PR for bonus points.
            </>
          )}
        </p>
      ) : (
        <ul className="space-y-3" aria-label={title}>
          {DIFFICULTIES.map((d) => {
            const n = counts?.[d] ?? 0;
            const width = n === 0 ? 0 : Math.max(6, (n / max) * 100);
            return (
              <li key={d} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3">
                <span className="flex items-center gap-1.5 text-xs font-bold text-black">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full flex-shrink-0"
                    style={{ backgroundColor: DIFFICULTY_COLORS[d] }}
                    aria-hidden="true"
                  />
                  {DIFFICULTY_LABEL[d]}
                </span>
                <span className="h-2 rounded-full" style={{ backgroundColor: CHART.empty }} aria-hidden="true">
                  <span
                    className="block h-2 rounded-full"
                    style={{ width: `${width}%`, backgroundColor: DIFFICULTY_COLORS[d] }}
                  />
                </span>
                <span className="text-xs text-right text-black min-w-[5.5rem]">
                  <span className="font-black font-display text-sm">{formatInt(n)}</span>
                  <span className="text-[#666666] font-bold">
                    {mode === 'earned'
                      ? n > 0
                        ? ` · +${formatInt(n * pointsFor(d))}`
                        : ''
                      : ` · +${formatInt(pointsFor(d))} each`}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </ChartCard>
  );
}
