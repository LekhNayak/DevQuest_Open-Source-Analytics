import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../stores/authStore';
import { exchangeGithubCode } from '../api/auth';
import { getApiErrorCode, getApiErrorMessage } from '../api/client';
import { ErrorState, Spinner } from '../components/ui';

/** Landing page for the GitHub *login* flow: trades the one-time `?code=` for a session. */
export default function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const code = searchParams.get('code');

  const [error, setError] = useState<string | null>(code ? null : 'The GitHub login link is missing its code. Please try again.');

  // The code is single-use: StrictMode runs effects twice in dev, so guard with a ref (refs survive the
  // simulated remount) and track real unmounts separately so a finished exchange never navigates a user away.
  const started = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    document.title = 'Signing in — DevQuest';
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (code && !started.current) {
      started.current = true;
      exchangeGithubCode(code)
        .then(({ token, user }) => {
          setSession(token, user);
          if (mounted.current) navigate(user.profile_complete ? '/dashboard' : '/onboarding', { replace: true });
        })
        .catch((err: unknown) => {
          if (!mounted.current) return;
          setError(
            getApiErrorCode(err) === 'invalid_code'
              ? 'This login link has expired or was already used. Please try signing in again.'
              : getApiErrorMessage(err, 'Could not complete GitHub sign-in. Please try again.'),
          );
        });
    }
    return () => {
      mounted.current = false;
    };
  }, [code, navigate, setSession]);

  if (error) {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] bg-surface flex items-center justify-center">
        <ErrorState title="GitHub sign-in failed" message={error}>
          <Link
            to="/login"
            className="inline-flex items-center justify-center px-4 py-2 text-sm font-bold bg-brand text-black border-2 border-black rounded-full neo-shadow hover:bg-brand-dark transition-colors"
          >
            Back to sign in
          </Link>
        </ErrorState>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-surface flex flex-col items-center justify-center gap-3">
      <Spinner size="lg" />
      <p className="text-sm font-bold text-black font-body">Signing you in with GitHub…</p>
    </div>
  );
}
