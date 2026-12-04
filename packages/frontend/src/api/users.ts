import { apiClient } from './client';
import type {
  ActivityPoint,
  Contribution,
  ContributionStatus,
  Pagination,
  Period,
  SyncInfo,
  UserRepoStat,
  UserStats,
} from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

export interface ContributionsParams {
  page?: number;
  limit?: number;
  status?: ContributionStatus;
  repo?: string;
}

export interface ActivityParams {
  bucket?: 'day' | 'week' | 'month';
  from?: string;
  to?: string;
}

export interface ContributionsPage {
  items: Contribution[];
  pagination: Pagination;
}

export interface ActivityResponse {
  bucket: 'day' | 'week' | 'month';
  points: ActivityPoint[];
}

export interface TriggerSyncResponse {
  queued: boolean;
  nextAllowedAt: string | null;
}

export async function getUserStats(username: string, period?: Period): Promise<UserStats> {
  const { data } = await apiClient.get<ApiSuccess<UserStats>>(`/users/${username}/stats`, {
    params: { period },
  });
  return data.data;
}

export async function getUserContributions(
  username: string,
  params?: ContributionsParams,
): Promise<ContributionsPage> {
  const { data } = await apiClient.get<ApiSuccess<ContributionsPage>>(`/users/${username}/contributions`, {
    params,
  });
  return data.data;
}

export async function getUserActivity(username: string, params?: ActivityParams): Promise<ActivityResponse> {
  const { data } = await apiClient.get<ApiSuccess<ActivityResponse>>(`/users/${username}/activity`, { params });
  return data.data;
}

export async function getUserRepos(username: string): Promise<UserRepoStat[]> {
  const { data } = await apiClient.get<ApiSuccess<UserRepoStat[]>>(`/users/${username}/repos`);
  return data.data;
}

export async function getMyStats(period?: Period): Promise<UserStats> {
  const { data } = await apiClient.get<ApiSuccess<UserStats>>('/me/stats', { params: { period } });
  return data.data;
}

export async function getMyContributions(params?: ContributionsParams): Promise<ContributionsPage> {
  const { data } = await apiClient.get<ApiSuccess<ContributionsPage>>('/me/contributions', { params });
  return data.data;
}

export async function getMySync(): Promise<SyncInfo> {
  const { data } = await apiClient.get<ApiSuccess<SyncInfo>>('/me/sync');
  return data.data;
}

export async function triggerMySync(): Promise<TriggerSyncResponse> {
  const { data } = await apiClient.post<ApiSuccess<TriggerSyncResponse>>('/me/sync');
  return data.data;
}
