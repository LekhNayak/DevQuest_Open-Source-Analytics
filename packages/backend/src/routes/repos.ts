import { Router, Request, Response } from 'express';
import { param, query, validationResult } from 'express-validator';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { syncRepo } from '../services/repoService';
import { githubService, RateLimitError } from '../services/githubService';

const router = Router();

function validationGuard(req: Request, res: Response): boolean {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ success: false, error: errors.array()[0]?.msg });
    return false;
  }
  return true;
}

// ─── GET /api/repos ──────────────────────────────────────────────────────────
// List all repos in DB with optional language filter

router.get(
  '/',
  [
    query('language').optional().isString(),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 50 }).toInt(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const language = req.query.language as string | undefined;
    const page     = (req.query.page  as unknown as number) || 1;
    const limit    = (req.query.limit as unknown as number) || 20;
    const offset   = (page - 1) * limit;

    try {
      const { rows } = await pool.query(
        `SELECT r.id, r.owner, r.name, r.full_name, r.description, r.language,
                r.stars, r.forks, r.open_issues_count, r.topics, r.github_url,
                r.homepage, r.license, r.default_branch, r.updated_at,
                COUNT(*) OVER() AS total_count
         FROM repos r
         WHERE ($1::varchar IS NULL OR r.language = $1)
         ORDER BY r.stars DESC
         LIMIT $2 OFFSET $3`,
        [language ?? null, limit, offset],
      );

      const total = rows[0] ? parseInt(rows[0].total_count as string, 10) : 0;

      res.json({
        success: true,
        data: {
          repos: rows.map(({ total_count: _, ...r }) => r),
          pagination: { page, limit, total, pages: Math.ceil(total / limit) },
        },
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/search ───────────────────────────────────────────────────
// Proxy to GitHub search (live, not from DB)

router.get(
  '/search',
  [
    query('q').notEmpty().withMessage('q is required'),
    query('language').optional().isString(),
    query('page').optional().isInt({ min: 1 }).toInt(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    try {
      const result = await githubService.searchRepos(
        req.query.q as string,
        req.query.language as string | undefined,
        (req.query.page as unknown as number) || 1,
      );
      res.json({ success: true, data: result });
    } catch (err) {
      if (err instanceof RateLimitError) {
        res.status(429).json({ success: false, error: err.message, retryAfter: err.retryAfter });
        return;
      }
      console.error(err);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/:owner/:repo ─────────────────────────────────────────────

router.get(
  '/:owner/:repo',
  [
    param('owner').isString().notEmpty(),
    param('repo').isString().notEmpty(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };

    try {
      const { rows } = await pool.query(
        `SELECT r.*,
                COALESCE(
                  JSON_AGG(DISTINCT rl.*) FILTER (WHERE rl.id IS NOT NULL), '[]'
                ) AS languages,
                COALESCE(
                  JSON_AGG(DISTINCT rc.*) FILTER (WHERE rc.id IS NOT NULL), '[]'
                ) AS contributors
         FROM repos r
         LEFT JOIN repo_languages   rl ON rl.repo_id = r.id
         LEFT JOIN repo_contributors rc ON rc.repo_id = r.id
         WHERE r.full_name = $1
         GROUP BY r.id`,
        [`${owner}/${repo}`],
      );

      if (!rows[0]) {
        res.status(404).json({ success: false, error: 'Repo not found — try syncing it first' });
        return;
      }

      res.json({ success: true, data: rows[0] });
    } catch (err) {
      console.error(err);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── POST /api/repos/:owner/:repo/sync ───────────────────────────────────────
// Pull latest data from GitHub and upsert into DB (protected)

router.post(
  '/:owner/:repo/sync',
  authenticateJWT,
  [
    param('owner').isString().notEmpty(),
    param('repo').isString().notEmpty(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };

    try {
      const repoId = await syncRepo(owner, repo);
      res.json({ success: true, data: { repoId, message: `${owner}/${repo} synced` } });
    } catch (err) {
      if (err instanceof RateLimitError) {
        res.status(429).json({ success: false, error: err.message, retryAfter: err.retryAfter });
        return;
      }
      console.error(err);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/:owner/:repo/issues ──────────────────────────────────────

router.get(
  '/:owner/:repo/issues',
  [
    param('owner').isString().notEmpty(),
    param('repo').isString().notEmpty(),
    query('difficulty').optional().isIn(['easy', 'medium', 'hard', 'expert']),
    query('source').optional().isIn(['github', 'sonarqube']),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo }   = req.params;
    const difficulty = req.query.difficulty as string | undefined;
    const source     = req.query.source     as string | undefined;
    const page       = (req.query.page  as unknown as number) || 1;
    const limit      = (req.query.limit as unknown as number) || 20;
    const offset     = (page - 1) * limit;

    try {
      const { rows } = await pool.query(
        `SELECT i.*, COUNT(*) OVER() AS total_count
         FROM issues i
         JOIN repos r ON r.id = i.repo_id
         WHERE r.full_name = $1
           AND i.state = 'open'
           AND ($2::varchar IS NULL OR i.difficulty_label = $2)
           AND ($3::varchar IS NULL OR i.source = $3)
         ORDER BY i.difficulty_score ASC NULLS LAST, i.created_at DESC
         LIMIT $4 OFFSET $5`,
        [`${owner}/${repo}`, difficulty ?? null, source ?? null, limit, offset],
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
      console.error(err);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── POST /api/repos/:owner/:repo/watch ──────────────────────────────────────

router.post(
  '/:owner/:repo/watch',
  authenticateJWT,
  [
    param('owner').isString().notEmpty(),
    param('repo').isString().notEmpty(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };

    try {
      const { rows: repoRows } = await pool.query(
        'SELECT id FROM repos WHERE full_name = $1',
        [`${owner}/${repo}`],
      );

      if (!repoRows[0]) {
        res.status(404).json({ success: false, error: 'Repo not found' });
        return;
      }

      await pool.query(
        `INSERT INTO watched_repos (user_id, repo_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, repo_id) DO NOTHING`,
        [req.user!.userId, repoRows[0].id],
      );

      res.json({ success: true, data: { message: 'Repo watched' } });
    } catch (err) {
      console.error(err);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── DELETE /api/repos/:owner/:repo/watch ────────────────────────────────────

router.delete(
  '/:owner/:repo/watch',
  authenticateJWT,
  [
    param('owner').isString().notEmpty(),
    param('repo').isString().notEmpty(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };

    try {
      await pool.query(
        `DELETE FROM watched_repos
         WHERE user_id = $1
           AND repo_id = (SELECT id FROM repos WHERE full_name = $2)`,
        [req.user!.userId, `${owner}/${repo}`],
      );

      res.json({ success: true, data: { message: 'Repo unwatched' } });
    } catch (err) {
      console.error(err);
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/watched ───────────────────────────────────────────────────

router.get('/watched', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query(
      `SELECT r.id, r.owner, r.name, r.full_name, r.description, r.language,
              r.stars, r.open_issues_count, r.github_url, r.topics
       FROM watched_repos wr
       JOIN repos r ON r.id = wr.repo_id
       WHERE wr.user_id = $1
       ORDER BY wr.created_at DESC`,
      [req.user!.userId],
    );

    res.json({ success: true, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

export default router;
