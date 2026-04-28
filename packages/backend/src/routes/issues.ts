import { Router, Request, Response } from 'express';
import { param, query, validationResult } from 'express-validator';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { generateHint, HintIssueData } from '../services/hintService';
import { log } from '../lib/logger';

const router = Router();

function validationGuard(req: Request, res: Response): boolean {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ success: false, error: errors.array()[0]?.msg });
    return false;
  }
  return true;
}

// ─── GET /api/issues ─────────────────────────────────────────────────────────
// Global issue list across all repos with filters

router.get(
  '/',
  [
    query('difficulty').optional().isIn(['easy', 'medium', 'hard', 'expert']),
    query('source').optional().isIn(['github', 'sonarqube']),
    query('language').optional().isString(),
    query('label').optional().isString(),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const difficulty = req.query.difficulty as string | undefined;
    const source     = req.query.source     as string | undefined;
    const language   = req.query.language   as string | undefined;
    const label      = req.query.label      as string | undefined;
    const page       = (req.query.page  as unknown as number) || 1;
    const limit      = (req.query.limit as unknown as number) || 20;
    const offset     = (page - 1) * limit;

    try {
      const { rows } = await pool.query(
        `SELECT
           i.id, i.external_id, i.source, i.title, i.body, i.state,
           i.labels, i.author_username, i.author_avatar_url, i.github_url,
           i.difficulty_score, i.difficulty_label, i.comment_count,
           i.created_at, i.closed_at,
           r.full_name AS repo_full_name,
           r.language  AS repo_language,
           r.owner     AS repo_owner,
           r.name      AS repo_name,
           COUNT(*) OVER() AS total_count
         FROM issues i
         JOIN repos r ON r.id = i.repo_id
         WHERE i.state = 'open'
           AND ($1::varchar IS NULL OR i.difficulty_label = $1::difficulty_label_enum)
           AND ($2::varchar IS NULL OR i.source::text     = $2)
           AND ($3::varchar IS NULL OR r.language         = $3)
           AND ($4::varchar IS NULL OR i.labels::text ILIKE '%' || $4 || '%')
         ORDER BY i.difficulty_score ASC NULLS LAST, i.created_at DESC
         LIMIT $5 OFFSET $6`,
        [
          difficulty ?? null, source ?? null, language ?? null,
          label ?? null, limit, offset,
        ],
      );

      const total = rows[0] ? parseInt(rows[0].total_count as string, 10) : 0;

      res.json({
        success: true,
        data: {
          issues: rows.map(({ total_count: _, ...i }) => i),
          pagination: { page, limit, total, pages: Math.ceil(total / limit) },
        },
      });
    } catch (err) {
      log.error('ISSUES', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/issues/:id ─────────────────────────────────────────────────────

router.get(
  '/:id',
  [param('id').isUUID().withMessage('id must be a valid UUID')],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    try {
      const { rows } = await pool.query(
        `SELECT
           i.*,
           r.full_name AS repo_full_name,
           r.language  AS repo_language,
           r.github_url AS repo_github_url
         FROM issues i
         JOIN repos r ON r.id = i.repo_id
         WHERE i.id = $1`,
        [req.params.id],
      );

      if (!rows[0]) {
        res.status(404).json({ success: false, error: 'Issue not found' });
        return;
      }

      res.json({ success: true, data: rows[0] });
    } catch (err) {
      log.error('ISSUES', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── POST /api/issues/:id/hint ────────────────────────────────────────────────
// Request an AI hint for an issue (level 1, 2, or 3)

router.post(
  '/:id/hint',
  authenticateJWT,
  [
    param('id').isUUID(),
    query('level').isInt({ min: 1, max: 3 }).toInt().withMessage('level must be 1, 2, or 3'),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const issueId  = req.params.id as string;
    const level    = req.query.level as unknown as number;
    const userId   = req.user!.userId;

    try {
      // Check if this user already has this hint
      const { rows: userRows } = await pool.query(
        'SELECT hint_text FROM hint_requests WHERE user_id=$1 AND issue_id=$2 AND hint_level=$3',
        [userId, issueId, level],
      );

      if (userRows[0]?.hint_text) {
        res.json({ success: true, data: { hint: userRows[0].hint_text, cached: true } });
        return;
      }

      const { rows: issueRows } = await pool.query<HintIssueData & { id: string }>(
        `SELECT id, title, source, body,
                sonarqube_type, sonarqube_file, sonarqube_component
         FROM issues WHERE id = $1`,
        [issueId],
      );

      if (!issueRows[0]) {
        res.status(404).json({ success: false, error: 'Issue not found' });
        return;
      }

      // Reuse hint already generated by any user — avoid redundant API calls
      const { rows: globalRows } = await pool.query(
        `SELECT hint_text FROM hint_requests
         WHERE issue_id=$1 AND hint_level=$2 AND hint_text IS NOT NULL
         LIMIT 1`,
        [issueId, level],
      );

      let hintText: string;
      let cached: boolean;

      if (globalRows[0]?.hint_text) {
        hintText = globalRows[0].hint_text as string;
        cached   = true;
      } else {
        ({ text: hintText, cached } = await generateHint(
          issueRows[0],
          issueId,
          level as 1 | 2 | 3,
        ));
      }

      await pool.query(
        `INSERT INTO hint_requests (user_id, issue_id, hint_level, hint_text)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, issue_id, hint_level) DO UPDATE SET hint_text = EXCLUDED.hint_text`,
        [userId, issueId, level, hintText],
      );

      res.json({ success: true, data: { hint: hintText, cached } });
    } catch (err) {
      log.error('ISSUES', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/issues/leaderboard ─────────────────────────────────────────────

router.get('/leaderboard', async (_req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         u.id, u.github_username, u.github_avatar_url, u.full_name,
         u.branch, u.year,
         SUM(ls.points_earned)  AS total_points,
         COUNT(ls.id)           AS issues_resolved
       FROM leaderboard_scores ls
       JOIN users u ON u.id = ls.user_id
       GROUP BY u.id
       ORDER BY total_points DESC
       LIMIT 50`,
    );

    res.json({ success: true, data: rows });
  } catch (err) {
    log.error('ISSUES', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

export default router;
