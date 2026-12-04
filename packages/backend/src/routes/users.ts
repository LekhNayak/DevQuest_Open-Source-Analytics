import { Router, Request, Response } from 'express';
import { param, query } from 'express-validator';
import { optionalAuth } from '../auth/middleware';
import { ok } from '../lib/http';
import { handle, parsePaging, queryString, validate } from '../lib/routeUtils';
import { PERIODS, type Period } from '../services/leaderboardService';
import {
  ACTIVITY_BUCKETS,
  CONTRIBUTION_STATUSES,
  getUserActivity,
  getUserContributions,
  getUserRepos,
  getUserStats,
  type ActivityBucket,
  type ContributionStatus,
} from '../services/statsService';

// Public profile data keyed by GitHub username (case-insensitive). Mounted at /api/users.
const router = Router();

const usernameParam = param('username')
  .matches(/^[\w.-]{1,100}$/)
  .withMessage('Invalid username');

function username(req: Request): string {
  return (req.params as { username: string }).username;
}

// GET /users/:username/stats?period=week|month|all
router.get(
  '/:username/stats',
  optionalAuth,
  usernameParam,
  query('period').optional({ values: 'falsy' }).isIn(PERIODS).withMessage(`period must be one of: ${PERIODS.join(', ')}`),
  handle('USERS', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;
    const period = (queryString(req.query, 'period') ?? 'all') as Period;
    ok(res, await getUserStats({ username: username(req) }, period, { viewerId: req.user?.userId ?? null }));
  }),
);

// GET /users/:username/contributions?page&limit&status&repo
router.get(
  '/:username/contributions',
  usernameParam,
  query('page').optional().isInt({ min: 1, max: 100_000 }).withMessage('page must be a positive integer'),
  query('limit').optional().isInt({ min: 1 }).withMessage('limit must be a positive integer'),
  query('status').optional({ values: 'falsy' }).isIn(CONTRIBUTION_STATUSES)
    .withMessage(`status must be one of: ${CONTRIBUTION_STATUSES.join(', ')}`),
  query('repo').optional({ values: 'falsy' }).matches(/^[\w.-]{1,100}\/[\w.-]{1,100}$/)
    .withMessage('repo must look like owner/name'),
  handle('USERS', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;
    const { page, limit } = parsePaging(req.query, { limit: 20, maxLimit: 100 });
    ok(res, await getUserContributions({ username: username(req) }, {
      page,
      limit,
      status: queryString(req.query, 'status') as ContributionStatus | undefined,
      repo:   queryString(req.query, 'repo'),
    }));
  }),
);

// GET /users/:username/activity?bucket=day|week|month&from&to
router.get(
  '/:username/activity',
  usernameParam,
  query('bucket').optional({ values: 'falsy' }).isIn(ACTIVITY_BUCKETS)
    .withMessage(`bucket must be one of: ${ACTIVITY_BUCKETS.join(', ')}`),
  query('from').optional({ values: 'falsy' }).isISO8601().withMessage('from must be an ISO 8601 date'),
  query('to').optional({ values: 'falsy' }).isISO8601().withMessage('to must be an ISO 8601 date'),
  handle('USERS', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;
    const from = queryString(req.query, 'from');
    const to   = queryString(req.query, 'to');
    ok(res, await getUserActivity({ username: username(req) }, {
      bucket: queryString(req.query, 'bucket') as ActivityBucket | undefined,
      from:   from ? new Date(from) : undefined,
      to:     to   ? new Date(to)   : undefined,
    }));
  }),
);

// GET /users/:username/repos
router.get(
  '/:username/repos',
  usernameParam,
  handle('USERS', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;
    ok(res, await getUserRepos({ username: username(req) }));
  }),
);

export default router;
