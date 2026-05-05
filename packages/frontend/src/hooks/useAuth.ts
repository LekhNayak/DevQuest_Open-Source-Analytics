import { useEffect } from 'react';
import { useAuthStore } from '../stores/authStore';
import { getMe } from '../api/auth';

export function useAuthInit(): void {
  const { token, setUser, logout } = useAuthStore();

  useEffect(() => {
    if (token) {
      getMe()
        .then(setUser)
        .catch(() => {
          logout(); // clear bad token silently — do NOT let interceptor redirect
        });
    }
  }, [logout, setUser, token]);
}
