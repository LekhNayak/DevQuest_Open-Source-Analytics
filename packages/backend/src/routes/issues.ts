import { Router } from 'express';
import { param, query } from 'express-validator';
import { pool } from '../db/client';
import { fail, ok } from '../lib/http';
import { handle, parsePaging, queryString, validate } from '../lib/routeUtils';
import { BEGINNER_LABEL_PATTERN } from '../lib/beginnerLabels';

const router = Router();

// ─── Shared SQL fragments ────────────────────────────────────────────────────

/** True when one of the issue's labels is a beginner label. `$n` is the regex parameter. */
const isBeginnerSql = (n: number) =>
  `EXISTS (SELECT 1 FROM jsonb_array_elements(i.labels) l WHERE lower(l->>'name') ~ $${n})`;

const SORTS = {
  // Beginner-labelled first, then the easier difficulty tier, then the newest.
  recommended: `is_beginner DESC, i.difficulty_label ASC NULLS LAST, i.created_at DESC, i.id`,
  newest:      `i.created_at DESC, i.id`,
  easiest:     `i.difficulty_score ASC NULLS LAST, i.created_at DESC, i.id`,
  discussed:   `i.comment_count DESC, i.created_at DESC, i.id`,
} as const;
type Sort = keyof typeof SORTS;

/** "a, b ,c" -> ['a', 'b', 'c'] (lower-cased, de-duplicated, at most 10). */
function csv(value: string | undefined): string[] | null {
  if (!value) return null;
  const items = [...new Set(value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(0, 10);
  return items.length > 0 ? items : null;
}

// ─── GET /api/issues ─────────────────────────────────────────────────────────
// Global list of open GitHub issues across all catalog repos, with filters.
//   difficulty  easy | medium | hard | expert
//   language    repo language, e.g. TypeScript
//   repo        owner/name
//   labels      comma-separated label names; an issue matches if it has ANY of them (exact, case-insensitive)
//   label       legacy: substring match on the label JSON
//   beginner    true -> only issues with a beginner label (good first issue, ...)
//   unassigned  true -> only issues nobody is assigned to
//   sort        recommended (default) | newest | easiest | discussed

router.get(
  '/',
  [
    query('difficulty').optional().isIn(['easy', 'medium', 'hard', 'expert']),
    query('language').optional().isString().isLength({ max: 50 }),
    query('repo').optional().isString().matches(/^[\w.-]+\/[\w.-]+$/).withMessage('repo must be owner/name'),
    query('labels').optional().isString().isLength({ max: 500 }),
    query('label').optional().isString().isLength({ max: 100 }),
    query('beginner').optional().isBoolean().toBoolean(),
    query('unassigned').optional().isBoolean().toBoolean(),
    query('sort').optional().isIn(Object.keys(SORTS)),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  handle('ISSUES', async (req, res) => {
    if (!validate(req, res)) return;

    const difficulty = queryString(req.query, 'difficulty') ?? null;
    const language   = queryString(req.query, 'language')   ?? null;
    const repo       = queryString(req.query, 'repo')?.toLowerCase() ?? null;
    const label      = queryString(req.query, 'label')      ?? null;
    const labels     = csv(queryString(req.query, 'labels'));
    const beginner   = (req.query.beginner as unknown) === true;
    const unassigned = (req.query.unassigned as unknown) === true;
    const sort       = (queryString(req.query, 'sort') ?? 'recommended') as Sort;
    const { page, limit } = parsePaging(req.query, { limit: 20, maxLimit: 100 });

    const { rows } = await pool.query(
      `SELECT *, COUNT(*) OVER()::int AS total_count FROM (
         SELECT
           i.id, i.external_id, i.source, i.title, i.body, i.state,
           i.labels, i.assignees, i.author_username, i.author_avatar_url, i.github_url,
           i.difficulty_score, i.difficulty_label, i.comment_count,
           i.created_at, i.updated_at, i.closed_at,
           r.full_name AS repo_full_name,
           r.language  AS repo_language,
           r.owner     AS repo_owner,
           r.name      AS repo_name,
           ${isBeginnerSql(1)} AS is_beginner
         FROM issues i
         JOIN repos r ON r.id = i.repo_id
         WHERE i.source = 'github'
           AND i.state = 'open'
           AND ($2::varchar IS NULL OR i.difficulty_label = $2::difficulty_label_enum)
           AND ($3::varchar IS NULL OR r.language = $3)
           AND ($4::varchar IS NULL OR lower(r.full_name) = $4)
           AND ($5::varchar IS NULL OR i.labels::text ILIKE '%' || $5 || '%')
           AND ($6::text[] IS NULL OR EXISTS (
                 SELECT 1 FROM jsonb_array_elements(i.labels) l WHERE lower(l->>'name') = ANY($6::text[])))
           AND (NOT $7::boolean OR ${isBeginnerSql(1)})
           AND (NOT $8::boolean OR jsonb_array_length(COALESCE(i.assignees, '[]'::jsonb)) = 0)
       ) i
       ORDER BY ${SORTS[sort]}
       LIMIT $9 OFFSET $10`,
      [BEGINNER_LABEL_PATTERN, difficulty, language, repo, label, labels, beginner, unassigned, limit, (page - 1) * limit],
    );

    const total = (rows[0]?.total_count as number | undefined) ?? 0;
    ok(res, {
      issues:     rows.map(({ total_count: _, ...i }) => i),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }),
);

// ─── GET /api/issues/facets ──────────────────────────────────────────────────
// What the issue browser can filter by: the most used labels (name, colour, open-issue count),
// languages and repos, plus totals. Declared before /:id so "facets" is not read as an id.

router.get(
  '/facets',
  [query('labels').optional().isInt({ min: 1, max: 100 }).toInt()],
  handle('ISSUES', async (req, res) => {
    if (!validate(req, res)) return;
    const labelLimit = Number(req.query.labels ?? 30) || 30;

    const [labels, languages, repos, totals] = await Promise.all([
      pool.query(
        `SELECT lower(l->>'name') AS key,
                (array_agg(l->>'name'  ORDER BY i.updated_at DESC))[1] AS name,
                (array_agg(l->>'color' ORDER BY i.updated_at DESC))[1] AS color,
                COUNT(DISTINCT i.id)::int AS count
           FROM issues i, jsonb_array_elements(i.labels) l
          WHERE i.source = 'github' AND i.state = 'open' AND COALESCE(l->>'name', '') <> ''
          GROUP BY 1
          ORDER BY count DESC, key
          LIMIT $1`,
        [labelLimit],
      ),
      pool.query(
        `SELECT r.language AS name, COUNT(*)::int AS count
           FROM issues i JOIN repos r ON r.id = i.repo_id
          WHERE i.source = 'github' AND i.state = 'open' AND r.language IS NOT NULL
          GROUP BY 1 ORDER BY count DESC, name`,
      ),
      pool.query(
        `SELECT r.full_name, r.owner, r.name, COUNT(*)::int AS count
           FROM issues i JOIN repos r ON r.id = i.repo_id
          WHERE i.source = 'github' AND i.state = 'open'
          GROUP BY r.id ORDER BY count DESC, r.full_name`,
      ),
      pool.query(
        `SELECT COUNT(*)::int AS open,
                COUNT(*) FILTER (WHERE ${isBeginnerSql(1)})::int AS beginner,
                COUNT(*) FILTER (WHERE jsonb_array_length(COALESCE(i.assignees, '[]'::jsonb)) = 0)::int AS unassigned,
                COUNT(DISTINCT i.repo_id)::int AS repos
           FROM issues i
          WHERE i.source = 'github' AND i.state = 'open'`,
        [BEGINNER_LABEL_PATTERN],
      ),
    ]);

    ok(res, {
      labels:    labels.rows.map(({ key: _, ...l }) => l),
      languages: languages.rows,
      repos:     repos.rows,
      totals:    totals.rows[0],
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
