import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { triggerMySync } from '../../api/users';
import { getApiErrorMessage } from '../../api/client';
import { toast } from '../../lib/toast';
import Button from '../ui/Button';
import type { SyncInfo } from '../../types';
import { formatCountdown } from './statsFormat';

interface SyncNowButtonProps {
  /** Current sync state; the button is disabled while a sync is already queued or running. */
  state: SyncInfo['state'] | undefined;
  /** Called when the server accepted the sync (the page can start polling). */
  onQueued?: () => void;
  /** Delay before the "me" queries are refetched after a sync was queued. */
  refreshDelayMs?: number;
}

/**
 * "Sync now": POST /me/sync is throttled server-side, and the response carries `nextAllowedAt`,
 * which drives a visible countdown so the user knows when they can sync again.
 */
export default function SyncNowButton({ state, onQueued, refreshDelayMs = 4000 }: SyncNowButtonProps) {
  const qc = useQueryClient();
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  // Tick once a second, only while a cooldown is running.
  const cooling = cooldownUntil > now;
  useEffect(() => {
    if (!cooling) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [cooling]);

  const mutation = useMutation({
    mutationFn: triggerMySync,
    onSuccess: (res) => {
      const t = Date.now();
      setNow(t);
      if (res.nextAllowedAt) setCooldownUntil(new Date(res.nextAllowedAt).getTime());
      if (res.queued) {
        toast.success('Sync queued. Your stats will refresh in a moment.');
        onQueued?.();
        void qc.invalidateQueries({ queryKey: ['me', 'sync'] });
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          void qc.invalidateQueries({ queryKey: ['me'] });
        }, refreshDelayMs);
      } else {
        const wait = res.nextAllowedAt ? Math.max(0, (new Date(res.nextAllowedAt).getTime() - t) / 1000) : 0;
        toast.info(
          wait > 0
            ? `You synced recently. You can sync again in ${formatCountdown(wait)}.`
            : 'A sync is already in progress.',
        );
      }
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not start a sync. Please try again.')),
  });

  const busy = state === 'syncing' || state === 'pending';
  const remaining = cooling ? (cooldownUntil - now) / 1000 : 0;
  const disabled = busy || cooling || state === 'not_connected';

  let label = 'Sync now';
  if (busy) label = 'Syncing…';
  else if (cooling) label = `Sync again in ${formatCountdown(remaining)}`;

  return (
    <Button
      variant="white"
      size="sm"
      loading={mutation.isPending}
      disabled={disabled}
      onClick={() => mutation.mutate()}
      aria-live="polite"
    >
      {!mutation.isPending && <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />}
      {label}
    </Button>
  );
}
