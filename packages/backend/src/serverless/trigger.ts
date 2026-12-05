import type { RequestHandler } from 'express';
import { waitUntil } from '@vercel/functions';
import { getRedis } from '../lib/redis';
import { log } from '../lib/logger';
import { isDrainMode } from './mode';

/**
 * What starts a drain in drain mode (see serverless/drain.ts):
 *  1. scheduleDrain() right after a job is enqueued (queues.ts), so a user's sync starts at once;
 *  2. drainTick, an API middleware, at most once every DRAIN_TICK_SECONDS across all instances, so
 *     the scheduled fan-outs run while the site has visitors;
 *  3. the daily Vercel cron (GET /api/cron/drain), so syncs still run on a day nobody visits.
 *
 * The drain runs after the response is sent; waitUntil keeps the function alive until it ends.
 */

const TICK_KEY = 'drain:tick';
const TICK_SECONDS = Number(process.env.DRAIN_TICK_SECONDS ?? 600);
/** Per instance: don't ask Redis about the tick on every request. */
const LOCAL_TICK_CHECK_MS = 60_000;

let lastLocalCheck = 0;
/** The drain this instance started and is still running; new jobs are picked up by its next round. */
let inFlight: Promise<void> | null = null;

/** Start a drain in the background. No-op outside drain mode. Never throws. */
export function scheduleDrain(reason: string): void {
  if (!isDrainMode() || inFlight) return;
  // Imported lazily: drain.ts pulls in the processors, which import the queues module that calls us.
  const run = import('./drain')
    .then(({ drainQueues }) => drainQueues(reason))
    .then(() => undefined)
    .catch((err: unknown) => {
      log.error('QUEUE', `drain (${reason}) failed: ${err instanceof Error ? err.message : String(err)}`);
    })
    .finally(() => { inFlight = null; });
  inFlight = run;
  waitUntil(run);
}

/** Drain now and wait for it (the cron route). Marks the drain in flight, like scheduleDrain. */
export async function drainNow(reason: string): Promise<import('./drain').DrainResult> {
  const { drainQueues } = await import('./drain');
  const run = drainQueues(reason);
  const done = run.then(() => undefined).finally(() => { if (inFlight === done) inFlight = null; });
  inFlight = done;
  return run;
}

/** Express middleware: start a drain if none was ticked in the last DRAIN_TICK_SECONDS. */
export const drainTick: RequestHandler = (_req, _res, next) => {
  if (isDrainMode() && Date.now() - lastLocalCheck >= LOCAL_TICK_CHECK_MS) {
    lastLocalCheck = Date.now();
    const tick = (async () => {
      const redis = await getRedis();
      const won = await redis.set(TICK_KEY, new Date().toISOString(), { NX: true, EX: TICK_SECONDS });
      if (won === 'OK') scheduleDrain('tick');
    })().catch((err: unknown) => {
      log.warn('QUEUE', `drain tick skipped: ${err instanceof Error ? err.message : String(err)}`);
    });
    waitUntil(tick);
  }
  next();
};
