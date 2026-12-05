import { randomUUID } from 'crypto';
import { Job, Worker } from 'bullmq';
import { workerConnection } from '../queues/connection';
import { QUEUE } from '../queues/queues';
import { processRepoSync } from '../workers/repoSyncWorker';
import { processUserSync } from '../workers/userSyncWorker';
import { processMaintenance, registerSchedulers } from '../workers/maintenanceWorker';
import { getRedis } from '../lib/redis';
import { log } from '../lib/logger';
import { DRAIN_LAST_KEY } from './mode';

/**
 * Queue processing without a long-lived worker (Vercel Functions; see serverless/mode.ts).
 *
 * A drain pulls jobs with BullMQ's manual-fetch API (Worker with no processor, getNextJob without
 * blocking) and runs them for at most DRAIN_BUDGET_MS, so it fits inside one function invocation
 * (vercel.json gives the function 300 s). It mirrors what a BullMQ Worker does with a job's outcome:
 * completed, failed (retry with backoff, or for good on UnrecoverableError), delayed (DelayedError:
 * the job already moved itself) and rate-limited (back to wait). Delayed jobs that are due, and the
 * next run of each repeat scheduler, are promoted by BullMQ when a job is fetched, so a drain also
 * runs the scheduled fan-outs that fell due since the last one.
 *
 * Only one drain runs at a time (a Redis lock). A drain started while another holds the lock returns
 * at once: the running one keeps going round after round until the queues are empty.
 */

/** Stop starting new jobs after this long; jobs already running finish within the function limit. */
const DRAIN_BUDGET_MS = Number(process.env.DRAIN_BUDGET_MS ?? 200_000);
/** Locks outlive the 300 s function limit, so a job of a killed invocation is only retried once stalled. */
const JOB_LOCK_MS = 330_000;
const DRAIN_LOCK_KEY = 'drain:lock';

type Processor = (job: Job, token?: string) => Promise<unknown>;

export interface Lane {
  worker: Worker;
  process: Processor;
  concurrency: number;
}

let lanes: Lane[] | null = null;
let schedulersReady: Promise<void> | null = null;

function getLanes(): Lane[] {
  if (lanes) return lanes;
  const make = (name: string): Worker => {
    const w = new Worker(name, null, {
      connection: workerConnection,
      autorun: false,
      lockDuration: JOB_LOCK_MS,
    });
    w.on('error', (err) => log.error('QUEUE', `${name} drain worker error: ${err.message}`));
    return w;
  };
  // Same concurrency as the long-lived workers (workers/index.ts). Maintenance first: its fan-outs
  // feed the other two queues.
  lanes = [
    { worker: make(QUEUE.maintenance), process: processMaintenance, concurrency: 1 },
    { worker: make(QUEUE.userSync), process: processUserSync as Processor, concurrency: 4 },
    { worker: make(QUEUE.repoSync), process: processRepoSync as Processor, concurrency: 2 },
  ];
  return lanes;
}

/** Register the repeat schedulers once per function instance (no heartbeat: nothing is always on). */
function ensureSchedulers(): Promise<void> {
  if (!schedulersReady) {
    schedulersReady = registerSchedulers({ heartbeat: false }).catch((err: unknown) => {
      schedulersReady = null; // try again on the next drain
      throw err;
    });
  }
  return schedulersReady;
}

/** Run one fetched job to its outcome, as Worker.processJob / handleCompleted / handleFailed do. Exported for tests. */
export async function runJob(lane: Lane, job: Job, token: string): Promise<void> {
  try {
    const result = await lane.process(job, token);
    await job.moveToCompleted(result, token, false);
  } catch (raw) {
    const err = raw instanceof Error ? raw : new Error(String(raw));
    if (err.message === 'bullmq:rateLimitExceeded') {
      // Worker.RateLimitError(): the queue is paused for the window; return the job without using an attempt.
      await job.moveToWait(token);
      return;
    }
    if (err.name === 'DelayedError' || err.name === 'WaitingError' || err.name === 'WaitingChildrenError') {
      return; // the processor already moved the job (e.g. moveToDelayed for a user's rate limit)
    }
    log.error('QUEUE', `${lane.worker.name}/${job.name} #${job.id} failed (attempt ${job.attemptsMade + 1}): ${err.message}`);
    // Retries with backoff while attempts remain; fails for good on UnrecoverableError.
    await job.moveToFailed(err, token, false);
  }
}

/** One lane slot: fetch and run jobs until its queue is empty or the deadline passes. Returns jobs run. */
async function runSlot(lane: Lane, deadline: number): Promise<number> {
  let ran = 0;
  while (Date.now() < deadline) {
    const token = randomUUID();
    const job = (await lane.worker.getNextJob(token, { block: false })) as Job | undefined;
    if (!job) break;
    try {
      await runJob(lane, job, token);
    } catch (err) {
      // Moving the job failed (e.g. Redis blip); its lock expires and the stalled check retries it.
      log.error('QUEUE', `${lane.worker.name} #${job.id}: could not record outcome: ${err instanceof Error ? err.message : String(err)}`);
    }
    ran++;
  }
  return ran;
}

export interface DrainResult {
  ran: boolean;
  jobs: number;
  ms: number;
  reason: string;
}

/**
 * Process queued jobs until the queues are empty or the time budget is spent. Never throws.
 * `ran: false` means another drain holds the lock (or Redis is unreachable).
 */
export async function drainQueues(reason: string, budgetMs = DRAIN_BUDGET_MS): Promise<DrainResult> {
  const started = Date.now();
  const deadline = started + budgetMs;
  const lockId = randomUUID();
  let redis: Awaited<ReturnType<typeof getRedis>>;

  try {
    redis = await getRedis();
    const got = await redis.set(DRAIN_LOCK_KEY, lockId, { NX: true, PX: budgetMs + JOB_LOCK_MS });
    if (got !== 'OK') return { ran: false, jobs: 0, ms: 0, reason };
  } catch (err) {
    log.error('QUEUE', `drain (${reason}): Redis unavailable: ${err instanceof Error ? err.message : String(err)}`);
    return { ran: false, jobs: 0, ms: 0, reason };
  }

  let jobs = 0;
  try {
    await ensureSchedulers().catch((err: unknown) =>
      log.error('QUEUE', `registerSchedulers failed: ${err instanceof Error ? err.message : String(err)}`),
    );

    const all = getLanes();
    // Jobs whose invocation died mid-run: back to wait once their lock has expired (rate-limited by BullMQ).
    // One pass per drain. BullMQ's public startStalledCheckTimer() would instead poll every 30 s for
    // as long as the instance lives, spending Redis commands while nothing runs.
    await Promise.allSettled(
      all.map((l) => (l.worker as unknown as { moveStalledJobsToWait(): Promise<void> }).moveStalledJobsToWait()),
    );

    // Rounds: a fan-out in one round queues jobs that the next round picks up.
    for (;;) {
      const counts = await Promise.all(
        all.flatMap((lane) => Array.from({ length: lane.concurrency }, () => runSlot(lane, deadline))),
      );
      const ranThisRound = counts.reduce((a, b) => a + b, 0);
      jobs += ranThisRound;
      if (ranThisRound === 0 || Date.now() >= deadline) break;
    }
  } catch (err) {
    log.error('QUEUE', `drain (${reason}) stopped: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    try {
      if ((await redis.get(DRAIN_LOCK_KEY)) === lockId) await redis.del(DRAIN_LOCK_KEY);
      await redis.set(DRAIN_LAST_KEY, new Date().toISOString());
    } catch { /* lock expires on its own */ }
  }

  const ms = Date.now() - started;
  if (jobs > 0) log.queue(`drain (${reason}): ${jobs} job(s) in ${Math.round(ms / 1000)}s`);
  return { ran: true, jobs, ms, reason };
}
