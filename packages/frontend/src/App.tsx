import { Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import { useAuthStore } from './stores/authStore';
import { useAuthInit } from './hooks/useAuth';
import PageLayout from './components/layout/PageLayout';
import ErrorBoundary from './components/ErrorBoundary';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import AuthCallbackPage from './pages/AuthCallbackPage';
import OnboardingPage from './pages/OnboardingPage';
import RepoPage from './pages/RepoPage';
import IssuePage from './pages/IssuePage';
import LeaderboardPage from './pages/LeaderboardPage';
import ProfilePage from './pages/ProfilePage';
import DashboardPage from './pages/DashboardPage';

/** Requires a session; users who haven't finished onboarding are sent to /onboarding first. */
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  // `user` is briefly null after a reload until /auth/me returns; only redirect once we know.
  if (user && !user.profile_complete) {
    // Keep the query string: the GitHub connect flow returns to /dashboard?github=… and the onboarding
    // page needs those params to show the result.
    return <Navigate to={`/onboarding${location.search}`} replace />;
  }
  return <>{children}</>;
}

/** Requires a session only (used by /onboarding itself). */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function NotFound() {
  return (
    <main className="flex min-h-[calc(100vh-3.5rem)] flex-col items-center justify-center px-4 text-center bg-surface">
      <p className="text-6xl font-black text-black font-display mb-2">404</p>
      <h1 className="text-xl font-black text-black font-display mb-1">Page not found</h1>
      <p className="text-sm text-gray-500 font-body mb-6 max-w-sm">
        The page you are looking for does not exist or has moved.
      </p>
      <Link
        to="/"
        className="inline-flex items-center justify-center px-4 py-2 text-sm font-bold bg-brand text-black border-2 border-black rounded-full neo-shadow hover:bg-brand-dark transition-colors"
      >
        Back to home
      </Link>
    </main>
  );
}

export default function App() {
  useAuthInit();

  return (
    <PageLayout>
      <Routes>
        <Route path="/"                              element={<ErrorBoundary><HomePage /></ErrorBoundary>} />
        <Route path="/login"                         element={<ErrorBoundary><LoginPage /></ErrorBoundary>} />
        <Route path="/auth/callback"                 element={<ErrorBoundary><AuthCallbackPage /></ErrorBoundary>} />
        <Route path="/onboarding"                    element={
          <RequireAuth>
            <ErrorBoundary><OnboardingPage /></ErrorBoundary>
          </RequireAuth>
        } />
        <Route path="/repos/:owner/:name"            element={<ErrorBoundary><RepoPage /></ErrorBoundary>} />
        <Route path="/repos/:owner/:name/issues/:id" element={<ErrorBoundary><IssuePage /></ErrorBoundary>} />
        <Route path="/leaderboard"                   element={<ErrorBoundary><LeaderboardPage /></ErrorBoundary>} />
        <Route path="/profile/:username"             element={<ErrorBoundary><ProfilePage /></ErrorBoundary>} />
        <Route path="/dashboard"                     element={
          <ProtectedRoute>
            <ErrorBoundary><DashboardPage /></ErrorBoundary>
          </ProtectedRoute>
        } />
        <Route path="*"                              element={<NotFound />} />
      </Routes>
    </PageLayout>
  );
}
