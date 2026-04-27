import crypto from 'crypto';

export function verifyGithubSignature(
  secret: string,
  payload: Buffer,
  signature: string,
): boolean {
  if (!signature.startsWith('sha256=')) return false;

  const expected = Buffer.from(
    `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`,
  );
  const received = Buffer.from(signature);

  if (expected.length !== received.length) return false;

  return crypto.timingSafeEqual(expected, received);
}
