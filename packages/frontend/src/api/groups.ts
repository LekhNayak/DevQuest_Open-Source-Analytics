import { apiClient } from './client';
import type { GroupSummary, LeaderboardResponse, Period, StatsOverview } from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

export interface LeaderboardV2Params {
  group: string;
  period?: Period;
  page?: number;
  limit?: number;
}

export async function getGroups(): Promise<GroupSummary[]> {
  const { data } = await apiClient.get<ApiSuccess<GroupSummary[]>>('/groups');
  return data.data;
}

export async function getGroup(slug: string): Promise<GroupSummary> {
  const { data } = await apiClient.get<ApiSuccess<GroupSummary>>(`/groups/${slug}`);
  return data.data;
}

export async function getLeaderboardV2(params: LeaderboardV2Params): Promise<LeaderboardResponse> {
  const { data } = await apiClient.get<ApiSuccess<LeaderboardResponse>>('/leaderboard', { params });
  return data.data;
}

export async function getStatsOverview(group?: string): Promise<StatsOverview> {
  const { data } = await apiClient.get<ApiSuccess<StatsOverview>>('/stats/overview', { params: { group } });
  return data.data;
}
