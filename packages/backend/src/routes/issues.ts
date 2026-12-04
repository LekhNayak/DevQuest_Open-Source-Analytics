import { Router } from 'express';
import { param, query } from 'express-validator';
import { pool } from '../db/client';
import { fail, ok } from '../lib/http';
import { handle, parsePaging, queryString, validate } from '../lib/routeUtils';

const router = Router();

// ─── GET /api/issues ─────────────────────────────────────────────────────────
// Global list of open GitHub issues across all catalog repos, with filters.

router.get(
  '/',
  [
    query('difficulty').optional().isIn(['easy', 'medium', 'hard', 'expert']),
    query('language').optional().isString(),
    query('label').optional().isString(),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  handle('ISSUES', async (req, res) => {
    if (!validate(req, res)) return;

    const difficulty = queryString(req.query, 'difficulty') ?? null;
    const language   = queryString(req.query, 'language')   ?? null;
    const label      = queryString(req.query, 'label')      ?? null;
    const { page, limit } = parsePaging(req.query, { limit: 20, maxLimit: 100 });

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
         COUNT(*) OVER()::int AS total_count
       FROM issues i
       JOIN repos r ON r.id = i.repo_id
       WHERE i.source = 'github'
         AND i.state = 'open'
         AND ($1::varchar IS NULL OR i.difficulty_label = $1::difficulty_label_enum)
         AND ($2::varchar IS NULL OR r.language         = $2)
         AND ($3::varchar IS NULL OR i.labels::text ILIKE '%' || $3 || '%')
       ORDER BY i.difficulty_score ASC NULLS LAST, i.created_at DESC, i.id
       LIMIT $4 OFFSET $5`,
      [difficulty, language, label, limit, (page - 1) * limit],
    );

    const total = (rows[0]?.total_count as number | undefined) ?? 0;
    ok(res, {
      issues:     rows.map(({ total_count: _, ...i }) => i),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }),
);

// ─── GET /api/issues/:id ─────────────────────────────────────────────────────
// The issue plus its repo and, when someone's merged PR closed it, who solved it.
// solvedBy = the counted contribution linked to the issue (the one that earned the catalog bonus
// if there is one, otherwise the earliest merged).

export const ISSUE_DETAIL_SQL = `
  SELECT
    i.id, i.external_id, i.source, i.title, i.body, i.state,
    i.labels, i.assignees, i.author_username, i.author_avatar_url, i.github_url,
    i.difficulty_score, i.difficulty_label, i.complexity_score, i.churn_score, i.loc_affected,
    i.comment_count, i.created_at, i.updated_at, i.closed_at,
    r.owner      AS repo_owner,
    r.name       AS repo_name,
    r.full_name  AS repo_full_name,
    r.language   AS repo_language,
    r.github_url AS repo_github_url,
    s.username   AS solved_username,
    s.avatar_url AS solved_avatar_url,
    s.points     AS solved_points,
    s.pr_url     AS solved_pr_url
  FROM issues i
  JOIN repos r ON r.id = i.repo_id
  LEFT JOIN LATERAL (
    SELECT COALESCE(NULLIF(ga.login, ''), NULLIF(u.github_username, '')) AS username,
           COALESCE(ga.avatar_url, u.github_avatar_url)                   AS avatar_url,
           c.points,
           c.pr_url
      FROM contributions c
      JOIN users u                 ON u.id = c.user_id
      LEFT JOIN github_accounts ga ON ga.user_id = c.user_id
     WHERE c.linked_issue_id = i.id
       AND c.status = 'counted'
       AND COALESCE(NULLIF(ga.login, ''), NULLIF(u.github_username, '')) IS NOT NULL
     ORDER BY (c.bonus_points > 0) DESC, c.merged_at ASC, c.id
     LIMIT 1
  ) s ON TRUE
  WHERE i.id = $1`;

router.get(
  '/:id',
  [param('id').isUUID().withMessage('id must be a valid UUID')],
  handle('ISSUES', async (req, res) => {
    if (!validate(req, res)) return;

    const { rows } = await pool.query(ISSUE_DETAIL_SQL, [req.params.id]);
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) {
      fail(res, 404, 'Issue not found', 'issue_not_found');
      return;
    }

    const {
      solved_username, solved_avatar_url, solved_points, solved_pr_url,
      ...issue
    } = row;

    ok(res, {
      ...issue,
      solvedBy: solved_username
        ? {
            username:  solved_username as string,
            avatarUrl: (solved_avatar_url as string | null) ?? null,
            points:    Number(solved_points ?? 0),
            prUrl:     (solved_pr_url as string | null) ?? null,
          }
        : null,
    });
  }),
);

export default router;
