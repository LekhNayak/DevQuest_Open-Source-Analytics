import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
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
}

const inputClass =
  'w-full bg-gh-overlay border border-gh-border rounded-md px-3 py-2 text-sm text-gh-text ' +
  'placeholder:text-gh-muted focus:outline-none focus:border-gh-blue focus:ring-1 focus:ring-gh-blue transition-colors';

export default function OnboardingPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { setToken, setUser } = useAuthStore();

  useEffect(() => {
    document.title = 'Complete Profile — DevQuest';
  }, []);

  const [form, setForm] = useState<FormState>({ fullName: '', uid: '', branch: '', year: '' });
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
    mutationFn: () => completeOnboarding(form.fullName, form.uid, form.branch, form.year),
    onSuccess: ({ token, user }) => {
      setToken(token);
      setUser(user);
      navigate('/dashboard', { replace: true });
    },
    onError: (err: unknown) => {
      setApiError(err instanceof Error ? err.message : 'Something went wrong');
    },
  });

  function handleChange(field: keyof FormState, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setApiError(null);
  }

  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="bg-gh-canvas border border-gh-border rounded-md p-8">
          <h1 className="text-xl font-bold text-gh-text mb-1">Complete your profile</h1>
          <p className="text-sm text-gh-muted mb-6">
            Fill in your college details to join the leaderboard.
          </p>

          <form
            onSubmit={(e) => { e.preventDefault(); mutation.mutate(); }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-gh-muted mb-1.5">Full name</label>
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
              <label className="block text-xs font-medium text-gh-muted mb-1.5">College UID</label>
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
              <label className="block text-xs font-medium text-gh-muted mb-1.5">Branch</label>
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
              <label className="block text-xs font-medium text-gh-muted mb-1.5">Year</label>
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

            {apiError && (
              <p className="text-xs text-gh-red bg-[#f8514920] border border-[#f8514940] rounded px-3 py-2">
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
