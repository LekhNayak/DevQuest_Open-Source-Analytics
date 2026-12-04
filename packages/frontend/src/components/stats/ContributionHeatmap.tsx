import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { ActivityPoint } from '../../types';
import ChartCard from './ChartCard';
import { CHART, HEAT_LEVELS } from './chartTheme';
import { ACTIVITY_WEEKS, activityStartMs, formatBucketLong, formatInt, pluralize } from './statsFormat';

interface ContributionHeatmapProps {
  /** Daily buckets ('YYYY-MM-DD', UTC) from /activity?bucket=day. */
  days: ActivityPoint[] | undefined;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  dimmed?: boolean;
  className?: string;
}

const WEEKS = ACTIVITY_WEEKS;
const DAY_MS = 86_400_000;
const ROW_LABELS: Record<number, string> = { 0: 'Mon', 2: 'Wed', 4: 'Fri' };
const LEVEL_NAMES = ['No PRs', '1 PR', '2 PRs', '3-4 PRs', '5+ PRs'];

interface Cell {
  day: string;
  prs: number;
  points: number;
  level: number;
  future: boolean;
}

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function levelFor(prs: number): number {
  if (prs <= 0) return 0;
  if (prs === 1) return 1;
  if (prs === 2) return 2;
  if (prs <= 4) return 3;
  return 4;
}

function levelColor(level: number): string {
  return level === 0 ? CHART.empty : (HEAT_LEVELS[level - 1] ?? CHART.empty);
}

/** Last ~52 weeks as a week-by-weekday grid (Monday first, UTC), one cell per day. */
export default function ContributionHeatmap({
  days,
  isLoading,
  isError,
  error,
  onRetry,
  retrying,
  dimmed,
  className,
}: ContributionHeatmapProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ cell: Cell; x: number; y: number } | null>(null);

  const { columns, monthLabels, totalPrs, activeDays, totalPoints } = useMemo(() => {
    const byDay = new Map<string, ActivityPoint>();
    for (const d of days ?? []) byDay.set(d.bucket, d);

    const now = new Date();
    const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const startMs = activityStartMs(now);

    let prsSum = 0;
    let pointsSum = 0;
    let active = 0;
    const cols: Cell[][] = [];
    const labels: { col: number; text: string }[] = [];
    let prevMonth = -1;
    let lastLabelCol = -10;

    for (let c = 0; c < WEEKS; c++) {
      const col: Cell[] = [];
      for (let r = 0; r < 7; r++) {
        const ms = startMs + (c * 7 + r) * DAY_MS;
        const key = dayKey(ms);
        const point = byDay.get(key);
        const prs = point?.prs ?? 0;
        const points = point?.points ?? 0;
        const future = ms > todayMs;
        if (!future) {
          prsSum += prs;
          pointsSum += points;
          if (prs > 0) active++;
        }
        col.push({ day: key, prs, points, level: levelFor(prs), future });
      }
      cols.push(col);

      const monday = new Date(startMs + c * 7 * DAY_MS);
      const month = monday.getUTCMonth();
      if (month !== prevMonth) {
        if (c - lastLabelCol >= 3) {
          labels.push({ col: c, text: monday.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) });
          lastLabelCol = c;
        }
        prevMonth = month;
      }
    }
    return { columns: cols, monthLabels: labels, totalPrs: prsSum, activeDays: active, totalPoints: pointsSum };
  }, [days]);

  // Open on the most recent weeks: the grid is wider than a phone screen.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [isLoading, columns]);

  const showTooltip = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-day]');
    if (!target) {
      setHover(null);
      return;
    }
    const day = target.dataset.day ?? '';
    const cell = columns.flat().find((c) => c.day === day);
    if (!cell || cell.future) {
      setHover(null);
      return;
    }
    const rect = target.getBoundingClientRect();
    setHover({ cell, x: rect.left + rect.width / 2, y: rect.top });
  }, [columns]);

  const hideTooltip = useCallback(() => setHover(null), []);

  const table = {
    caption: 'Merged pull requests and points per day over the last 52 weeks',
    columns: ['Day', 'Merged PRs', 'Points'],
    rows: columns
      .flat()
      .filter((c) => !c.future && (c.prs > 0 || c.points > 0))
      .reverse()
      .map((c) => [formatBucketLong(c.day), c.prs, c.points]),
    emptyText: 'No merged PRs in the last 52 weeks.',
  };

  return (
    <ChartCard
      title="Contribution calendar"
      subtitle={
        totalPrs > 0
          ? `${formatInt(totalPrs)} merged ${pluralize(totalPrs, 'PR')} on ${formatInt(activeDays)} ${pluralize(activeDays, 'day')} · days are UTC`
          : 'Merged PRs per day over the last 52 weeks · days are UTC'
      }
      className={className}
      table={table}
      dimmed={dimmed}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={onRetry}
      retrying={retrying}
      minHeight={150}
    >
      <div ref={scrollRef} className="overflow-x-auto pb-1" onScroll={hideTooltip}>
        <div className="min-w-[700px] max-w-[1000px]">
          {/* month labels */}
          <div className="flex">
            <div className="w-9 flex-shrink-0" aria-hidden="true" />
            <div
              className="grid flex-1 mb-1 h-4 text-[11px] font-bold text-[#666666]"
              style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))`, columnGap: 3 }}
              aria-hidden="true"
            >
              {monthLabels.map((m) => (
                <span key={m.col} className="whitespace-nowrap" style={{ gridColumnStart: m.col + 1, gridRowStart: 1 }}>
                  {m.text}
                </span>
              ))}
            </div>
          </div>

          <div className="flex">
            {/* weekday labels */}
            <div
              className="w-9 flex-shrink-0 grid text-[11px] font-bold text-[#666666] pr-1"
              style={{ gridTemplateRows: 'repeat(7, 1fr)', rowGap: 3 }}
              aria-hidden="true"
            >
              {Array.from({ length: 7 }, (_, r) => (
                <span key={r} className="flex items-center leading-none">{ROW_LABELS[r] ?? ''}</span>
              ))}
            </div>

            <div
              role="img"
              aria-label={`Contribution calendar. ${formatInt(totalPrs)} merged ${pluralize(totalPrs, 'PR')} and ${formatInt(
                totalPoints,
              )} points across ${formatInt(activeDays)} active ${pluralize(activeDays, 'day')} in the last 52 weeks. Switch to the table view for every day.`}
              className="grid flex-1"
              style={{
                gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))`,
                gridTemplateRows: 'repeat(7, auto)',
                gridAutoFlow: 'column',
                gap: 3,
              }}
              onPointerMove={showTooltip}
              onPointerDown={showTooltip}
              onPointerLeave={hideTooltip}
            >
              {columns.flat().map((cell) =>
                cell.future ? (
                  <div key={cell.day} style={{ aspectRatio: '1 / 1' }} aria-hidden="true" />
                ) : (
                  <div
                    key={cell.day}
                    data-day={cell.day}
                    className="rounded-[3px] transition-[filter] hover:brightness-90"
                    style={{ aspectRatio: '1 / 1', backgroundColor: levelColor(cell.level) }}
                  />
                ),
              )}
            </div>
          </div>
        </div>
      </div>

      {/* scale legend */}
      <div className="flex items-center justify-end gap-1.5 mt-2 text-[11px] font-bold text-[#666666]" aria-hidden="true">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <span
            key={l}
            className="inline-block h-3 w-3 rounded-[3px]"
            style={{ backgroundColor: levelColor(l) }}
            title={LEVEL_NAMES[l]}
          />
        ))}
        <span>More</span>
      </div>

      {hover && (
        <div
          role="tooltip"
          className="fixed z-50 pointer-events-none bg-white border-2 border-black rounded-[8px] neo-shadow-sm px-3 py-2 text-xs font-body whitespace-nowrap"
          style={{ left: hover.x, top: hover.y - 8, transform: 'translate(-50%, -100%)' }}
        >
          <p className="font-bold text-[#666666]">{formatBucketLong(hover.cell.day)}</p>
          <p className="mt-0.5">
            <span className="text-base font-black text-black font-display">{formatInt(hover.cell.prs)}</span>{' '}
            <span className="text-[#666666]">merged {pluralize(hover.cell.prs, 'PR')}</span>
          </p>
          {hover.cell.points > 0 && <p className="text-[#666666]">{formatInt(hover.cell.points)} points</p>}
        </div>
      )}
    </ChartCard>
  );
}
