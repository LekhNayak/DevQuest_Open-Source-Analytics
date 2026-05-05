// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string | null;
  github_username: string | null;
  github_avatar_url: string | null;
  full_name: string | null;
  uid: string | null;
  branch: string | null;
  year: string | null;
  profile_complete: boolean;
  created_at: string;
}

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
  assignees: string[];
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

export interface UserRanks {
  overall: { rank: number; total: number };
  branch: { rank: number; total: number; branch: string | null };
  year: { rank: number; total: number; year: string | null };
  branchYear: { rank: number; total: number };
}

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
