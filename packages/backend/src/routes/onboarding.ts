import { Router, Request, Response } from 'express';
import { body, validationResult, ValidationChain } from 'express-validator';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { signJwt, buildPayload } from '../auth/jwt';
import { log } from '../lib/logger';

const router = Router();

const VALID_BRANCHES = ['CE', 'CSE', 'EXTC'] as const;
const VALID_YEARS    = ['FE', 'SE', 'TE', 'BE'] as const;

const onboardingValidators: ValidationChain[] = [
  body('fullName').trim().notEmpty().withMessage('fullName is required'),
  body('uid').trim().notEmpty().withMessage('uid is required'),
  body('branch')
    .isIn(VALID_BRANCHES)
    .withMessage(`branch must be one of: ${VALID_BRANCHES.join(', ')}`),
  body('year')
    .isIn(VALID_YEARS)
    .withMessage(`year must be one of: ${VALID_YEARS.join(', ')}`),
  body('githubUsername').trim().notEmpty().withMessage('githubUsername is required'),
];

// POST /onboarding/complete
router.post('/complete', authenticateJWT, ...onboardingValidators, async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ success: false, data: null, error: errors.array()[0]?.msg });
    return;
  }

  const { fullName, uid, branch, year, githubUsername } = req.body as {
    fullName: string;
    uid: string;
    branch: string;
    year: string;
    githubUsername: string;
  };

  try {
    // Validate GitHub username and fetch profile data
    let githubAvatarUrl: string | null = null;
    let githubId: string | null = null;
    try {
      const ghRes = await fetch(`https://api.github.com/users/${encodeURIComponent(githubUsername)}`, {
        headers: { Accept: 'application/vnd.github.v3+json' },
      });
      if (ghRes.status === 404) {
        res.status(400).json({ success: false, data: null, error: 'GitHub username not found — please check your username' });
        return;
      }
      if (ghRes.ok) {
        const ghData = await ghRes.json() as { id: number; avatar_url: string };
        githubId = String(ghData.id);
        githubAvatarUrl = ghData.avatar_url;
      }
    } catch {
      // GitHub API unreachable — proceed without avatar, don't block onboarding
    }

    const { rows: existing } = await pool.query(
      'SELECT id, uid, github_username FROM users WHERE (uid = $1 OR github_username = $2) AND id != $3',
      [uid, githubUsername, req.user!.userId],
    );

    if (existing.length > 0) {
      const conflict = existing[0];
      const msg = conflict.uid === uid
        ? 'This college UID is already registered'
        : 'This GitHub username is already linked to another account';
      res.status(409).json({ success: false, data: null, error: msg });
      return;
    }

    const { rows } = await pool.query(
      `UPDATE users
       SET full_name           = $1,
           uid                 = $2,
           branch              = $3,
           year                = $4,
           github_username     = $5,
           github_id           = COALESCE($6, github_id),
           github_avatar_url   = COALESCE($7, github_avatar_url),
           profile_complete    = TRUE,
           updated_at          = NOW()
       WHERE id = $8
       RETURNING *`,
      [fullName, uid, branch, year, githubUsername, githubId, githubAvatarUrl, req.user!.userId],
    );

    const token = signJwt(buildPayload(rows[0]));

    res.json({ success: true, data: { token, user: rows[0] }, error: null });
  } catch (err) {
    log.error('ONBOARDING', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// GET /onboarding/status
router.get('/status', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, github_username, github_avatar_url,
              full_name, uid, branch, year, profile_complete
       FROM users WHERE id = $1`,
      [req.user!.userId],
    );

    if (!rows[0]) {
      res.status(404).json({ success: false, data: null, error: 'User not found' });
      return;
    }

    res.json({
      success: true,
      data: {
        profileComplete: rows[0].profile_complete,
        user: rows[0],
      },
      error: null,
    });
  } catch (err) {
    log.error('ONBOARDING', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

export default router;
