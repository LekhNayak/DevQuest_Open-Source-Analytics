-- 015: groups + membership. College / branch / year / branch-year are groups, so
-- rooms (Phase 2) are just more rows. Slugs seeded here are relied on by other code.

CREATE TABLE IF NOT EXISTS groups (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          VARCHAR     NOT NULL UNIQUE,
  name          VARCHAR     NOT NULL,
  kind          VARCHAR     NOT NULL
    CONSTRAINT groups_kind_check CHECK (kind IN ('org', 'subgroup', 'room')),
  parent_id     UUID        REFERENCES groups (id) ON DELETE CASCADE,
  visibility    VARCHAR     NOT NULL DEFAULT 'public'
    CONSTRAINT groups_visibility_check CHECK (visibility IN ('public', 'private')),
  join_policy   VARCHAR     NOT NULL DEFAULT 'closed'
    CONSTRAINT groups_join_policy_check CHECK (join_policy IN ('closed', 'open', 'invite_code', 'domain')),
  invite_code   VARCHAR     UNIQUE,
  owner_user_id UUID        REFERENCES users (id) ON DELETE SET NULL,
  starts_at     TIMESTAMPTZ,
  ends_at       TIMESTAMPTZ,
  settings      JSONB       NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_groups_parent_id ON groups (parent_id);

CREATE TABLE IF NOT EXISTS group_members (
  group_id  UUID        NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id   UUID        NOT NULL REFERENCES users (id)  ON DELETE CASCADE,
  role      VARCHAR     NOT NULL DEFAULT 'member'
    CONSTRAINT group_members_role_check CHECK (role IN ('owner', 'admin', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attrs     JSONB       NOT NULL DEFAULT '{}',

  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_group_members_user_id ON group_members (user_id);

-- ─── College seed ─────────────────────────────────────────────────────────────

-- Org (the app renames it from the COLLEGE_NAME env var).
INSERT INTO groups (slug, name, kind, visibility, join_policy)
VALUES ('college', 'College', 'org', 'public', 'closed')
ON CONFLICT (slug) DO NOTHING;

-- Branch subgroups: college-branch-ce | -cse | -extc
INSERT INTO groups (slug, name, kind, parent_id, visibility, join_policy)
SELECT 'college-branch-' || b.code, b.label, 'subgroup', c.id, 'public', 'closed'
FROM (VALUES ('ce', 'CE'), ('cse', 'CSE'), ('extc', 'EXTC')) AS b (code, label)
CROSS JOIN (SELECT id FROM groups WHERE slug = 'college') AS c
ON CONFLICT (slug) DO NOTHING;

-- Year subgroups: college-year-fe | -se | -te | -be
INSERT INTO groups (slug, name, kind, parent_id, visibility, join_policy)
SELECT 'college-year-' || y.code, y.label, 'subgroup', c.id, 'public', 'closed'
FROM (VALUES ('fe', 'FE'), ('se', 'SE'), ('te', 'TE'), ('be', 'BE')) AS y (code, label)
CROSS JOIN (SELECT id FROM groups WHERE slug = 'college') AS c
ON CONFLICT (slug) DO NOTHING;

-- Branch x year subgroups (12): college-<branch>-<year>, e.g. college-cse-se,
-- named like 'CSE · SE' (U+00B7 middle dot).
INSERT INTO groups (slug, name, kind, parent_id, visibility, join_policy)
SELECT 'college-' || b.code || '-' || y.code,
       b.label || E' · ' || y.label,
       'subgroup', c.id, 'public', 'closed'
FROM (VALUES ('ce', 'CE'), ('cse', 'CSE'), ('extc', 'EXTC')) AS b (code, label)
CROSS JOIN (VALUES ('fe', 'FE'), ('se', 'SE'), ('te', 'TE'), ('be', 'BE')) AS y (code, label)
CROSS JOIN (SELECT id FROM groups WHERE slug = 'college') AS c
ON CONFLICT (slug) DO NOTHING;

-- ─── Membership backfill ──────────────────────────────────────────────────────
-- Every profile_complete user with a branch and year joins four groups:
-- college, their branch, their year and their branch-year combo.

INSERT INTO group_members (group_id, user_id, role, attrs)
SELECT g.id,
       u.id,
       'member',
       jsonb_build_object('branch', u.branch::text, 'year', u.year::text)
FROM users u
JOIN groups g
  ON g.slug = ANY (ARRAY[
       'college',
       'college-branch-' || lower(u.branch::text),
       'college-year-'   || lower(u.year::text),
       'college-'        || lower(u.branch::text) || '-' || lower(u.year::text)
     ])
WHERE u.profile_complete = TRUE
  AND u.branch IS NOT NULL
  AND u.year   IS NOT NULL
ON CONFLICT (group_id, user_id) DO NOTHING;
