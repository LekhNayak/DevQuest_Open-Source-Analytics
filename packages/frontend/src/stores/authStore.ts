import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { MeUser } from '../types';

interface AuthState {
  user: MeUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  setUser: (user: MeUser) => void;
  setToken: (token: string) => void;
  /** Stores token and user together (single update, single render). */
  setSession: (token: string, user: MeUser) => void;
  logout: () => void;
  checkAuth: () => boolean;
}

interface PersistedAuth {
  token: string | null;
  user: MeUser | null;
  isAuthenticated: boolean;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isAuthenticated: false,
      isLoading: false,

      setUser: (user) => set({ user, isAuthenticated: true }),
      setToken: (token) => set({ token, isAuthenticated: true }),
      setSession: (token, user) => set({ token, user, isAuthenticated: true }),

      logout: () => set({ user: null, token: null, isAuthenticated: false }),

      checkAuth: () => {
        const { token, user } = get();
        return !!(token && user);
      },
    }),
    {
      name: 'auth-storage',
      // v2: the persisted user is now a MeUser (has a `github` block). Sessions persisted by older
      // builds keep their token but drop the stale user; useAuthInit refetches /auth/me on load.
      version: 2,
      migrate: (persisted, version) => {
        const old = (persisted ?? {}) as Partial<PersistedAuth>;
        if (version < 2) {
          return { token: old.token ?? null, user: null, isAuthenticated: !!old.token } satisfies PersistedAuth;
        }
        return old as PersistedAuth;
      },
      partialize: (state): PersistedAuth => ({
        token: state.token,
        user: state.user,
        isAuthenticated: state.isAuthenticated,
      }),
    },
  ),
);
