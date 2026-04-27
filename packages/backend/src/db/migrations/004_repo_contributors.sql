CREATE TABLE IF NOT EXISTS repo_contributors (
  id                UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_id           UUID    NOT NULL REFERENCES repos (id) ON DELETE CASCADE,
  github_username   VARCHAR NOT NULL,
  github_avatar_url VARCHAR,
  contributions     INT     NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_repo_contributors_repo_id ON repo_contributors (repo_id);
