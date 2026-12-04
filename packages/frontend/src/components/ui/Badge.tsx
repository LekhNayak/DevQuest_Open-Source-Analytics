import { cn } from '../../utils/cn';

interface BadgeProps {
  label: string;
  /** Hex colour, with or without '#', e.g. a GitHub label colour. */
  color?: string;
  size?: 'sm' | 'md';
  className?: string;
}

/** Normalises '#abc', 'abc', '#aabbcc' or 'aabbcc' to '#aabbcc'; null when it is not a hex colour. */
export function normaliseHex(color: string | undefined | null): string | null {
  if (!color) return null;
  let hex = color.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.split('').map((c) => c + c).join('');
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}

/** Black or white, whichever has more contrast against the background (WCAG relative luminance). */
export function readableTextOn(hex: string): '#000000' | '#ffffff' {
  const channel = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  // Contrast with black is (L + 0.05) / 0.05, with white 1.05 / (L + 0.05); they are equal at L ≈ 0.179.
  return lum > 0.179 ? '#000000' : '#ffffff';
}

/**
 * A pill. With `color` (e.g. a GitHub label colour) the pill is filled with that colour, like on
 * GitHub, and the text is black or white for contrast. Pale label colours used as text were unreadable.
 */
export default function Badge({ label, color, size = 'md', className }: BadgeProps) {
  const hex = normaliseHex(color);
  const style = hex ? { backgroundColor: hex, color: readableTextOn(hex) } : undefined;
  return (
    <span
      style={style}
      className={cn(
        'inline-flex items-center font-bold border border-black rounded-full neo-shadow-sm whitespace-nowrap',
        size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1 text-xs',
        !hex && 'bg-gray-50 text-[#000000]',
        className,
      )}
    >
      {label}
    </span>
  );
}
