import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './stores/authStore';
import { useAuthInit } from './hooks/useAuth';
import PageLayout from './components/layout/PageLayout';
import ErrorBoundary from './components/ErrorBoundary';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import OnboardingPage from './pages/OnboardingPage';
import RepoPage from './pages/RepoPage';
import IssuePage from './pages/IssuePage';
import LeaderboardPage from './pages/LeaderboardPage';
import ProfilePage from './pages/ProfilePage';
import DashboardPage from './pages/DashboardPage';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const hasIncomingToken = new URLSearchParams(window.location.search).get('token');
  if (!isAuthenticated && !hasIncomingToken) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  useAuthInit();

  return (
    <PageLayout>
      <Routes>
        <Route path="/"                              element={<ErrorBoundary><HomePage /></ErrorBoundary>} />
        <Route path="/login"                         element={<ErrorBoundary><LoginPage /></ErrorBoundary>} />
        <Route path="/onboarding"                    element={<ErrorBoundary><OnboardingPage /></ErrorBoundary>} />
        <Route path="/repos/:owner/:name"            element={<ErrorBoundary><RepoPage /></ErrorBoundary>} />
        <Route path="/repos/:owner/:name/issues/:id" element={<ErrorBoundary><IssuePage /></ErrorBoundary>} />
        <Route path="/leaderboard"                   element={<ErrorBoundary><LeaderboardPage /></ErrorBoundary>} />
        <Route path="/profile/:username"             element={<ErrorBoundary><ProfilePage /></ErrorBoundary>} />
        <Route path="/dashboard"                     element={
          <ProtectedRoute>
            <ErrorBoundary><DashboardPage /></ErrorBoundary>
          </ProtectedRoute>
        } />
      </Routes>
    </PageLayout>
  );
}
