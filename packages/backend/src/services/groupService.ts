import { pool } from '../db/client';
import { log } from '../lib/logger';
import { bumpStatsVersion } from '../lib/statsCache';
import { HttpError } from '../lib/routeUtils';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface GroupRef {
  slug: string;
  name: string;
  kind: string;
}

export interface GroupRow extends GroupRef {
  id:         string;
  parentSlug: string | null;
  visibility: 'public' | 'private';
  startsAt:   Date | null;
  endsAt:     Date | null;
}

export interface GroupSummary extends GroupRef {
  parentSlug:  string | null;
  memberCount: number;
  isMember:    boolean;
}

export const COLLEGE_SLUG = 'college';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

// ─── Errors ───────────────────────────────────────────────────────────────────

export class GroupNotFoundError extends HttpError {
  constructor(slug: string) {
    super(404, `Group "${slug}" not found`, 'group_not_found');
  }
}

export class GroupForbiddenError extends HttpError {
  constructor() {
    super(403, 'This group is private. Join it to see its leaderboard.', 'group_private');
  }
}

// ─── Slug helpers ─────────────────────────────────────────────────────────────

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}

export function branchGroupSlug(branch: string): string {
  return `${COLLEGE_SLUG}-branch-${branch.toLowerCase()}`;
}

export function yearGroupSlug(year: string): string {
  return `${COLLEGE_SLUG}-year-${year.toLowerCase()}`;
}

export function comboGroupSlug(branch: string, year: string): string {
  return `${COLLEGE_SLUG}-${branch.toLowerCase()}-${year.toLowerCase()}`;
}

const BRANCH_ORDER = ['ce', 'cse', 'extc'];
const YEAR_ORDER   = ['fe', 'se', 'te', 'be'];

/** org first, then branches, years, branch x year combos, then everything else (rooms) by name. */
function groupSortKey(g: { slug: string; kind: string; name: string }): [number, number, string] {
  if (g.kind === 'org') return [0, 0, g.name];

  const branchMatch = /^college-branch-(.+)$/.exec(g.slug);
  if (branchMatch) return [1, BRANCH_ORDER.indexOf(branchMatch[1]), g.name];

  const yearMatch = /^college-year-(.+)$/.exec(g.slug);
  if (yearMatch) return [2, YEAR_ORDER.indexOf(yearMatch[1]), g.name];

  const comboMatch = /^college-([a-z]+)-([a-z]+)$/.exec(g.slug);
  if (comboMatch) {
    const b = BRANCH_ORDER.indexOf(comboMatch[1]);
    const y = YEAR_ORDER.indexOf(comboMatch[2]);
    if (b >= 0 && y >= 0) return [3, b * 10 + y, g.name];
  }
  return [4, 0, g.name];
}

function compareGroups(a: GroupRef, b: GroupRef): number {
  const ka = groupSortKey(a);
  const kb = groupSortKey(b);
  return ka[0] - kb[0] || ka[1] - kb[1] || ka[2].localeCompare(kb[2]);
}

export function sortGroups<T extends GroupRef>(groups: T[]): T[] {
  return [...groups].sort(compareGroups);
}

// ─── College groups ───────────────────────────────────────────────────────────

/**
 * Makes sure the seeded college org carries the configured display name. The groups
 * themselves are created by migration 015; this only applies COLLEGE_NAME. Idempotent.
 */
export async function ensureCollegeGroups(): Promise<void> {
  const name = process.env.COLLEGE_NAME?.trim();
  if (!name) return;
  const { rowCount } = await pool.query(
    `UPDATE groups SET name = $1 WHERE slug = $2 AND name IS DISTINCT FROM $1`,
    [name, COLLEGE_SLUG],
  );
  if (rowCount) log.db(`College group renamed to "${name}"`);
}

/**
 * Brings a user's college memberships in line with their profile: member of the college
 * org plus their branch, year and branch x year subgroups (attrs = {branch, year}); stale
 * college subgroup memberships (user changed branch/year) are removed. No-op until the
 * profile is complete. Safe to call repeatedly.
 */
export async function syncCollegeMembership(userId: string): Promise<void> {
  const { rows } = await pool.query(
    `SELECT branch::text AS branch, year::text AS year, profile_complete
     FROM users WHERE id = $1`,
    [userId],
  );
  const user = rows[0] as { branch: string | null; year: string | null; profile_complete: boolean } | undefined;
  if (!user || !user.profile_complete) return;

  const wanted: string[] = [COLLEGE_SLUG];
  if (user.branch) wanted.push(branchGroupSlug(user.branch));
  if (user.year)   wanted.push(yearGroupSlug(user.year));
  if (user.branch && user.year) wanted.push(comboGroupSlug(user.branch, user.year));

  const attrs = JSON.stringify({ branch: user.branch, year: user.year });

  const client = await pool.connect();
  let changed = 0;
  try {
    await client.query('BEGIN');

    // Only college subgroups are managed here; rooms and other groups are left alone.
    const removed = await client.query(
      `DELETE FROM group_members gm
       USING groups g, groups college
       WHERE gm.group_id = g.id
         AND gm.user_id  = $1
         AND college.slug = $3
         AND g.parent_id = college.id
         AND g.kind = 'subgroup'
         AND g.slug LIKE 'college-%'
         AND g.slug <> ALL ($2::text[])`,
      [userId, wanted, COLLEGE_SLUG],
    );

    const upserted = await client.query(
      `INSERT INTO group_members (group_id, user_id, role, attrs)
       SELECT g.id, $1::uuid, 'member', $3::jsonb
       FROM groups g
       WHERE g.slug = ANY ($2::text[])
       ON CONFLICT (group_id, user_id) DO UPDATE
         SET attrs = EXCLUDED.attrs
         WHERE group_members.attrs IS DISTINCT FROM EXCLUDED.attrs`,
      [userId, wanted, attrs],
    );

    await client.query('COMMIT');
    changed = (removed.rowCount ?? 0) + (upserted.rowCount ?? 0);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  // Membership changes move leaderboards immediately instead of after the cache TTL.
  if (changed > 0) await bumpStatsVersion();
}

// ─── Lookups ──────────────────────────────────────────────────────────────────

function mapGroupRow(r: Record<string, unknown>): GroupRow {
  return {
    id:         r.id as string,
    slug:       r.slug as string,
    name:       r.name as string,
    kind:       r.kind as string,
    parentSlug: (r.parent_slug as string | null) ?? null,
    visibility: r.visibility as 'public' | 'private',
    startsAt:   (r.starts_at as Date | null) ?? null,
    endsAt:     (r.ends_at as Date | null) ?? null,
  };
}

export async function getGroupBySlug(slug: string): Promise<GroupRow | null> {
  const { rows } = await pool.query(
    `SELECT g.id, g.slug, g.name, g.kind, g.visibility, g.starts_at, g.ends_at, p.slug AS parent_slug
     FROM groups g
     LEFT JOIN groups p ON p.id = g.parent_id
     WHERE g.slug = $1`,
    [slug.toLowerCase()],
  );
  return rows[0] ? mapGroupRow(rows[0]) : null;
}

export async function isMember(groupId: string, userId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2`,
    [groupId, userId],
  );
  return rows.length > 0;
}

/**
 * Loads a group and enforces visibility: private groups are only visible to their members.
 * Throws GroupNotFoundError / GroupForbiddenError (both HttpErrors).
 */
export async function requireViewableGroup(slug: string, viewerId: string | null): Promise<GroupRow> {
  const group = await getGroupBySlug(slug);
  if (!group) throw new GroupNotFoundError(slug);
  if (group.visibility === 'private') {
    if (!viewerId || !(await isMember(group.id, viewerId))) throw new GroupForbiddenError();
  }
  return group;
}

const LIST_SQL = `
  SELECT g.slug, g.name, g.kind, g.visibility, p.slug AS parent_slug,
         (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS member_count,
         EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = $1) AS is_member
  FROM groups g
  LEFT JOIN groups p ON p.id = g.parent_id
`;

function mapSummary(r: Record<string, unknown>): GroupSummary {
  return {
    slug:        r.slug as string,
    name:        r.name as string,
    kind:        r.kind as string,
    parentSlug:  (r.parent_slug as string | null) ?? null,
    memberCount: Number(r.member_count),
    isMember:    Boolean(r.is_member),
  };
}

/** Public groups plus the private groups the viewer belongs to. */
export async function listGroups(viewerId: string | null): Promise<GroupSummary[]> {
  const { rows } = await pool.query(
    `${LIST_SQL}
     WHERE g.visibility = 'public'
        OR EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = $1)`,
    [viewerId],
  );
  return sortGroups(rows.map(mapSummary));
}

/** One group summary. Private groups answer 403 to non-members. */
export async function getGroupSummary(slug: string, viewerId: string | null): Promise<GroupSummary> {
  const { rows } = await pool.query(
    `${LIST_SQL}
     WHERE g.slug = $2`,
    [viewerId, slug.toLowerCase()],
  );
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) throw new GroupNotFoundError(slug);
  const summary = mapSummary(row);
  if (row.visibility === 'private' && !summary.isMember) throw new GroupForbiddenError();
  return summary;
}
