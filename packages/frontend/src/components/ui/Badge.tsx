import { cn } from '../../utils/cn';
import { ReactNode } from 'react';

interface BadgeProps {
  label?: string;
  color?: string;  // hex, e.g. '#3fb950'
  size?: 'sm' | 'md';
  className?: string;
  children?: ReactNode;  // convenience: renders children if label not provided
}

export default function Badge({ label, color = '#8b949e', size = 'sm', className, children }: BadgeProps) {
  const text = label ?? (children as string);
  if (!text) return null;

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full font-medium border',
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm',
        className,
      )}
      style={{
        color,
        backgroundColor: `${color}1a`,
        borderColor: `${color}40`,
      }}
    >
      {text}
    </span>
  );
}
