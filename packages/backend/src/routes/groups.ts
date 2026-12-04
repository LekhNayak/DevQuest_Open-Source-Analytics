import { Router, Request, Response } from 'express';
import { param } from 'express-validator';
import { optionalAuth } from '../auth/middleware';
import { ok } from '../lib/http';
import { handle, validate } from '../lib/routeUtils';
import { getGroupSummary, isValidSlug, listGroups } from '../services/groupService';

// Mounted at /api/groups.
const router = Router();

// GET /groups: public groups plus the private groups the viewer belongs to
router.get('/', optionalAuth, handle('GROUPS', async (req: Request, res: Response) => {
  ok(res, await listGroups(req.user?.userId ?? null));
}));

// GET /groups/:slug
router.get(
  '/:slug',
  optionalAuth,
  param('slug').custom(isValidSlug).withMessage('Invalid group slug'),
  handle('GROUPS', async (req: Request, res: Response) => {
    if (!validate(req, res)) return;
    const { slug } = req.params as { slug: string };
    ok(res, await getGroupSummary(slug, req.user?.userId ?? null));
  }),
);

export default router;
