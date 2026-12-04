import { pool } from '../db/client';
import { cachedStats } from '../lib/statsCache';
import { HttpError } from '../lib/routeUtils';
import { DIFFICULTIES, type Difficulty } from '../config/scoring';
import { COLLEGE_SLUG, requireViewableGroup } from './groupService';
import {
  computeWindow,
  getUserGroupRanks,
  periodStart,
  type Pagination,
  type Period,
  type PublicUser,
} from './leaderboardService';

export type ContributionStatus = 'counted' | 'excluded' | 'capped' | 'revoked' | 'superseded';
export const CONTRIBUTION_STATUSES: readonly ContributionStatus[] = [
  'counted', 'excluded', 'capped', 'revoked', 'superseded',
];

export type ActivityBucket = 'day' | 'week' | 'month';
export const ACTIVITY_BUCKETS: readonly ActivityBucket[] = ['day', 'week', 'month'];

const STATS_TTL_SEC = 60;

// ─── Types (HTTP contract, section 4) ─────────────────────────────────────────

export interface SyncInfo {
  state:        'pending' | 'syncing' | 'ok' | 'error' | 'not_connected';
  lastSyncedAt: string | null;
  nextSyncAt:   string | null;
  error:        string | null;
}

export interface UserStats {
  user: PublicUser;
  totals: {
    points:              number;
    mergedPrs:           number;
    reposContributed:    number;
    catalogIssuesSolved: number;
    firstAt:             string | null;
    lastAt:              string | null;
  };
  streak: { current: number; longest: number };
  breakdown: {
    byDifficulty: Record<Difficulty, number>;
    byStatus:     Record<ContributionStatus, number>;
  };
  ranks: {
    group:  { slug: string; name: string; kind: string };
    rank:   number | null;
    total:  number;
    points: number;
  }[];
  sync: SyncInfo;
}

export interface Contribution {
  id:              string;
  prUrl:           string | null;
  prNumber:        number;
  title:           string | null;
  repo:            { fullName: string; stars: number; language: string | null; inCatalog: boolean };
  mergedAt:        string;
  additions:       number;
  deletions:       number;
  basePoints:      number;
  bonusPoints:     number;
  points:          number;
  status:          ContributionStatus;
  exclusionReason: string | null;
  linkedIssue:     { id: string; title: string; difficulty: Difficulty | null; number: number } | null;
  source:          'github_sync' | 'legacy_resolve';
}

/** Repo "recent" feed items also say who made the contribution (extra field vs. the base contract). */
export interface RepoContribution extends Contribution {
  user: PublicUser;
}

export interface ContributionsPage {
  items:      Contribution[];
  pagination: Pagination;
}

export interface ActivityResponse {
  bucket: ActivityBucket;
  points: { bucket: string; prs: number; points: number }[];
}

export interface UserRepoStat {
  fullName:     string;
  stars:        number;
  language:     string | null;
  prs:          number;
  points:       number;
  lastMergedAt: string;
}

export interface StatsOverview {
  members:          number;
  competing:        number;
  mergedPrs:        number;
  pointsAwarded:    number;
  reposContributed: number;
  topLanguages:     { language: string; prs: number }[];
}

export interface RepoStats {
  issues:    { open: number; closed: number; byDifficulty: Record<Difficulty, number> };
  community: { members: number; prs: number; points: number };
  recent:    RepoContribution[];
}

// ─── Errors & helpers ─────────────────────────────────────────────────────────

export class UserNotFoundError extends HttpError {
  constructor() {
    super(404, 'User not found', 'user_not_found');
  }
}

function toIso(d: Date | string | null | undefined): string | null {
  if (d === null || d === undefined) return null;
  return (d instanceof Date ? d : new Date(d)).toISOString();
}

function emptyDifficultyRecord(): Record<Difficulty, number> {
  return { easy: 0, medium: 0, hard: 0, expert: 0 };
}

function paginate(page: number, limit: number, total: number): Pagination {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

// ─── User resolution ──────────────────────────────────────────────────────────

/** Either the internal user id or a GitHub username (case-insensitive). */
export type UserRef = { userId: string } | { username: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResolvedUser {
  id:   string;
  user: PublicUser;
  sync: SyncInfo;
  /** The viewer-visible sync error is only shown to the user themself. */
  syncError: string | null;
}

const USER_SELECT = `
  SELECT u.id,
         COALESCE(ga.login, u.github_username, '')    AS username,
         u.full_name,
         COALESCE(ga.avatar_url, u.github_avatar_url) AS avatar_url,
         u.branch::text                               AS branch,
         u.year::text                                 AS year,
         (ga.user_id IS NOT NULL)                     AS connected,
         ga.sync_state, ga.token_status, ga.last_synced_at, ga.next_sync_at, ga.last_error
  FROM users u
  LEFT JOIN github_accounts ga ON ga.user_id = u.id
`;

function normalizeRef(ref: UserRef | string): UserRef {
  if (typeof ref !== 'string') return ref;
  return UUID_RE.test(ref) ? { userId: ref } : { username: ref };
}

function mapResolvedUser(r: Record<string, unknown>): ResolvedUser {
  let sync: SyncInfo;
  let syncError: string | null = null;
  if (!r.connected) {
    sync = { state: 'not_connected', lastSyncedAt: null, nextSyncAt: null, error: null };
  } else {
    const tokenInvalid = r.token_status === 'invalid';
    syncError = tokenInvalid
      ? 'GitHub token is no longer valid. Reconnect GitHub to resume syncing.'
      : ((r.last_error as string | null) ?? null);
    sync = {
      state:        tokenInvalid ? 'error' : (r.sync_state as SyncInfo['state']),
      lastSyncedAt: toIso(r.last_synced_at as Date | null),
      nextSyncAt:   toIso(r.next_sync_at as Date | null),
      error:        null,
    };
  }
  return {
    id: r.id as string,
    user: {
      username:  r.username as string,
      fullName:  (r.full_name as string | null) ?? null,
      avatarUrl: (r.avatar_url as string | null) ?? null,
      branch:    (r.branch as string | null) ?? null,
      year:      (r.year as string | null) ?? null,
    },
    sync,
    syncError,
  };
}

/** Finds a user by id, or by lower(users.github_username) (then lower(github_accounts.login)). */
export async function resolveUser(ref: UserRef | string): Promise<ResolvedUser | null> {
  const r = normalizeRef(ref);

  if ('userId' in r) {
    if (!UUID_RE.test(r.userId)) return null;
    const { rows } = await pool.query(`${USER_SELECT} WHERE u.id = $1`, [r.userId]);
    return rows[0] ? mapResolvedUser(rows[0]) : null;
  }

  const byName = await pool.query(
    `${USER_SELECT} WHERE lower(u.github_username) = lower($1) LIMIT 1`,
    [r.username],
  );
  if (byName.rows[0]) return mapResolvedUser(byName.rows[0]);

  const byLogin = await pool.query(
    `${USER_SELECT} WHERE lower(ga.login) = lower($1) LIMIT 1`,
    [r.username],
  );
  return byLogin.rows[0] ? mapResolvedUser(byLogin.rows[0]) : null;
}

async function requireUser(ref: UserRef | string): Promise<ResolvedUser> {
  const user = await resolveUser(ref);
  if (!user) throw new UserNotFoundError();
  return user;
}

// ─── Streaks ──────────────────────────────────────────────────────────────────

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * Consecutive-UTC-day streaks from the sorted, distinct 'YYYY-MM-DD' days that have a counted PR.
 * `current` is the run ending today or yesterday (so a streak survives until the end of the day
 * after the last contribution); `longest` is the longest run ever.
 */
export function computeStreaks(days: string[], now: Date = new Date()): { current: number; longest: number } {
  if (days.length === 0) return { current: 0, longest: 0 };

  const nums = [...new Set(days.map(dayNumber))].sort((a, b) => a - b);

  let longest = 1;
  let run = 1;
  for (let i = 1; i < nums.length; i++) {
    run = nums[i] === nums[i - 1] + 1 ? run + 1 : 1;
    if (run > longest) longest = run;
  }

  const today = Math.floor(now.getTime() / 86_400_000);
  const last = nums[nums.length - 1];
  let current = 0;
  if (last === today || last === today - 1) {
    current = 1;
    for (let i = nums.length - 1; i > 0 && nums[i] - 1 === nums[i - 1]; i--) current++;
  }
  return { current, longest };
}

// ─── getUserStats ─────────────────────────────────────────────────────────────

export const USER_TOTALS_SQL = `
  SELECT COALESCE(SUM(c.points), 0)                                                          AS points,
         COUNT(*) FILTER (WHERE c.status = 'counted')                                        AS merged_prs,
         COUNT(DISTINCT lower(c.repo_full_name)) FILTER (WHERE c.status = 'counted')         AS repos,
         COUNT(*) FILTER (WHERE c.status = 'counted' AND c.bonus_points > 0)                 AS catalog_issues,
         MIN(c.merged_at) FILTER (WHERE c.status = 'counted')                                AS first_at,
         MAX(c.merged_at) FILTER (WHERE c.status = 'counted')                                AS last_at,
         COUNT(*) FILTER (WHERE c.status = 'counted' AND c.bonus_points > 0 AND c.bonus_difficulty = 'easy')   AS easy,
         COUNT(*) FILTER (WHERE c.status = 'counted' AND c.bonus_points > 0 AND c.bonus_difficulty = 'medium') AS medium,
         COUNT(*) FILTER (WHERE c.status = 'counted' AND c.bonus_points > 0 AND c.bonus_difficulty = 'hard')   AS hard,
         COUNT(*) FILTER (WHERE c.status = 'counted' AND c.bonus_points > 0 AND c.bonus_difficulty = 'expert') AS expert,
         COUNT(*) FILTER (WHERE c.status = 'counted')    AS st_counted,
         COUNT(*) FILTER (WHERE c.status = 'excluded')   AS st_excluded,
         COUNT(*) FILTER (WHERE c.status = 'capped')     AS st_capped,
         COUNT(*) FILTER (WHERE c.status = 'revoked')    AS st_revoked,
         COUNT(*) FILTER (WHERE c.status = 'superseded') AS st_superseded
  FROM contributions c
  WHERE c.user_id = $1
    AND ($2::timestamptz IS NULL OR c.merged_at >= $2::timestamptz)
`;

export const USER_STREAK_DAYS_SQL = `
  SELECT to_char(d.day, 'YYYY-MM-DD') AS day
  FROM (
    SELECT DISTINCT (c.merged_at AT TIME ZONE 'UTC')::date AS day
    FROM contributions c
    WHERE c.user_id = $1 AND c.status = 'counted'
  ) d
  ORDER BY d.day
`;

export interface GetUserStatsOptions {
  /** When the viewer is the user themself, the raw sync error message is included. */
  viewerId?: string | null;
}

/**
 * Stats for one user. `period` filters totals and breakdowns (UTC week / month / all-time);
 * streaks and ranks are always all-time. Throws UserNotFoundError (404).
 */
export async function getUserStats(
  ref: UserRef | string,
  period: Period = 'all',
  opts: GetUserStatsOptions = {},
): Promise<UserStats> {
  const resolved = await requireUser(ref);
  const from = periodStart(period);

  const [totalsRes, daysRes, ranks] = await Promise.all([
    pool.query(USER_TOTALS_SQL, [resolved.id, from ? from.toISOString() : null]),
    pool.query(USER_STREAK_DAYS_SQL, [resolved.id]),
    getUserGroupRanks(resolved.id),
  ]);

  const t = totalsRes.rows[0] as Record<string, unknown>;
  const byDifficulty = emptyDifficultyRecord();
  for (const d of DIFFICULTIES) byDifficulty[d] = Number(t[d]);

  const sync: SyncInfo = { ...resolved.sync };
  if (opts.viewerId && opts.viewerId === resolved.id) sync.error = resolved.syncError;

  return {
    user: resolved.user,
    totals: {
      points:              Number(t.points),
      mergedPrs:           Number(t.merged_prs),
      reposContributed:    Number(t.repos),
      catalogIssuesSolved: Number(t.catalog_issues),
      firstAt:             toIso(t.first_at as Date | null),
      lastAt:              toIso(t.last_at as Date | null),
    },
    streak: computeStreaks(daysRes.rows.map((r) => r.day as string)),
    breakdown: {
      byDifficulty,
      byStatus: {
        counted:    Number(t.st_counted),
        excluded:   Number(t.st_excluded),
        capped:     Number(t.st_capped),
        revoked:    Number(t.st_revoked),
        superseded: Number(t.st_superseded),
      },
    },
    ranks: ranks.map((r) => ({ group: r.group, rank: r.rank, total: r.total, points: r.points })),
    sync,
  };
}

/** Where the user stands in every group they belong to (all-time). */
export async function getUserRankList(ref: UserRef | string): Promise<UserStats['ranks']> {
  const resolved = await requireUser(ref);
  const ranks = await getUserGroupRanks(resolved.id);
  return ranks.map((r) => ({ group: r.group, rank: r.rank, total: r.total, points: r.points }));
}

/** Sync status of the user's GitHub account ('not_connected' without one). Includes the error text. */
export async function getUserSyncInfo(userId: string): Promise<SyncInfo> {
  const resolved = await requireUser({ userId });
  return { ...resolved.sync, error: resolved.syncError };
}

// ─── Contributions ────────────────────────────────────────────────────────────

const CONTRIBUTION_COLUMNS = `
  c.id, c.pr_url, c.pr_number, c.pr_title, c.merged_at, c.additions, c.deletions,
  c.repo_full_name, c.repo_stars, c.repo_language, (c.repo_id IS NOT NULL) AS in_catalog,
  c.base_points, c.bonus_points, c.points, c.status, c.exclusion_reason, c.source,
  i.id    AS issue_id,
  i.title AS issue_title,
  COALESCE(i.difficulty_label, c.bonus_difficulty)::text AS issue_difficulty,
  CASE WHEN i.external_id ~ '^[0-9]{1,9}$' THEN i.external_id::int END AS issue_number
`;

function mapContribution(r: Record<string, unknown>): Contribution {
  return {
    id:       r.id as string,
    prUrl:    (r.pr_url as string | null) ?? null,
    prNumber: Number(r.pr_number),
    title:    (r.pr_title as string | null) ?? null,
    repo: {
      fullName:  r.repo_full_name as string,
      stars:     Number(r.repo_stars),
      language:  (r.repo_language as string | null) ?? null,
      inCatalog: Boolean(r.in_catalog),
    },
    mergedAt:        toIso(r.merged_at as Date) as string,
    additions:       Number(r.additions),
    deletions:       Number(r.deletions),
    basePoints:      Number(r.base_points),
    bonusPoints:     Number(r.bonus_points),
    points:          Number(r.points),
    status:          r.status as ContributionStatus,
    exclusionReason: (r.exclusion_reason as string | null) ?? null,
    linkedIssue: r.issue_id
      ? {
          id:         r.issue_id as string,
          title:      r.issue_title as string,
          difficulty: (r.issue_difficulty as Difficulty | null) ?? null,
          number:     r.issue_number === null || r.issue_number === undefined ? 0 : Number(r.issue_number),
        }
      : null,
    source: r.source as Contribution['source'],
  };
}

export interface GetUserContributionsOptions {
  page:    number;
  limit:   number;
  status?: ContributionStatus;
  /** Repo full name ("owner/name"), case-insensitive. */
  repo?:   string;
}

export const USER_CONTRIBUTIONS_SQL = `
  SELECT ${CONTRIBUTION_COLUMNS}
  FROM contributions c
  LEFT JOIN issues i ON i.id = c.linked_issue_id
  WHERE c.user_id = $1
    AND ($2::text IS NULL OR c.status = $2::text)
    AND ($3::text IS NULL OR lower(c.repo_full_name) = lower($3::text))
  ORDER BY c.merged_at DESC, c.id
  LIMIT $4 OFFSET $5
`;

export const USER_CONTRIBUTIONS_COUNT_SQL = `
  SELECT COUNT(*) AS total
  FROM contributions c
  WHERE c.user_id = $1
    AND ($2::text IS NULL OR c.status = $2::text)
    AND ($3::text IS NULL OR lower(c.repo_full_name) = lower($3::text))
`;

export async function getUserContributions(
  ref: UserRef | string,
  opts: GetUserContributionsOptions,
): Promise<ContributionsPage> {
  const resolved = await requireUser(ref);
  const { page, limit } = opts;
  const filters = [resolved.id, opts.status ?? null, opts.repo ?? null];

  const [rows, count] = await Promise.all([
    pool.query(USER_CONTRIBUTIONS_SQL, [...filters, limit, (page - 1) * limit]),
    pool.query(USER_CONTRIBUTIONS_COUNT_SQL, filters),
  ]);

  return {
    items:      rows.rows.map(mapContribution),
    pagination: paginate(page, limit, Number(count.rows[0]?.total ?? 0)),
  };
}

// ─── Activity ─────────────────────────────────────────────────────────────────

const BUCKET_MS: Record<ActivityBucket, number> = {
  day:   86_400_000,
  week:  7 * 86_400_000,
  month: 31 * 86_400_000,
};
/** Hard cap on buckets per response so a wide range can never generate a huge series. */
const MAX_BUCKETS: Record<ActivityBucket, number> = { day: 731, week: 530, month: 130 };

// Continuous series (generate_series) left-joined with the per-bucket sums, so charts have no
// holes. Bounds are aligned to whole buckets, so the first/last bucket are complete.
// $1 user id, $2 bucket (day|week|month), $3 from, $4 to.
export const USER_ACTIVITY_SQL = `
  WITH bounds AS (
    SELECT date_trunc($2::text, $3::timestamptz AT TIME ZONE 'UTC') AS s,
           date_trunc($2::text, $4::timestamptz AT TIME ZONE 'UTC') AS e
  ),
  series AS (
    SELECT generate_series(b.s, b.e, ('1 ' || $2::text)::interval) AS bucket
    FROM bounds b
  ),
  agg AS (
    SELECT date_trunc($2::text, c.merged_at AT TIME ZONE 'UTC') AS bucket,
           COUNT(*)                                             AS prs,
           COALESCE(SUM(c.points), 0)                           AS points
    FROM contributions c
    CROSS JOIN bounds b
    WHERE c.user_id = $1
      AND c.status  = 'counted'
      AND c.merged_at >= (b.s AT TIME ZONE 'UTC')
      AND c.merged_at <  ((b.e + ('1 ' || $2::text)::interval) AT TIME ZONE 'UTC')
    GROUP BY 1
  )
  SELECT to_char(s.bucket, 'YYYY-MM-DD') AS bucket,
         COALESCE(a.prs, 0)              AS prs,
         COALESCE(a.points, 0)           AS points
  FROM series s
  LEFT JOIN agg a ON a.bucket = s.bucket
  ORDER BY s.bucket
`;

export interface GetUserActivityOptions {
  bucket?: ActivityBucket;
  /** Default: 365 days before `to`. */
  from?: Date;
  /** Default: now. */
  to?: Date;
}

export async function getUserActivity(
  ref: UserRef | string,
  opts: GetUserActivityOptions = {},
): Promise<ActivityResponse> {
  const resolved = await requireUser(ref);
  const bucket = opts.bucket ?? 'week';
  const to = opts.to ?? new Date();
  let from = opts.from ?? new Date(to.getTime() - 365 * 86_400_000);

  if (from > to) throw new HttpError(400, '"from" must not be after "to"', 'invalid_request');
  const earliest = new Date(to.getTime() - MAX_BUCKETS[bucket] * BUCKET_MS[bucket]);
  if (from < earliest) from = earliest;

  const { rows } = await pool.query(USER_ACTIVITY_SQL, [
    resolved.id,
    bucket,
    from.toISOString(),
    to.toISOString(),
  ]);

  return {
    bucket,
    points: rows.map((r) => ({
      bucket: r.bucket as string,
      prs:    Number(r.prs),
      points: Number(r.points),
    })),
  };
}

// ─── Repos a user contributed to ──────────────────────────────────────────────

export const USER_REPOS_SQL = `
  SELECT (array_agg(c.repo_full_name ORDER BY c.merged_at DESC))[1] AS full_name,
         (array_agg(c.repo_stars     ORDER BY c.merged_at DESC))[1] AS stars,
         (array_agg(c.repo_language  ORDER BY c.merged_at DESC))[1] AS language,
         COUNT(*)                   AS prs,
         COALESCE(SUM(c.points), 0) AS points,
         MAX(c.merged_at)           AS last_merged_at
  FROM contributions c
  WHERE c.user_id = $1 AND c.status = 'counted'
  GROUP BY lower(c.repo_full_name)
  ORDER BY points DESC, prs DESC, last_merged_at DESC, lower(c.repo_full_name)
  LIMIT 200
`;

export async function getUserRepos(ref: UserRef | string): Promise<UserRepoStat[]> {
  const resolved = await requireUser(ref);
  const { rows } = await pool.query(USER_REPOS_SQL, [resolved.id]);
  return rows.map((r) => ({
    fullName:     r.full_name as string,
    stars:        Number(r.stars),
    language:     (r.language as string | null) ?? null,
    prs:          Number(r.prs),
    points:       Number(r.points),
    lastMergedAt: toIso(r.last_merged_at as Date) as string,
  }));
}

// ─── Overview ─────────────────────────────────────────────────────────────────

// Counted contributions of the group's competing (GitHub-connected) members within its window.
// $1 group id, $2 window start (nullable), $3 window end (nullable).
const OVERVIEW_BASE = `
  FROM contributions c
  JOIN group_members gm   ON gm.user_id = c.user_id AND gm.group_id = $1
  JOIN github_accounts ga ON ga.user_id = c.user_id
  WHERE c.status = 'counted'
    AND ($2::timestamptz IS NULL OR c.merged_at >= $2::timestamptz)
    AND ($3::timestamptz IS NULL OR c.merged_at <= $3::timestamptz)
`;

export const OVERVIEW_MEMBERS_SQL = `
  SELECT COUNT(*) AS members, COUNT(ga.user_id) AS competing
  FROM group_members gm
  LEFT JOIN github_accounts ga ON ga.user_id = gm.user_id
  WHERE gm.group_id = $1
`;

export const OVERVIEW_TOTALS_SQL = `
  SELECT COUNT(*)                                AS merged_prs,
         COALESCE(SUM(c.points), 0)              AS points_awarded,
         COUNT(DISTINCT lower(c.repo_full_name)) AS repos
  ${OVERVIEW_BASE}
`;

export const OVERVIEW_LANGUAGES_SQL = `
  SELECT c.repo_language AS language, COUNT(*) AS prs
  ${OVERVIEW_BASE}
    AND c.repo_language IS NOT NULL
  GROUP BY c.repo_language
  ORDER BY prs DESC, c.repo_language ASC
  LIMIT 6
`;

/** Aggregate numbers for a group (default: the college). Private groups need membership. */
export async function getOverview(
  groupSlug: string = COLLEGE_SLUG,
  viewerId: string | null = null,
): Promise<StatsOverview> {
  const group = await requireViewableGroup(groupSlug, viewerId);

  return cachedStats<StatsOverview>(`overview:${group.id}`, STATS_TTL_SEC, async () => {
    const win = computeWindow('all', group);
    const params = [group.id, win.from ? win.from.toISOString() : null, group.endsAt ? win.to.toISOString() : null];

    const [members, totals, languages] = await Promise.all([
      pool.query(OVERVIEW_MEMBERS_SQL, [group.id]),
      pool.query(OVERVIEW_TOTALS_SQL, params),
      pool.query(OVERVIEW_LANGUAGES_SQL, params),
    ]);

    return {
      members:          Number(members.rows[0]?.members ?? 0),
      competing:        Number(members.rows[0]?.competing ?? 0),
      mergedPrs:        Number(totals.rows[0]?.merged_prs ?? 0),
      pointsAwarded:    Number(totals.rows[0]?.points_awarded ?? 0),
      reposContributed: Number(totals.rows[0]?.repos ?? 0),
      topLanguages:     languages.rows.map((r) => ({ language: r.language as string, prs: Number(r.prs) })),
    };
  });
}

// ─── Repo stats ───────────────────────────────────────────────────────────────

export const REPO_ISSUES_SQL = `
  SELECT COUNT(*) FILTER (WHERE i.state = 'open')   AS open,
         COUNT(*) FILTER (WHERE i.state = 'closed') AS closed,
         COUNT(*) FILTER (WHERE i.state = 'open' AND i.difficulty_label = 'easy')   AS easy,
         COUNT(*) FILTER (WHERE i.state = 'open' AND i.difficulty_label = 'medium') AS medium,
         COUNT(*) FILTER (WHERE i.state = 'open' AND i.difficulty_label = 'hard')   AS hard,
         COUNT(*) FILTER (WHERE i.state = 'open' AND i.difficulty_label = 'expert') AS expert
  FROM issues i
  JOIN repos r ON r.id = i.repo_id
  WHERE lower(r.full_name) = lower($1) AND i.source = 'github'
`;

export const REPO_COMMUNITY_SQL = `
  SELECT COUNT(DISTINCT c.user_id)   AS members,
         COUNT(*)                    AS prs,
         COALESCE(SUM(c.points), 0)  AS points
  FROM contributions c
  WHERE lower(c.repo_full_name) = lower($1) AND c.status = 'counted'
`;

export const REPO_RECENT_SQL = `
  SELECT ${CONTRIBUTION_COLUMNS},
         COALESCE(ga.login, u.github_username, '')    AS u_username,
         u.full_name                                  AS u_full_name,
         COALESCE(ga.avatar_url, u.github_avatar_url) AS u_avatar_url,
         u.branch::text                               AS u_branch,
         u.year::text                                 AS u_year
  FROM contributions c
  JOIN users u                  ON u.id = c.user_id
  LEFT JOIN github_accounts ga  ON ga.user_id = c.user_id
  LEFT JOIN issues i            ON i.id = c.linked_issue_id
  WHERE lower(c.repo_full_name) = lower($1) AND c.status = 'counted'
  ORDER BY c.merged_at DESC, c.id
  LIMIT 10
`;

/**
 * Per-repo stats: issue counts from the catalog (GitHub-sourced issues; byDifficulty counts the
 * OPEN issues), what the community of DevQuest users did in the repo, and the 10 latest counted
 * contributions. A repo that is not in the catalog simply returns zero issue counts.
 */
export async function getRepoStats(owner: string, name: string): Promise<RepoStats> {
  const fullName = `${owner}/${name}`;

  return cachedStats<RepoStats>(`repo:${fullName.toLowerCase()}`, STATS_TTL_SEC, async () => {
    const [issues, community, recent] = await Promise.all([
      pool.query(REPO_ISSUES_SQL, [fullName]),
      pool.query(REPO_COMMUNITY_SQL, [fullName]),
      pool.query(REPO_RECENT_SQL, [fullName]),
    ]);

    const i = issues.rows[0] as Record<string, unknown>;
    const byDifficulty = emptyDifficultyRecord();
    for (const d of DIFFICULTIES) byDifficulty[d] = Number(i[d]);

    return {
      issues: { open: Number(i.open), closed: Number(i.closed), byDifficulty },
      community: {
        members: Number(community.rows[0]?.members ?? 0),
        prs:     Number(community.rows[0]?.prs ?? 0),
        points:  Number(community.rows[0]?.points ?? 0),
      },
      recent: recent.rows.map((r): RepoContribution => ({
        ...mapContribution(r),
        user: {
          username:  r.u_username as string,
          fullName:  (r.u_full_name as string | null) ?? null,
          avatarUrl: (r.u_avatar_url as string | null) ?? null,
          branch:    (r.u_branch as string | null) ?? null,
          year:      (r.u_year as string | null) ?? null,
        },
      })),
    };
  });
}
