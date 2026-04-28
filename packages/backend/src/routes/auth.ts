import { Router, Request, Response } from 'express';
import passport from 'passport';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { signJwt, buildPayload } from '../auth/jwt';
import { log } from '../lib/logger';
import { DbUser } from '../types/db';

const router = Router();

// GET /auth/github — kick off OAuth flow
router.get(
  '/github',
  passport.authenticate('github', { session: false, scope: ['read:user'] }),
);

// GET /auth/github/callback — GitHub redirects here after authorization
router.get(
  '/github/callback',
  passport.authenticate('github', {
    session: false,
    failureRedirect: `${process.env.CLIENT_URL ?? 'http://localhost:5173'}/login?error=oauth_failed`,
  }),
  (req: Request, res: Response) => {
    const user = req.user as unknown as DbUser;
    const token = signJwt(buildPayload(user));
    const base = process.env.CLIENT_URL ?? 'http://localhost:5173';

    res.redirect(
      user.profile_complete
        ? `${base}/dashboard?token=${token}`
        : `${base}/onboarding?token=${token}`,
    );
  },
);

// GET /auth/me — return current user from DB
router.get('/me', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, github_id, github_username, github_avatar_url,
              full_name, uid, branch, year, profile_complete, created_at
       FROM users WHERE id = $1`,
      [req.user!.userId],
    );

    if (!rows[0]) {
      res.status(404).json({ success: false, data: null, error: 'User not found' });
      return;
    }

    res.json({ success: true, data: rows[0], error: null });
  } catch (err) {
    log.error('AUTH', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// POST /auth/logout — stateless JWT; client discards the token
router.post('/logout', (_req: Request, res: Response) => {
  res.json({ success: true, data: { message: 'Logged out' }, error: null });
});

export default router;
