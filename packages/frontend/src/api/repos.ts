import { apiClient } from './client';
import type {
  Repo,
  Issue,
  GitHubSearchResult,
  RepoPagination,
  Difficulty,
  Pagination,
  RepoDetail,
  RepoSearchResult,
  RepoStats,
} from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

interface ListReposParams {
  language?: string;
  page?: number;
  limit?: number;
}

interface IssuesParams {
  difficulty?: 'easy' | 'medium' | 'hard' | 'expert';
  source?: 'github' | 'sonarqube';
  page?: number;
  limit?: number;
}

export async function listRepos(params?: ListReposParams): Promise<{ repos: Repo[]; pagination: RepoPagination }> {
  const { data } = await apiClient.get<ApiSuccess<{ repos: Repo[]; pagination: RepoPagination }>>('/repos', { params });
  return data.data;
}

/** @deprecated Use searchReposV2 (contract: RepoSearchResult). */
export async function searchRepos(q: string, language?: string, page = 1): Promise<GitHubSearchResult> {
  const { data } = await apiClient.get<ApiSuccess<GitHubSearchResult>>('/repos/search', {
    params: { q, language, page },
  });
  return data.data;
}

/** @deprecated Use getRepoDetail (contract: RepoDetail). */
export async function getRepo(owner: string, name: string): Promise<Repo> {
  const { data } = await apiClient.get<ApiSuccess<Repo>>(`/repos/${owner}/${name}`);
  return data.data;
}

/** @deprecated Use getRepoIssuesV2. */
export async function getRepoIssues(
  owner: string,
  name: string,
  params?: IssuesParams,
): Promise<{ issues: Issue[]; pagination: RepoPagination }> {
  const { data } = await apiClient.get<ApiSuccess<{ issues: Issue[]; pagination: RepoPagination }>>(
    `/repos/${owner}/${name}/issues`,
    { params },
  );
  return data.data;
}

export async function getWatchedRepos(): Promise<Repo[]> {
  const { data } = await apiClient.get<ApiSuccess<Repo[]>>('/repos/watched');
  return data.data;
}

export async function watchRepo(owner: string, repo: string): Promise<Repo[]> {
  const { data } = await apiClient.post<ApiSuccess<Repo[]>>('/repos/watch', { owner, repo });
  return data.data;
}

export async function unwatchRepo(repoId: string): Promise<{ message: string }> {
  const { data } = await apiClient.delete<ApiSuccess<{ message: string }>>(`/repos/watch/${repoId}`);
  return data.data;
}

export async function triggerScan(
  owner: string,
  name: string,
): Promise<{ issues: Issue[]; scannedAt: string; cached: boolean }> {
  const { data } = await apiClient.post<ApiSuccess<{ issues: Issue[]; scannedAt: string; cached: boolean }>>(
    `/repos/${owner}/${name}/scan`,
  );
  return data.data;
}

export async function getContributors(
  owner: string,
  name: string,
): Promise<Array<{ github_username: string; github_avatar_url: string | null; contributions: number }>> {
  const { data } = await apiClient.get<ApiSuccess<Array<{ github_username: string; github_avatar_url: string | null; contributions: number }>>>(
    `/repos/${owner}/${name}/contributors`,
  );
  return data.data;
}

export async function getActivity(owner: string, name: string): Promise<unknown[]> {
  const { data } = await apiClient.get<ApiSuccess<unknown[]>>(`/repos/${owner}/${name}/activity`);
  return data.data;
}

// ─── Stats overhaul ──────────────────────────────────────────────────────────

export interface IssuesV2Params {
  state?: 'open' | 'closed' | 'all';
  difficulty?: Difficulty;
  page?: number;
  limit?: number;
}

/** Searches the catalog and GitHub; use this instead of the deprecated searchRepos. */
export async function searchReposV2(q: string, page = 1): Promise<RepoSearchResult> {
  const { data } = await apiClient.get<ApiSuccess<RepoSearchResult>>('/repos/search', {
    params: { q, page },
  });
  return data.data;
}

export async function getRepoDetail(owner: string, name: string): Promise<RepoDetail> {
  const { data } = await apiClient.get<ApiSuccess<RepoDetail>>(`/repos/${owner}/${name}`);
  return data.data;
}

export async function getRepoStats(owner: string, name: string): Promise<RepoStats> {
  const { data } = await apiClient.get<ApiSuccess<RepoStats>>(`/repos/${owner}/${name}/stats`);
  return data.data;
}

export async function refreshRepo(owner: string, name: string): Promise<{ queued: boolean }> {
  const { data } = await apiClient.post<ApiSuccess<{ queued: boolean }>>(`/repos/${owner}/${name}/refresh`);
  return data.data;
}

export async function getRepoIssuesV2(
  owner: string,
  name: string,
  params?: IssuesV2Params,
): Promise<{ issues: Issue[]; pagination: Pagination }> {
  const { data } = await apiClient.get<ApiSuccess<{ issues: Issue[]; pagination: Pagination }>>(
    `/repos/${owner}/${name}/issues`,
    { params },
  );
  return data.data;
}
