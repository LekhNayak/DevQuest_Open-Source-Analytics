import { apiClient } from './client';
import type { Meta } from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

export async function getMeta(): Promise<Meta> {
  const { data } = await apiClient.get<ApiSuccess<Meta>>('/meta');
  return data.data;
}
