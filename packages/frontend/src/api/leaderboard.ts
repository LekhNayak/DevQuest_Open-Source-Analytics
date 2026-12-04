import { apiClient } from './client';
import type { PaginatedLeaderboard, UserRanks } from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

interface PageParams {
  page?: number;
  limit?: number;
}

/** @deprecated Use getLeaderboardV2 (api/groups.ts). */
export async function getOverall(params?: PageParams): Promise<PaginatedLeaderboard> {
  const { data } = await apiClient.get<ApiSuccess<PaginatedLeaderboard>>('/leaderboard/overall', { params });
  return data.data;
}

/** @deprecated Use getLeaderboardV2 (api/groups.ts). */
export async function getBranch(branch: string, params?: PageParams): Promise<PaginatedLeaderboard> {
  const { data } = await apiClient.get<ApiSuccess<PaginatedLeaderboard>>(`/leaderboard/branch/${branch}`, { params });
  return data.data;
}

/** @deprecated Use getLeaderboardV2 (api/groups.ts). */
export async function getYear(year: string, params?: PageParams): Promise<PaginatedLeaderboard> {
  const { data } = await apiClient.get<ApiSuccess<PaginatedLeaderboard>>(`/leaderboard/year/${year}`, { params });
  return data.data;
}

/** @deprecated Use getLeaderboardV2 (api/groups.ts). */
export async function getBranchYear(branch: string, year: string, params?: PageParams): Promise<PaginatedLeaderboard> {
  const { data } = await apiClient.get<ApiSuccess<PaginatedLeaderboard>>(
    `/leaderboard/branch/${branch}/year/${year}`,
    { params },
  );
  return data.data;
}

/** @deprecated Use getLeaderboardV2 (api/groups.ts). */
export async function getMyRank(): Promise<UserRanks> {
  const { data } = await apiClient.get<ApiSuccess<UserRanks>>('/leaderboard/my-rank');
  return data.data;
}

export async function resolveIssue(issueId: string, prUrl?: string): Promise<{
  points_earned: number;
  already_resolved: boolean;
  ranks: UserRanks;
}> {
  const { data } = await apiClient.post<ApiSuccess<{
    points_earned: number;
    already_resolved: boolean;
    ranks: UserRanks;
  }>>('/leaderboard/resolve', { issueId, prUrl });
  return data.data;
}
