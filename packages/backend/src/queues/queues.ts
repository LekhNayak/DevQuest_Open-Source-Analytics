import { Queue, JobsOptions } from 'bullmq';
import { producerConnection } from './connection';
import { log } from '../lib/logger';
import { scheduleDrain } from '../serverless/trigger';

// ─── Names & job shapes ───────────────────────────────────────────────────────

export const QUEUE = {
  repoSync:    'repo-sync',
  userSync:    'user-sync',
  maintenance: 'maintenance',
} as const;

export type RepoSyncReason = 'view' | 'watch' | 'scheduled' | 'webhook' | 'manual' | 'seed';
export type UserSyncReason = 'connect' | 'manual' | 'scheduled' | 'webhook' | 'reconcile';

export interface SyncRepoJob {
  repoId: string;
  owner:  string;
  name:   string;
  reason: RepoSyncReason;
}

export interface SyncUserJob {
  userId: string;
  reason: UserSyncReason;
}

/** Job names used on the repo-sync / user-sync queues. */
export const JOB_SYNC_REPO = 'sync-repo';
export const JOB_SYNC_USER = 'sync-user-contributions';

/** Job names processed by the maintenance queue. */
export type MaintenanceJobName =
  | 'fanout-user-syncs'
  | 'fanout-repo-syncs'
  | 'reconcile-nightly'
  | 'recompute-scores'
  | 'heartbeat';

// ─── Queues (producer side) ───────────────────────────────────────────────────

const defaultJobOptions: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: { age: 3_600, count: 1_000 },
  removeOnFail:     { age: 604_800, count: 1_000 },
};

export const repoSyncQueue = new Queue<SyncRepoJob>(QUEUE.repoSync, {
  connection: producerConnection,
  defaultJobOptions,
});

export const userSyncQueue = new Queue<SyncUserJob>(QUEUE.userSync, {
  connection: producerConnection,
  defaultJobOptions,
});

export const maintenanceQueue = new Queue(QUEUE.maintenance, {
  connection: producerConnection,
  defaultJobOptions,
});

// A failed Redis connection emits 'error' on the Queue; without a listener Node
// would treat it as an unhandled 'error' event and crash the API process.
const allQueues = [repoSyncQueue, userSyncQueue, maintenanceQueue];
for (const q of allQueues) {
  q.on('error', (err: Error) => log.error('QUEUE', `${q.name} queue error: ${err.message}`));
}

/** Close all producer connections (graceful shutdown). */
export async function closeQueues(): Promise<void> {
  await Promise.allSettled(allQueues.map((q) => q.close()));
}

// ─── Enqueue helpers (never throw) ────────────────────────────────────────────

export interface EnqueueOptions {
  priority?: number;
  /** Delay before the job becomes runnable (used by fan-out jobs to jitter load). */
  delayMs?: number;
}

/**
 * Enqueue a repo sync, deduplicated per repo. Simple-mode deduplication: while a
 * job for this repo is waiting/active/retrying, further calls are no-ops; once it
 * completes or fails for good, the next call enqueues a fresh job.
 *
 * Never throws. Resolves `{ queued: false }` when deduplicated or when Redis is unavailable.
 */
export async function enqueueRepoSync(
  d: SyncRepoJob,
  o: EnqueueOptions = {},
): Promise<{ queued: boolean }> {
  const dedupId = `sync-repo:${d.repoId}`;
  try {
    const existingJobId = await repoSyncQueue.getDeduplicationJobId(dedupId);
    const job = await repoSyncQueue.add(JOB_SYNC_REPO, d, {
      deduplication: { id: dedupId },
      ...(o.priority !== undefined && { priority: o.priority }),
      ...(o.delayMs  !== undefined && { delay: o.delayMs }),
    });
    // When deduplicated, add() hands back the id of the job that is already queued.
    const queued = job.id !== existingJobId;
    if (queued) scheduleDrain(`repo ${d.owner}/${d.name}`); // drain mode only (Vercel)
    return { queued };
  } catch (err) {
    log.warn('QUEUE', `enqueueRepoSync(${d.owner}/${d.name}) failed: ${err instanceof Error ? err.message : String(err)}`);
    return { queued: false };
  }
}

/**
 * Enqueue a user contribution sync, deduplicated per user. With `throttleMs` the
 * dedupe key lives for that many ms (throttle mode) so repeated manual requests
 * within the window are dropped even after the first job finished.
 *
 * Never throws. Resolves `{ queued: false }` when deduplicated or when Redis is unavailable.
 */
export async function enqueueUserSync(
  d: SyncUserJob,
  o: EnqueueOptions & { throttleMs?: number } = {},
): Promise<{ queued: boolean }> {
  const dedupId = `sync-user:${d.userId}`;
  try {
    const existingJobId = await userSyncQueue.getDeduplicationJobId(dedupId);
    const job = await userSyncQueue.add(JOB_SYNC_USER, d, {
      deduplication: o.throttleMs ? { id: dedupId, ttl: o.throttleMs } : { id: dedupId },
      ...(o.priority !== undefined && { priority: o.priority }),
      ...(o.delayMs  !== undefined && { delay: o.delayMs }),
    });
    const queued = job.id !== existingJobId;
    if (queued) scheduleDrain(`user ${d.userId}`); // drain mode only (Vercel)
    return { queued };
  } catch (err) {
    log.warn('QUEUE', `enqueueUserSync(${d.userId}) failed: ${err instanceof Error ? err.message : String(err)}`);
    return { queued: false };
  }
}
