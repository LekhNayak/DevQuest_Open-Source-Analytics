import { ReactNode } from 'react';
import { cn } from '../../utils/cn';

interface CardProps {
  className?: string;
  children: ReactNode;
}

export default function Card({ className, children }: CardProps) {
  return (
    <div className={cn('bg-gh-canvas rounded-md border border-gh-border', className)}>
      {children}
    </div>
  );
}
