import crypto from 'crypto';

/**
 * Verify a GitHub `X-Hub-Signature-256` header against the raw request body.
 *
 * `payload` must be the exact bytes GitHub signed (a Buffer from express.raw()). Anything else
 * (e.g. an already-parsed JSON object because a body parser ran first) cannot be verified,
 * so it is rejected with `false` instead of throwing.
 */
export function verifyGithubSignature(
  secret: string,
  payload: unknown,
  signature: unknown,
): boolean {
  if (!Buffer.isBuffer(payload)) return false;
  if (typeof signature !== 'string' || !signature.startsWith('sha256=')) return false;

  const expected = Buffer.from(
    `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`,
  );
  const received = Buffer.from(signature);

  // timingSafeEqual throws on length mismatch, so compare lengths first.
  if (expected.length !== received.length) return false;

  return crypto.timingSafeEqual(expected, received);
}
