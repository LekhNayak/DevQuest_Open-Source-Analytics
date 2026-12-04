import { cn } from '../../utils/cn';
import type { Period } from '../../types';

export const PERIOD_LABELS: Record<Period, string> = {
  week: 'This week',
  month: 'This month',
  all: 'All time',
};

const ORDER: Period[] = ['week', 'month', 'all'];

interface PeriodTabsProps {
  value: Period;
  onChange: (period: Period) => void;
  label?: string;
  className?: string;
}

/** Week / month / all-time switch (periods are UTC calendar weeks and months). */
export default function PeriodTabs({ value, onChange, label = 'Time period', className }: PeriodTabsProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('inline-flex border-2 border-black rounded-full overflow-hidden neo-shadow-sm bg-white', className)}
    >
      {ORDER.map((p) => {
        const on = p === value;
        return (
          <button
            key={p}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(p)}
            className={cn(
              'px-3.5 py-1.5 text-xs font-bold border-r-2 border-black last:border-r-0 whitespace-nowrap transition-colors',
              'focus:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-brand',
              on ? 'bg-brand text-black' : 'bg-white text-black hover:bg-surface',
            )}
          >
            {PERIOD_LABELS[p]}
          </button>
        );
      })}
    </div>
  );
}
