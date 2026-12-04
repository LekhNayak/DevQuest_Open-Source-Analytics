import { Job } from 'bullmq';
import { SyncRepoJob, repoSyncQueue } from '../queues/queues';
import { syncRepoFull } from '../services/repoService';
import { handleSyncError } from './errorHandling';
import { log } from '../lib/logger';

/**
 * Processor for the `repo-sync` queue (job name 'sync-repo').
 * Transient failures are retried by BullMQ (5 attempts, exponential backoff);
 * rate limits and permanent GitHub errors are translated by handleSyncError.
 */
export async function processRepoSync(job: Job<SyncRepoJob>, token?: string): Promise<void> {
  const { repoId, owner, name, reason } = job.data;

  try {
    await syncRepoFull(repoId, owner, name);

    log.queue(`${owner}/${name} — repo sync complete (${reason})`);
  } catch (err) {
    return handleSyncError(job, token, err, repoSyncQueue);
  }
}
