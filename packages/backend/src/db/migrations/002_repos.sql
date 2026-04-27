CREATE TABLE IF NOT EXISTS repos (
  id                        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  github_id                 BIGINT      UNIQUE NOT NULL,
  owner                     VARCHAR     NOT NULL,
  name                      VARCHAR     NOT NULL,
  full_name                 VARCHAR     UNIQUE NOT NULL,
  description               TEXT,
  language                  VARCHAR,
  stars                     INT         NOT NULL DEFAULT 0,
  forks                     INT         NOT NULL DEFAULT 0,
  watchers                  INT         NOT NULL DEFAULT 0,
  open_issues_count         INT         NOT NULL DEFAULT 0,
  license                   VARCHAR,
  topics                    TEXT[]      NOT NULL DEFAULT '{}',
  default_branch            VARCHAR     NOT NULL DEFAULT 'main',
  homepage                  VARCHAR,
  github_url                VARCHAR,
  readme_content            TEXT,
  sonarqube_last_scanned_at TIMESTAMP,
  sonarqube_cache_valid     BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at                TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMP   NOT NULL DEFAULT NOW()
);

CREATE TRIGGER repos_updated_at
  BEFORE UPDATE ON repos
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
