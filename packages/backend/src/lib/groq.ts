import OpenAI from 'openai';
import { getRedis } from './redis';
import { log } from './logger';

/**
 * Groq chat completions over several API keys.
 *
 * Keys come from GROQ_API_KEY, GROQ_API_KEY_2, GROQ_API_KEY_3, … (any numbers, used in that order).
 * Each request goes to the first key that is not cooling down. When Groq answers 429 (the key's
 * request or token allowance is used up), 401 or 403, that key cools down and the request is retried
 * on the next key. A 429 cools the key for as long as Groq says (retry-after); a rejected key for an
 * hour. Cool-downs are kept in Redis too, so every API instance skips an exhausted key.
 */

const BASE_URL = 'https://api.groq.com/openai/v1';
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000;
const BAD_KEY_COOLDOWN_MS = 60 * 60_000;
const MAX_COOLDOWN_MS = 24 * 60 * 60_000;
const REDIS_PREFIX = 'groq:cooldown:';

interface GroqKey {
  /** Env var name, used in logs and Redis keys instead of the secret. */
  name: string;
  client: OpenAI;
  /** Local copy of the cool-down end (ms since epoch). */
  coolUntil: number;
}

/** Thrown when every key is cooling down. `retryAfterMs` is the wait until the first one is free. */
export class GroqUnavailableError extends Error {
  constructor(public readonly retryAfterMs: number) {
    super(`All Groq API keys are rate-limited or rejected; next one free in ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = 'GroqUnavailableError';
  }
}

function keyOrder(name: string): number {
  const m = /^GROQ_API_KEY(?:_(\d+))?$/.exec(name);
  return m ? (m[1] ? parseInt(m[1], 10) : 1) : NaN;
}

let keys: GroqKey[] | null = null;

function loadKeys(): GroqKey[] {
  if (keys) return keys;
  const seen = new Set<string>();
  keys = Object.keys(process.env)
    .filter((name) => !Number.isNaN(keyOrder(name)))
    .sort((a, b) => keyOrder(a) - keyOrder(b))
    .flatMap((name) => {
      const value = process.env[name]?.trim();
      if (!value || seen.has(value)) return [];
      seen.add(value);
      // No SDK retries: a 429 should move to the next key at once, not wait on this one.
      return [{ name, client: new OpenAI({ apiKey: value, baseURL: BASE_URL, maxRetries: 0 }), coolUntil: 0 }];
    });
  return keys;
}

/** Number of configured Groq keys. */
export function groqKeyCount(): number {
  return loadKeys().length;
}

/** Parses Groq's reset durations such as "7.66s", "2m59.56s", "1h2m3s" or "350ms". */
function parseDuration(value: string | null | undefined): number | null {
  if (!value) return null;
  let total = 0;
  let matched = false;
  for (const [, num, unit] of value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    const n = parseFloat(num);
    total += unit === 'h' ? n * 3_600_000 : unit === 'm' ? n * 60_000 : unit === 's' ? n * 1000 : n;
  }
  return matched ? Math.ceil(total) : null;
}

function header(err: InstanceType<typeof OpenAI.APIError>, name: string): string | null {
  const h = err.headers as Record<string, string | null | undefined> | undefined;
  return h?.[name] ?? null;
}

function rateLimitCooldownMs(err: InstanceType<typeof OpenAI.APIError>): number {
  const retryAfter = Number(header(err, 'retry-after'));
  const fromHeaders = Number.isFinite(retryAfter) && retryAfter > 0
    ? retryAfter * 1000
    : Math.max(
        parseDuration(header(err, 'x-ratelimit-reset-tokens')) ?? 0,
        parseDuration(header(err, 'x-ratelimit-reset-requests')) ?? 0,
      );
  return Math.min(fromHeaders > 0 ? fromHeaders + 1000 : DEFAULT_RATE_LIMIT_COOLDOWN_MS, MAX_COOLDOWN_MS);
}

async function remoteCoolUntil(key: GroqKey): Promise<number> {
  try {
    const redis = await getRedis();
    const v = await redis.get(REDIS_PREFIX + key.name);
    return v ? Number(v) || 0 : 0;
  } catch {
    return 0; // Redis down: rely on the local copy
  }
}

async function coolDown(key: GroqKey, ms: number, why: string): Promise<void> {
  key.coolUntil = Date.now() + ms;
  log.warn('HINTS', `Groq key ${key.name} ${why}; skipping it for ${Math.ceil(ms / 1000)}s`);
  try {
    const redis = await getRedis();
    await redis.set(REDIS_PREFIX + key.name, String(key.coolUntil), { PX: ms });
  } catch { /* local cool-down still applies */ }
}

/** A chat completion on the first available key, moving to the next key on 429 / 401 / 403. */
export async function groqChat(
  params: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
): Promise<OpenAI.Chat.ChatCompletion> {
  const all = loadKeys();
  if (all.length === 0) throw new Error('No Groq API key configured (set GROQ_API_KEY)');

  let soonestFree = Infinity;
  for (const key of all) {
    const now = Date.now();
    const coolUntil = Math.max(key.coolUntil, await remoteCoolUntil(key));
    if (coolUntil > now) {
      soonestFree = Math.min(soonestFree, coolUntil - now);
      continue;
    }

    try {
      return await key.client.chat.completions.create(params);
    } catch (err) {
      if (!(err instanceof OpenAI.APIError)) throw err;
      if (err.status === 429) {
        const ms = rateLimitCooldownMs(err);
        await coolDown(key, ms, 'is rate-limited (429)');
        soonestFree = Math.min(soonestFree, ms);
      } else if (err.status === 401 || err.status === 403) {
        await coolDown(key, BAD_KEY_COOLDOWN_MS, `was rejected (${err.status}): check the key`);
        soonestFree = Math.min(soonestFree, BAD_KEY_COOLDOWN_MS);
      } else {
        throw err; // a bad request or a Groq outage: another key would fail the same way
      }
    }
  }
  throw new GroqUnavailableError(soonestFree === Infinity ? DEFAULT_RATE_LIMIT_COOLDOWN_MS : soonestFree);
}
