import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { TooltipProps } from 'recharts';
import { cn } from '../../utils/cn';
import type { ActivityPoint } from '../../types';
import ChartCard from './ChartCard';
import { CHART } from './chartTheme';
import { formatBucketLong, formatBucketShort, formatInt, pluralize } from './statsFormat';

type Metric = 'points' | 'prs';

interface ContributionTimelineProps {
  /** Weekly buckets (UTC Monday labels) from /activity?bucket=week, oldest first. */
  points: ActivityPoint[] | undefined;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  /** True while a refetch is in flight; the chart keeps its previous render. */
  dimmed?: boolean;
  className?: string;
}

const METRICS: { key: Metric; label: string; noun: string }[] = [
  { key: 'points', label: 'Points', noun: 'points' },
  { key: 'prs', label: 'Merged PRs', noun: 'merged PRs' },
];

const CHART_HEIGHT = 224; // plot + x-axis band

/**
 * Weekly contributions over the last 52 weeks. One measure per chart (never a dual axis):
 * the switch picks points or merged PRs, and the tooltip always shows both for the week.
 */
export default function ContributionTimeline({
  points,
  isLoading,
  isError,
  error,
  onRetry,
  retrying,
  dimmed,
  className,
}: ContributionTimelineProps) {
  const [metric, setMetric] = useState<Metric>('points');
  const active = METRICS.find((m) => m.key === metric) ?? METRICS[0]!;
  const data = useMemo(() => points ?? [], [points]);

  const summary = useMemo(() => {
    let totalPoints = 0;
    let totalPrs = 0;
    let best: ActivityPoint | null = null;
    for (const p of data) {
      totalPoints += p.points;
      totalPrs += p.prs;
      if (!best || p[metric] > best[metric]) best = p;
    }
    return { totalPoints, totalPrs, best: best && best[metric] > 0 ? best : null };
  }, [data, metric]);

  const hasActivity = summary.totalPrs > 0 || summary.totalPoints > 0;
  const total = metric === 'points' ? summary.totalPoints : summary.totalPrs;

  const subtitle = hasActivity
    ? `${formatInt(total)} ${active.noun} in the last 52 weeks${
        summary.best ? ` · best week ${formatBucketShort(summary.best.bucket)} (${formatInt(summary.best[metric])})` : ''
      }`
    : 'Last 52 weeks, by week of merge (UTC)';

  const table = {
    caption: 'Points and merged pull requests per week over the last 52 weeks',
    columns: ['Week of', 'Merged PRs', 'Points'],
    rows: data.filter((p) => p.prs > 0 || p.points > 0).map((p) => [formatBucketLong(p.bucket), p.prs, p.points]),
    emptyText: 'No merged PRs in the last 52 weeks.',
  };

  return (
    <ChartCard
      title="Weekly activity"
      subtitle={subtitle}
      className={className}
      table={table}
      dimmed={dimmed}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={onRetry}
      retrying={retrying}
      minHeight={CHART_HEIGHT}
      actions={<MetricSwitch value={metric} onChange={setMetric} />}
    >
      {!hasActivity ? (
        <p className="text-sm font-bold text-[#666666] py-10 text-center">
          No merged PRs in the last 52 weeks. Merge a pull request to see your timeline fill in.
        </p>
      ) : (
        <div
          role="img"
          aria-label={`Bar chart of ${active.noun} per week over the last 52 weeks. ${formatInt(summary.totalPrs)} merged ${pluralize(
            summary.totalPrs,
            'PR',
          )} and ${formatInt(summary.totalPoints)} points in total. Switch to the table view for every value.`}
          style={{ height: CHART_HEIGHT }}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
              <CartesianGrid vertical={false} stroke={CHART.grid} strokeWidth={1} />
              <XAxis
                dataKey="bucket"
                tickFormatter={formatBucketShort}
                tick={{ fill: CHART.inkSecondary, fontSize: 11 }}
                axisLine={{ stroke: CHART.baseline }}
                tickLine={false}
                minTickGap={28}
                interval="preserveStartEnd"
              />
              <YAxis
                allowDecimals={false}
                width={38}
                tick={{ fill: CHART.inkSecondary, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => formatInt(v)}
              />
              <Tooltip
                cursor={{ fill: 'rgba(0,0,0,0.05)' }}
                content={<TimelineTooltip metric={metric} />}
                isAnimationActive={false}
              />
              <Bar
                dataKey={metric}
                fill={CHART.series}
                maxBarSize={20}
                radius={[4, 4, 0, 0]}
                activeBar={{ fill: CHART.seriesStrong }}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}

function MetricSwitch({ value, onChange }: { value: Metric; onChange: (m: Metric) => void }) {
  return (
    <div role="group" aria-label="Chart measure" className="inline-flex border-2 border-black rounded-full overflow-hidden neo-shadow-sm">
      {METRICS.map((m) => {
        const on = m.key === value;
        return (
          <button
            key={m.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(m.key)}
            className={cn(
              'px-3 py-1 text-xs font-bold transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-brand',
              on ? 'bg-brand text-black' : 'bg-white text-black hover:bg-surface',
            )}
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

function TimelineTooltip({ active, payload, metric }: TooltipProps<number, string> & { metric: Metric }) {
  const point = payload?.[0]?.payload as ActivityPoint | undefined;
  if (!active || !point) return null;
  const lead = metric === 'points' ? point.points : point.prs;
  const other = metric === 'points' ? point.prs : point.points;

  return (
    <div className="bg-white border-2 border-black rounded-[8px] neo-shadow-sm px-3 py-2 text-xs font-body">
      <p className="font-bold text-[#666666]">Week of {formatBucketLong(point.bucket)}</p>
      <p className="mt-1 flex items-center gap-1.5">
        <span className="inline-block h-0.5 w-3" style={{ backgroundColor: CHART.series }} aria-hidden="true" />
        <span className="text-base font-black text-black font-display">{formatInt(lead)}</span>
        <span className="text-[#666666]">{metric === 'points' ? 'points' : pluralize(lead, 'merged PR')}</span>
      </p>
      <p className="text-[#666666]">
        {formatInt(other)} {metric === 'points' ? pluralize(other, 'merged PR') : 'points'}
      </p>
    </div>
  );
}
