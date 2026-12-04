-- 017: issue sync state, so DevQuest's issue lists can match GitHub's Issues tab.
--
-- repos.github_open_issues           GitHub's exact open-issue count (GraphQL totalCount; issues only,
--                                    unlike repos.open_issues_count which includes pull requests)
-- repos.issues_backfill_cursor       GraphQL endCursor of the full open-issue pass in progress;
--                                    NULL = no pass in progress (the next run may start one)
-- repos.issues_backfill_started      when the current / last full pass began (reconcile compares against it)
-- repos.issues_backfill_completed_at when the last full pass finished
-- repos.issues_last_error(_at)       last failed sync, surfaced to the UI and /api/health; cleared on success
-- issues.last_seen_open_at           last time GitHub listed the issue as open
--
-- Re-runnable: every statement is IF NOT EXISTS.

ALTER TABLE repos
  ADD COLUMN IF NOT EXISTS github_open_issues           INT,
  ADD COLUMN IF NOT EXISTS issues_backfill_cursor       TEXT,
  ADD COLUMN IF NOT EXISTS issues_backfill_started      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS issues_backfill_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS issues_last_error            TEXT,
  ADD COLUMN IF NOT EXISTS issues_last_error_at         TIMESTAMPTZ;

ALTER TABLE issues
  ADD COLUMN IF NOT EXISTS last_seen_open_at TIMESTAMPTZ;

-- The reconcile step after a full pass looks for one repo's open rows not seen since the pass started
-- (last_seen_open_at IS NULL OR last_seen_open_at < started). Partial: closed rows never take part.
CREATE INDEX IF NOT EXISTS idx_issues_open_last_seen
  ON issues (repo_id, last_seen_open_at)
  WHERE state = 'open';
