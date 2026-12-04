-- 012: TIMESTAMP -> TIMESTAMPTZ everywhere, plus the two indexes the stats/repo
-- queries need.
--
-- Existing TIMESTAMP values were written by NOW() in a UTC session (Neon default)
-- so they are interpreted as UTC when converted.
--
-- The conversion only touches columns that are still "timestamp without time zone",
-- which makes this file safe to re-run by hand: AT TIME ZONE 'UTC' on a column that
-- is already timestamptz would silently shift values.

DO $$
DECLARE
  col RECORD;
BEGIN
  FOR col IN
    SELECT c.table_name::text AS table_name, c.column_name::text AS column_name
    FROM information_schema.columns c
    WHERE c.table_schema = current_schema()
      AND c.data_type = 'timestamp without time zone'
      AND (c.table_name::text, c.column_name::text) IN (
        ('users',              'created_at'),
        ('users',              'updated_at'),
        ('repos',              'sonarqube_last_scanned_at'),
        ('repos',              'created_at'),
        ('repos',              'updated_at'),
        ('repos',              'github_issues_synced_at'),
        ('issues',             'created_at'),
        ('issues',             'updated_at'),
        ('issues',             'closed_at'),
        ('hint_requests',      'requested_at'),
        ('leaderboard_scores', 'resolved_at'),
        ('watched_repos',      'created_at')
      )
  LOOP
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE TIMESTAMPTZ USING %I AT TIME ZONE ''UTC''',
      col.table_name, col.column_name, col.column_name
    );
  END LOOP;
END
$$;

-- Case-insensitive repo lookups (/repos/:owner/:repo, watch, search).
-- Plain (non-unique) on purpose: full_name and github_id are already UNIQUE, and a
-- unique functional index could abort the migration on legacy case-variant rows.
CREATE INDEX IF NOT EXISTS idx_repos_full_name_lower
  ON repos (lower(full_name));

-- Issue list filtering/sorting per repo (state + difficulty ordering).
CREATE INDEX IF NOT EXISTS idx_issues_repo_state_difficulty
  ON issues (repo_id, state, difficulty_score);
