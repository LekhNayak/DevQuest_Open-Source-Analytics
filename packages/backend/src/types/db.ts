export type DifficultyLabel = 'easy' | 'medium' | 'hard' | 'expert';

export interface DbUser {
  id: string;
  github_id: string | null;
  github_username: string | null;
  github_avatar_url: string | null;
  email: string | null;
  password_hash?: string | null;
  full_name: string | null;
  uid: string | null;
  branch: string | null;
  year: string | null;
  profile_complete: boolean;
  last_seen_at?: Date | null;
  created_at: Date;
  updated_at: Date;
}

// ─── repos ───────────────────────────────────────────────────────────────────

export type RepoSyncState = 'pending' | 'syncing' | 'ready' | 'error';

export interface DbRepo {
  id: string;
  github_id: number;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  watchers: number;
  open_issues_count: number;
  license: string | null;
  topics: string[];
  default_branch: string;
  homepage: string | null;
  github_url: string | null;
  readme_content: string | null;
  sonarqube_last_scanned_at: Date | null;
  sonarqube_cache_valid: boolean;
  /** Issues watermark (migration 009). */
  github_issues_synced_at: Date | null;
  // Added in migration 013
  sync_state: RepoSyncState;
  meta_synced_at: Date | null;
  languages_synced_at: Date | null;
  contributors_synced_at: Date | null;
  sync_error: string | null;
  last_requested_at: Date | null;
  is_featured: boolean;
  created_at: Date;
  updated_at: Date;
}

// ─── github_accounts (migration 014) ─────────────────────────────────────────

export type GithubTokenStatus = 'active' | 'invalid';
export type GithubAccountSyncState = 'pending' | 'syncing' | 'ok' | 'error';

/**
 * Full row. Contains the encrypted token: never `SELECT *` this table and never
 * return it from an API; select explicit columns (see DbGithubAccountSafe).
 */
export interface DbGithubAccount {
  user_id: string;
  github_id: number;
  login: string;
  avatar_url: string | null;
  access_token_enc: string;
  scopes: string[];
  token_status: GithubTokenStatus;
  connected_at: Date;
  contrib_synced_through: Date | null;
  backfill_done: boolean;
  last_synced_at: Date | null;
  next_sync_at: Date;
  sync_state: GithubAccountSyncState;
  last_error: string | null;
}

export type DbGithubAccountSafe = Omit<DbGithubAccount, 'access_token_enc'>;

// ─── groups (migration 015) ──────────────────────────────────────────────────

export type GroupKind = 'org' | 'subgroup' | 'room';
export type GroupVisibility = 'public' | 'private';
export type GroupJoinPolicy = 'closed' | 'open' | 'invite_code' | 'domain';
export type GroupMemberRole = 'owner' | 'admin' | 'member';

export interface DbGroup {
  id: string;
  slug: string;
  name: string;
  kind: GroupKind;
  parent_id: string | null;
  visibility: GroupVisibility;
  join_policy: GroupJoinPolicy;
  invite_code: string | null;
  owner_user_id: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  settings: Record<string, unknown>;
  created_at: Date;
}

export interface DbGroupMember {
  group_id: string;
  user_id: string;
  role: GroupMemberRole;
  joined_at: Date;
  /** Free-form member attributes, e.g. { branch: 'CSE', year: 'SE' } for college groups. */
  attrs: Record<string, unknown>;
}

// ─── contributions (migration 016) ───────────────────────────────────────────

export type ContributionSource = 'github_sync' | 'legacy_resolve';
export type ContributionStatus = 'counted' | 'excluded' | 'capped' | 'revoked' | 'superseded';

export interface DbContribution {
  id: string;
  user_id: string;
  source: ContributionSource;

  pr_node_id: string | null;
  pr_number: number;
  pr_url: string | null;
  pr_title: string | null;
  pr_created_at: Date | null;
  merged_at: Date;
  additions: number;
  deletions: number;
  changed_files: number;
  author_association: string | null;
  merged_by: string | null;

  repo_full_name: string;
  repo_owner: string;
  repo_github_id: number | null;
  repo_id: string | null;
  repo_stars: number;
  repo_language: string | null;
  repo_is_fork: boolean;

  linked_issue_id: string | null;
  bonus_difficulty: DifficultyLabel | null;
  base_points: number;
  bonus_points: number;
  status: ContributionStatus;
  exclusion_reason: string | null;
  /** GENERATED ALWAYS (STORED): status = 'counted' ? base_points + bonus_points : 0. Never write it. */
  points: number;
  scoring_version: number;

  first_seen_at: Date;
  updated_at: Date;
}
