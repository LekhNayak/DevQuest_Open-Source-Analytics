import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { authenticateJWT } from '../auth/middleware';
import { log } from '../lib/logger';
import {
  getOverallLeaderboard,
  getBranchLeaderboard,
  getYearLeaderboard,
  getBranchYearLeaderboard,
  getUserRanks,
  resolveIssue,
} from '../services/leaderboardService';

const router = Router();

const BRANCHES = ['CE', 'CSE', 'EXTC'] as const;
const YEARS    = ['FE', 'SE', 'TE', 'BE'] as const;

type Branch = typeof BRANCHES[number];
type Year   = typeof YEARS[number];

function parsePage(query: Record<string, unknown>): { page: number; limit: number } {
  const page  = Math.max(1, parseInt(String(query.page  ?? '1'),  10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(query.limit ?? '20'), 10) || 20));
  return { page, limit };
}

// GET /leaderboard/overall
router.get('/overall', async (req: Request, res: Response) => {
  try {
    const { page, limit } = parsePage(req.query as Record<string, unknown>);
    const data = await getOverallLeaderboard(page, limit);
    res.json({ success: true, data, error: null });
  } catch (err) {
    log.error('LEADERBOARD', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// GET /leaderboard/branch/:branch
router.get('/branch/:branch', async (req: Request, res: Response) => {
  const branch = (req.params as { branch: string }).branch.toUpperCase() as Branch;
  if (!BRANCHES.includes(branch)) {
    res.status(400).json({ success: false, data: null, error: `branch must be one of: ${BRANCHES.join(', ')}` });
    return;
  }
  try {
    const { page, limit } = parsePage(req.query as Record<string, unknown>);
    const data = await getBranchLeaderboard(branch, page, limit);
    res.json({ success: true, data, error: null });
  } catch (err) {
    log.error('LEADERBOARD', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// GET /leaderboard/year/:year
router.get('/year/:year', async (req: Request, res: Response) => {
  const year = (req.params as { year: string }).year.toUpperCase() as Year;
  if (!YEARS.includes(year)) {
    res.status(400).json({ success: false, data: null, error: `year must be one of: ${YEARS.join(', ')}` });
    return;
  }
  try {
    const { page, limit } = parsePage(req.query as Record<string, unknown>);
    const data = await getYearLeaderboard(year, page, limit);
    res.json({ success: true, data, error: null });
  } catch (err) {
    log.error('LEADERBOARD', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// GET /leaderboard/branch/:branch/year/:year
router.get('/branch/:branch/year/:year', async (req: Request, res: Response) => {
  const { branch: rawBranch, year: rawYear } = req.params as { branch: string; year: string };
  const branch = rawBranch.toUpperCase() as Branch;
  const year   = rawYear.toUpperCase()   as Year;

  if (!BRANCHES.includes(branch)) {
    res.status(400).json({ success: false, data: null, error: `branch must be one of: ${BRANCHES.join(', ')}` });
    return;
  }
  if (!YEARS.includes(year)) {
    res.status(400).json({ success: false, data: null, error: `year must be one of: ${YEARS.join(', ')}` });
    return;
  }
  try {
    const { page, limit } = parsePage(req.query as Record<string, unknown>);
    const data = await getBranchYearLeaderboard(branch, year, page, limit);
    res.json({ success: true, data, error: null });
  } catch (err) {
    log.error('LEADERBOARD', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// GET /leaderboard/my-rank  (protected)
router.get('/my-rank', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const data = await getUserRanks(req.user!.userId);
    res.json({ success: true, data, error: null });
  } catch (err) {
    log.error('LEADERBOARD', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// POST /leaderboard/resolve  (protected)
router.post(
  '/resolve',
  authenticateJWT,
  body('issueId').isUUID().withMessage('issueId must be a valid UUID'),
  body('prUrl').isURL().withMessage('prUrl must be a valid URL'),
  async (req: Request, res: Response) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      res.status(400).json({ success: false, data: null, error: errors.array()[0]?.msg });
      return;
    }

    const { issueId, prUrl } = req.body as { issueId: string; prUrl?: string };

    try {
      const result = await resolveIssue(req.user!.userId, issueId, prUrl);
      const ranks  = await getUserRanks(req.user!.userId);
      res.json({
        success: true,
        data: {
          points_earned:    result.points_earned,
          already_resolved: result.already_resolved,
          ranks,
        },
        error: null,
      });
    } catch (err) {
      if (err instanceof Error) {
        if (err.message === 'Issue not found') {
          res.status(404).json({ success: false, data: null, error: 'Issue not found' });
          return;
        }
        if (err.message.includes('Verification failed') || err.message === 'Invalid Pull Request URL' || err.message === 'PR URL is required' || err.message === 'Failed to fetch Pull Request from GitHub API') {
          res.status(400).json({ success: false, data: null, error: err.message });
          return;
        }
      }
      log.error('LEADERBOARD', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, data: null, error: 'Internal server error' });
    }
  },
);

export default router;
