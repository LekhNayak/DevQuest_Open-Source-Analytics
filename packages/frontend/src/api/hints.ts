import { apiClient } from './client';
import type { Hint } from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

export async function getHint(issueId: string, level: 1 | 2 | 3): Promise<Hint> {
  const { data } = await apiClient.post<ApiSuccess<Hint>>(`/hints/${issueId}/${level}`);
  return data.data;
}
