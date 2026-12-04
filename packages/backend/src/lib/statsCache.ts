import { getRedis } from './redis';
import { log } from './logger';

const VERSION_KEY = 'stats:ver';

/**
 * Invalidate every cached stats entry by bumping the global version counter.
 * Keys embed the version, so old entries simply stop being read and expire on their TTL.
 * Never throws: a Redis failure is logged and the cache is left as-is.
 */
export async function bumpStatsVersion(): Promise<void> {
  try {
    const redis = await getRedis();
    await redis.incr(VERSION_KEY);
  } catch (err) {
    log.warn('REDIS', `bumpStatsVersion failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Read-through cache for stats computations.
 * - Key is `stats:<ver>:<key>`, where `<ver>` is the current stats version (default '0').
 * - Any Redis failure falls back to calling `fn()` directly.
 * - Errors thrown by `fn` propagate unchanged and `fn` is never called twice.
 */
export async function cachedStats<T>(key: string, ttlSec: number, fn: () => Promise<T>): Promise<T> {
  let redis: Awaited<ReturnType<typeof getRedis>>;
  let cacheKey: string;

  try {
    redis = await getRedis();
    const ver = (await redis.get(VERSION_KEY)) ?? '0';
    cacheKey = `stats:${ver}:${key}`;

    const hit = await redis.get(cacheKey);
    if (hit !== null && hit !== undefined) {
      return JSON.parse(hit) as T;
    }
  } catch {
    // Cache unavailable or unreadable: compute live below.
    return fn();
  }

  const value = await fn();

  try {
    await redis.set(cacheKey, JSON.stringify(value), { EX: ttlSec });
  } catch {
    // Failing to write the cache must not fail the request.
  }

  return value;
}
