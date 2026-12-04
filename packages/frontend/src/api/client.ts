import axios from 'axios';
import { useAuthStore } from '../stores/authStore';
import { toast } from '../lib/toast';

export const apiClient = axios.create({
  baseURL: (import.meta.env.VITE_API_URL as string | undefined) ?? '/api',
});

apiClient.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/** Pages where a 401 must never trigger a redirect (they handle auth themselves). */
const NO_REDIRECT_PATHS = ['/login', '/auth/callback'];

function isAuthMeRequest(url: string | undefined): boolean {
  if (!url) return false;
  const path = url.split('?')[0] ?? '';
  return path.replace(/\/+$/, '').endsWith('/auth/me');
}

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;

      if (status === 401) {
        // /auth/me during init is handled by useAuthInit (it logs out on 401 itself).
        if (!isAuthMeRequest(error.config?.url)) {
          useAuthStore.getState().logout();
          const path = window.location.pathname;
          const onAuthPage = NO_REDIRECT_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
          if (!onAuthPage) window.location.href = '/login';
        }
      } else if (status === 429) {
        toast.error('Rate limit exceeded. Please slow down and try again.');
      } else if (status !== undefined && status >= 500) {
        toast.error('A server error occurred. Please try again later.');
      } else if (!error.response) {
        toast.error('Network error — check your connection.');
      }
    }
    return Promise.reject(error);
  },
);

// ─── Error helpers ───────────────────────────────────────────────────────────

interface ApiErrorBody {
  success?: false;
  error?: string;
  code?: string;
}

/** HTTP status of an axios error, or undefined for non-axios / network errors. */
export function getApiErrorStatus(err: unknown): number | undefined {
  return axios.isAxiosError(err) ? err.response?.status : undefined;
}

/** Backend error `code` (e.g. 'github_not_connected') when present. */
export function getApiErrorCode(err: unknown): string | undefined {
  if (!axios.isAxiosError(err)) return undefined;
  const body = err.response?.data as ApiErrorBody | undefined;
  return typeof body?.code === 'string' ? body.code : undefined;
}

/** Human-readable message from an API error envelope, falling back sensibly. */
export function getApiErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (axios.isAxiosError(err)) {
    const body = err.response?.data as ApiErrorBody | undefined;
    if (typeof body?.error === 'string' && body.error) return body.error;
    if (!err.response) return 'Network error — check your connection.';
    return err.message || fallback;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
