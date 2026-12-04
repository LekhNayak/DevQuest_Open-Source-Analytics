import { DelayedError, Job, Queue, UnrecoverableError, Worker } from 'bullmq';
import {
  BadCredentialsError,
  GithubNotFoundError,
  RateLimitError,
} from '../services/githubService';
import { log } from '../lib/logger';

/** Extra slack added on top of GitHub's advertised reset so we don't wake up a hair early. */
const RATE_LIMIT_BUFFER_MS = 1_000;

/**
 * Translate a GitHub error thrown inside a processor into the right BullMQ control flow.
 * Always throws (return type `never`); call it from a `catch` block:
 *
 *   try { ... } catch (err) { return handleSyncError(job, token, err, queue); }
 *
 *  - RateLimitError, bucket 'server' (shared server token): pause the whole queue for the
 *    window (`queue.rateLimit`, the non-deprecated twin of `worker.rateLimit`) and throw
 *    `Worker.RateLimitError()` so the job returns to the queue without burning an attempt.
 *  - RateLimitError, any other bucket (a user's own token): only that job waits, so delay it
 *    (`moveToDelayed` does not consume an attempt) and throw `DelayedError`.
 *  - GithubNotFoundError / BadCredentialsError: retrying cannot help → `UnrecoverableError`.
 *  - Anything else is rethrown untouched and goes through the normal retry/backoff.
 */
export async function handleSyncError(
  job: Job,
  token: string | undefined,
  err: unknown,
  queue: Queue,
): Promise<never> {
  if (err instanceof RateLimitError) {
    const waitMs = Math.max(err.retryAfterMs, 0) + RATE_LIMIT_BUFFER_MS;

    if (err.bucket === 'server') {
      log.warn('QUEUE', `${queue.name}: server GitHub rate limit hit, pausing queue for ${Math.ceil(waitMs / 1000)}s`);
      await queue.rateLimit(waitMs);
      throw Worker.RateLimitError();
    }

    log.warn('QUEUE', `${queue.name}: job ${job.id} rate-limited (${err.bucket}), delaying ${Math.ceil(waitMs / 1000)}s`);
    await job.moveToDelayed(Date.now() + waitMs, token);
    throw new DelayedError();
  }

  if (err instanceof GithubNotFoundError || err instanceof BadCredentialsError) {
    throw new UnrecoverableError(err.message);
  }

  throw err;
}
