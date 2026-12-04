import type { ComponentType } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Github, Loader2 } from 'lucide-react';
import { cn } from '../../utils/cn';
import type { SyncInfo } from '../../types';
import { timeAgo } from './statsFormat';

interface SyncStatusChipProps {
  sync: SyncInfo | undefined;
  /** Shows the sync error text under the chip (the API only sends it to the account owner). */
  showError?: boolean;
  className?: string;
}

interface StateStyle {
  label: string;
  Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  bg: string;
  spin?: boolean;
}

const STATE_STYLES: Record<SyncInfo['state'], StateStyle> = {
  pending:       { label: 'Waiting for first sync', Icon: Clock,         bg: 'bg-yellow-100' },
  syncing:       { label: 'Syncing…',               Icon: Loader2,       bg: 'bg-blue-100', spin: true },
  ok:            { label: 'Synced',                 Icon: CheckCircle2,  bg: 'bg-green-100' },
  error:         { label: 'Sync failed',            Icon: AlertTriangle, bg: 'bg-red-100' },
  not_connected: { label: 'GitHub not connected',   Icon: Github,        bg: 'bg-gray-100' },
};

/** Status pill for a GitHub contribution sync: icon plus text, never colour alone. */
export default function SyncStatusChip({ sync, showError, className }: SyncStatusChipProps) {
  if (!sync) return null;
  const style = STATE_STYLES[sync.state];
  const label = sync.state === 'ok' && sync.lastSyncedAt ? `Synced ${timeAgo(sync.lastSyncedAt)}` : style.label;

  const titleParts = [label];
  if (sync.lastSyncedAt && sync.state !== 'ok') titleParts.push(`Last synced ${timeAgo(sync.lastSyncedAt)}`);
  if (sync.error) titleParts.push(sync.error);

  return (
    <div className={cn('inline-flex flex-col items-start gap-1', className)}>
      <span
        role="status"
        title={titleParts.join(' · ')}
        className={cn(
          'inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold text-black border-2 border-black rounded-full neo-shadow-sm',
          style.bg,
        )}
      >
        <style.Icon className={cn('h-3.5 w-3.5', style.spin && 'animate-spin')} aria-hidden="true" />
        {label}
      </span>
      {showError && sync.error && <span className="text-xs font-bold text-red-700 max-w-xs">{sync.error}</span>}
    </div>
  );
}
