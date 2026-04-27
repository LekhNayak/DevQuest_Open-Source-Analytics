CREATE TABLE IF NOT EXISTS repo_languages (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_id     UUID          NOT NULL REFERENCES repos (id) ON DELETE CASCADE,
  language    VARCHAR       NOT NULL,
  bytes       INT           NOT NULL DEFAULT 0,
  percentage  NUMERIC(5, 2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_repo_languages_repo_id ON repo_languages (repo_id);
