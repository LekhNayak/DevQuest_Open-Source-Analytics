import { cn } from '../../utils/cn';
import type { DifficultyLabel } from '../../types';

const CONFIG = {
  easy:   { bg: 'bg-white', text: 'text-black', points: 10  },
  medium: { bg: 'bg-white', text: 'text-black', points: 25  },
  hard:   { bg: 'bg-white', text: 'text-black', points: 50  },
  expert: { bg: 'bg-white', text: 'text-black', points: 100 },
};

interface DifficultyBadgeProps {
  label: DifficultyLabel;
  showPoints?: boolean;
  className?: string;
}

export default function DifficultyBadge({ label, showPoints, className }: DifficultyBadgeProps) {
  const cfg = CONFIG[label];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-3 py-0.5 text-xs font-bold border border-[#000000] rounded-full neo-shadow-sm',
        cfg.bg, cfg.text, className,
      )}
    >
      {label.charAt(0).toUpperCase() + label.slice(1)}
      {showPoints && <span className="opacity-80">+{cfg.points}pts</span>}
    </span>
  );
}
