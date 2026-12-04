-- 016: contributions = single source of truth for stats. One row per merged PR per
-- user. `points` is generated so it can never disagree with status/base/bonus.

CREATE TABLE IF NOT EXISTS contributions (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  source             VARCHAR     NOT NULL DEFAULT 'github_sync'
    CONSTRAINT contributions_source_check CHECK (source IN ('github_sync', 'legacy_resolve')),

  -- PR facts
  pr_node_id         TEXT,
  pr_number          INT         NOT NULL,
  pr_url             TEXT,
  pr_title           TEXT,
  pr_created_at      TIMESTAMPTZ,
  merged_at          TIMESTAMPTZ NOT NULL,
  additions          INT         NOT NULL DEFAULT 0,
  deletions          INT         NOT NULL DEFAULT 0,
  changed_files      INT         NOT NULL DEFAULT 0,
  author_association VARCHAR,
  merged_by          VARCHAR,

  -- Repo facts (denormalised snapshot at sync time)
  repo_full_name     VARCHAR     NOT NULL,
  repo_owner         VARCHAR     NOT NULL,
  repo_github_id     BIGINT,
  repo_id            UUID        REFERENCES repos (id) ON DELETE SET NULL,
  repo_stars         INT         NOT NULL DEFAULT 0,
  repo_language      VARCHAR,
  repo_is_fork       BOOLEAN     NOT NULL DEFAULT FALSE,

  -- Scoring
  linked_issue_id    UUID        REFERENCES issues (id) ON DELETE SET NULL,
  bonus_difficulty   difficulty_label_enum,
  base_points        INT         NOT NULL DEFAULT 0,
  bonus_points       INT         NOT NULL DEFAULT 0,
  status             VARCHAR     NOT NULL DEFAULT 'counted'
    CONSTRAINT contributions_status_check
    CHECK (status IN ('counted', 'excluded', 'capped', 'revoked', 'superseded')),
  exclusion_reason   VARCHAR,
  points             INT GENERATED ALWAYS AS (
                       CASE WHEN status = 'counted' THEN base_points + bonus_points ELSE 0 END
                     ) STORED,
  scoring_version    INT         NOT NULL DEFAULT 1,

  first_seen_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS contributions_updated_at ON contributions;
CREATE TRIGGER contributions_updated_at
  BEFORE UPDATE ON contributions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One row per GitHub PR (upsert target: ON CONFLICT (pr_node_id) WHERE pr_node_id IS NOT NULL).
CREATE UNIQUE INDEX IF NOT EXISTS uq_contributions_pr_node_id
  ON contributions (pr_node_id)
  WHERE pr_node_id IS NOT NULL;

-- A user resolves a catalog issue at most once through the legacy manual flow.
CREATE UNIQUE INDEX IF NOT EXISTS uq_contributions_legacy_user_issue
  ON contributions (user_id, linked_issue_id)
  WHERE source = 'legacy_resolve';

-- A catalog issue's difficulty bonus is paid once.
CREATE UNIQUE INDEX IF NOT EXISTS uq_contributions_issue_bonus
  ON contributions (linked_issue_id)
  WHERE bonus_points > 0 AND status = 'counted';

CREATE INDEX IF NOT EXISTS idx_contributions_user_merged
  ON contributions (user_id, merged_at DESC);

CREATE INDEX IF NOT EXISTS idx_contributions_repo_merged
  ON contributions (lower(repo_full_name), merged_at DESC);

CREATE INDEX IF NOT EXISTS idx_contributions_counted_merged
  ON contributions (merged_at)
  WHERE status = 'counted';

-- ─── Backfill from the manual-claim leaderboard ───────────────────────────────
-- Every leaderboard_scores row becomes a 'legacy_resolve' contribution. The old
-- table allowed several users to claim the same issue, but the new rule pays a
-- catalog bonus once: the earliest resolver stays 'counted', later duplicates are
-- kept (so row counts match) as 'superseded' (0 points).

WITH src AS (
  SELECT ls.user_id,
         ls.issue_id,
         ls.pr_url,
         ls.resolved_at,
         ROUND(ls.points_earned)::int AS bonus,
         ROW_NUMBER() OVER (
           PARTITION BY ls.issue_id, (ROUND(ls.points_earned) > 0)
           ORDER BY ls.resolved_at ASC, ls.user_id ASC
         ) AS rn
  FROM leaderboard_scores ls
)
INSERT INTO contributions (
  user_id, source,
  pr_number, pr_url, merged_at,
  repo_full_name, repo_owner, repo_github_id, repo_id, repo_stars, repo_language,
  linked_issue_id, bonus_difficulty, base_points, bonus_points,
  status, exclusion_reason
)
SELECT s.user_id,
       'legacy_resolve',
       COALESCE(substring(s.pr_url from '/pull/([0-9]{1,9})')::int, 0),
       s.pr_url,
       s.resolved_at,
       r.full_name, r.owner, r.github_id, r.id, r.stars, r.language,
       s.issue_id,
       i.difficulty_label,
       0,
       s.bonus,
       CASE WHEN s.bonus <= 0 OR s.rn = 1 THEN 'counted' ELSE 'superseded' END,
       CASE WHEN s.bonus > 0 AND s.rn > 1
            THEN 'Catalog issue bonus already awarded to an earlier resolver'
       END
FROM src s
JOIN issues i ON i.id = s.issue_id
JOIN repos  r ON r.id = i.repo_id
ON CONFLICT DO NOTHING;
