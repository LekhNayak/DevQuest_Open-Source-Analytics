# GitHub OAuth Login Bug — Root Cause & Fix
**Project:** DevQuest — Open Source Analytics Platform
**Date:** April 28, 2026
**Status:** ✅ Resolved

---

## The Symptom

After clicking "Continue with GitHub" and authorizing the app on GitHub,
the user was redirected back to the frontend but:
- Was NOT logged in
- Landed on `/login` or `/` instead of `/dashboard` or `/onboarding`
- The URL would briefly flash `?token=eyJ...` then immediately snap to `/login`

---

## Root Causes Found (in order of discovery)

### Bug 1 — Wrong API URL for OAuth redirect
**File:** `packages/frontend/src/api/auth.ts`

`loginWithGithub()` was pointing at the frontend server instead of the backend:
```ts
// BROKEN — hits localhost:5173 (Vite), not the Express backend
window.location.href = '/api/auth/github';

// FIXED — hits the actual backend
window.location.href = `${import.meta.env.VITE_API_URL}/auth/github`;
```
Also required creating `packages/frontend/.env`:
```
VITE_API_URL=http://localhost:3000/api
```
Vite only reads `.env` from its own package folder — the root `.env`
is invisible to `import.meta.env`.

---

### Bug 2 — `setToken` did not set `isAuthenticated`
**File:** `packages/frontend/src/stores/authStore.ts`

When the token arrived from the URL and `setToken()` was called,
`isAuthenticated` stayed `false` because the setter never updated it:
```ts
// BROKEN
setToken: (token) => set({ token }),

// FIXED
setToken: (token) => set({ token, isAuthenticated: true }),
```

---

### Bug 3 — OnboardingPage didn't fetch the user after reading token
**File:** `packages/frontend/src/pages/OnboardingPage.tsx`

The `useEffect` was calling `setToken` but never calling `getMe()`
to populate the `user` object in the store. So `user` was always
`null` even after the token was set:
```ts
// BROKEN
useEffect(() => {
  const urlToken = searchParams.get('token');
  if (urlToken) {
    setToken(urlToken);
    setSearchParams({}, { replace: true });
    // user never fetched!
  }
}, []);

// FIXED
useEffect(() => {
  const urlToken = searchParams.get('token');
  if (!urlToken) return;

  setToken(urlToken);
  setSearchParams({}, { replace: true });
  getMe()
    .then((userData) => setUser(userData))
    .catch(console.error);
}, []);
```

---

### Bug 4 — DashboardPage queries fired before user was loaded
**File:** `packages/frontend/src/pages/DashboardPage.tsx`

`useQuery` for watched repos and leaderboard ranks fired on the
first render before the `useEffect` had a chance to read the token
and fetch the user. Both queries went out with no auth header and
failed with 401:
```ts
// FIXED — add enabled guard to both queries
const { data: watched } = useQuery({
  queryKey: ['repos', 'watched'],
  queryFn: getWatchedRepos,
  enabled: !!user,   // ← only fires once user is loaded
});

const { data: ranks } = useQuery({
  queryKey: ['leaderboard', 'my-rank'],
  queryFn: getMyRank,
  enabled: !!user,   // ← only fires once user is loaded
});
```

---

### Bug 5 — Stale token in store triggered 401 → interceptor redirected to /login
**File:** `packages/frontend/src/hooks/useAuth.ts`

`useAuthInit()` runs on every app mount. If a stale/expired token
was persisted in Zustand from a previous session, it called `getMe()`
which returned 401. The axios interceptor then fired `window.location.href = '/login'`
which killed the incoming fresh OAuth session:
```ts
// FIXED — logout silently on bad token, don't let interceptor redirect
getMe()
  .then(setUser)
  .catch(() => {
    logout(); // clear bad token without triggering interceptor
  });
```

---

### Bug 6 — 401 interceptor redirected even when a fresh token was incoming
**File:** `packages/frontend/src/api/client.ts`

The axios 401 interceptor would unconditionally redirect to `/login`
on any 401 — including ones that fired during the OAuth callback
when a fresh `?token=` was already in the URL:
```ts
// BROKEN
if (axios.isAxiosError(error) && error.response?.status === 401) {
  useAuthStore.getState().logout();
  window.location.href = '/login';
}

// FIXED — don't redirect if a fresh token is arriving
if (axios.isAxiosError(error) && error.response?.status === 401) {
  const hasIncomingToken = new URLSearchParams(window.location.search).get('token');
  if (!hasIncomingToken) {
    useAuthStore.getState().logout();
    window.location.href = '/login';
  }
}
```

---

### Bug 7 — ProtectedRoute blocked render before useEffect could read token ✅ FINAL FIX
**File:** `packages/frontend/src/App.tsx`

This was the **root cause of the visible symptom**. React renders
`ProtectedRoute` synchronously before any `useEffect` runs.
`isAuthenticated` is `false` at render time (token not read yet),
so `ProtectedRoute` immediately fired `<Navigate to="/login">` —
killing the session before the `useEffect` on `DashboardPage`
ever got a chance to read `?token=` from the URL:

```ts
// BROKEN — redirects before useEffect can read the token
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  return isAuthenticated ? <>{children}</> : <Navigate to="/login" replace />;
}

// FIXED — allow render if a fresh token is in the URL
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const hasIncomingToken = new URLSearchParams(window.location.search).get('token');

  if (!isAuthenticated && !hasIncomingToken) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
```

---

## The Full Failure Chain (what was actually happening)

```
1. loginWithGithub() → pointed at wrong port (5173 not 3000)
   └─ FIXED: VITE_API_URL env var + frontend .env file

2. GitHub OAuth opens ✓ (after Bug 1 fixed)

3. GitHub redirects to backend callback ✓
   Backend issues JWT and redirects to:
   http://localhost:5173/dashboard?token=eyJ...

4. React app loads at /dashboard?token=eyJ...
   ↓
   App.tsx renders
   ↓
   useAuthInit() fires — stale token in store → getMe() → 401
   ↓
   Interceptor fires → window.location.href = '/login'  ← killed here
   (fixed by Bug 5 + Bug 6)

5. Even after 5+6 fixed:
   App.tsx renders ProtectedRoute synchronously
   isAuthenticated = false (token not read yet)
   ProtectedRoute → <Navigate to="/login">  ← killed here
   useEffect never runs
   (fixed by Bug 7 — the final fix)
```

---

## Key Lessons

1. **`useEffect` runs AFTER render** — never rely on it to set state
   that a synchronously-evaluated guard (like `ProtectedRoute`) depends on.

2. **Vite `.env` must be in the package folder** — root-level `.env`
   is invisible to `import.meta.env`.

3. **axios interceptors are global** — a 401 interceptor that
   redirects unconditionally will kill OAuth flows mid-flight.

4. **Always guard queries with `enabled: !!user`** when the query
   requires auth — otherwise they fire before the user is loaded.

5. **OAuth token delivery via URL params** requires the receiving
   route to be accessible even when not yet authenticated.

---

## Files Changed

| File | Change |
|---|---|
| `packages/frontend/.env` | Created — added `VITE_API_URL` |
| `src/api/auth.ts` | `loginWithGithub` uses `VITE_API_URL` |
| `src/stores/authStore.ts` | `setToken` sets `isAuthenticated: true` |
| `src/pages/OnboardingPage.tsx` | `useEffect` calls `getMe()` after `setToken` |
| `src/pages/DashboardPage.tsx` | `useEffect` fix + `enabled: !!user` on queries |
| `src/hooks/useAuth.ts` | Catch calls `logout()` instead of letting interceptor fire |
| `src/api/client.ts` | 401 interceptor skips redirect if `?token=` is in URL |
| `src/App.tsx` | `ProtectedRoute` allows render if `?token=` is in URL |
