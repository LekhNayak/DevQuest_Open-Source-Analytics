import { useState, useEffect } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { completeOnboarding } from '../api/auth';
import { getApiErrorMessage } from '../api/client';
import { Button, Spinner } from '../components/ui';
import GithubConnectCard from '../components/GithubConnectCard';

const BRANCHES = ['CE', 'CSE', 'EXTC'] as const;
const YEARS    = ['FE', 'SE', 'TE', 'BE'] as const;

interface FormState {
  fullName: string;
  uid: string;
  branch: string;
  year: string;
}

const inputClass =
  'w-full bg-surface border-2 border-black rounded-[12px] px-4 py-2.5 text-sm font-body font-medium ' +
  'placeholder:font-normal placeholder:text-gray-400 focus:outline-none focus:ring-4 focus:ring-brand transition-all';

function StepDots({ step }: { step: 1 | 2 }) {
  return (
    <div className="flex items-center gap-2 mb-5" aria-label={`Step ${step} of 2`}>
      {([1, 2] as const).map((n) => (
        <span
          key={n}
          className={`h-2.5 w-10 rounded-full border-2 border-black ${n <= step ? 'bg-brand' : 'bg-white'}`}
        />
      ))}
      <span className="ml-1 text-[10px] font-black uppercase tracking-wider text-gray-500">Step {step} of 2</span>
    </div>
  );
}

export default function OnboardingPage() {
  const [searchParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const setSession = useAuthStore((s) => s.setSession);

  const [skipped, setSkipped] = useState(false);
  const [form, setForm] = useState<FormState>({ fullName: '', uid: '', branch: '', year: '' });
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Complete Profile — DevQuest';
  }, []);

  const mutation = useMutation({
    mutationFn: () => completeOnboarding(form.fullName.trim(), form.uid.trim(), form.branch, form.year),
    onSuccess: ({ token, user: updated }) => {
      // profile_complete is now true, so the guard below sends the user to /dashboard.
      setSession(token, updated);
    },
    onError: (err: unknown) => {
      setApiError(getApiErrorMessage(err));
    },
  });

  function handleChange(field: keyof FormState, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setApiError(null);
  }

  // Already onboarded (e.g. direct navigation, or just finished the form).
  if (user?.profile_complete) return <Navigate to="/dashboard" replace />;
  // Signed in but /auth/me hasn't returned yet (route guard already ensured there is a session).
  if (!user) {
    return (
      <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center bg-surface">
        <Spinner size="lg" />
      </div>
    );
  }

  const connected = user.github.connected;
  // Keep the card mounted while a ?github=… redirect is being processed (it toasts and strips the params).
  const handlingRedirect = searchParams.has('github');
  const step: 1 | 2 = connected || skipped ? 2 : 1;

  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center p-4 bg-surface">
      <div className="w-full max-w-md">
        {step === 1 ? (
          <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-8">
            <StepDots step={1} />
            <h1 className="text-2xl font-black text-black font-display mb-1">Connect your GitHub</h1>
            <p className="text-sm text-gray-500 font-body mb-6">
              This is how DevQuest finds your merged pull requests and puts you on the leaderboard.
            </p>

            <GithubConnectCard />

            <Button variant="white" className="w-full mt-5" onClick={() => setSkipped(true)}>
              Skip for now
            </Button>
            <p className="text-[10px] text-gray-400 font-body mt-2 text-center">
              You can connect later from your dashboard, but you will not appear on leaderboards until you do.
            </p>
          </div>
        ) : (
          <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-8">
            <StepDots step={2} />
            <h1 className="text-2xl font-black text-black font-display mb-1">Complete your profile</h1>
            <p className="text-sm text-gray-500 font-body mb-6">
              Fill in your college details to join the college leaderboards.
            </p>

            {connected || handlingRedirect ? (
              <div className="mb-5">
                <GithubConnectCard compact />
              </div>
            ) : (
              <p className="mb-5 text-xs font-bold text-black bg-surface border-2 border-black rounded-[12px] px-3 py-2">
                GitHub is not connected. You can connect it from your dashboard at any time.
              </p>
            )}

            <form
              onSubmit={(e) => { e.preventDefault(); setApiError(null); mutation.mutate(); }}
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

              {apiError && (
                <p role="alert" className="text-xs font-bold text-black bg-red-50 border-2 border-black rounded-[12px] px-3 py-2">
                  {apiError}
                </p>
              )}

              <Button variant="primary" type="submit" loading={mutation.isPending} className="w-full mt-2" size="lg">
                Complete setup
              </Button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
