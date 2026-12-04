import { Router, Request, Response } from 'express';
import { query } from 'express-validator';
import { optionalAuth } from '../auth/middleware';
import { ok } from '../lib/http';
import { handle, queryString, validate } from '../lib/routeUtils';
import { COLLEGE_SLUG, isValidSlug } from '../services/groupService';
import { getOverview } from '../services/statsService';

// Mounted at /api/stats.
const router = Router();

// GET /stats/overview?group=<slug>   (default: the college)
router.get(
  '/overview',
  optionalAuth,
  query('group').optional({ values: 'falsy' }).custom(isValidSlug).withMessage('group must be a valid group slug'),
  handle('STATS', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;
    const group = (queryString(req.query, 'group') ?? COLLEGE_SLUG).toLowerCase();
    ok(res, await getOverview(group, req.user?.userId ?? null));
  }),
);

export default router;
