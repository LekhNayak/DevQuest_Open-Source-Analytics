import { pool } from '../db/client';
import { cachedStats } from '../lib/statsCache';
import { DIFFICULTIES, POINTS, type Difficulty } from '../config/scoring';
import {
  COLLEGE_SLUG,
  branchGroupSlug,
  comboGroupSlug,
  getGroupBySlug,
  requireViewableGroup,
  sortGroups,
  yearGroupSlug,
  type GroupRef,
  type GroupRow,
} from './groupService';

// Back-compat: POINTS used to live here.
export { POINTS };

const LEADERBOARD_TTL_SEC = 60;

// ─── Types (HTTP contract, section 4) ─────────────────────────────────────────

export type Period = 'week' | 'month' | 'all';

export const PERIODS: readonly Period[] = ['week', 'month', 'all'];

export interface Pagination {
  page:       number;
  limit:      number;
  total:      number;
  totalPages: number;
}

export interface PublicUser {
  username:  string;
  fullName:  string | null;
  avatarUrl: string | null;
  branch:    string | null;
  year:      string | null;
}

export interface LeaderboardEntry {
  /** null when points = 0 (the UI shows a dash). */
  rank:               number | null;
  user:               PublicUser;
  points:             number;
  mergedPrs:          number;
  catalogIssues:      number;
  breakdown:          Record<Difficulty, number>;
  lastContributionAt: string | null;
}

export interface LeaderboardMe {
  entry:  LeaderboardEntry | null;
  reason: 'github_not_connected' | 'not_a_member' | 'no_points' | null;
}

export interface LeaderboardResponse {
  group:      GroupRef;
  period:     Period;
  window:     { from: string | null; to: string };
  entries:    LeaderboardEntry[];
  pagination: Pagination;
  /** null for anonymous viewers. */
  me:         LeaderboardMe | null;
}

export interface GroupRank {
  group:    GroupRef;
  /** RANK() among competing members by points (ties share a rank); null when points = 0. */
  rank:     number | null;
  /** Competing members (GitHub connected) in the group. */
  total:    number;
  /** How many of them have at least one point. */
  positive: number;
  points:   number;
}

// ─── Windows ──────────────────────────────────────────────────────────────────

/** Start of the current UTC week (Monday 00:00) / month (1st 00:00); null for all-time. */
export function periodStart(period: Period, now: Date = new Date()): Date | null {
  if (period === 'all') return null;
  const day = period === 'month' ? 1 : now.getUTCDate();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day));
  if (period === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

export interface ScoreWindow {
  from: Date | null;
  to:   Date;
}

/** The period window clamped by the group's own starts_at / ends_at. */
export function computeWindow(
  period: Period,
  group: Pick<GroupRow, 'startsAt' | 'endsAt'>,
  now: Date = new Date(),
): ScoreWindow {
  const start = periodStart(period, now);
  let from: Date | null = start;
  if (group.startsAt && (!from || group.startsAt > from)) from = group.startsAt;
  const to = group.endsAt && group.endsAt < now ? group.endsAt : now;
  return { from, to };
}

// ─── Core ranked query ────────────────────────────────────────────────────────

// Members are the group's GitHub-connected users (only they compete); counted contributions
// inside the window are aggregated per member. Rank is RANK() by points, null at zero points.
// Parameters: $1 group id, $2 window start (nullable), $3 window end.
const RANKED_CTE = `
  WITH members AS (
    SELECT u.id AS user_id,
           COALESCE(ga.login, u.github_username, '')      AS username,
           u.full_name,
           u.uid,
           COALESCE(ga.avatar_url, u.github_avatar_url)   AS avatar_url,
           u.branch::text                                 AS branch,
           u.year::text                                   AS year
    FROM group_members gm
    JOIN users u            ON u.id       = gm.user_id
    JOIN github_accounts ga ON ga.user_id = u.id
    WHERE gm.group_id = $1
  ),
  agg AS (
    SELECT m.user_id, m.username, m.full_name, m.uid, m.avatar_url, m.branch, m.year,
           COALESCE(SUM(c.points), 0)                                                      AS points,
           COUNT(c.id)                                                                     AS merged_prs,
           COUNT(c.id) FILTER (WHERE c.bonus_points > 0)                                   AS catalog_issues,
           COUNT(c.id) FILTER (WHERE c.bonus_points > 0 AND c.bonus_difficulty = 'easy')   AS easy,
           COUNT(c.id) FILTER (WHERE c.bonus_points > 0 AND c.bonus_difficulty = 'medium') AS medium,
           COUNT(c.id) FILTER (WHERE c.bonus_points > 0 AND c.bonus_difficulty = 'hard')   AS hard,
           COUNT(c.id) FILTER (WHERE c.bonus_points > 0 AND c.bonus_difficulty = 'expert') AS expert,
           MAX(c.merged_at)                                                                AS last_at
    FROM members m
    LEFT JOIN contributions c
           ON c.user_id = m.user_id
          AND c.status  = 'counted'
          AND ($2::timestamptz IS NULL OR c.merged_at >= $2::timestamptz)
          AND ($3::timestamptz IS NULL OR c.merged_at <= $3::timestamptz)
    GROUP BY m.user_id, m.username, m.full_name, m.uid, m.avatar_url, m.branch, m.year
  ),
  ranked AS (
    SELECT agg.*,
           CASE WHEN agg.points > 0 THEN RANK() OVER (ORDER BY agg.points DESC) END AS rank,
           COUNT(*) OVER ()                                                         AS total,
           COUNT(*) FILTER (WHERE agg.points > 0) OVER ()                           AS positive
    FROM agg
  )
`;

const RANKED_COLUMNS = `
  user_id, username, full_name, uid, avatar_url, branch, year,
  points, merged_prs, catalog_issues, easy, medium, hard, expert, last_at,
  rank, total, positive
`;

/** Page order: points, then PRs, then who got there first, then id so ties never reshuffle. */
const RANKED_ORDER = `ORDER BY points DESC, merged_prs DESC, last_at ASC NULLS LAST, user_id ASC`;

export const LEADERBOARD_PAGE_SQL = `${RANKED_CTE}
  SELECT ${RANKED_COLUMNS} FROM ranked ${RANKED_ORDER} LIMIT $4 OFFSET $5`;

export const LEADERBOARD_USER_SQL = `${RANKED_CTE}
  SELECT ${RANKED_COLUMNS} FROM ranked WHERE user_id = $4`;

export const LEADERBOARD_TOTAL_SQL = `
  SELECT COUNT(*) AS total
  FROM group_members gm
  JOIN github_accounts ga ON ga.user_id = gm.user_id
  WHERE gm.group_id = $1`;

interface RankedRow {
  user_id:        string;
  username:       string;
  full_name:      string | null;
  uid:            string | null;
  avatar_url:     string | null;
  branch:         string | null;
  year:           string | null;
  points:         number;
  merged_prs:     number;
  catalog_issues: number;
  easy:           number;
  medium:         number;
  hard:           number;
  expert:         number;
  last_at:        Date | null;
  rank:           number | null;
  total:          number;
  positive:       number;
}

// The upper bound is only needed when the group has an end date; otherwise "now" is implicit
// (and a PR merged a second ahead of this server's clock must still count).
function windowParams(group: GroupRow, win: ScoreWindow): [string, string | null, string | null] {
  return [
    group.id,
    win.from ? win.from.toISOString() : null,
    group.endsAt ? win.to.toISOString() : null,
  ];
}

async function fetchRankedPage(group: GroupRow, win: ScoreWindow, limit: number, offset: number): Promise<RankedRow[]> {
  const { rows } = await pool.query(LEADERBOARD_PAGE_SQL, [...windowParams(group, win), limit, offset]);
  return rows as RankedRow[];
}

async function fetchRankedUser(group: GroupRow, win: ScoreWindow, userId: string): Promise<RankedRow | null> {
  const { rows } = await pool.query(LEADERBOARD_USER_SQL, [...windowParams(group, win), userId]);
  return (rows[0] as RankedRow | undefined) ?? null;
}

async function countCompeting(groupId: string): Promise<number> {
  const { rows } = await pool.query(LEADERBOARD_TOTAL_SQL, [groupId]);
  return Number(rows[0]?.total ?? 0);
}

function toIso(d: Date | string | null): string | null {
  if (d === null || d === undefined) return null;
  return (d instanceof Date ? d : new Date(d)).toISOString();
}

function mapEntry(r: RankedRow): LeaderboardEntry {
  const breakdown = { easy: 0, medium: 0, hard: 0, expert: 0 } as Record<Difficulty, number>;
  for (const d of DIFFICULTIES) breakdown[d] = Number(r[d]);
  return {
    rank: r.rank === null || r.rank === undefined ? null : Number(r.rank),
    user: {
      username:  r.username,
      fullName:  r.full_name,
      avatarUrl: r.avatar_url,
      branch:    r.branch,
      year:      r.year,
    },
    points:             Number(r.points),
    mergedPrs:          Number(r.merged_prs),
    catalogIssues:      Number(r.catalog_issues),
    breakdown,
    lastContributionAt: toIso(r.last_at),
  };
}

function paginate(page: number, limit: number, total: number): Pagination {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

// ─── getLeaderboard ───────────────────────────────────────────────────────────

export interface GetLeaderboardOptions {
  groupSlug: string;
  period:    Period;
  page:      number;
  limit:     number;
  viewerId?: string | null;
}

type LeaderboardBase = Omit<LeaderboardResponse, 'me'>;

async function viewerStanding(group: GroupRow, win: ScoreWindow, viewerId: string): Promise<LeaderboardMe> {
  const { rows } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM github_accounts WHERE user_id = $1)                       AS connected,
            EXISTS (SELECT 1 FROM group_members   WHERE group_id = $2 AND user_id = $1)      AS member`,
    [viewerId, group.id],
  );
  if (!rows[0]?.connected) return { entry: null, reason: 'github_not_connected' };
  if (!rows[0]?.member)    return { entry: null, reason: 'not_a_member' };

  const row = await fetchRankedUser(group, win, viewerId);
  if (!row || Number(row.points) <= 0) return { entry: null, reason: 'no_points' };
  return { entry: mapEntry(row), reason: null };
}

/**
 * Group leaderboard for a period. Throws GroupNotFoundError (404) / GroupForbiddenError (403
 * for private groups the viewer has not joined). The entries are cached for 60 s (and dropped
 * whenever the stats version is bumped); `me` is always computed live for the viewer.
 */
export async function getLeaderboard(opts: GetLeaderboardOptions): Promise<LeaderboardResponse> {
  const { groupSlug, period, page, limit } = opts;
  const viewerId = opts.viewerId ?? null;

  const group = await requireViewableGroup(groupSlug, viewerId);
  const win = computeWindow(period, group);
  const offset = (page - 1) * limit;

  const base = await cachedStats<LeaderboardBase>(
    `lb:${group.id}:${period}:${page}:${limit}`,
    LEADERBOARD_TTL_SEC,
    async () => {
      const [rows, total] = await Promise.all([
        fetchRankedPage(group, win, limit, offset),
        countCompeting(group.id),
      ]);
      return {
        group:      { slug: group.slug, name: group.name, kind: group.kind },
        period,
        window:     { from: toIso(win.from), to: win.to.toISOString() },
        entries:    rows.map(mapEntry),
        pagination: paginate(page, limit, total),
      };
    },
  );

  const me = viewerId ? await viewerStanding(group, win, viewerId) : null;
  return { ...base, me };
}

// ─── Ranks across a user's groups (all-time) ──────────────────────────────────

/**
 * Where a user stands (all-time, clamped by each group's own window) in every group they
 * belong to, or only in `slugs` when given. Users who are not GitHub-connected get rank null
 * and 0 points. Sorted org, branch, year, combo, rooms.
 */
export async function getUserGroupRanks(userId: string, slugs?: string[]): Promise<GroupRank[]> {
  const { rows } = await pool.query(
    `WITH my_groups AS (
       SELECT g.id, g.slug, g.name, g.kind, g.starts_at, g.ends_at
       FROM group_members gm
       JOIN groups g ON g.id = gm.group_id
       WHERE gm.user_id = $1
         AND ($2::text[] IS NULL OR g.slug = ANY ($2::text[]))
     ),
     pts AS (
       SELECT mg.id AS group_id, gm.user_id, COALESCE(SUM(c.points), 0) AS points
       FROM my_groups mg
       JOIN group_members gm   ON gm.group_id = mg.id
       JOIN github_accounts ga ON ga.user_id  = gm.user_id
       LEFT JOIN contributions c
              ON c.user_id = gm.user_id
             AND c.status  = 'counted'
             AND (mg.starts_at IS NULL OR c.merged_at >= mg.starts_at)
             AND (mg.ends_at   IS NULL OR c.merged_at <= mg.ends_at)
       GROUP BY mg.id, gm.user_id
     ),
     ranked AS (
       SELECT group_id, user_id, points,
              RANK() OVER (PARTITION BY group_id ORDER BY points DESC) AS rank
       FROM pts
     ),
     gstats AS (
       SELECT group_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE points > 0) AS positive
       FROM pts
       GROUP BY group_id
     )
     SELECT mg.slug, mg.name, mg.kind,
            CASE WHEN COALESCE(r.points, 0) > 0 THEN r.rank END AS rank,
            COALESCE(gs.total, 0)    AS total,
            COALESCE(gs.positive, 0) AS positive,
            COALESCE(r.points, 0)    AS points
     FROM my_groups mg
     LEFT JOIN ranked r  ON r.group_id  = mg.id AND r.user_id = $1
     LEFT JOIN gstats gs ON gs.group_id = mg.id`,
    [userId, slugs ?? null],
  );

  const ranks: GroupRank[] = rows.map((r) => ({
    group:    { slug: r.slug as string, name: r.name as string, kind: r.kind as string },
    rank:     r.rank === null || r.rank === undefined ? null : Number(r.rank),
    total:    Number(r.total),
    positive: Number(r.positive),
    points:   Number(r.points),
  }));
  // sortGroups only needs {slug, kind, name}, which GroupRank.group carries.
  const order = sortGroups(ranks.map((r) => r.group));
  return ranks.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
}

// ─── Deprecated wrappers (old response shapes, kept for one release) ──────────
//
// The old pages still read { rank:number, github_username, total_points, issues_resolved, ... }.
// These wrappers compute the same shape from `contributions` over the college group slugs
// (period = all). Differences from the old behaviour:
//   - only GitHub-connected members compete (same member set as the new leaderboard);
//   - issues_resolved is the number of counted merged PRs (every PR scores now);
//   - the old type has a numeric rank, so zero-point users get rank = (users with points) + 1
//     instead of all sharing rank 1. The new endpoint returns rank = null for them instead.

export interface LegacyLeaderboardEntry {
  rank:              number;
  full_name:         string | null;
  uid:               string | null;
  branch:            string | null;
  year:              string | null;
  github_username:   string;
  github_avatar_url: string | null;
  total_points:      number;
  issues_resolved:   number;
  breakdown: { easy: number; medium: number; hard: number; expert: number };
}

export interface UserRanks {
  overall:    { rank: number; total: number };
  branch:     { rank: number; total: number; branch: string | null };
  year:       { rank: number; total: number; year: string | null };
  branchYear: { rank: number; total: number };
}

export interface PaginatedLeaderboard {
  entries:    LegacyLeaderboardEntry[];
  total:      number;
  page:       number;
  totalPages: number;
}

function mapLegacyEntry(r: RankedRow): LegacyLeaderboardEntry {
  return {
    // Zero-point users: rank after everyone who has points.
    rank:              r.rank === null || r.rank === undefined ? Number(r.positive) + 1 : Number(r.rank),
    full_name:         r.full_name,
    uid:               r.uid,
    branch:            r.branch,
    year:              r.year,
    github_username:   r.username,
    github_avatar_url: r.avatar_url,
    total_points:      Number(r.points),
    issues_resolved:   Number(r.merged_prs),
    breakdown: {
      easy:   Number(r.easy),
      medium: Number(r.medium),
      hard:   Number(r.hard),
      expert: Number(r.expert),
    },
  };
}

async function legacyPage(slug: string, page: number, limit: number): Promise<PaginatedLeaderboard> {
  const group = await getGroupBySlug(slug);
  if (!group) return { entries: [], total: 0, page, totalPages: 0 };

  return cachedStats<PaginatedLeaderboard>(
    `lb:${group.id}:all:${page}:${limit}:legacy`,
    LEADERBOARD_TTL_SEC,
    async () => {
      const win = computeWindow('all', group);
      const [rows, total] = await Promise.all([
        fetchRankedPage(group, win, limit, (page - 1) * limit),
        countCompeting(group.id),
      ]);
      return {
        entries:    rows.map(mapLegacyEntry),
        total,
        page,
        totalPages: Math.ceil(total / limit),
      };
    },
  );
}

export async function getOverallLeaderboard(page = 1, limit = 20): Promise<PaginatedLeaderboard> {
  return legacyPage(COLLEGE_SLUG, page, limit);
}

export async function getBranchLeaderboard(
  branch: 'CE' | 'CSE' | 'EXTC',
  page = 1,
  limit = 20,
): Promise<PaginatedLeaderboard> {
  return legacyPage(branchGroupSlug(branch), page, limit);
}

export async function getYearLeaderboard(
  year: 'FE' | 'SE' | 'TE' | 'BE',
  page = 1,
  limit = 20,
): Promise<PaginatedLeaderboard> {
  return legacyPage(yearGroupSlug(year), page, limit);
}

export async function getBranchYearLeaderboard(
  branch: 'CE' | 'CSE' | 'EXTC',
  year:   'FE' | 'SE' | 'TE' | 'BE',
  page  = 1,
  limit = 20,
): Promise<PaginatedLeaderboard> {
  return legacyPage(comboGroupSlug(branch, year), page, limit);
}

export async function getUserRanks(userId: string): Promise<UserRanks> {
  const { rows } = await pool.query(
    'SELECT branch::text AS branch, year::text AS year FROM users WHERE id = $1',
    [userId],
  );
  const user = rows[0] as { branch: string | null; year: string | null } | undefined;
  const branch = user?.branch ?? null;
  const year   = user?.year   ?? null;

  const branchSlug = branch ? branchGroupSlug(branch) : null;
  const yearSlug   = year   ? yearGroupSlug(year)     : null;
  const comboSlug  = branch && year ? comboGroupSlug(branch, year) : null;

  const wanted = [COLLEGE_SLUG, branchSlug, yearSlug, comboSlug].filter((s): s is string => s !== null);
  const ranks = await getUserGroupRanks(userId, wanted);

  // Same defaults as before when the user has no standing there: rank 1 of 0.
  const pick = (slug: string | null): { rank: number; total: number } => {
    const r = slug ? ranks.find((x) => x.group.slug === slug) : undefined;
    if (!r) return { rank: 1, total: 0 };
    return { rank: r.rank ?? r.positive + 1, total: r.total };
  };

  return {
    overall:    pick(COLLEGE_SLUG),
    branch:     { ...pick(branchSlug), branch },
    year:       { ...pick(yearSlug), year },
    branchYear: pick(comboSlug),
  };
}
