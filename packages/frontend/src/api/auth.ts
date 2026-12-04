import { apiClient } from './client';
import { useAuthStore } from '../stores/authStore';
import type { MeUser } from '../types';

interface ApiSuccess<T> {
  success: true;
  data: T;
}

export interface AuthSession {
  token: string;
  user: MeUser;
  profileComplete: boolean;
}

export async function register(email: string, password: string): Promise<AuthSession> {
  const { data } = await apiClient.post<ApiSuccess<AuthSession>>('/auth/register', { email, password });
  return data.data;
}

export async function login(email: string, password: string): Promise<AuthSession> {
  const { data } = await apiClient.post<ApiSuccess<AuthSession>>('/auth/login', { email, password });
  return data.data;
}

export async function getMe(): Promise<MeUser> {
  const { data } = await apiClient.get<ApiSuccess<MeUser>>('/auth/me');
  return data.data;
}

/** Refetches /auth/me and writes the result into the auth store. Resolves to the fresh user. */
export async function refreshMe(): Promise<MeUser> {
  const user = await getMe();
  useAuthStore.getState().setUser(user);
  return user;
}

export async function completeOnboarding(
  fullName: string,
  uid: string,
  branch: string,
  year: string,
): Promise<{ token: string; user: MeUser }> {
  const { data } = await apiClient.post<ApiSuccess<{ token: string; user: MeUser }>>(
    '/onboarding/complete',
    { fullName, uid, branch, year },
  );
  return data.data;
}

export async function getOnboardingStatus(): Promise<{ profileComplete: boolean; user: MeUser }> {
  const { data } = await apiClient.get<ApiSuccess<{ profileComplete: boolean; user: MeUser }>>(
    '/onboarding/status',
  );
  return data.data;
}

// ─── GitHub connection (stats overhaul) ──────────────────────────────────────

/** Browser URL that starts the GitHub OAuth login flow (full-page navigation, not an XHR). */
export function githubLoginUrl(): string {
  return `${String(apiClient.defaults.baseURL ?? '/api').replace(/\/$/, '')}/auth/github/login`;
}

/** Starts a GitHub connect for the signed-in user; returns the GitHub authorize URL. */
export async function startGithubConnect(): Promise<{ url: string }> {
  const { data } = await apiClient.post<ApiSuccess<{ url: string }>>('/auth/github/connect');
  return data.data;
}

/** Exchanges the one-time code from the login callback for a JWT and the user. */
export async function exchangeGithubCode(code: string): Promise<{ token: string; user: MeUser }> {
  const { data } = await apiClient.post<ApiSuccess<{ token: string; user: MeUser }>>('/auth/github/exchange', {
    code,
  });
  return data.data;
}

/** Disconnects the signed-in user's GitHub account. */
export async function disconnectGithub(): Promise<{ disconnected: boolean }> {
  const { data } = await apiClient.delete<ApiSuccess<{ disconnected: boolean }>>('/auth/github');
  return data.data;
}
