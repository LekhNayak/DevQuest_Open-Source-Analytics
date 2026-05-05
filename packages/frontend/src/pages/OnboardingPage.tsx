import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import axios from 'axios';
import { useAuthStore } from '../stores/authStore';
import { completeOnboarding, getMe } from '../api/auth';
import { Button } from '../components/ui';

const BRANCHES = ['CE', 'CSE', 'EXTC'] as const;
const YEARS    = ['FE', 'SE', 'TE', 'BE'] as const;

interface FormState {
  fullName: string;
  uid: string;
  branch: string;
  year: string;
  githubUsername: string;
}

const inputClass =
  'w-full bg-surface border-2 border-black rounded-[12px] px-4 py-2.5 text-sm font-body font-medium ' +
  'placeholder:font-normal placeholder:text-gray-400 focus:outline-none focus:ring-4 focus:ring-brand transition-all';

export default function OnboardingPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { setToken, setUser } = useAuthStore();

  useEffect(() => {
    document.title = 'Complete Profile — DevQuest';
  }, []);

  const [form, setForm] = useState<FormState>({ fullName: '', uid: '', branch: '', year: '', githubUsername: '' });
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    const urlToken = searchParams.get('token');
    if (!urlToken) return;

    setToken(urlToken);
    setSearchParams({}, { replace: true });
    getMe()
      .then((userData) => setUser(userData))
      .catch(() => { /* ignore — user can still fill the form */ });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mutation = useMutation({
    mutationFn: () => completeOnboarding(form.fullName, form.uid, form.branch, form.year, form.githubUsername),
    onSuccess: ({ token, user }) => {
      setToken(token);
      setUser(user);
      navigate('/dashboard', { replace: true });
    },
    onError: (err: unknown) => {
      const msg = axios.isAxiosError(err)
        ? (err.response?.data?.error as string | undefined) ?? err.message
        : 'Something went wrong';
      setApiError(msg ?? null);
    },
  });

  function handleChange(field: keyof FormState, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setApiError(null);
  }

  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center p-4 bg-surface">
      <div className="w-full max-w-md">
        <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-8">
          <div className="h-12 w-12 rounded-[12px] border-2 border-black bg-brand neo-shadow flex items-center justify-center mb-5">
            <svg viewBox="0 0 20 20" className="h-7 w-7 fill-white">
              <path d="M10 2L3 7v6l7 5 7-5V7L10 2z" />
            </svg>
          </div>
          <h1 className="text-2xl font-black text-black font-display mb-1">Complete your profile</h1>
          <p className="text-sm text-gray-500 font-body mb-6">
            Fill in your college details to join the leaderboard.
          </p>

          <form
            onSubmit={(e) => { e.preventDefault(); mutation.mutate(); }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-black text-black mb-1.5">Full name</label>
              <input
                type="text"
                value={form.fullName}
                onChange={(e) => handleChange('fullName', e.target.value)}
                placeholder="Rohan Nayak"
                required
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-black text-black mb-1.5">College UID</label>
              <input
                type="text"
                value={form.uid}
                onChange={(e) => handleChange('uid', e.target.value)}
                placeholder="2021XXXX"
                required
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-black text-black mb-1.5">Branch</label>
              <select
                value={form.branch}
                onChange={(e) => handleChange('branch', e.target.value)}
                required
                className={inputClass}
              >
                <option value="">Select branch</option>
                {BRANCHES.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>

            <div>
              <label className="block text-xs font-black text-black mb-1.5">Year</label>
              <select
                value={form.year}
                onChange={(e) => handleChange('year', e.target.value)}
                required
                className={inputClass}
              >
                <option value="">Select year</option>
                {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>

            <div>
              <label className="block text-xs font-black text-black mb-1.5">GitHub Username</label>
              <input
                type="text"
                value={form.githubUsername}
                onChange={(e) => handleChange('githubUsername', e.target.value)}
                placeholder="octocat"
                required
                className={inputClass}
              />
              <p className="text-[10px] text-gray-400 font-body mt-1">
                Used to verify pull requests when claiming points.
              </p>
            </div>

            {apiError && (
              <p className="text-xs font-bold text-black bg-gray-50 border-2 border-black rounded-[12px] px-3 py-2">
                {apiError}
              </p>
            )}

            <Button variant="primary" type="submit" loading={mutation.isPending} className="w-full mt-2" size="lg">
              Complete setup
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
