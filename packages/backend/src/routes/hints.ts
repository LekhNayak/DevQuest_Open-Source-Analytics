import { Router, Request, Response } from 'express';
import { param, validationResult } from 'express-validator';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { generateHint, HintIssueData } from '../services/hintService';
import { GroqUnavailableError } from '../lib/groq';
import { hintLimiter } from '../middleware/rateLimiter';
import { log } from '../lib/logger';

const router = Router();

// All hint routes require authentication, then rate-limit per user
router.use(authenticateJWT);
router.use(hintLimiter);

function validationGuard(req: Request, res: Response): boolean {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ success: false, data: null, error: errors.array()[0]?.msg });
    return false;
  }
  return true;
}

// ─── Shared handler ───────────────────────────────────────────────────────────

async function handleHintRequest(
  req:       Request,
  res:       Response,
  hintLevel: 1 | 2 | 3,
): Promise<void> {
  const { issueId } = req.params as { issueId: string };
  const userId = req.user!.userId;

  try {
    // Fetch issue from DB
    const { rows: issueRows } = await pool.query<HintIssueData & { id: string }>(
      `SELECT id, title, source, body
       FROM issues WHERE id = $1`,
      [issueId],
    );

    if (!issueRows[0]) {
      res.status(404).json({ success: false, data: null, error: 'Issue not found' });
      return;
    }

    const issue = issueRows[0];

    // Enforce sequential hint access — cannot skip levels
    if (hintLevel > 1) {
      const { rows: prevRows } = await pool.query(
        'SELECT id FROM hint_requests WHERE user_id=$1 AND issue_id=$2 AND hint_level=$3',
        [userId, issueId, hintLevel - 1],
      );

      if (!prevRows[0]) {
        res.status(403).json({
          success: false,
          data: null,
          error: `You must request hint level ${hintLevel - 1} before level ${hintLevel}`,
        });
        return;
      }
    }

    // Check if this user already has this hint
    const { rows: userRows } = await pool.query(
      'SELECT hint_text FROM hint_requests WHERE user_id=$1 AND issue_id=$2 AND hint_level=$3',
      [userId, issueId, hintLevel],
    );

    if (userRows[0]?.hint_text) {
      res.json({ success: true, data: { hintLevel, text: userRows[0].hint_text, cached: true }, error: null });
      return;
    }

    // Check if ANY user already generated this hint — reuse to avoid extra API calls
    const { rows: globalRows } = await pool.query(
      `SELECT hint_text FROM hint_requests
       WHERE issue_id=$1 AND hint_level=$2 AND hint_text IS NOT NULL
       LIMIT 1`,
      [issueId, hintLevel],
    );

    let text: string;
    let cached: boolean;

    if (globalRows[0]?.hint_text) {
      text   = globalRows[0].hint_text as string;
      cached = true;
    } else {
      ({ text, cached } = await generateHint(issue, issueId, hintLevel));
    }

    // Record that this user has seen this hint level (needed for sequential check)
    await pool.query(
      `INSERT INTO hint_requests (user_id, issue_id, hint_level, hint_text)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, issue_id, hint_level) DO UPDATE SET hint_text = EXCLUDED.hint_text`,
      [userId, issueId, hintLevel, text],
    );

    res.json({ success: true, data: { hintLevel, text, cached }, error: null });
  } catch (err) {
    if (err instanceof GroqUnavailableError) {
      const minutes = Math.max(1, Math.ceil(err.retryAfterMs / 60_000));
      log.warn('HINTS', err.message);
      res.setHeader('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
      res.status(503).json({
        success: false,
        data: null,
        error: `Hints are busy right now. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      });
      return;
    }
    log.error('HINTS', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, data: null, error: 'Internal server error' });
  }
}

const validateIssueId = param('issueId').isUUID().withMessage('issueId must be a valid UUID');

// ─── POST /api/hints/:issueId/1 ───────────────────────────────────────────────

router.post(
  '/:issueId/1',
  [validateIssueId],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;
    await handleHintRequest(req, res, 1);
  },
);

// ─── POST /api/hints/:issueId/2 ───────────────────────────────────────────────

router.post(
  '/:issueId/2',
  [validateIssueId],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;
    await handleHintRequest(req, res, 2);
  },
);

// ─── POST /api/hints/:issueId/3 ───────────────────────────────────────────────

router.post(
  '/:issueId/3',
  [validateIssueId],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;
    await handleHintRequest(req, res, 3);
  },
);

export default router;
