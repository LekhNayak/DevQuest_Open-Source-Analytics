import { apiClient } from './client';
import type { IssueDetail, IssueFacets, IssueListParams, IssueListResponse } from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

export async function getIssue(id: string): Promise<IssueDetail> {
  const { data } = await apiClient.get<ApiSuccess<IssueDetail>>(`/issues/${id}`);
  return data.data;
}

/** Open issues across every catalog repo. */
export async function listIssues(p: IssueListParams = {}): Promise<IssueListResponse> {
  const params: Record<string, string | number | boolean> = {};
  if (p.difficulty) params.difficulty = p.difficulty;
  if (p.language)   params.language   = p.language;
  if (p.repo)       params.repo       = p.repo;
  if (p.labels?.length) params.labels = p.labels.join(',');
  if (p.beginner)   params.beginner   = true;
  if (p.unassigned) params.unassigned = true;
  if (p.sort)       params.sort       = p.sort;
  if (p.page)       params.page       = p.page;
  if (p.limit)      params.limit      = p.limit;
  const { data } = await apiClient.get<ApiSuccess<IssueListResponse>>('/issues', { params });
  return data.data;
}

/** Labels, languages and repos the issue browser can filter by, with open-issue counts. */
export async function getIssueFacets(labelLimit = 24): Promise<IssueFacets> {
  const { data } = await apiClient.get<ApiSuccess<IssueFacets>>('/issues/facets', { params: { labels: labelLimit } });
  return data.data;
}
