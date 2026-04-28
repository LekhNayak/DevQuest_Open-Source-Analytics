import { cn } from '../../utils/cn';

interface BadgeProps {
  label: string;
  color?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export default function Badge({ label, color, size = 'md', className }: BadgeProps) {
  const style = color
    ? { backgroundColor: color + '22', borderColor: color, color }
    : {};
  return (
    <span
      style={style}
      className={cn(
        'inline-flex items-center font-bold border rounded-full neo-shadow-sm',
        size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1 text-xs',
        !color && 'bg-gray-50 border-[#000000] text-[#000000]',
        className,
      )}
    >
      {label}
    </span>
  );
}
