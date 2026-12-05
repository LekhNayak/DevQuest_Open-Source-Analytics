import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { useAuthStore } from '../stores/authStore';
import { githubLoginUrl, login, register } from '../api/auth';
import { getApiErrorMessage } from '../api/client';
import { githubErrorMessage } from '../utils/githubErrors';
import { GithubMark } from '../components/GithubConnectCard';
import Button from '../components/ui/Button';

type Mode = 'signin' | 'signup';

export default function LoginPage() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const setSession = useAuthStore((s) => s.setSession);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => { document.title = 'Sign in — DevQuest'; }, []);
  // Already signed in: go where the profile state says. (No user yet = /auth/me still loading, so wait.)
  useEffect(() => {
    if (isAuthenticated && user) navigate(user.profile_complete ? '/dashboard' : '/onboarding', { replace: true });
  }, [isAuthenticated, navigate, user]);

  // The backend redirects here with ?github=error&reason=<code> when the GitHub login flow fails.
  // Show it once, then strip it from the URL so a refresh doesn't resurrect the banner.
  useEffect(() => {
    if (searchParams.get('github') !== 'error') return;
    setApiError(githubErrorMessage(searchParams.get('reason')));
    const next = new URLSearchParams(searchParams);
    next.delete('github');
    next.delete('reason');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const mutation = useMutation({
    mutationFn: () =>
      mode === 'signin' ? login(email, password) : register(email, password),
    onSuccess: ({ token, user, profileComplete }) => {
      setSession(token, user);
      navigate(profileComplete ? '/dashboard' : '/onboarding', { replace: true });
    },
    onError: (err: unknown) => {
      setApiError(getApiErrorMessage(err));
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setApiError(null);
    if (mode === 'signup' && password !== confirmPassword) {
      setApiError('Passwords do not match');
      return;
    }
    mutation.mutate();
  }

  function switchMode(next: Mode) {
    setMode(next);
    setApiError(null);
    setPassword('');
    setConfirmPassword('');
  }

  const inputClass =
    'w-full bg-surface border-2 border-black rounded-[12px] px-4 py-2.5 text-sm font-body font-medium ' +
    'placeholder:font-normal placeholder:text-gray-400 focus:outline-none focus:ring-4 focus:ring-brand transition-all';

  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center p-4 bg-surface relative overflow-hidden">
      {[
        { x: '10%', y: '20%', color: 'bg-brand', delay: 0 },
        { x: '80%', y: '10%', color: 'bg-black', delay: 0.2 },
        { x: '70%', y: '70%', color: 'bg-white', delay: 0.4 },
        { x: '15%', y: '75%', color: 'bg-black', delay: 0.6 },
      ].map((shape, i) => (
        <motion.div
          key={i}
          className={`absolute h-16 w-16 rounded-[12px] border-2 border-black opacity-20 ${shape.color}`}
          style={{ left: shape.x, top: shape.y }}
          animate={{ y: [0, -12, 0], rotate: [0, 10, 0] }}
          transition={{ repeat: Infinity, duration: 4 + i, delay: shape.delay, ease: 'easeInOut' }}
        />
      ))}

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="w-full max-w-sm relative z-10"
      >
        <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-8">
          <div className="h-14 w-14 rounded-[12px] border-2 border-black bg-brand neo-shadow flex items-center justify-center mx-auto mb-5">
            <svg viewBox="0 0 20 20" className="h-8 w-8 fill-white">
              <path d="M10 2L3 7v6l7 5 7-5V7L10 2z" />
            </svg>
          </div>

          <h1 className="text-2xl font-black text-black font-display mb-1 text-center">
            {mode === 'signin' ? 'Sign in to DevQuest' : 'Create an account'}
          </h1>
          <p className="text-sm text-gray-500 font-body mb-6 text-center">
            {mode === 'signin'
              ? 'Contribute to open-source, earn points, climb the leaderboard.'
              : 'Join DevQuest and start contributing today.'}
          </p>

          {/* Mode tabs */}
          <div className="flex border-2 border-black rounded-[12px] overflow-hidden mb-6">
            {(['signin', 'signup'] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => switchMode(m)}
                className={`flex-1 py-2 text-xs font-black uppercase tracking-wider transition-colors ${
                  mode === m ? 'bg-black text-white' : 'bg-white text-black hover:bg-gray-50'
                }`}
              >
                {m === 'signin' ? 'Sign In' : 'Sign Up'}
              </button>
            ))}
          </div>

          {apiError && (
            <p role="alert" className="mb-4 text-xs font-bold text-black bg-red-50 border-2 border-black rounded-[12px] px-3 py-2">
              {apiError}
            </p>
          )}

          <Button
            variant="white"
            type="button"
            size="lg"
            className="w-full"
            onClick={() => { window.location.href = githubLoginUrl(); }}
          >
            <GithubMark className="h-5 w-5" />
            Continue with GitHub
          </Button>

          <div className="flex items-center gap-3 my-5" aria-hidden="true">
            <div className="flex-1 border-t-2 border-black" />
            <span className="text-[10px] font-black uppercase tracking-wider text-gray-500">or use email</span>
            <div className="flex-1 border-t-2 border-black" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-black text-black mb-1.5">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setApiError(null); }}
                placeholder="you@example.com"
                required
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-black text-black mb-1.5">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setApiError(null); }}
                placeholder={mode === 'signup' ? 'At least 8 characters' : '••••••••'}
                required
                className={inputClass}
              />
            </div>

            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-black text-black mb-1.5">Confirm Password</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => { setConfirmPassword(e.target.value); setApiError(null); }}
                  placeholder="••••••••"
                  required
                  className={inputClass}
                />
              </div>
            )}

            <Button
              variant="primary"
              type="submit"
              loading={mutation.isPending}
              className="w-full mt-2"
              size="lg"
            >
              {mode === 'signin' ? 'Sign In' : 'Create Account'}
            </Button>
          </form>
        </div>
        <p className="text-center text-xs text-gray-400 mt-4 font-body">
          By signing in, you agree to the platform terms.
        </p>
      </motion.div>
    </div>
  );
}
