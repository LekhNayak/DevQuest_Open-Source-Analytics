import { Router } from 'express';
import { timingSafeEqual } from 'crypto';
import { drainNow } from '../serverless/trigger';

const router = Router();

function authorised(header: string | undefined): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * GET /api/cron/drain — called by the Vercel cron in vercel.json (Vercel sends
 * `Authorization: Bearer $CRON_SECRET`). Drains the job queues so scheduled syncs run even on a day
 * with no traffic. Waits for the drain, so the response reports what ran.
 */
router.get('/drain', async (req, res) => {
  if (!authorised(req.headers.authorization)) {
    res.status(401).json({ success: false, data: null, error: 'Unauthorized' });
    return;
  }
  const result = await drainNow('cron');
  res.json({ success: true, data: result, error: null });
});

export default router;
