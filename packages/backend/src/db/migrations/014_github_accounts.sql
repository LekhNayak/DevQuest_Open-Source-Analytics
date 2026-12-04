-- 014: verified GitHub identity (OAuth) kept in its own table so the encrypted
-- token can never leak through a SELECT * on users.

CREATE TABLE IF NOT EXISTS github_accounts (
  user_id                UUID        PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  github_id              BIGINT      NOT NULL UNIQUE,
  login                  VARCHAR     NOT NULL,
  avatar_url             VARCHAR,

  access_token_enc       TEXT        NOT NULL,
  scopes                 TEXT[]      NOT NULL DEFAULT '{}',
  token_status           VARCHAR     NOT NULL DEFAULT 'active'
    CONSTRAINT github_accounts_token_status_check CHECK (token_status IN ('active', 'invalid')),
  connected_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  contrib_synced_through TIMESTAMPTZ,
  backfill_done          BOOLEAN     NOT NULL DEFAULT FALSE,
  last_synced_at         TIMESTAMPTZ,
  next_sync_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sync_state             VARCHAR     NOT NULL DEFAULT 'pending'
    CONSTRAINT github_accounts_sync_state_check CHECK (sync_state IN ('pending', 'syncing', 'ok', 'error')),
  last_error             TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_github_accounts_login_lower
  ON github_accounts (lower(login));

CREATE INDEX IF NOT EXISTS idx_github_accounts_next_sync_at
  ON github_accounts (next_sync_at);

ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

-- github_username used to be a self-typed claim. Before enforcing uniqueness, clear
-- blank values and let only the earliest-created user keep a duplicated name.
-- (Those users re-establish identity by connecting GitHub.) The updated_at trigger is
-- paused so this cleanup does not touch updated_at.
ALTER TABLE users DISABLE TRIGGER users_updated_at;

UPDATE users
SET github_username = NULL
WHERE github_username IS NOT NULL
  AND btrim(github_username) = '';

UPDATE users u
SET github_username = NULL
FROM (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY lower(github_username)
           ORDER BY created_at ASC, id ASC
         ) AS rn
  FROM users
  WHERE github_username IS NOT NULL
) d
WHERE u.id = d.id
  AND d.rn > 1;

ALTER TABLE users ENABLE TRIGGER users_updated_at;

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_github_username_lower
  ON users (lower(github_username))
  WHERE github_username IS NOT NULL;
