import { Circle, Diamond, Triangle, Hexagon } from 'lucide-react';
import { cn } from '../../utils/cn';
import type { DifficultyLabel } from '../../types';

const CONFIG: Record<DifficultyLabel, { label: string; color: string; Icon: typeof Circle }> = {
  easy:   { label: 'Easy',   color: '#3fb950', Icon: Circle   },
  medium: { label: 'Medium', color: '#d29922', Icon: Diamond  },
  hard:   { label: 'Hard',   color: '#f0883e', Icon: Triangle },
  expert: { label: 'Expert', color: '#f85149', Icon: Hexagon  },
};

interface DifficultyBadgeProps {
  label: DifficultyLabel;
  showPoints?: boolean;
  className?: string;
}

const POINTS: Record<DifficultyLabel, number> = {
  easy: 10, medium: 25, hard: 50, expert: 100,
};

export default function DifficultyBadge({ label, showPoints = false, className }: DifficultyBadgeProps) {
  const { label: text, color, Icon } = CONFIG[label];

  return (
    <span
      className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border', className)}
      style={{ color, backgroundColor: `${color}1a`, borderColor: `${color}40` }}
    >
      <Icon className="h-3 w-3 fill-current" strokeWidth={0} />
      {text}
      {showPoints && <span className="opacity-70">· {POINTS[label]}pts</span>}
    </span>
  );
}
