import { cn } from '../../utils/cn';
import { useMeta } from '../../hooks/useMeta';
import type { DifficultyLabel } from '../../types';

// Fallback used while /meta is loading (or if it fails); /meta is the source of truth.
const FALLBACK_POINTS: Record<DifficultyLabel, number> = {
  easy: 10,
  medium: 25,
  hard: 50,
  expert: 100,
};

interface DifficultyBadgeProps {
  label: DifficultyLabel;
  showPoints?: boolean;
  className?: string;
}

export default function DifficultyBadge({ label, showPoints, className }: DifficultyBadgeProps) {
  // Only hit /meta when points are actually displayed; the query is shared and cached forever.
  const { data: meta } = useMeta(!!showPoints);
  const points = meta?.points?.[label] ?? FALLBACK_POINTS[label];

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-3 py-0.5 text-xs font-bold border border-[#000000] rounded-full neo-shadow-sm',
        'bg-white text-black',
        className,
      )}
    >
      {label.charAt(0).toUpperCase() + label.slice(1)}
      {showPoints && <span className="opacity-80">+{points}pts</span>}
    </span>
  );
}
