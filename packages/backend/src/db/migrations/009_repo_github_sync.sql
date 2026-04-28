ALTER TABLE repos
  ADD COLUMN IF NOT EXISTS github_issues_synced_at TIMESTAMP;
