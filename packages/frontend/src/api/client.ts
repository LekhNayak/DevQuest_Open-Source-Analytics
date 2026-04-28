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

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status;
      const hasIncomingToken = new URLSearchParams(window.location.search).get('token');

      if (status === 401) {
        if (!hasIncomingToken) {
          useAuthStore.getState().logout();
          window.location.href = '/login';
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
