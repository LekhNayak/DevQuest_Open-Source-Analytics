import { Router } from 'express';
import { ok } from '../lib/http';
import { POINTS, SCORING } from '../config/scoring';
import { COLLEGE_SLUG } from '../services/groupService';

// Mounted at /api/meta. Static configuration the UI needs (points table, scoring rules, college).
const router = Router();

// GET /meta
router.get('/', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  ok(res, {
    points: POINTS,
    scoring: {
      minRepoStars:    SCORING.minRepoStars,
      perRepoDailyCap: SCORING.perRepoDailyCap,
      dailyCap:        SCORING.dailyCap,
    },
    college: {
      name: process.env.COLLEGE_NAME?.trim() || 'College',
      slug: COLLEGE_SLUG,
    },
  });
});

export default router;
