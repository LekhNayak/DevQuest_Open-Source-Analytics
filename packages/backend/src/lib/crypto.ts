import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * AES-256-GCM helpers for tokens stored at rest (GitHub OAuth access tokens).
 *
 * Wire format: `v1.<iv b64>.<auth tag b64>.<ciphertext b64>` with a fresh random 12-byte IV per call.
 *
 * Keys come from the environment and are read at call time (not import time) so the API can boot
 * without them and only fail when a token is actually encrypted or decrypted:
 *   TOKEN_ENCRYPTION_KEY       base64 of exactly 32 bytes (`openssl rand -base64 32`), used to encrypt
 *   TOKEN_ENCRYPTION_KEY_PREV  optional, the previous key; decryptToken falls back to it so the key can be
 *                              rotated without invalidating stored tokens.
 */

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const TAG_BYTES = 16;

function parseKey(name: 'TOKEN_ENCRYPTION_KEY' | 'TOKEN_ENCRYPTION_KEY_PREV', raw: string): Buffer {
  const key = Buffer.from(raw.trim(), 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error(
      `${name} must be base64 that decodes to exactly ${KEY_BYTES} bytes (got ${key.length}). ` +
        'Generate one with: openssl rand -base64 32',
    );
  }
  return key;
}

function currentKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw || !raw.trim()) {
    throw new Error('TOKEN_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32');
  }
  return parseKey('TOKEN_ENCRYPTION_KEY', raw);
}

function previousKey(): Buffer | null {
  const raw = process.env.TOKEN_ENCRYPTION_KEY_PREV;
  if (!raw || !raw.trim()) return null;
  return parseKey('TOKEN_ENCRYPTION_KEY_PREV', raw);
}

/** Encrypts `plaintext` with the current key. Returns `v1.<iv>.<tag>.<ciphertext>` (all base64). */
export function encryptToken(plaintext: string): string {
  const key = currentKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join('.');
}

function decryptWith(key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer): string {
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/**
 * Decrypts a value produced by {@link encryptToken}. Tries TOKEN_ENCRYPTION_KEY first, then
 * TOKEN_ENCRYPTION_KEY_PREV (if set). Throws if the format is wrong or no key authenticates it.
 */
export function decryptToken(payload: string): string {
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Unsupported encrypted token format');
  }

  const iv = Buffer.from(parts[1]!, 'base64');
  const tag = Buffer.from(parts[2]!, 'base64');
  const ct = Buffer.from(parts[3]!, 'base64');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Malformed encrypted token');
  }

  // A missing/invalid TOKEN_ENCRYPTION_KEY is a configuration error: let it propagate.
  const key = currentKey();
  try {
    return decryptWith(key, iv, tag, ct);
  } catch {
    // fall through to the previous key
  }

  // GCM auth failure with the current key: the row may predate a key rotation.
  const prev = previousKey();
  if (prev) {
    try {
      return decryptWith(prev, iv, tag, ct);
    } catch {
      // fall through
    }
  }
  throw new Error('Unable to decrypt token: no configured encryption key matches');
}
