CREATE TABLE IF NOT EXISTS watched_repos (
  id         UUID      PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  repo_id    UUID      NOT NULL REFERENCES repos (id) ON DELETE CASCADE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),

  UNIQUE (user_id, repo_id)
);

CREATE INDEX IF NOT EXISTS idx_watched_repos_user_id ON watched_repos (user_id);
CREATE INDEX IF NOT EXISTS idx_watched_repos_repo_id ON watched_repos (repo_id);
