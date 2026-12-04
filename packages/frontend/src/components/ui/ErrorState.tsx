import { ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { cn } from '../../utils/cn';
import { getApiErrorMessage } from '../../api/client';
import Button from './Button';

interface ErrorStateProps {
  title?: string;
  /** The error from react-query / axios; its API message is shown when no `message` is given. */
  error?: unknown;
  /** Overrides the message derived from `error`. */
  message?: string;
  /** Renders a "Try again" button when provided (typically react-query's `refetch`). */
  onRetry?: () => void;
  /** Shows a spinner on the retry button (e.g. `isFetching`). */
  retrying?: boolean;
  className?: string;
  children?: ReactNode;
}

export default function ErrorState({
  title = 'Something went wrong',
  error,
  message,
  onRetry,
  retrying,
  className,
  children,
}: ErrorStateProps) {
  const text = message ?? getApiErrorMessage(error);

  return (
    <div
      role="alert"
      className={cn('flex flex-col items-center justify-center py-16 text-center px-4', className)}
    >
      <div className="h-14 w-14 rounded-xl border-2 border-[#000000] bg-red-50 neo-shadow flex items-center justify-center mb-4 text-red-600">
        <AlertTriangle className="h-6 w-6" />
      </div>
      <h3 className="text-lg font-bold text-[#000000] mb-1">{title}</h3>
      <p className="text-sm text-gray-500 max-w-sm mb-4">{text}</p>
      {children}
      {onRetry && (
        <Button variant="white" size="sm" onClick={onRetry} loading={retrying}>
          {!retrying && <RefreshCw className="h-3.5 w-3.5" />}
          Try again
        </Button>
      )}
    </div>
  );
}
