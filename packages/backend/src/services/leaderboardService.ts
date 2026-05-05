import { pool } from '../db/client';
import { githubService } from './githubService';

// ─── Constants ────────────────────────────────────────────────────────────────

export const POINTS: Record<string, number> = {
  easy:   10,
  medium: 25,
  hard:   50,
  expert: 100,
};

// ─── Return types ─────────────────────────────────────────────────────────────

export interface LeaderboardEntry {
  rank:               number;
  full_name:          string | null;
  uid:                string | null;
  branch:             string | null;
  year:               string | null;
  github_username:    string;
  github_avatar_url:  string | null;
  total_points:       number;
  issues_resolved:    number;
  breakdown: {
    easy:   number;
    medium: number;
    hard:   number;
    expert: number;
  };
}

export interface UserRanks {
  overall:    { rank: number; total: number };
  branch:     { rank: number; total: number; branch: string | null };
  year:       { rank: number; total: number; year: string | null };
  branchYear: { rank: number; total: number };
}

export interface PaginatedLeaderboard {
  entries:    LeaderboardEntry[];
  total:      number;
  page:       number;
  totalPages: number;
}

// ─── Shared SQL fragments ────────────────────────────────────────────────────

const SELECT_ENTRIES = `
  SELECT
    RANK() OVER (ORDER BY COALESCE(SUM(ls.points_earned), 0) DESC) AS rank,
    u.full_name,
    u.uid,
    u.branch,
    u.year,
    u.github_username,
    u.github_avatar_url,
    COALESCE(SUM(ls.points_earned), 0)                                        AS total_points,
    COUNT(ls.id)                                                               AS issues_resolved,
    COUNT(ls.id) FILTER (WHERE i.difficulty_label = 'easy')                   AS easy,
    COUNT(ls.id) FILTER (WHERE i.difficulty_label = 'medium')                 AS medium,
    COUNT(ls.id) FILTER (WHERE i.difficulty_label = 'hard')                   AS hard,
    COUNT(ls.id) FILTER (WHERE i.difficulty_label = 'expert')                 AS expert
  FROM users u
  LEFT JOIN leaderboard_scores ls ON ls.user_id = u.id
  LEFT JOIN issues i              ON i.id       = ls.issue_id
  WHERE u.profile_complete = TRUE
`;

const GROUP_ORDER = `
  GROUP BY u.id
  ORDER BY total_points DESC
`;

function mapEntries(rows: Record<string, unknown>[]): LeaderboardEntry[] {
  return rows.map((r, idx) => ({
    rank:              Number(r.rank ?? idx + 1),
    full_name:         r.full_name as string | null,
    uid:               r.uid       as string | null,
    branch:            r.branch    as string | null,
    year:              r.year      as string | null,
    github_username:   r.github_username  as string,
    github_avatar_url: r.github_avatar_url as string | null,
    total_points:      Number(r.total_points),
    issues_resolved:   Number(r.issues_resolved),
    breakdown: {
      easy:   Number(r.easy),
      medium: Number(r.medium),
      hard:   Number(r.hard),
      expert: Number(r.expert),
    },
  }));
}

async function paginate(
  whereExtra: string,
  params: unknown[],
  page: number,
  limit: number,
): Promise<PaginatedLeaderboard> {
  const offset = (page - 1) * limit;

  // Total distinct users matching the filter
  const countSql = `
    SELECT COUNT(*) AS total
    FROM users u
    WHERE u.profile_complete = TRUE ${whereExtra ? `AND ${whereExtra}` : ''}
  `;
  const { rows: countRows } = await pool.query(countSql, params);
  const total = Number(countRows[0].total);

  // Ranked page
  const dataSql = `
    SELECT * FROM (
      ${SELECT_ENTRIES}
      ${whereExtra ? `AND ${whereExtra}` : ''}
      ${GROUP_ORDER}
    ) ranked
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}
  `;
  const { rows } = await pool.query(dataSql, [...params, limit, offset]);

  return {
    entries:    mapEntries(rows),
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

// ─── Public methods ───────────────────────────────────────────────────────────

export async function getOverallLeaderboard(
  page = 1,
  limit = 20,
): Promise<PaginatedLeaderboard> {
  return paginate('', [], page, limit);
}

export async function getBranchLeaderboard(
  branch: 'CE' | 'CSE' | 'EXTC',
  page = 1,
  limit = 20,
): Promise<PaginatedLeaderboard> {
  return paginate('u.branch = $1', [branch], page, limit);
}

export async function getYearLeaderboard(
  year: 'FE' | 'SE' | 'TE' | 'BE',
  page = 1,
  limit = 20,
): Promise<PaginatedLeaderboard> {
  return paginate('u.year = $1', [year], page, limit);
}

export async function getBranchYearLeaderboard(
  branch: 'CE' | 'CSE' | 'EXTC',
  year:   'FE' | 'SE' | 'TE' | 'BE',
  page  = 1,
  limit = 20,
): Promise<PaginatedLeaderboard> {
  return paginate('u.branch = $1 AND u.year = $2', [branch, year], page, limit);
}

export async function getUserRanks(userId: string): Promise<UserRanks> {
  // Fetch user's branch + year first
  const { rows: userRows } = await pool.query(
    'SELECT branch, year FROM users WHERE id = $1',
    [userId],
  );
  const user = userRows[0] as { branch: string | null; year: string | null } | undefined;
  const branch = user?.branch ?? null;
  const year   = user?.year   ?? null;

  // Single query: compute rank and total in each category using subqueries
  const sql = `
    WITH scored AS (
      SELECT
        u.id,
        u.branch,
        u.year,
        COALESCE(SUM(ls.points_earned), 0) AS pts
      FROM users u
      LEFT JOIN leaderboard_scores ls ON ls.user_id = u.id
      WHERE u.profile_complete = TRUE
      GROUP BY u.id
    ),
    overall_rank AS (
      SELECT id, RANK() OVER (ORDER BY pts DESC) AS rank, COUNT(*) OVER () AS total
      FROM scored
    ),
    branch_rank AS (
      SELECT id, RANK() OVER (ORDER BY pts DESC) AS rank, COUNT(*) OVER () AS total
      FROM scored
      WHERE branch = $2
    ),
    year_rank AS (
      SELECT id, RANK() OVER (ORDER BY pts DESC) AS rank, COUNT(*) OVER () AS total
      FROM scored
      WHERE year = $3
    ),
    branch_year_rank AS (
      SELECT id, RANK() OVER (ORDER BY pts DESC) AS rank, COUNT(*) OVER () AS total
      FROM scored
      WHERE branch = $2 AND year = $3
    )
    SELECT
      COALESCE(o.rank,  1) AS overall_rank,
      COALESCE(o.total, 0) AS overall_total,
      COALESCE(b.rank,  1) AS branch_rank,
      COALESCE(b.total, 0) AS branch_total,
      COALESCE(y.rank,  1) AS year_rank,
      COALESCE(y.total, 0) AS year_total,
      COALESCE(by2.rank,  1) AS by_rank,
      COALESCE(by2.total, 0) AS by_total
    FROM overall_rank o
    LEFT JOIN branch_rank      b   ON b.id   = o.id
    LEFT JOIN year_rank        y   ON y.id   = o.id
    LEFT JOIN branch_year_rank by2 ON by2.id = o.id
    WHERE o.id = $1
  `;

  const { rows } = await pool.query(sql, [userId, branch, year]);

  // User may have no scores yet — default to rank 1 / total 0
  const r = rows[0] as Record<string, unknown> | undefined;

  return {
    overall:    { rank: Number(r?.overall_rank ?? 1), total: Number(r?.overall_total ?? 0) },
    branch:     { rank: Number(r?.branch_rank  ?? 1), total: Number(r?.branch_total  ?? 0), branch },
    year:       { rank: Number(r?.year_rank    ?? 1), total: Number(r?.year_total    ?? 0), year },
    branchYear: { rank: Number(r?.by_rank      ?? 1), total: Number(r?.by_total      ?? 0) },
  };
}

function parsePullRequestUrl(url: string): { owner: string; repo: string; pullNumber: number } | null {
  try {
    const normalized = url.trim().startsWith('http') ? url.trim() : `https://${url.trim()}`;
    const u = new URL(normalized);
    if (u.hostname !== 'github.com') return null;
    const parts = u.pathname.split('/').filter(Boolean); // [owner, repo, 'pull', number]
    if (parts.length < 4 || parts[2] !== 'pull') return null;
    const pullNumber = parseInt(parts[3], 10);
    if (isNaN(pullNumber)) return null;
    return { owner: parts[0], repo: parts[1], pullNumber };
  } catch {
    return null;
  }
}

export async function resolveIssue(
  userId:  string,
  issueId: string,
  prUrl?:  string,
): Promise<{ points_earned: number; already_resolved: boolean }> {
  if (!prUrl) throw new Error('PR URL is required');

  const prInfo = parsePullRequestUrl(prUrl);
  if (!prInfo) throw new Error('Invalid Pull Request URL');

  // Fetch user's github username
  const { rows: userRows } = await pool.query(
    'SELECT github_username FROM users WHERE id = $1',
    [userId],
  );
  if (!userRows[0]) throw new Error('User not found');
  const userGithubUsername = userRows[0].github_username;

  // Fetch issue difficulty, issue number, and its repo full_name together
  const { rows: issueRows } = await pool.query(
    `SELECT i.difficulty_label, i.external_id, r.full_name AS repo_full_name
     FROM issues i
     JOIN repos r ON r.id = i.repo_id
     WHERE i.id = $1`,
    [issueId],
  );
  if (!issueRows[0]) throw new Error('Issue not found');

  const label         = issueRows[0].difficulty_label as string | null;
  const issueNumber   = issueRows[0].external_id      as string;
  const issueRepoName = issueRows[0].repo_full_name   as string;
  const points        = label ? (POINTS[label] ?? 0) : 0;

  // Verify PR against GitHub
  let pr: { author: string; merged: boolean; body: string | null; repoFullName: string };
  try {
    pr = await githubService.getPullRequest(prInfo.owner, prInfo.repo, prInfo.pullNumber);
  } catch {
    throw new Error('Failed to fetch Pull Request from GitHub API');
  }

  // Check 1 — authored by the submitting user
  if (pr.author.toLowerCase() !== userGithubUsername.toLowerCase()) {
    throw new Error(`Verification failed: This PR was raised by @${pr.author}, but you are @${userGithubUsername}`);
  }

  // Check 2 — PR must be merged (maintainer approved it)
  if (!pr.merged) {
    throw new Error('Verification failed: The PR has not been merged yet');
  }

  // Check 3 — PR must target the same repo as the issue
  if (pr.repoFullName.toLowerCase() !== issueRepoName.toLowerCase()) {
    throw new Error(`Verification failed: The PR is in ${pr.repoFullName} but the issue belongs to ${issueRepoName}`);
  }

  // Check 4 — PR body must reference the issue number via a closing keyword
  const closingPattern = new RegExp(
    `(close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+#${issueNumber}\\b`,
    'i',
  );
  if (!pr.body || !closingPattern.test(pr.body)) {
    throw new Error(`Verification failed: The PR description must contain a closing keyword referencing #${issueNumber} (e.g. "closes #${issueNumber}")`);
  }

  // Upsert — no-op if already resolved by this user
  const { rows } = await pool.query(
    `INSERT INTO leaderboard_scores (user_id, issue_id, points_earned, pr_url)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, issue_id) DO NOTHING
     RETURNING id`,
    [userId, issueId, points, prUrl],
  );

  return {
    points_earned:    points,
    already_resolved: rows.length === 0,
  };
}
