import type { ConnectionOptions, RedisOptions } from 'bullmq';

// ─── Redis connection options for BullMQ (ioredis-compatible) ─────────────────
//
// Two flavours, both parsed from REDIS_URL (`rediss:` → TLS):
//
//  • producerConnection — used by Queue instances inside the API process.
//    enableOfflineQueue:false makes enqueue calls fail fast (and be caught by
//    the enqueue helpers) instead of hanging an HTTP request while Redis is down.
//
//  • workerConnection   — used by Worker instances (and the worker process).
//    Offline queue stays enabled so commands issued during a reconnect are
//    buffered rather than lost. BullMQ requires maxRetriesPerRequest:null.

function parseRedisUrl(rawUrl: string): RedisOptions {
  const url = new URL(rawUrl);
  const dbFromPath = url.pathname && url.pathname !== '/' ? parseInt(url.pathname.slice(1), 10) : NaN;

  return {
    host:     url.hostname,
    port:     parseInt(url.port || '6379', 10),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    ...(Number.isInteger(dbFromPath) && { db: dbFromPath }),
    ...(url.protocol === 'rediss:' && { tls: {} }),
    maxRetriesPerRequest: null,
    retryStrategy: (times: number) => Math.min(times * 100, 3000),
  };
}

const base = parseRedisUrl(process.env.REDIS_URL ?? 'redis://localhost:6379');

export const producerConnection: ConnectionOptions = {
  ...base,
  enableOfflineQueue: false,
  maxRetriesPerRequest: null,
};

export const workerConnection: ConnectionOptions = {
  ...base,
  enableOfflineQueue: true,
  maxRetriesPerRequest: null,
};
