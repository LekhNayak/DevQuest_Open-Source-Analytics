import { apiClient } from './client';
import type { User } from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

export async function register(
  email: string,
  password: string,
): Promise<{ token: string; user: User; profileComplete: boolean }> {
  const { data } = await apiClient.post<ApiSuccess<{ token: string; user: User; profileComplete: boolean }>>(
    '/auth/register',
    { email, password },
  );
  return data.data;
}

export async function login(
  email: string,
  password: string,
): Promise<{ token: string; user: User; profileComplete: boolean }> {
  const { data } = await apiClient.post<ApiSuccess<{ token: string; user: User; profileComplete: boolean }>>(
    '/auth/login',
    { email, password },
  );
  return data.data;
}

export async function getMe(): Promise<User> {
  const { data } = await apiClient.get<ApiSuccess<User>>('/auth/me');
  return data.data;
}

export async function completeOnboarding(
  fullName: string,
  uid: string,
  branch: string,
  year: string,
  githubUsername: string,
): Promise<{ token: string; user: User }> {
  const { data } = await apiClient.post<ApiSuccess<{ token: string; user: User }>>(
    '/onboarding/complete',
    { fullName, uid, branch, year, githubUsername },
  );
  return data.data;
}

export async function getOnboardingStatus(): Promise<{ profileComplete: boolean; user: User }> {
  const { data } = await apiClient.get<ApiSuccess<{ profileComplete: boolean; user: User }>>(
    '/onboarding/status',
  );
  return data.data;
}
