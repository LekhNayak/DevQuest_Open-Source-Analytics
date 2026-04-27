import { createClient } from 'redis';
import { log } from './logger';

type RedisClient = ReturnType<typeof createClient>;

let _client: RedisClient | null = null;

export async function getRedis(): Promise<RedisClient> {
  if (_client && _client.isOpen) return _client;

  _client = createClient({ url: process.env.REDIS_URL ?? 'redis://localhost:6379' });
  _client.on('error', (err: Error) => log.error('REDIS', err.message));
  await _client.connect();
  return _client;
}
