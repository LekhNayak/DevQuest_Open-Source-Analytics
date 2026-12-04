/**
 * SQL used by contributionService, kept as constants (no IO, no imports) so the exact statements can be
 * exercised against a scratch Postgres in tests.
 */

/** Statuses an automatic re-score must never overwrite. */
const FROZEN = `('revoked', 'superseded')`;

/**
 * Upsert one merged PR. Keyed on the partial unique index uq_contributions_pr_node_id.
 *
 *   $1 user_id            $2 pr_node_id        $3 pr_number          $4 pr_url
 *   $5 pr_title           $6 pr_created_at     $7 merged_at          $8 additions
 *   $9 deletions          $10 changed_files    $11 author_association $12 merged_by
 *   $13 repo_full_name    $14 repo_owner       $15 repo_github_id    $16 repo_id
 *   $17 repo_stars        $18 repo_language    $19 repo_is_fork      $20 linked_issue_id
 *   $21 bonus_difficulty  $22 base_points      $23 bonus_points      $24 status
 *   $25 exclusion_reason  $26 scoring_version
 *
 * - A row an admin/verification pass revoked or superseded keeps that status (and its reason).
 * - user_id follows the verified GitHub owner: if the same PR was synced for a previous holder of this
 *   GitHub identity (account disconnected, then connected on another user), the row moves with the identity.
 * - May raise 23505 on uq_contributions_issue_bonus when another row already holds the issue's bonus.
 */
export const UPSERT_CONTRIBUTION_SQL = `
INSERT INTO contributions (
  user_id, source, pr_node_id, pr_number, pr_url, pr_title, pr_created_at, merged_at,
  additions, deletions, changed_files, author_association, merged_by,
  repo_full_name, repo_owner, repo_github_id, repo_id, repo_stars, repo_language, repo_is_fork,
  linked_issue_id, bonus_difficulty, base_points, bonus_points, status, exclusion_reason, scoring_version
) VALUES (
  $1, 'github_sync', $2, $3, $4, $5, $6, $7,
  $8, $9, $10, $11, $12,
  $13, $14, $15, $16, $17, $18, $19,
  $20, $21::difficulty_label_enum, $22, $23, $24, $25, $26
)
ON CONFLICT (pr_node_id) WHERE pr_node_id IS NOT NULL DO UPDATE SET
  user_id            = EXCLUDED.user_id,
  pr_number          = EXCLUDED.pr_number,
  pr_url             = EXCLUDED.pr_url,
  pr_title           = EXCLUDED.pr_title,
  pr_created_at      = EXCLUDED.pr_created_at,
  merged_at          = EXCLUDED.merged_at,
  additions          = EXCLUDED.additions,
  deletions          = EXCLUDED.deletions,
  changed_files      = EXCLUDED.changed_files,
  author_association = EXCLUDED.author_association,
  merged_by          = EXCLUDED.merged_by,
  repo_full_name     = EXCLUDED.repo_full_name,
  repo_owner         = EXCLUDED.repo_owner,
  repo_github_id     = EXCLUDED.repo_github_id,
  repo_id            = EXCLUDED.repo_id,
  repo_stars         = EXCLUDED.repo_stars,
  repo_language      = EXCLUDED.repo_language,
  repo_is_fork       = EXCLUDED.repo_is_fork,
  linked_issue_id    = EXCLUDED.linked_issue_id,
  bonus_difficulty   = EXCLUDED.bonus_difficulty,
  base_points        = EXCLUDED.base_points,
  bonus_points       = EXCLUDED.bonus_points,
  exclusion_reason   = CASE WHEN contributions.status IN ${FROZEN}
                            THEN contributions.exclusion_reason ELSE EXCLUDED.exclusion_reason END,
  scoring_version    = EXCLUDED.scoring_version,
  updated_at         = NOW(),
  status             = CASE WHEN contributions.status IN ${FROZEN}
                            THEN contributions.status ELSE EXCLUDED.status END
RETURNING id, (xmax = 0) AS inserted
`;

/** $1 issue id. The (at most one) counted row that currently holds the issue's catalog bonus. */
export const FIND_BONUS_HOLDER_SQL = `
SELECT id, user_id, source, pr_node_id
FROM contributions
WHERE linked_issue_id = $1 AND bonus_points > 0 AND status = 'counted'
LIMIT 1
`;

/** $1 contribution id, $2 user id. Retires this user's own manual-claim row once a synced PR takes the bonus. */
export const SUPERSEDE_LEGACY_SQL = `
UPDATE contributions
SET status = 'superseded',
    exclusion_reason = 'Superseded by a synced pull request'
WHERE id = $1 AND user_id = $2 AND source = 'legacy_resolve' AND status = 'counted'
`;

/** $1 user id. Legacy manual claims that still need their PR author verified. */
export const LEGACY_TO_VERIFY_SQL = `
SELECT id, pr_url
FROM contributions
WHERE user_id = $1 AND source = 'legacy_resolve' AND pr_url IS NOT NULL AND status = 'counted'
ORDER BY merged_at
`;

/** $1 contribution id. */
export const REVOKE_LEGACY_SQL = `
UPDATE contributions
SET status = 'revoked', exclusion_reason = 'legacy_unverified'
WHERE id = $1 AND source = 'legacy_resolve' AND status = 'counted'
`;

/**
 * Anti-farming caps, recomputed from scratch for the given UTC days (or every day when $2 is NULL).
 *
 *   $1 user id   $2 date[] | NULL   $3 per-repo/day cap   $4 per-day cap
 *
 * Only this user's synced PRs without a catalog bonus take part (bonus rows are exempt and do not use up
 * slots; excluded/revoked/superseded rows are ignored). Rows are numbered by merge time per repo-day; the
 * per-day cap then numbers only the rows that survived the repo cap, so a PR cut by the repo cap never
 * eats a daily slot. Pure function of the stored rows, so re-running it changes nothing.
 * Returns the rows whose status changed.
 */
export const CAP_PASS_SQL = `
WITH base AS (
  SELECT id,
         lower(repo_full_name)                    AS repo_key,
         (merged_at AT TIME ZONE 'UTC')::date     AS day,
         merged_at
  FROM contributions
  WHERE user_id = $1
    AND source = 'github_sync'
    AND bonus_points = 0
    AND status IN ('counted', 'capped')
    AND ($2::date[] IS NULL OR (merged_at AT TIME ZONE 'UTC')::date = ANY ($2::date[]))
), per_repo AS (
  SELECT id, day, merged_at,
         ROW_NUMBER() OVER (PARTITION BY repo_key, day ORDER BY merged_at, id) AS rn_repo
  FROM base
), per_day AS (
  SELECT id, rn_repo,
         ROW_NUMBER() OVER (PARTITION BY day, (rn_repo <= $3::int) ORDER BY merged_at, id) AS rn_day
  FROM per_repo
), decided AS (
  SELECT id,
         CASE WHEN rn_repo > $3::int OR rn_day > $4::int THEN 'capped' ELSE 'counted' END AS new_status
  FROM per_day
)
UPDATE contributions c
SET status = d.new_status
FROM decided d
WHERE c.id = d.id AND c.status <> d.new_status
RETURNING c.id, d.new_status
`;

/** $1 user id, $2 scoring version. A user's synced rows scored under an older version. */
export const RECOMPUTE_FETCH_SQL = `
SELECT id, additions, deletions, author_association, merged_by, repo_owner, repo_is_fork, repo_stars, status
FROM contributions
WHERE user_id = $1 AND source = 'github_sync' AND scoring_version < $2
ORDER BY merged_at, id
`;

/**
 * Bulk re-score. $1 ids uuid[], $2 base points int[], $3 status text[], $4 exclusion reason text[],
 * $5 scoring version. Revoked/superseded rows only get the new version stamped. A row that turns
 * excluded gives up its catalog bonus (so another PR can claim it).
 */
export const RECOMPUTE_UPDATE_SQL = `
UPDATE contributions c
SET base_points      = v.base_points,
    status           = CASE WHEN c.status IN ${FROZEN} THEN c.status ELSE v.status END,
    exclusion_reason = CASE WHEN c.status IN ${FROZEN} THEN c.exclusion_reason ELSE v.exclusion_reason END,
    bonus_points     = CASE WHEN c.status NOT IN ${FROZEN} AND v.status = 'excluded' THEN 0 ELSE c.bonus_points END,
    bonus_difficulty = CASE WHEN c.status NOT IN ${FROZEN} AND v.status = 'excluded' THEN NULL ELSE c.bonus_difficulty END,
    scoring_version  = $5::int
FROM unnest($1::uuid[], $2::int[], $3::text[], $4::text[]) AS v(id, base_points, status, exclusion_reason)
WHERE c.id = v.id
`;
