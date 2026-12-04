-- 013: per-repo sync bookkeeping for the worker pipeline.
-- github_issues_synced_at (migration 009) stays as the issues watermark.

ALTER TABLE repos
  ADD COLUMN IF NOT EXISTS sync_state             VARCHAR     NOT NULL DEFAULT 'pending'
    CONSTRAINT repos_sync_state_check CHECK (sync_state IN ('pending', 'syncing', 'ready', 'error')),
  ADD COLUMN IF NOT EXISTS meta_synced_at         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS languages_synced_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS contributors_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sync_error             TEXT,
  ADD COLUMN IF NOT EXISTS last_requested_at      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_featured            BOOLEAN     NOT NULL DEFAULT FALSE;

-- Repos that were already synced by the old pipeline are usable as-is: mark them
-- ready and treat their last update as the metadata sync time. The updated_at
-- trigger is paused so this bookkeeping does not bump updated_at to NOW().
ALTER TABLE repos DISABLE TRIGGER repos_updated_at;

UPDATE repos
SET sync_state     = 'ready',
    meta_synced_at = updated_at
WHERE github_issues_synced_at IS NOT NULL
  AND meta_synced_at IS NULL;

ALTER TABLE repos ENABLE TRIGGER repos_updated_at;

-- Remove the mock SonarQube issues. Issues that somehow carry a leaderboard score
-- are kept so the 016 legacy backfill never loses points through ON DELETE CASCADE.
DELETE FROM issues i
WHERE i.source = 'sonarqube'
  AND NOT EXISTS (
    SELECT 1 FROM leaderboard_scores ls WHERE ls.issue_id = i.id
  );
