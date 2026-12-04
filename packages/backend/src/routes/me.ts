import { Router, Request, Response } from 'express';
import { query } from 'express-validator';
import { authenticateJWT } from '../auth/middleware';
import { pool } from '../db/client';
import { ok, fail } from '../lib/http';
import { log } from '../lib/logger';
import { getRedis } from '../lib/redis';
import { enqueueUserSync } from '../queues/queues';
import { handle, parsePaging, queryString, validate } from '../lib/routeUtils';
import { PERIODS, type Period } from '../services/leaderboardService';
import {
  CONTRIBUTION_STATUSES,
  getUserContributions,
  getUserRankList,
  getUserStats,
  getUserSyncInfo,
  type ContributionStatus,
} from '../services/statsService';

// The signed-in user's own stats. Mounted at /api/me.
const router = Router();
router.use(authenticateJWT);

const SYNC_THROTTLE_MS = 120_000;
const SYNC_THROTTLE_SEC = SYNC_THROTTLE_MS / 1000;

// GET /me/stats?period=week|month|all
router.get(
  '/stats',
  query('period').optional({ values: 'falsy' }).isIn(PERIODS).withMessage(`period must be one of: ${PERIODS.join(', ')}`),
  handle('ME', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;
    const userId = req.user!.userId;
    const period = (queryString(req.query, 'period') ?? 'all') as Period;
    ok(res, await getUserStats({ userId }, period, { viewerId: userId }));
  }),
);

// GET /me/contributions?page&limit&status&repo
router.get(
  '/contributions',
  query('page').optional().isInt({ min: 1, max: 100_000 }).withMessage('page must be a positive integer'),
  query('limit').optional().isInt({ min: 1 }).withMessage('limit must be a positive integer'),
  query('status').optional({ values: 'falsy' }).isIn(CONTRIBUTION_STATUSES)
    .withMessage(`status must be one of: ${CONTRIBUTION_STATUSES.join(', ')}`),
  query('repo').optional({ values: 'falsy' }).matches(/^[\w.-]{1,100}\/[\w.-]{1,100}$/)
    .withMessage('repo must look like owner/name'),
  handle('ME', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;
    const { page, limit } = parsePaging(req.query, { limit: 20, maxLimit: 100 });
    ok(res, await getUserContributions({ userId: req.user!.userId }, {
      page,
      limit,
      status: queryString(req.query, 'status') as ContributionStatus | undefined,
      repo:   queryString(req.query, 'repo'),
    }));
  }),
);

// GET /me/ranks: standing in every group the user belongs to (all-time)
router.get('/ranks', handle('ME', async (req: Request, res: Response) => {
  ok(res, await getUserRankList({ userId: req.user!.userId }));
}));

// GET /me/sync
router.get('/sync', handle('ME', async (req: Request, res: Response) => {
  ok(res, await getUserSyncInfo(req.user!.userId));
}));

// POST /me/sync: queue a manual sync, at most once per 2 minutes per user
router.post('/sync', handle('ME', async (req: Request, res: Response) => {
  const userId = req.user!.userId;

  const { rows } = await pool.query('SELECT 1 FROM github_accounts WHERE user_id = $1', [userId]);
  if (rows.length === 0) {
    fail(res, 400, 'Connect your GitHub account to sync contributions', 'github_not_connected');
    return;
  }

  // Atomically claim the throttle slot; the stored value is when it was claimed so a
  // rejected caller can be told exactly when the next sync is allowed.
  const key = `me:sync:last:${userId}`;
  const now = Date.now();
  try {
    const redis = await getRedis();
    const claimed = await redis.set(key, String(now), { NX: true, EX: SYNC_THROTTLE_SEC });
    if (claimed === null) {
      const lastMs = Number(await redis.get(key));
      const next = Number.isFinite(lastMs) && lastMs > 0 ? lastMs + SYNC_THROTTLE_MS : now + SYNC_THROTTLE_MS;
      ok(res, { queued: false, nextAllowedAt: new Date(next).toISOString() });
      return;
    }
  } catch (err) {
    // Redis hiccup: the queue-level throttle below still protects against repeats.
    log.warn('ME', `sync throttle unavailable: ${err instanceof Error ? err.message : String(err)}`);
  }

  const { queued } = await enqueueUserSync(
    { userId, reason: 'manual' },
    { priority: 1, throttleMs: SYNC_THROTTLE_MS },
  );
  ok(res, { queued, nextAllowedAt: new Date(now + SYNC_THROTTLE_MS).toISOString() });
}));

export default router;
