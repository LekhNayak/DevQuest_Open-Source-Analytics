import { apiClient } from './client';
import type { IssueDetail } from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

export async function getIssue(id: string): Promise<IssueDetail> {
  const { data } = await apiClient.get<ApiSuccess<IssueDetail>>(`/issues/${id}`);
  return data.data;
}
