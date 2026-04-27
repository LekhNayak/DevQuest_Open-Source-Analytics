CREATE TABLE IF NOT EXISTS hint_requests (
  id           UUID      PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  issue_id     UUID      NOT NULL REFERENCES issues (id) ON DELETE CASCADE,
  hint_level   INT       NOT NULL CHECK (hint_level BETWEEN 1 AND 3),
  hint_text    TEXT,
  requested_at TIMESTAMP NOT NULL DEFAULT NOW(),

  UNIQUE (user_id, issue_id, hint_level)
);

CREATE INDEX IF NOT EXISTS idx_hint_requests_user_id  ON hint_requests (user_id);
CREATE INDEX IF NOT EXISTS idx_hint_requests_issue_id ON hint_requests (issue_id);
