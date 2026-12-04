import { Router, Request, Response } from 'express';
import { body, validationResult, ValidationChain } from 'express-validator';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { signJwt, buildPayload } from '../auth/jwt';
import { log } from '../lib/logger';
import { getMeUser } from '../services/userService';
import { syncCollegeMembership } from '../services/groupService';

const router = Router();

const PG_UNIQUE_VIOLATION = '23505';

const VALID_BRANCHES = ['CE', 'CSE', 'EXTC'] as const;
const VALID_YEARS    = ['FE', 'SE', 'TE', 'BE'] as const;

// Note: no githubUsername. GitHub identity is now proven through OAuth (routes/auth.ts), never typed in.
// A legacy client may still send the field; it is ignored.
const onboardingValidators: ValidationChain[] = [
  body('fullName').trim().notEmpty().withMessage('fullName is required'),
  body('uid').trim().notEmpty().withMessage('uid is required'),
  body('branch')
    .isIn(VALID_BRANCHES)
    .withMessage(`branch must be one of: ${VALID_BRANCHES.join(', ')}`),
  body('year')
    .isIn(VALID_YEARS)
    .withMessage(`year must be one of: ${VALID_YEARS.join(', ')}`),
];

// POST /onboarding/complete
router.post('/complete', authenticateJWT, ...onboardingValidators, async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ success: false, data: null, error: errors.array()[0]?.msg });
    return;
  }

  const { fullName, uid, branch, year } = req.body as {
    fullName: string;
    uid: string;
    branch: string;
    year: string;
  };
  const userId = req.user!.userId;

  try {
    const { rows: existing } = await pool.query(
      'SELECT id FROM users WHERE uid = $1 AND id != $2',
      [uid, userId],
    );
    if (existing.length > 0) {
      res.status(409).json({ success: false, data: null, error: 'This college UID is already registered' });
      return;
    }

    const { rowCount } = await pool.query(
      `UPDATE users
       SET full_name        = $1,
           uid              = $2,
           branch           = $3,
           year             = $4,
           profile_complete = TRUE,
           updated_at       = NOW()
       WHERE id = $5`,
      [fullName, uid, branch, year, userId],
    );
    if (!rowCount) {
      res.status(404).json({ success: false, data: null, error: 'User not found' });
      return;
    }

    // College / branch / year group membership. Best effort: the profile is already saved, so a failure
    // here is logged rather than surfaced; re-submitting onboarding (or a reconcile) repairs it.
    try {
      await syncCollegeMembership(userId);
    } catch (err) {
      log.error('ONBOARDING', `syncCollegeMembership(${userId}) failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    const user = await getMeUser(userId);
    if (!user) {
      res.status(404).json({ success: false, data: null, error: 'User not found' });
      return;
    }

    const token = signJwt(buildPayload(user));
    res.json({ success: true, data: { token, user }, error: null });
  } catch (err) {
    if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) {
      res.status(409).json({ success: false, data: null, error: 'This college UID is already registered' });
      return;
    }
    log.error('ONBOARDING', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

// GET /onboarding/status
router.get('/status', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const user = await getMeUser(req.user!.userId);

    if (!user) {
      res.status(404).json({ success: false, data: null, error: 'User not found' });
      return;
    }

    res.json({
      success: true,
      data: {
        profileComplete: user.profile_complete,
        user,
      },
      error: null,
    });
  } catch (err) {
    log.error('ONBOARDING', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
});

export default router;
