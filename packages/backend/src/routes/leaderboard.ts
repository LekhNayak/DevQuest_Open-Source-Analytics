import { Router, Request, Response } from 'express';
import { query } from 'express-validator';
import { authenticateJWT, optionalAuth } from '../auth/middleware';
import { ok, fail } from '../lib/http';
import { handle, parsePaging, queryString, validate } from '../lib/routeUtils';
import { COLLEGE_SLUG, isValidSlug } from '../services/groupService';
import {
  PERIODS,
  getBranchLeaderboard,
  getBranchYearLeaderboard,
  getLeaderboard,
  getOverallLeaderboard,
  getUserRanks,
  getYearLeaderboard,
  type Period,
} from '../services/leaderboardService';

const router = Router();

const BRANCHES = ['CE', 'CSE', 'EXTC'] as const;
const YEARS    = ['FE', 'SE', 'TE', 'BE'] as const;

type Branch = typeof BRANCHES[number];
type Year   = typeof YEARS[number];

// ─── GET /leaderboard?group=&period=&page=&limit= ─────────────────────────────
// Anonymous viewers get `me: null`; a valid Bearer token adds the viewer's own standing.

router.get(
  '/',
  optionalAuth,
  query('group').optional({ values: 'falsy' }).custom(isValidSlug).withMessage('group must be a valid group slug'),
  query('period').optional({ values: 'falsy' }).isIn(PERIODS).withMessage(`period must be one of: ${PERIODS.join(', ')}`),
  query('page').optional().isInt({ min: 1, max: 100_000 }).withMessage('page must be a positive integer'),
  query('limit').optional().isInt({ min: 1 }).withMessage('limit must be a positive integer'),
  handle('LEADERBOARD', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;

    const groupSlug = (queryString(req.query, 'group') ?? COLLEGE_SLUG).toLowerCase();
    const period    = (queryString(req.query, 'period') ?? 'all') as Period;
    const { page, limit } = parsePaging(req.query, { limit: 25, maxLimit: 100 });

    const data = await getLeaderboard({
      groupSlug,
      period,
      page,
      limit,
      viewerId: req.user?.userId ?? null,
    });
    ok(res, data);
  }),
);

// ─── Deprecated wrappers (old response shapes; kept for one release) ──────────

function legacyPaging(req: Request): { page: number; limit: number } {
  return parsePaging(req.query, { limit: 20, maxLimit: 100 });
}

// GET /leaderboard/overall
router.get('/overall', handle('LEADERBOARD', async (req, res) => {
  const { page, limit } = legacyPaging(req);
  ok(res, await getOverallLeaderboard(page, limit));
}));

// GET /leaderboard/branch/:branch
router.get('/branch/:branch', handle('LEADERBOARD', async (req, res) => {
  const branch = (req.params as { branch: string }).branch.toUpperCase() as Branch;
  if (!BRANCHES.includes(branch)) {
    fail(res, 400, `branch must be one of: ${BRANCHES.join(', ')}`);
    return;
  }
  const { page, limit } = legacyPaging(req);
  ok(res, await getBranchLeaderboard(branch, page, limit));
}));

// GET /leaderboard/year/:year
router.get('/year/:year', handle('LEADERBOARD', async (req, res) => {
  const year = (req.params as { year: string }).year.toUpperCase() as Year;
  if (!YEARS.includes(year)) {
    fail(res, 400, `year must be one of: ${YEARS.join(', ')}`);
    return;
  }
  const { page, limit } = legacyPaging(req);
  ok(res, await getYearLeaderboard(year, page, limit));
}));

// GET /leaderboard/branch/:branch/year/:year
router.get('/branch/:branch/year/:year', handle('LEADERBOARD', async (req, res) => {
  const { branch: rawBranch, year: rawYear } = req.params as { branch: string; year: string };
  const branch = rawBranch.toUpperCase() as Branch;
  const year   = rawYear.toUpperCase()   as Year;

  if (!BRANCHES.includes(branch)) {
    fail(res, 400, `branch must be one of: ${BRANCHES.join(', ')}`);
    return;
  }
  if (!YEARS.includes(year)) {
    fail(res, 400, `year must be one of: ${YEARS.join(', ')}`);
    return;
  }
  const { page, limit } = legacyPaging(req);
  ok(res, await getBranchYearLeaderboard(branch, year, page, limit));
}));

// GET /leaderboard/my-rank  (protected)
router.get('/my-rank', authenticateJWT, handle('LEADERBOARD', async (req, res) => {
  ok(res, await getUserRanks(req.user!.userId));
}));

// POST /leaderboard/resolve was removed: points now come from synced GitHub contributions.

export default router;
