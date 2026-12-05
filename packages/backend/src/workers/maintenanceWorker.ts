import { Job } from 'bullmq';
import { pool } from '../db/client';
import { getRedis } from '../lib/redis';
import { log } from '../lib/logger';
import {
  MaintenanceJobName,
  enqueueRepoSync,
  enqueueUserSync,
  maintenanceQueue,
} from '../queues/queues';
import { reconcileAll, recomputeScores } from '../services/contributionService';
import { isDrainMode } from '../serverless/mode';

export const HEARTBEAT_KEY = 'worker:heartbeat';
const HEARTBEAT_TTL_SEC = 90;
const HEARTBEAT_EVERY_MS = 30_000;

const USER_FANOUT_LIMIT = 200;
const USER_FANOUT_MAX_DELAY_MS = 60_000;
const REPO_FANOUT_LIMIT = 100;
const ENQUEUE_BATCH = 20;

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function writeHeartbeat(): Promise<void> {
  const redis = await getRedis();
  await redis.set(HEARTBEAT_KEY, new Date().toISOString(), { EX: HEARTBEAT_TTL_SEC });
}

/**
 * Maintenance runs with concurrency 1, so a long job (nightly reconcile, recompute) would
 * starve the 30 s heartbeat job and make /api/health report the worker as stale.
 * Keep the heartbeat alive from a timer while such a job is running.
 */
async function withHeartbeat<T>(fn: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => {
    writeHeartbeat().catch((err: Error) => log.warn('QUEUE', `heartbeat failed: ${err.message}`));
  }, HEARTBEAT_EVERY_MS);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}

/** Run `fn` over `items` a few at a time so a 200-row fan-out is not 200 sequential round trips. */
async function inBatches<T>(items: T[], fn: (item: T) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < items.length; i += ENQUEUE_BATCH) {
    await Promise.all(items.slice(i, i + ENQUEUE_BATCH).map(fn));
  }
}

// ─── Fan-outs ─────────────────────────────────────────────────────────────────

async function fanoutUserSyncs(): Promise<void> {
  // Accounts with an invalid token cannot sync until the user reconnects; skip them
  // rather than failing a job for them every 5 minutes.
  const { rows } = await pool.query<{ user_id: string }>(
    `SELECT user_id
       FROM github_accounts
      WHERE next_sync_at <= NOW()
        AND token_status = 'active'
      ORDER BY next_sync_at
      LIMIT ${USER_FANOUT_LIMIT}`,
  );

  let queued = 0;
  await inBatches(rows, async ({ user_id }) => {
    // Random 0-60 s delay spreads the burst so syncs don't all hit GitHub at once. Not in drain
    // mode (Vercel): the drain that ran this fan-out would end before delayed jobs fell due.
    const delayMs = isDrainMode() ? undefined : Math.floor(Math.random() * USER_FANOUT_MAX_DELAY_MS);
    const res = await enqueueUserSync({ userId: user_id, reason: 'scheduled' }, { delayMs });
    if (res.queued) queued++;
  });

  if (rows.length > 0) log.queue(`fanout-user-syncs: ${rows.length} due, ${queued} newly queued`);
}

async function fanoutRepoSyncs(): Promise<void> {
  const { rows } = await pool.query<{ id: string; owner: string; name: string }>(
    `SELECT r.id, r.owner, r.name
       FROM repos r
      WHERE (
              (
                (r.is_featured OR EXISTS (SELECT 1 FROM watched_repos w WHERE w.repo_id = r.id))
                AND (r.meta_synced_at IS NULL OR r.meta_synced_at < NOW() - INTERVAL '1 hour')
              )
              OR (
                r.last_requested_at > NOW() - INTERVAL '14 days'
                AND (r.meta_synced_at IS NULL OR r.meta_synced_at < NOW() - INTERVAL '24 hours')
              )
              -- A full open-issue pass is part-way through (see issueService): keep it moving every
              -- fan-out instead of waiting an hour per MAX_BACKFILL_PAGES_PER_RUN pages.
              OR (
                r.issues_backfill_cursor IS NOT NULL
                AND (r.meta_synced_at IS NULL OR r.meta_synced_at < NOW() - INTERVAL '10 minutes')
              )
            )
      ORDER BY r.meta_synced_at ASC NULLS FIRST
      LIMIT ${REPO_FANOUT_LIMIT}`,
  );

  let queued = 0;
  await inBatches(rows, async (r) => {
    const res = await enqueueRepoSync({ repoId: r.id, owner: r.owner, name: r.name, reason: 'scheduled' });
    if (res.queued) queued++;
  });

  if (rows.length > 0) log.queue(`fanout-repo-syncs: ${rows.length} due, ${queued} newly queued`);
}

// ─── Processor ────────────────────────────────────────────────────────────────

export async function processMaintenance(job: Job): Promise<void> {
  switch (job.name as MaintenanceJobName) {
    case 'heartbeat':
      await writeHeartbeat();
      return;

    case 'fanout-user-syncs':
      await fanoutUserSyncs();
      return;

    case 'fanout-repo-syncs':
      await fanoutRepoSyncs();
      return;

    case 'reconcile-nightly':
      log.queue('reconcile-nightly: starting');
      await withHeartbeat(reconcileAll);
      log.queue('reconcile-nightly: done');
      return;

    case 'recompute-scores':
      log.queue('recompute-scores: starting');
      await withHeartbeat(recomputeScores);
      log.queue('recompute-scores: done');
      return;

    default:
      log.warn('QUEUE', `maintenance: unknown job '${job.name}' — ignoring`);
  }
}

// ─── Schedulers ───────────────────────────────────────────────────────────────

/**
 * Register (idempotently) the repeating maintenance jobs. Safe to call on every worker boot;
 * upsertJobScheduler updates an existing scheduler in place instead of duplicating it.
 * `recompute-scores` has no schedule: trigger it with `maintenanceQueue.add('recompute-scores', {})`.
 *
 * `heartbeat: false` (drain mode) leaves out the 30 s worker heartbeat, and removes it if an earlier
 * deployment registered it: no process is always on to answer it.
 */
export async function registerSchedulers({ heartbeat = true }: { heartbeat?: boolean } = {}): Promise<void> {
  // Repeats re-run on their own, so a failed run is not retried and finished runs are not kept.
  const opts = { attempts: 1, removeOnComplete: true, removeOnFail: { count: 20 } };

  const schedulers: Array<{ id: MaintenanceJobName; repeat: { every: number } | { pattern: string; tz: string } }> = [
    ...(heartbeat ? [{ id: 'heartbeat' as const, repeat: { every: HEARTBEAT_EVERY_MS } }] : []),
    { id: 'fanout-user-syncs', repeat: { every: 5 * 60_000 } },
    { id: 'fanout-repo-syncs', repeat: { every: 15 * 60_000 } },
    { id: 'reconcile-nightly', repeat: { pattern: '0 3 * * *', tz: 'UTC' } },
  ];
  if (!heartbeat) await maintenanceQueue.removeJobScheduler('heartbeat');

  for (const { id, repeat } of schedulers) {
    await maintenanceQueue.upsertJobScheduler(id, repeat, { name: id, data: {}, opts });
  }
  log.queue(`Registered ${schedulers.length} maintenance schedulers`);
}
