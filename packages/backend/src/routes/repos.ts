import { Router, Request, Response } from 'express';
import { param, query, body, validationResult } from 'express-validator';
import { pool } from '../db/client';
import { authenticateJWT } from '../auth/middleware';
import { githubService, RateLimitError } from '../services/githubService';
import { upsertRepo } from '../services/repoService';
import { repoSyncQueue } from '../queues/repoSyncQueue';
import { sonarqubeService, SonarIssue } from '../services/sonarqubeService';
import { scoreBatch, IssueData } from '../services/scoringService';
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

// Reusable owner/repo path validators
const ownerParam = param('owner').isString().notEmpty();
const repoParam  = param('repo').isString().notEmpty();

// ─── GET /api/repos ───────────────────────────────────────────────────────────
// List all repos stored in DB, sorted by stars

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
        `SELECT id, owner, name, full_name, description, language,
                stars, forks, open_issues_count, topics, github_url,
                homepage, license, default_branch, updated_at,
                COUNT(*) OVER() AS total_count
         FROM repos
         WHERE ($1::varchar IS NULL OR language = $1)
         ORDER BY stars DESC
         LIMIT $2 OFFSET $3`,
        [language ?? null, limit, offset],
      );

      const total = rows[0] ? parseInt(rows[0].total_count as string, 10) : 0;
      res.json({
        success: true,
        data: {
          repos:      rows.map(({ total_count: _, ...r }) => r),
          pagination: { page, limit, total, pages: Math.ceil(total / limit) },
        },
      });
    } catch (err) {
      log.error('REPOS', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/search ────────────────────────────────────────────────────
// Live search via GitHub API (Redis-cached 10 min)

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
      log.error('REPOS', err instanceof Error ? err.message : String(err));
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
    log.error('REPOS', err instanceof Error ? err.message : String(err));
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

// ─── POST /api/repos/watch ────────────────────────────────────────────────────
// Body: { owner, repo } — adds to the user's watch list

router.post(
  '/watch',
  authenticateJWT,
  [
    body('owner').isString().notEmpty().withMessage('owner is required'),
    body('repo').isString().notEmpty().withMessage('repo is required'),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.body as { owner: string; repo: string };

    try {
      const { rows: repoRows } = await pool.query<{ id: string }>(
        'SELECT id FROM repos WHERE full_name = $1',
        [`${owner}/${repo}`],
      );

      if (!repoRows[0]) {
        res.status(404).json({
          success: false,
          error: 'Repo not found in database — sync it first via GET /api/repos/:owner/:repo',
        });
        return;
      }

      await pool.query(
        `INSERT INTO watched_repos (user_id, repo_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, repo_id) DO NOTHING`,
        [req.user!.userId, repoRows[0].id],
      );

      // Return updated watch list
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
      log.error('REPOS', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── DELETE /api/repos/watch/:repoId ─────────────────────────────────────────

router.delete(
  '/watch/:repoId',
  authenticateJWT,
  [param('repoId').isUUID().withMessage('repoId must be a valid UUID')],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { repoId } = req.params as { repoId: string };

    try {
      await pool.query(
        'DELETE FROM watched_repos WHERE user_id = $1 AND repo_id = $2',
        [req.user!.userId, repoId],
      );
      res.json({ success: true, data: { message: 'Repo unwatched' } });
    } catch (err) {
      log.error('REPOS', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── POST /api/repos/:owner/:repo/scan ───────────────────────────────────────
// Returns SonarQube issues. Uses cache if valid, otherwise triggers a fresh scan.

router.post(
  '/:owner/:repo/scan',
  [ownerParam, repoParam],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };

    try {
      // 1. Look up repo in DB
      const { rows: repoRows } = await pool.query(
        `SELECT id, sonarqube_cache_valid, sonarqube_last_scanned_at
         FROM repos WHERE full_name = $1`,
        [`${owner}/${repo}`],
      );

      if (!repoRows[0]) {
        res.status(404).json({ success: false, error: 'Repo not found — sync it first via GET /api/repos/:owner/:repo' });
        return;
      }

      const repoId        = repoRows[0].id                     as string;
      const cacheValid    = repoRows[0].sonarqube_cache_valid   as boolean;
      const lastScannedAt = repoRows[0].sonarqube_last_scanned_at as string | null;

      // 2. Cache hit — return stored SonarQube issues
      if (cacheValid) {
        const { rows: issueRows } = await pool.query(
          `SELECT id, external_id, source, title, body, state, labels, assignees,
                  author_username, author_avatar_url, github_url,
                  sonarqube_type, sonarqube_severity, sonarqube_file,
                  sonarqube_line, sonarqube_component,
                  difficulty_score, difficulty_label, complexity_score, churn_score, loc_affected,
                  comment_count, created_at, updated_at, closed_at
           FROM issues
           WHERE repo_id = $1 AND source = 'sonarqube'
           ORDER BY difficulty_score ASC NULLS LAST`,
          [repoId],
        );
        res.json({ success: true, data: { issues: issueRows, scannedAt: lastScannedAt, cached: true } });
        return;
      }

      // 3. Cache miss — trigger scan, poll, score, upsert
      const projectKey = `${owner}_${repo}`;

      const { taskId } = await sonarqubeService.triggerScan(`${owner}/${repo}`);

      let status = await sonarqubeService.getScanStatus(taskId);
      while (status === 'PENDING' || status === 'IN_PROGRESS') {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        status = await sonarqubeService.getScanStatus(taskId);
      }

      if (status === 'FAILED') {
        res.status(502).json({ success: false, error: 'SonarQube scan failed' });
        return;
      }

      const rawIssues = await sonarqubeService.getIssues(projectKey);

      // Score all issues
      const scored = await scoreBatch(
        rawIssues as (SonarIssue & IssueData)[],
        owner,
        repo,
      );

      // Upsert each issue
      const now = new Date().toISOString();
      await Promise.all(
        scored.map((issue) =>
          pool.query(
            `INSERT INTO issues (
               repo_id, source, external_id, title, body, state,
               labels, assignees, author_username, author_avatar_url, github_url,
               sonarqube_type, sonarqube_severity, sonarqube_file,
               sonarqube_line, sonarqube_component,
               difficulty_score, difficulty_label, complexity_score, churn_score, loc_affected,
               comment_count, created_at, updated_at, closed_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
             ON CONFLICT (repo_id, source, external_id) DO UPDATE SET
               title              = EXCLUDED.title,
               body               = EXCLUDED.body,
               sonarqube_severity = EXCLUDED.sonarqube_severity,
               difficulty_score   = EXCLUDED.difficulty_score,
               difficulty_label   = EXCLUDED.difficulty_label,
               complexity_score   = EXCLUDED.complexity_score,
               churn_score        = EXCLUDED.churn_score,
               loc_affected       = EXCLUDED.loc_affected,
               updated_at         = EXCLUDED.updated_at`,
            [
              repoId,
              issue.source,
              issue.external_id,
              issue.title,
              issue.body,
              issue.state,
              JSON.stringify(issue.labels),
              JSON.stringify(issue.assignees),
              issue.author_username,
              issue.author_avatar_url,
              issue.github_url,
              issue.sonarqube_type,
              issue.sonarqube_severity,
              issue.sonarqube_file,
              issue.sonarqube_line,
              issue.sonarqube_component,
              issue.difficulty_score,
              issue.difficulty_label,
              issue.complexity_score,
              issue.churn_score,
              issue.loc_affected,
              issue.comment_count,
              issue.created_at,
              issue.updated_at,
              issue.closed_at,
            ],
          ),
        ),
      );

      // Mark cache valid
      await pool.query(
        `UPDATE repos SET sonarqube_cache_valid = TRUE, sonarqube_last_scanned_at = $1 WHERE id = $2`,
        [now, repoId],
      );

      res.json({ success: true, data: { issues: scored, scannedAt: now, cached: false } });
    } catch (err) {
      log.error('REPOS', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/:owner/:repo ──────────────────────────────────────────────
// Returns full repo from DB. On cache miss: fetches from GitHub, upserts, then returns.
// Always queues a background issues sync (deduplicated by jobId).

router.get(
  '/:owner/:repo',
  [ownerParam, repoParam],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };

    try {
      let { rows } = await pool.query(
        `SELECT r.*,
                COALESCE(
                  JSON_AGG(DISTINCT jsonb_build_object(
                    'language', rl.language,
                    'bytes', rl.bytes,
                    'percentage', rl.percentage
                  )) FILTER (WHERE rl.id IS NOT NULL), '[]'
                ) AS languages,
                COALESCE(
                  JSON_AGG(DISTINCT jsonb_build_object(
                    'github_username', rc.github_username,
                    'github_avatar_url', rc.github_avatar_url,
                    'contributions', rc.contributions
                  )) FILTER (WHERE rc.id IS NOT NULL), '[]'
                ) AS contributors
         FROM repos r
         LEFT JOIN repo_languages    rl ON rl.repo_id = r.id
         LEFT JOIN repo_contributors rc ON rc.repo_id = r.id
         WHERE r.full_name = $1
         GROUP BY r.id`,
        [`${owner}/${repo}`],
      );

      // Cache miss — fetch from GitHub, upsert, then re-query for consistent shape
      if (!rows[0]) {
        const repoData = await githubService.getRepo(owner, repo);
        const { id: newRepoId } = await upsertRepo(repoData);

        ({ rows } = await pool.query(
          `SELECT r.*,
                  '[]'::json AS languages,
                  '[]'::json AS contributors
           FROM repos r
           WHERE r.full_name = $1`,
          [`${owner}/${repo}`],
        ));

        // Queue contributors sync for newly added repos
        repoSyncQueue.add(
          'sync-contributors',
          { repoId: newRepoId, owner, name: repo },
          { jobId: `sync-contributors_${owner}_${repo}` },
        ).catch((err: Error) => log.warn('REPOS', `Failed to queue contributors sync: ${err.message}`));
      }

      if (!rows[0]) {
        res.status(404).json({ success: false, error: 'Repo not found' });
        return;
      }

      const repoId = rows[0].id as string;
      const existingContributors = rows[0].contributors as unknown[];

      // Queue contributors sync if none are stored yet (covers existing repos in DB)
      if (!Array.isArray(existingContributors) || existingContributors.length === 0) {
        repoSyncQueue.add(
          'sync-contributors',
          { repoId, owner, name: repo },
          { jobId: `sync-contributors_${owner}_${repo}` },
        ).catch((err: Error) => log.warn('REPOS', `Failed to queue contributors sync: ${err.message}`));
      }

      // Non-blocking background issues sync — jobId prevents duplicates in-flight
      repoSyncQueue.add(
        'sync-issues',
        { repoId, owner, name: repo },
        { jobId: `sync-issues_${owner}_${repo}` },
      ).catch((err: Error) => log.warn('REPOS', `Failed to queue sync: ${err.message}`));

      res.json({ success: true, data: rows[0] });

    } catch (err) {
      if (err instanceof RateLimitError) {
        res.status(429).json({ success: false, error: err.message, retryAfter: err.retryAfter });
        return;
      }
      log.error('REPOS', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/:owner/:repo/issues ───────────────────────────────────────

router.get(
  '/:owner/:repo/issues',
  [
    ownerParam,
    repoParam,
    query('difficulty').optional().isIn(['easy', 'medium', 'hard', 'expert']),
    query('source').optional().isIn(['github', 'sonarqube']),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };
    const difficulty = req.query.difficulty as string | undefined;
    const source     = req.query.source     as string | undefined;
    const page       = (req.query.page  as unknown as number) || 1;
    const limit      = (req.query.limit as unknown as number) || 20;
    const offset     = (page - 1) * limit;

    try {
      // GitHub issues: sync on first request, incremental refresh on subsequent ones
      if (source === 'github') {
        const { rows: repoRows } = await pool.query<{ id: string; github_issues_synced_at: string | null }>(
          'SELECT id, github_issues_synced_at FROM repos WHERE full_name = $1',
          [`${owner}/${repo}`],
        );

        if (repoRows[0]) {
          const repoId        = repoRows[0].id;
          const lastSyncedAt  = repoRows[0].github_issues_synced_at;

          const dbCount = parseInt(
            (await pool.query<{ count: string }>(
              `SELECT COUNT(*) AS count FROM issues WHERE repo_id = $1 AND source = 'github'`,
              [repoId],
            )).rows[0]?.count ?? '0',
            10,
          );

          if (dbCount === 0) {
            // First ever sync — pages 1-2 inline so user sees issues immediately
            log.github(`First sync for ${owner}/${repo} — fetching pages 1-2 inline`);
            const { syncRepoIssuesFirstPages } = await import('../services/issueService');
            await syncRepoIssuesFirstPages(repoId, owner, repo);
            // Set partial sync timestamp so reloads don't re-run pages 1-2 again
            await pool.query(
              'UPDATE repos SET github_issues_synced_at = NOW() WHERE id = $1',
              [repoId],
            );
            // Queue pages 3+ via BullMQ — survives process restarts
            repoSyncQueue.add(
              'sync-github-remaining',
              { repoId, owner, name: repo },
              { jobId: `sync-github-remaining_${owner}_${repo}` },
            ).catch(() => undefined);
          } else if (!lastSyncedAt) {
            // Partial sync (pages 3+ not done yet) — re-queue remaining if not already queued
            repoSyncQueue.add(
              'sync-github-remaining',
              { repoId, owner, name: repo },
              { jobId: `sync-github-remaining_${owner}_${repo}` },
            ).catch(() => undefined);
          } else {
            // Fully synced — incremental: only issues changed since last sync
            const { syncRepoIssuesSince } = await import('../services/issueService');
            syncRepoIssuesSince(repoId, owner, repo, lastSyncedAt).catch(() => undefined);
          }
        }
      }

      const { rows } = await pool.query(
        `SELECT i.id, i.external_id, i.source, i.title, i.body, i.state,
                i.labels, i.assignees, i.author_username, i.author_avatar_url,
                i.github_url, i.difficulty_score, i.difficulty_label,
                i.complexity_score, i.churn_score, i.loc_affected,
                i.comment_count, i.created_at, i.closed_at,
                COUNT(*) OVER() AS total_count
         FROM issues i
         JOIN repos r ON r.id = i.repo_id
         WHERE r.full_name = $1
           AND i.state = 'open'
           AND ($2::varchar IS NULL OR i.difficulty_label::text = $2)
           AND ($3::varchar IS NULL OR i.source::text            = $3)
         ORDER BY i.difficulty_score ASC NULLS LAST, i.created_at DESC
         LIMIT $4 OFFSET $5`,
        [`${owner}/${repo}`, difficulty ?? null, source ?? null, limit, offset],
      );

      const total = rows[0] ? parseInt(rows[0].total_count as string, 10) : 0;
      res.json({
        success: true,
        data: {
          issues:     rows.map(({ total_count: _, ...i }) => i),
          pagination: { page, limit, total, pages: Math.ceil(total / limit) },
        },
      });
    } catch (err) {
      log.error('REPOS', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/:owner/:repo/contributors ─────────────────────────────────

router.get(
  '/:owner/:repo/contributors',
  [ownerParam, repoParam],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };

    try {
      const { rows } = await pool.query(
        `SELECT rc.github_username, rc.github_avatar_url, rc.contributions
         FROM repo_contributors rc
         JOIN repos r ON r.id = rc.repo_id
         WHERE r.full_name = $1
         ORDER BY rc.contributions DESC`,
        [`${owner}/${repo}`],
      );

      res.json({ success: true, data: rows });
    } catch (err) {
      log.error('REPOS', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

// ─── GET /api/repos/:owner/:repo/activity ─────────────────────────────────────
// Weekly commit activity for the past year (GitHub API, Redis-cached 1 hr)

router.get(
  '/:owner/:repo/activity',
  [ownerParam, repoParam],
  async (req: Request, res: Response) => {
    if (!validationGuard(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };

    try {
      const activity = await githubService.getRepoCommitActivity(owner, repo);
      res.json({ success: true, data: activity });
    } catch (err) {
      if (err instanceof RateLimitError) {
        res.status(429).json({ success: false, error: err.message, retryAfter: err.retryAfter });
        return;
      }
      log.error('REPOS', err instanceof Error ? err.message : String(err));
      res.status(500).json({ success: false, error: 'Internal server error' });
    }
  },
);

export default router;
