CREATE TYPE issue_source_enum     AS ENUM ('github', 'sonarqube');
CREATE TYPE issue_state_enum      AS ENUM ('open', 'closed');
CREATE TYPE difficulty_label_enum AS ENUM ('easy', 'medium', 'hard', 'expert');

CREATE TABLE IF NOT EXISTS issues (
  id                   UUID                  PRIMARY KEY DEFAULT gen_random_uuid(),
  repo_id              UUID                  NOT NULL REFERENCES repos (id) ON DELETE CASCADE,
  source               issue_source_enum     NOT NULL,
  external_id          VARCHAR               NOT NULL,
  title                VARCHAR               NOT NULL,
  body                 TEXT,
  state                issue_state_enum      NOT NULL DEFAULT 'open',
  labels               JSONB                 NOT NULL DEFAULT '[]',
  assignees            JSONB                 NOT NULL DEFAULT '[]',
  author_username      VARCHAR,
  author_avatar_url    VARCHAR,
  github_url           VARCHAR,
  sonarqube_type       VARCHAR,
  sonarqube_severity   VARCHAR,
  sonarqube_file       VARCHAR,
  sonarqube_line       INT,
  sonarqube_component  VARCHAR,
  difficulty_score     NUMERIC(5, 2),
  difficulty_label     difficulty_label_enum,
  complexity_score     NUMERIC,
  churn_score          NUMERIC,
  loc_affected         INT,
  comment_count        INT                   NOT NULL DEFAULT 0,
  created_at           TIMESTAMP             NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMP             NOT NULL DEFAULT NOW(),
  closed_at            TIMESTAMP,

  UNIQUE (repo_id, source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_issues_repo_id         ON issues (repo_id);
CREATE INDEX IF NOT EXISTS idx_issues_state           ON issues (state);
CREATE INDEX IF NOT EXISTS idx_issues_difficulty      ON issues (difficulty_label);
CREATE INDEX IF NOT EXISTS idx_issues_source          ON issues (source);

CREATE TRIGGER issues_updated_at
  BEFORE UPDATE ON issues
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
