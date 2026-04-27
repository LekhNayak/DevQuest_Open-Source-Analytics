import { ReactNode } from 'react';
import { cn } from '../../utils/cn';
import Button from './Button';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

export default function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center py-16 px-8 text-center', className)}>
      <div className="h-12 w-12 rounded-full bg-gh-overlay flex items-center justify-center text-gh-muted mb-4">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-gh-text mb-1">{title}</h3>
      {description && (
        <p className="text-xs text-gh-muted max-w-xs">{description}</p>
      )}
      {actionLabel && onAction && (
        <Button variant="primary" size="sm" className="mt-4" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
