// ─── Auth ─────────────────────────────────────────────────────────────────────

/** The signed-in user. Alias of MeUser (GET /api/auth/me), kept so older imports keep compiling. */
export type User = MeUser;

// ─── Repos ────────────────────────────────────────────────────────────────────

export interface RepoLanguage {
  language: string;
  bytes: number;
  percentage: number;
}

export interface RepoContributor {
  github_username: string;
  github_avatar_url: string | null;
  contributions: number;
}

export interface Repo {
  id: string;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  open_issues_count: number;
  topics: string[];
  github_url: string;
  homepage: string | null;
  license: string | null;
  default_branch: string;
  updated_at: string;
  sonarqube_cache_valid?: boolean;
  sonarqube_last_scanned_at?: string | null;
  languages?: RepoLanguage[];
  contributors?: RepoContributor[];
}

// GitHub search API returns a different shape from the DB
export interface GitHubSearchRepo {
  id: number;
  full_name: string;
  name: string;
  owner: { login: string; avatar_url: string };
  description: string | null;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  html_url: string;
  topics: string[];
}

export interface GitHubSearchResult {
  items: GitHubSearchRepo[];
  total_count: number;
  page: number;
}

export interface RepoPagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

// ─── Issues ───────────────────────────────────────────────────────────────────

export interface IssueLabel {
  name: string;
  color: string;
}

export type DifficultyLabel = 'easy' | 'medium' | 'hard' | 'expert';
export type IssueSource = 'github' | 'sonarqube';

export interface Issue {
  id: string;
  external_id: string;
  source: IssueSource;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  labels: IssueLabel[];
  assignees: { login: string; avatar_url: string }[];
  author_username: string | null;
  author_avatar_url: string | null;
  github_url: string | null;
  difficulty_score: number | null;
  difficulty_label: DifficultyLabel | null;
  complexity_score: number | null;
  churn_score: number | null;
  loc_affected: number | null;
  comment_count: number;
  created_at: string;
  closed_at: string | null;
  // SonarQube-only fields
  sonarqube_type?: string;
  sonarqube_severity?: string;
  sonarqube_file?: string;
  sonarqube_line?: number;
  sonarqube_component?: string;
}

// ─── Leaderboard ─────────────────────────────────────────────────────────────

/** @deprecated Use LeaderboardEntryV2 (stats overhaul). */
export interface LeaderboardEntry {
  rank: number;
  full_name: string | null;
  uid: string | null;
  branch: string | null;
  year: string | null;
  github_username: string;
  github_avatar_url: string | null;
  total_points: number;
  issues_resolved: number;
  breakdown: {
    easy: number;
    medium: number;
    hard: number;
    expert: number;
  };
}

/** @deprecated Legacy rank shape; superseded by UserStats.ranks. */
export interface UserRanks {
  overall: { rank: number; total: number };
  branch: { rank: number; total: number; branch: string | null };
  year: { rank: number; total: number; year: string | null };
  branchYear: { rank: number; total: number };
}

/** @deprecated Use LeaderboardResponse. */
export interface PaginatedLeaderboard {
  entries: LeaderboardEntry[];
  total: number;
  page: number;
  totalPages: number;
}

// ─── Hints ────────────────────────────────────────────────────────────────────

export interface Hint {
  hintLevel: 1 | 2 | 3;
  text: string;
  cached: boolean;
}

// ─── Stats overhaul (HTTP API contracts, section 4) ──────────────────────────

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface SyncInfo {
  state: 'pending' | 'syncing' | 'ok' | 'error' | 'not_connected';
  lastSyncedAt: string | null;
  nextSyncAt: string | null;
  error: string | null;
}

export type Period = 'week' | 'month' | 'all';
export type ContributionStatus = 'counted' | 'excluded' | 'capped' | 'revoked' | 'superseded';
export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';

// GET /api/auth/me
export interface MeUser {
  id: string;
  email: string | null;
  full_name: string | null;
  uid: string | null;
  branch: 'CE' | 'CSE' | 'EXTC' | null;
  year: 'FE' | 'SE' | 'TE' | 'BE' | null;
  profile_complete: boolean;
  github_username: string | null;
  github_avatar_url: string | null;
  github: {
    connected: boolean;
    login: string | null;
    tokenStatus: 'active' | 'invalid' | null;
    syncState: SyncInfo['state'];
    lastSyncedAt: string | null;
  };
  /** GitHub connected (college groups additionally require profile_complete) */
  competing: boolean;
}

// GET /api/users/:username/stats, GET /api/me/stats
export interface PublicUser {
  username: string;
  fullName: string | null;
  avatarUrl: string | null;
  branch: string | null;
  year: string | null;
}

export interface UserStats {
  user: PublicUser;
  totals: {
    points: number;
    mergedPrs: number;
    reposContributed: number;
    catalogIssuesSolved: number;
    firstAt: string | null;
    lastAt: string | null;
  };
  /** consecutive UTC days with >=1 counted PR */
  streak: { current: number; longest: number };
  breakdown: {
    byDifficulty: Record<Difficulty, number>;
    byStatus: Record<ContributionStatus, number>;
  };
  ranks: {
    group: { slug: string; name: string; kind: string };
    rank: number | null;
    total: number;
    points: number;
  }[];
  sync: SyncInfo;
}

// GET /api/users/:username/contributions, GET /api/me/contributions
export interface Contribution {
  id: string;
  prUrl: string | null;
  prNumber: number;
  title: string | null;
  repo: { fullName: string; stars: number; language: string | null; inCatalog: boolean };
  mergedAt: string;
  additions: number;
  deletions: number;
  basePoints: number;
  bonusPoints: number;
  points: number;
  status: ContributionStatus;
  exclusionReason: string | null;
  linkedIssue: { id: string; title: string; difficulty: Difficulty | null; number: number } | null;
  source: 'github_sync' | 'legacy_resolve';
}

// GET /api/users/:username/activity
export interface ActivityPoint {
  bucket: string;
  prs: number;
  points: number;
}

// GET /api/users/:username/repos
export interface UserRepoStat {
  fullName: string;
  stars: number;
  language: string | null;
  prs: number;
  points: number;
  lastMergedAt: string;
}

// GET /api/leaderboard
export interface LeaderboardEntryV2 {
  /** null when points = 0 (UI shows a dash) */
  rank: number | null;
  user: PublicUser;
  points: number;
  mergedPrs: number;
  catalogIssues: number;
  breakdown: Record<Difficulty, number>;
  lastContributionAt: string | null;
}

export interface LeaderboardResponse {
  group: { slug: string; name: string; kind: string };
  period: Period;
  window: { from: string | null; to: string };
  entries: LeaderboardEntryV2[];
  pagination: Pagination;
  /** null if anonymous */
  me: {
    entry: LeaderboardEntryV2 | null;
    reason: 'github_not_connected' | 'not_a_member' | 'no_points' | null;
  } | null;
}

// GET /api/groups, GET /api/groups/:slug
export interface GroupSummary {
  slug: string;
  name: string;
  kind: string;
  parentSlug: string | null;
  memberCount: number;
  isMember: boolean;
}

// GET /api/stats/overview
export interface StatsOverview {
  members: number;
  competing: number;
  mergedPrs: number;
  pointsAwarded: number;
  reposContributed: number;
  topLanguages: { language: string; prs: number }[];
}

// ─── Stats overhaul: repos and meta ──────────────────────────────────────────

// GET /api/repos, GET /api/repos/watched
export interface RepoSummary {
  id: string;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  /** DB count of open non-PR issues */
  open_issues: number;
  /** GitHub's exact open-issue count (issues only, no PRs); null when unknown. */
  github_open_issues?: number | null;
  /** When issues were last synced (ISO). */
  issues_synced_at?: string | null;
  /** True once every open issue has been imported. */
  issues_backfill_complete?: boolean;
  /** Last issue-sync failure message and when it happened (ISO). */
  issues_last_error?: string | null;
  issues_last_error_at?: string | null;
  topics: string[];
  github_url: string;
  updated_at: string;
  inCatalog?: boolean;
}

// GET /api/repos/:owner/:repo
export interface RepoDetail extends RepoSummary {
  license: string | null;
  homepage: string | null;
  languages: { language: string; percentage: number }[];
  contributors: { github_username: string; github_avatar_url: string | null; contributions: number }[];
  sync_state: 'pending' | 'syncing' | 'ready' | 'error';
  issues_synced_at: string | null;
  watched: boolean;
}

/** Repo "recent" feed items also carry who made the contribution. */
export interface RepoContribution extends Contribution {
  user: PublicUser;
}

// GET /api/repos/:owner/:repo/stats
export interface RepoStats {
  issues: { open: number; closed: number; byDifficulty: Record<Difficulty, number> };
  community: { members: number; prs: number; points: number };
  recent: RepoContribution[];
}

// GET /api/repos/search
export interface RepoSearchResult {
  /** id may be '' when the repo is not in the catalog (see inCatalog) */
  repos: RepoSummary[];
  totalCount: number;
}

// GET /api/issues/:id
export interface IssueDetail extends Issue {
  repo_owner: string;
  repo_name: string;
  solvedBy: {
    username: string;
    avatarUrl: string | null;
    points: number;
    prUrl: string | null;
  } | null;
}

// GET /api/meta
export interface Meta {
  points: Record<Difficulty, number>;
  scoring: { minRepoStars: number; perRepoDailyCap: number; dailyCap: number };
  college: { name: string; slug: 'college' };
}

// ─── Global issue browser (GET /api/issues, /api/issues/facets) ─────────────

/** An open issue from GET /api/issues: the issue plus the repo it belongs to. */
export interface CatalogIssue extends Issue {
  repo_full_name: string;
  repo_owner: string;
  repo_name: string;
  repo_language: string | null;
  /** Has a beginner label such as "good first issue". */
  is_beginner: boolean;
}

export type IssueSort = 'recommended' | 'newest' | 'easiest' | 'discussed';

export interface IssueListParams {
  difficulty?: DifficultyLabel;
  language?: string;
  repo?: string;
  /** Label names; an issue matches if it has any of them. */
  labels?: string[];
  beginner?: boolean;
  unassigned?: boolean;
  sort?: IssueSort;
  page?: number;
  limit?: number;
}

export interface IssueListResponse {
  issues: CatalogIssue[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface IssueFacets {
  labels: { name: string; color: string; count: number }[];
  languages: { name: string; count: number }[];
  repos: { full_name: string; owner: string; name: string; count: number }[];
  totals: { open: number; beginner: number; unassigned: number; repos: number };
}
