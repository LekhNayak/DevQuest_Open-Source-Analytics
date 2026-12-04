import { Router, Response } from 'express';
import { body, param, query } from 'express-validator';
import { pool } from '../db/client';
import { authenticateJWT, optionalAuth } from '../auth/middleware';
import { getRedis } from '../lib/redis';
import { log } from '../lib/logger';
import { fail, ok } from '../lib/http';
import { handle, parsePaging, queryString, validate } from '../lib/routeUtils';
import {
  BadCredentialsError,
  GithubHttpError,
  GithubNotFoundError,
  MappedRepo,
  RateLimitError,
  githubService,
} from '../services/githubService';
import { upsertRepo } from '../services/repoService';
import { enqueueRepoSync } from '../queues/queues';
import { getRepoStats } from '../services/statsService';

const router = Router();

// ─── Constants ────────────────────────────────────────────────────────────────

/** GitHub owner/repo names: letters, digits, `_`, `.`, `-`; never only dots ("." / ".." are path tricks). */
const GITHUB_NAME_RE = /^(?!\.+$)[A-Za-z0-9_.-]{1,100}$/;
const ownerParam = param('owner').matches(GITHUB_NAME_RE).withMessage('Invalid owner');
const repoParam  = param('repo').matches(GITHUB_NAME_RE).withMessage('Invalid repo');

const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'];
const MAX_LABEL_FILTERS = 10;
/** Manual refresh is throttled per repo; the Redis key is `repo:refresh:<repoId>`. */
const REFRESH_THROTTLE_SEC = 300;
/** last_requested_at is only rewritten this often (every write also bumps repos.updated_at via trigger). */
const REQUESTED_TOUCH_INTERVAL = '10 minutes';

// ─── Shared repo shape ────────────────────────────────────────────────────────

export interface RepoSummary {
  id:          string;
  owner:       string;
  name:        string;
  full_name:   string;
  description: string | null;
  language:    string | null;
  stars:       number;
  forks:       number;
  /** DB count of open (non-PR) GitHub issues in the catalog; NOT GitHub's open_issues_count. */
  open_issues: number;
  /** GitHub's exact open-issue count (GraphQL totalCount, issues only); null until a backfill page was read. */
  github_open_issues: number | null;
  /** When the issue watermark was last advanced (the last successful issue sync). */
  issues_synced_at: string | null;
  /** A full pass over the repo's open issues has finished and none is in progress. */
  issues_backfill_complete: boolean;
  /** Why the last sync failed (class + message, short); null after a successful sync. */
  issues_last_error: string | null;
  issues_last_error_at: string | null;
  topics:      string[];
  github_url:  string;
  updated_at:  string;
  inCatalog:   boolean;
}

interface RepoRow {
  id:          string;
  owner:       string;
  name:        string;
  full_name:   string;
  description: string | null;
  language:    string | null;
  stars:       number;
  forks:       number;
  open_issues: number;
  github_open_issues: number | null;
  issues_synced_at: Date | string | null;
  issues_backfill_complete: boolean;
  issues_last_error: string | null;
  issues_last_error_at: Date | string | null;
  topics:      string[] | null;
  github_url:  string;
  updated_at:  Date | string;
}

/**
 * Column list every repo endpoint selects (query alias `r` = repos). open_issues is the number of
 * open GitHub issues the catalog holds for the repo, via a correlated subquery that is served by
 * idx_issues_repo_state_difficulty. The issue-sync columns (migration 017) let the UI say "imported X of
 * Y" (open_issues of github_open_issues), when it last synced and why a sync failed.
 */
const REPO_COLUMNS = `
  r.id, r.owner, r.name, r.full_name, r.description, r.language,
  r.stars, r.forks, r.topics, r.updated_at,
  COALESCE(r.github_url, 'https://github.com/' || r.full_name) AS github_url,
  (SELECT COUNT(*)::int FROM issues oi
    WHERE oi.repo_id = r.id AND oi.source = 'github' AND oi.state = 'open') AS open_issues,
  r.github_open_issues,
  r.github_issues_synced_at AS issues_synced_at,
  (r.issues_backfill_completed_at IS NOT NULL AND r.issues_backfill_cursor IS NULL) AS issues_backfill_complete,
  r.issues_last_error,
  r.issues_last_error_at`;

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function toRepoSummary(row: RepoRow): RepoSummary {
  return {
    id:          row.id,
    owner:       row.owner,
    name:        row.name,
    full_name:   row.full_name,
    description: row.description,
    language:    row.language,
    stars:       row.stars,
    forks:       row.forks,
    open_issues: row.open_issues,
    github_open_issues:       row.github_open_issues,
    issues_synced_at:         iso(row.issues_synced_at),
    issues_backfill_complete: row.issues_backfill_complete,
    issues_last_error:        row.issues_last_error,
    issues_last_error_at:     iso(row.issues_last_error_at),
    topics:      row.topics ?? [],
    github_url:  row.github_url,
    updated_at:  iso(row.updated_at) ?? new Date(0).toISOString(),
    inCatalog:   true,
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface RepoRef {
  id:        string;
  owner:     string;
  name:      string;
  full_name: string;
}

/** Case-insensitive catalog lookup (idx_repos_full_name_lower). */
async function findRepo(owner: string, repo: string): Promise<RepoRef | null> {
  const { rows } = await pool.query<RepoRef>(
    'SELECT id, owner, name, full_name FROM repos WHERE lower(full_name) = lower($1)',
    [`${owner}/${repo}`],
  );
  return rows[0] ?? null;
}

/**
 * Renders GitHub failures that map onto a client-visible status. Returns true when it responded;
 * anything else is left to the caller (and ends up as a logged 500).
 */
function respondGithubError(res: Response, err: unknown): boolean {
  if (err instanceof RateLimitError) {
    res.setHeader('Retry-After', String(err.retryAfter));
    res.status(429).json({
      success: false, data: null, error: err.message, code: 'rate_limited', retryAfter: err.retryAfter,
    });
    return true;
  }
  if (err instanceof GithubNotFoundError) {
    fail(res, 404, 'Repository not found', 'repo_not_found');
    return true;
  }
  if (err instanceof GithubHttpError || err instanceof BadCredentialsError) {
    log.error('REPOS', `GitHub request failed: ${err.message}`);
    fail(res, 502, 'GitHub request failed', 'github_error');
    return true;
  }
  return false;
}

function notFound(res: Response): void {
  fail(res, 404, 'Repository not found', 'repo_not_found');
}

async function listWatched(userId: string): Promise<RepoSummary[]> {
  const { rows } = await pool.query<RepoRow>(
    `SELECT ${REPO_COLUMNS}
       FROM watched_repos wr
       JOIN repos r ON r.id = wr.repo_id
      WHERE wr.user_id = $1
      ORDER BY wr.created_at DESC, r.full_name`,
    [userId],
  );
  return rows.map(toRepoSummary);
}

// ─── GET /api/repos ───────────────────────────────────────────────────────────
// Catalog list (DB only). sort=stars (default) | updated | issues

const LIST_SORTS = {
  stars:   'r.stars DESC, r.full_name',
  updated: 'r.updated_at DESC, r.full_name',
  issues:  'open_issues DESC, r.stars DESC, r.full_name',
} as const;
type ListSort = keyof typeof LIST_SORTS;

router.get(
  '/',
  [
    query('language').optional().isString(),
    query('sort').optional().isIn(Object.keys(LIST_SORTS)),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 50 }).toInt(),
  ],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const language = queryString(req.query, 'language') ?? null;
    const sort     = (queryString(req.query, 'sort') ?? 'stars') as ListSort;
    const { page, limit } = parsePaging(req.query, { limit: 20, maxLimit: 50 });

    const { rows } = await pool.query<RepoRow & { total_count: number }>(
      `SELECT ${REPO_COLUMNS}, COUNT(*) OVER()::int AS total_count
         FROM repos r
        WHERE ($1::varchar IS NULL OR r.language = $1)
        ORDER BY ${LIST_SORTS[sort]}
        LIMIT $2 OFFSET $3`,
      [language, limit, (page - 1) * limit],
    );

    let total = rows[0]?.total_count ?? 0;
    if (rows.length === 0 && page > 1) {
      // Page past the end: the window count is not available, ask for it directly.
      const { rows: c } = await pool.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM repos r WHERE ($1::varchar IS NULL OR r.language = $1)',
        [language],
      );
      total = c[0]?.count ?? 0;
    }

    ok(res, {
      repos:      rows.map(toRepoSummary),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }),
);

// ─── GET /api/repos/search ────────────────────────────────────────────────────
// GitHub search (Redis-cached 10 min). Results already in the catalog come back with their
// catalog row (real id, DB open_issues, inCatalog: true); the rest have id '' and inCatalog: false.
// For those open_issues is GitHub's open_issues_count (which includes PRs) and updated_at is the
// time of the search, because the GitHub search mapping carries no updated_at. They have no issue-sync
// state either: github_open_issues / issues_synced_at / issues_last_error(_at) are null and
// issues_backfill_complete is false.

router.get(
  '/search',
  [
    query('q').isString().trim().isLength({ min: 1, max: 256 }).withMessage('q is required'),
    query('language').optional().isString(),
    query('page').optional().isInt({ min: 1 }).toInt(),
  ],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const q        = String(req.query.q).trim();
    const language = queryString(req.query, 'language');
    const { page } = parsePaging(req.query, { limit: 30, maxLimit: 30 });

    let result: { repos: MappedRepo[]; totalCount: number };
    try {
      result = await githubService.searchRepos(q, language, page);
    } catch (err) {
      if (err instanceof GithubHttpError && err.status === 422) {
        fail(res, 400, 'Invalid search query', 'invalid_request');
        return;
      }
      if (respondGithubError(res, err)) return;
      throw err;
    }

    const names = result.repos.map((r) => r.full_name.toLowerCase());
    const catalog = new Map<string, RepoRow>();
    if (names.length > 0) {
      const { rows } = await pool.query<RepoRow>(
        `SELECT ${REPO_COLUMNS} FROM repos r WHERE lower(r.full_name) = ANY($1::text[])`,
        [names],
      );
      for (const row of rows) catalog.set(row.full_name.toLowerCase(), row);
    }

    const searchedAt = new Date().toISOString();
    const repos = result.repos.map((g): RepoSummary => {
      const row = catalog.get(g.full_name.toLowerCase());
      if (row) return toRepoSummary(row);
      return {
        id:          '',
        owner:       g.owner,
        name:        g.name,
        full_name:   g.full_name,
        description: g.description,
        language:    g.language,
        stars:       g.stars,
        forks:       g.forks,
        open_issues: g.open_issues_count,
        github_open_issues:       null,
        issues_synced_at:         null,
        issues_backfill_complete: false,
        issues_last_error:        null,
        issues_last_error_at:     null,
        topics:      g.topics,
        github_url:  g.github_url,
        updated_at:  searchedAt,
        inCatalog:   false,
      };
    });

    ok(res, { repos, totalCount: result.totalCount });
  }),
);

// ─── GET /api/repos/watched ───────────────────────────────────────────────────

router.get(
  '/watched',
  authenticateJWT,
  handle('REPOS', async (req, res) => {
    ok(res, await listWatched(req.user!.userId));
  }),
);

// ─── POST /api/repos/watch ────────────────────────────────────────────────────
// Body: { owner, repo } — adds to the user's watch list, returns the updated list

router.post(
  '/watch',
  authenticateJWT,
  [
    body('owner').isString().matches(GITHUB_NAME_RE).withMessage('owner is required'),
    body('repo').isString().matches(GITHUB_NAME_RE).withMessage('repo is required'),
  ],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const { owner, repo } = req.body as { owner: string; repo: string };
    const found = await findRepo(owner, repo);
    if (!found) {
      fail(res, 404, 'Repo not found in catalog — open it first via GET /api/repos/:owner/:repo', 'repo_not_found');
      return;
    }

    await pool.query(
      `INSERT INTO watched_repos (user_id, repo_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, repo_id) DO NOTHING`,
      [req.user!.userId, found.id],
    );

    ok(res, await listWatched(req.user!.userId));
  }),
);

// ─── DELETE /api/repos/watch/:repoId ─────────────────────────────────────────

router.delete(
  '/watch/:repoId',
  authenticateJWT,
  [param('repoId').isUUID().withMessage('repoId must be a valid UUID')],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const { repoId } = req.params as { repoId: string };
    await pool.query(
      'DELETE FROM watched_repos WHERE user_id = $1 AND repo_id = $2',
      [req.user!.userId, repoId],
    );
    ok(res, { message: 'Repo unwatched' });
  }),
);

// ─── GET /api/repos/:owner/:repo ──────────────────────────────────────────────
// DB read with case-insensitive lookup. On a miss it makes ONE GitHub call and upserts the repo.
// Never syncs inline: a stale or never-synced repo just gets a deduplicated background sync job.

const DETAIL_COLUMNS = `
  ${REPO_COLUMNS},
  r.license, r.homepage, r.sync_state, r.sync_error,
  (r.sync_state IN ('pending', 'error')
     OR r.meta_synced_at IS NULL
     OR r.meta_synced_at < NOW() - INTERVAL '6 hours') AS needs_sync,
  (SELECT COALESCE(json_agg(json_build_object(
              'language',   l.language,
              'percentage', l.percentage
            ) ORDER BY l.percentage DESC, l.language), '[]'::json)
     FROM repo_languages l
    WHERE l.repo_id = r.id) AS languages,
  (SELECT COALESCE(json_agg(json_build_object(
              'github_username',   c.github_username,
              'github_avatar_url', c.github_avatar_url,
              'contributions',     c.contributions
            ) ORDER BY c.contributions DESC, c.github_username), '[]'::json)
     FROM (SELECT github_username, github_avatar_url, contributions
             FROM repo_contributors
            WHERE repo_id = r.id
            ORDER BY contributions DESC, github_username
            LIMIT 30) c) AS contributors,
  EXISTS (SELECT 1 FROM watched_repos w
           WHERE w.repo_id = r.id AND w.user_id = $2::uuid) AS watched`;

const DETAIL_BY_NAME_SQL = `SELECT ${DETAIL_COLUMNS} FROM repos r WHERE lower(r.full_name) = lower($1)`;
const DETAIL_BY_ID_SQL   = `SELECT ${DETAIL_COLUMNS} FROM repos r WHERE r.id = $1::uuid`;

interface DetailRow extends RepoRow {
  license:          string | null;
  homepage:         string | null;
  sync_state:       'pending' | 'syncing' | 'ready' | 'error';
  sync_error:       string | null;
  needs_sync:       boolean;
  languages:        { language: string; percentage: number }[];
  contributors:     { github_username: string; github_avatar_url: string | null; contributions: number }[];
  watched:          boolean;
}

router.get(
  '/:owner/:repo',
  optionalAuth,
  [ownerParam, repoParam],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };
    const userId = req.user?.userId ?? null;

    let { rows } = await pool.query<DetailRow>(DETAIL_BY_NAME_SQL, [`${owner}/${repo}`, userId]);

    if (!rows[0]) {
      // Not in the catalog yet: one GitHub call. upsertRepo matches on github_id, so a repo that was
      // renamed on GitHub updates its row in place; re-read by id rather than by the requested name.
      let data: MappedRepo;
      try {
        data = await githubService.getRepo(owner, repo);
      } catch (err) {
        if (respondGithubError(res, err)) return;
        throw err;
      }
      const { id } = await upsertRepo(data);
      ({ rows } = await pool.query<DetailRow>(DETAIL_BY_ID_SQL, [id, userId]));
    }

    const row = rows[0];
    if (!row) {
      notFound(res);
      return;
    }

    // Best-effort bookkeeping: a failure here must not fail the read.
    try {
      await pool.query(
        `UPDATE repos SET last_requested_at = NOW()
          WHERE id = $1
            AND (last_requested_at IS NULL
                 OR last_requested_at < NOW() - INTERVAL '${REQUESTED_TOUCH_INTERVAL}')`,
        [row.id],
      );
      if (row.needs_sync) {
        await enqueueRepoSync({ repoId: row.id, owner: row.owner, name: row.name, reason: 'view' });
      }
    } catch (err) {
      log.warn('REPOS', `view bookkeeping failed for ${row.full_name}: ${err instanceof Error ? err.message : String(err)}`);
    }

    ok(res, {
      ...toRepoSummary(row),
      license:          row.license,
      homepage:         row.homepage,
      languages:        row.languages,
      contributors:     row.contributors,
      sync_state:       row.sync_state,
      sync_error:       row.sync_error,
      watched:          row.watched,
    });
  }),
);

// ─── GET /api/repos/:owner/:repo/issues ───────────────────────────────────────
// DB only. state=open (default) | closed | all, optional difficulty and labels (comma separated,
// the issue must carry all of them, case-insensitive). Always GitHub-sourced issues.

const ISSUE_ORDER = {
  open:   'i.difficulty_score ASC NULLS LAST, i.created_at DESC, i.id',
  closed: 'i.closed_at DESC NULLS LAST, i.id',
  // enum order is open < closed, so open issues come first
  all:    `i.state ASC,
           CASE WHEN i.state = 'open'   THEN i.difficulty_score END ASC NULLS LAST,
           CASE WHEN i.state = 'closed' THEN i.closed_at        END DESC NULLS LAST,
           i.created_at DESC, i.id`,
} as const;
type IssueStateFilter = keyof typeof ISSUE_ORDER;

const ISSUE_COLUMNS = `
  i.id, i.external_id, i.source, i.title, i.body, i.state,
  i.labels, i.assignees, i.author_username, i.author_avatar_url, i.github_url,
  i.difficulty_score, i.difficulty_label, i.complexity_score, i.churn_score, i.loc_affected,
  i.comment_count, i.created_at, i.updated_at, i.closed_at`;

router.get(
  '/:owner/:repo/issues',
  [
    ownerParam,
    repoParam,
    query('state').optional().isIn(['open', 'closed', 'all']),
    query('difficulty').optional().isIn(DIFFICULTIES),
    query('labels').optional().isString().isLength({ max: 500 }),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };
    const state      = (queryString(req.query, 'state') ?? 'open') as IssueStateFilter;
    const difficulty = queryString(req.query, 'difficulty');
    const labels     = (queryString(req.query, 'labels') ?? '')
      .split(',')
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, MAX_LABEL_FILTERS);
    const { page, limit } = parsePaging(req.query, { limit: 20, maxLimit: 100 });

    const found = await findRepo(owner, repo);
    if (!found) {
      notFound(res);
      return;
    }

    const params: unknown[] = [found.id];
    const where = [`i.repo_id = $1`, `i.source = 'github'`];
    if (state !== 'all') {
      params.push(state);
      where.push(`i.state = $${params.length}::issue_state_enum`);
    }
    if (difficulty) {
      params.push(difficulty);
      where.push(`i.difficulty_label = $${params.length}::difficulty_label_enum`);
    }
    if (labels.length > 0) {
      params.push(labels);
      where.push(
        `NOT EXISTS (
           SELECT 1 FROM unnest($${params.length}::text[]) AS want(name)
            WHERE NOT EXISTS (
              SELECT 1 FROM jsonb_array_elements(i.labels) lbl
               WHERE lower(lbl->>'name') = want.name))`,
      );
    }
    const whereSql = where.join(' AND ');

    const [list, count] = await Promise.all([
      pool.query(
        `SELECT ${ISSUE_COLUMNS}
           FROM issues i
          WHERE ${whereSql}
          ORDER BY ${ISSUE_ORDER[state]}
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, (page - 1) * limit],
      ),
      pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM issues i WHERE ${whereSql}`, params),
    ]);

    const total = count.rows[0]?.total ?? 0;
    ok(res, {
      issues:     list.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }),
);

// ─── GET /api/repos/:owner/:repo/contributors ─────────────────────────────────
// DB only (GitHub contributors as last synced by the worker).

router.get(
  '/:owner/:repo/contributors',
  [ownerParam, repoParam],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };
    const found = await findRepo(owner, repo);
    if (!found) {
      notFound(res);
      return;
    }

    const { rows } = await pool.query(
      `SELECT github_username, github_avatar_url, contributions
         FROM repo_contributors
        WHERE repo_id = $1
        ORDER BY contributions DESC, github_username`,
      [found.id],
    );
    ok(res, rows);
  }),
);

// ─── GET /api/repos/:owner/:repo/stats ────────────────────────────────────────

router.get(
  '/:owner/:repo/stats',
  [ownerParam, repoParam],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };
    const found = await findRepo(owner, repo);
    if (!found) {
      notFound(res);
      return;
    }

    // Canonical owner/name from the catalog so the stats cache key does not depend on URL casing.
    ok(res, await getRepoStats(found.owner, found.name));
  }),
);

// ─── POST /api/repos/:owner/:repo/refresh ─────────────────────────────────────
// Queues a manual, high-priority sync. Throttled per repo: one accepted refresh every 5 minutes.

router.post(
  '/:owner/:repo/refresh',
  authenticateJWT,
  [ownerParam, repoParam],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };
    const found = await findRepo(owner, repo);
    if (!found) {
      notFound(res);
      return;
    }

    const throttleKey = `repo:refresh:${found.id}`;
    try {
      const redis = await getRedis();
      const acquired = await redis.set(throttleKey, '1', { NX: true, EX: REFRESH_THROTTLE_SEC });
      if (acquired === null) {
        ok(res, { queued: false });
        return;
      }

      const { queued } = await enqueueRepoSync(
        { repoId: found.id, owner: found.owner, name: found.name, reason: 'manual' },
        { priority: 1 },
      );
      if (!queued) {
        // Nothing was queued (a sync is already in flight, or the queue is down): do not make the
        // user wait out the throttle for a refresh that never happened.
        await redis.del(throttleKey).catch(() => undefined);
      }
      ok(res, { queued });
    } catch (err) {
      log.warn('REPOS', `refresh for ${found.full_name} not queued: ${err instanceof Error ? err.message : String(err)}`);
      ok(res, { queued: false });
    }
  }),
);

// ─── GET /api/repos/:owner/:repo/activity ─────────────────────────────────────
// Weekly commit activity for the past year (GitHub API, Redis-cached 1 hr)

router.get(
  '/:owner/:repo/activity',
  [ownerParam, repoParam],
  handle('REPOS', async (req, res) => {
    if (!validate(req, res)) return;

    const { owner, repo } = req.params as { owner: string; repo: string };
    try {
      ok(res, await githubService.getRepoCommitActivity(owner, repo));
    } catch (err) {
      if (respondGithubError(res, err)) return;
      throw err;
    }
  }),
);

export default router;
