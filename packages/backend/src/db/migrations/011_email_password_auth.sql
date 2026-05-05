-- Drop NOT NULL constraints on OAuth columns (no longer populated at registration)
ALTER TABLE users ALTER COLUMN github_id       DROP NOT NULL;
ALTER TABLE users ALTER COLUMN github_username DROP NOT NULL;

-- Add email/password columns for native auth
ALTER TABLE users ADD COLUMN IF NOT EXISTS email         VARCHAR UNIQUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash VARCHAR;
