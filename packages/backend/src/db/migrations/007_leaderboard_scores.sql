CREATE TABLE IF NOT EXISTS leaderboard_scores (
  id            UUID      PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  issue_id      UUID      NOT NULL REFERENCES issues (id) ON DELETE CASCADE,
  points_earned NUMERIC   NOT NULL DEFAULT 0,
  resolved_at   TIMESTAMP NOT NULL DEFAULT NOW(),

  UNIQUE (user_id, issue_id)
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_user_id  ON leaderboard_scores (user_id);
CREATE INDEX IF NOT EXISTS idx_leaderboard_issue_id ON leaderboard_scores (issue_id);
