import { useEffect } from 'react';
import axios from 'axios';
import { useAuthStore } from '../stores/authStore';
import { getMe } from '../api/auth';

export function useAuthInit(): void {
  const token = useAuthStore((s) => s.token);
  const setUser = useAuthStore((s) => s.setUser);
  const logout = useAuthStore((s) => s.logout);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    getMe()
      .then((user) => {
        if (!cancelled) setUser(user);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // Only an invalid/expired token (HTTP 401) ends the session. Rate limits (429),
        // network failures and 5xx keep the persisted session so a blip never logs the user out.
        // The axios interceptor deliberately does not redirect for /auth/me.
        if (axios.isAxiosError(err) && err.response?.status === 401) {
          logout();
        }
      });

    return () => {
      cancelled = true;
    };
  }, [logout, setUser, token]);
}
