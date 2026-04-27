import { cn } from '../../utils/cn';

interface AvatarProps {
  src: string | null | undefined;
  username: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const sizeClasses = {
  sm: 'h-6 w-6 text-xs',
  md: 'h-8 w-8 text-sm',
  lg: 'h-10 w-10 text-base',
};

export default function Avatar({ src, username, size = 'md', className }: AvatarProps) {
  const base = cn('rounded-full object-cover flex-shrink-0 ring-1 ring-gh-border', sizeClasses[size], className);

  if (src) {
    return <img src={src} alt={username} className={base} />;
  }

  return (
    <div
      className={cn(
        'flex items-center justify-center font-semibold bg-gh-overlay text-gh-muted',
        base,
      )}
    >
      {username.charAt(0).toUpperCase()}
    </div>
  );
}
