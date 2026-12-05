/**
 * How queued jobs get processed.
 *
 *  - 'worker' (default off Vercel): long-lived BullMQ workers, either the separate worker process
 *    (src/worker.ts) or inline in the API when RUN_INLINE_WORKER=true.
 *  - 'drain' (default on Vercel): there is no always-on process, so the API drains the queues itself
 *    for a bounded time after a job is enqueued, on a periodic request "tick" and from the daily
 *    Vercel cron (see serverless/drain.ts and serverless/trigger.ts).
 *
 * QUEUE_MODE=drain|worker overrides the default, e.g. to try drain mode locally.
 */
export function isDrainMode(): boolean {
  const mode = process.env.QUEUE_MODE;
  if (mode === 'drain') return true;
  if (mode === 'worker') return false;
  return process.env.VERCEL === '1';
}

/** Redis key holding the time the last drain finished (shown by /api/health in drain mode). */
export const DRAIN_LAST_KEY = 'drain:last';

/** Running as a Vercel Function (no app.listen, no process signals). */
export function onVercel(): boolean {
  return process.env.VERCEL === '1';
}
