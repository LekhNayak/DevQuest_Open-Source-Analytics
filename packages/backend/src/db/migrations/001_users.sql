CREATE TYPE branch_enum AS ENUM ('CE', 'CSE', 'EXTC');
CREATE TYPE year_enum   AS ENUM ('FE', 'SE', 'TE', 'BE');

CREATE TABLE IF NOT EXISTS users (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  github_id         VARCHAR     UNIQUE NOT NULL,
  github_username   VARCHAR     NOT NULL,
  github_avatar_url VARCHAR,
  full_name         VARCHAR,
  uid               VARCHAR     UNIQUE,
  branch            branch_enum,
  year              year_enum,
  profile_complete  BOOLEAN     NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMP   NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMP   NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
