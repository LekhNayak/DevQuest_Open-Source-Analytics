import { Job } from 'bullmq';
import { SyncUserJob, userSyncQueue } from '../queues/queues';
import { syncUserContributions } from '../services/contributionService';
import { handleSyncError } from './errorHandling';

/**
 * Processor for the `user-sync` queue (job name 'sync-user-contributions').
 * The real work lives in services/contributionService.ts (WP-F); this wrapper only
 * maps GitHub errors onto BullMQ retry / delay / fail semantics.
 */
export async function processUserSync(job: Job<SyncUserJob>, token?: string): Promise<void> {
  const { userId, reason } = job.data;

  try {
    await syncUserContributions(userId, reason);
  } catch (err) {
    return handleSyncError(job, token, err, userSyncQueue);
  }
}
