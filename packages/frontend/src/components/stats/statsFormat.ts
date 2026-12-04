/** Formatting helpers shared by the stats components. */

const numberFmt = new Intl.NumberFormat('en-US');

/** 1,284 below 10,000; 12.9K / 4.2M above (auto-compact for stat tile values). */
export function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs < 10_000) return numberFmt.format(n);
  if (abs < 1_000_000) return `${trimZero((n / 1_000).toFixed(1))}K`;
  return `${trimZero((n / 1_000_000).toFixed(1))}M`;
}

function trimZero(s: string): string {
  return s.replace(/\.0$/, '');
}

/** Full-precision number with thousands separators (axis ticks, tables). */
export function formatInt(n: number): string {
  return numberFmt.format(n);
}

/** "just now", "5m ago", "3h ago", "12d ago", "Mar 4, 2025" for older. */
export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'never';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'unknown';
  const diff = Math.max(0, now - t);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDay(iso);
}

/** "any moment", "in 12m", "in 3h", "in 2d" for a future timestamp. */
export function timeUntil(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'soon';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'soon';
  const diff = t - now;
  if (diff <= 60_000) return 'any moment';
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)}d`;
}

/** "Mar 4, 2025" in the viewer's locale. */
export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Parses a 'YYYY-MM-DD' bucket label as a UTC date. */
export function parseBucket(bucket: string): Date {
  const [y, m, d] = bucket.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

/** "Mar 4" for a 'YYYY-MM-DD' bucket (UTC). */
export function formatBucketShort(bucket: string): string {
  return parseBucket(bucket).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "Mar 4, 2025" for a 'YYYY-MM-DD' bucket (UTC). */
export function formatBucketLong(bucket: string): string {
  return parseBucket(bucket).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "1:42" style countdown for a number of seconds. */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function pluralize(n: number, singular: string, plural = `${singular}s`): string {
  return n === 1 ? singular : plural;
}

// ─── Activity window ──────────────────────────────────────────────────────────

/** Weeks shown by the timeline and the heatmap (the current week plus 52 before it). */
export const ACTIVITY_WEEKS = 53;
const DAY_MS = 86_400_000;

/** UTC midnight (ms) of the Monday that starts the first of the last `ACTIVITY_WEEKS` weeks. */
export function activityStartMs(now: Date = new Date()): number {
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const mondayOffset = (new Date(todayMs).getUTCDay() + 6) % 7;
  return todayMs - mondayOffset * DAY_MS - (ACTIVITY_WEEKS - 1) * 7 * DAY_MS;
}

/** 'YYYY-MM-DD' of `activityStartMs`, for the `from` parameter of /activity. */
export function activityFrom(now: Date = new Date()): string {
  return new Date(activityStartMs(now)).toISOString().slice(0, 10);
}
