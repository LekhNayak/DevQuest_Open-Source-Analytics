import { Worker } from 'bullmq';
import { workerConnection } from '../queues/connection';
import { QUEUE, SyncRepoJob, SyncUserJob } from '../queues/queues';
import { processRepoSync } from './repoSyncWorker';
import { processUserSync } from './userSyncWorker';
import { processMaintenance, registerSchedulers } from './maintenanceWorker';
import { log } from '../lib/logger';

const SCHEDULER_RETRY_MS = 30_000;

function attachListeners(worker: Worker): void {
  worker.on('failed', (job, err) => {
    log.error(
      'QUEUE',
      `${worker.name}/${job?.name ?? '?'} #${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'}): ${err.message}`,
    );
  });
  worker.on('stalled', (jobId) => {
    log.warn('QUEUE', `${worker.name} job #${jobId} stalled`);
  });
  // A Redis outage emits 'error'; without a listener it would crash the process.
  worker.on('error', (err) => {
    log.error('QUEUE', `${worker.name} worker error: ${err.message}`);
  });
}

/**
 * Start the three queue workers and (idempotently) register the maintenance schedulers.
 * Used by the dedicated worker process (src/worker.ts) and, when RUN_INLINE_WORKER=true,
 * in-process by the API for local development.
 */
export async function startWorkers(): Promise<{ close(): Promise<void> }> {
  const repoWorker = new Worker<SyncRepoJob>(QUEUE.repoSync, processRepoSync, {
    connection: workerConnection,
    concurrency: 2,
  });
  const userWorker = new Worker<SyncUserJob>(QUEUE.userSync, processUserSync, {
    connection: workerConnection,
    concurrency: 4,
  });
  const maintenanceWorker = new Worker(QUEUE.maintenance, processMaintenance, {
    connection: workerConnection,
    concurrency: 1,
  });

  const workers: Worker[] = [repoWorker, userWorker, maintenanceWorker];
  workers.forEach(attachListeners);

  let closing = false;
  let retryTimer: NodeJS.Timeout | null = null;

  // Redis being briefly unreachable at boot must not leave the worker without schedulers
  // (no heartbeat, no fan-outs). Keep retrying in the background until it sticks.
  const register = async (): Promise<void> => {
    try {
      await registerSchedulers();
    } catch (err) {
      log.error('QUEUE', `registerSchedulers failed: ${err instanceof Error ? err.message : String(err)} — retrying in ${SCHEDULER_RETRY_MS / 1000}s`);
      if (!closing) retryTimer = setTimeout(() => { void register(); }, SCHEDULER_RETRY_MS);
    }
  };
  await register();

  log.queue('Workers started: repo-sync (x2), user-sync (x4), maintenance (x1)');

  return {
    async close(): Promise<void> {
      closing = true;
      if (retryTimer) clearTimeout(retryTimer);
      // close() waits for in-flight jobs to finish before resolving.
      await Promise.allSettled(workers.map((w) => w.close()));
      log.queue('Workers stopped');
    },
  };
}
