import { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../utils/cn';
import Spinner from './Spinner';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  children: ReactNode;
}

const variantClasses = {
  primary:
    'bg-gh-blue text-white hover:bg-[#388bfd] border border-transparent',
  secondary:
    'bg-gh-overlay text-gh-text border border-gh-border hover:border-[#8b949e] hover:bg-[#30363d]',
  ghost:
    'text-gh-muted hover:text-gh-text hover:bg-gh-overlay border border-transparent',
  danger:
    'bg-gh-red text-white hover:bg-[#ff6a69] border border-transparent',
};

const sizeClasses = {
  sm: 'px-3 py-1.5 text-xs h-7',
  md: 'px-4 py-2 text-sm h-8',
  lg: 'px-5 py-2.5 text-sm h-10',
};

export default function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-gh-blue focus-visible:ring-offset-2 focus-visible:ring-offset-gh-bg',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
    >
      {loading && <Spinner size="sm" className="border-current border-t-transparent" />}
      {children}
    </button>
  );
}
