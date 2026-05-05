import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ChevronRight, Lightbulb, CheckCircle, AlertCircle, GitPullRequest, GitMerge, ShieldAlert, FileWarning } from 'lucide-react';
import axios from 'axios';
import { getRepoIssues } from '../api/repos';
import { getHint } from '../api/hints';
import { resolveIssue } from '../api/leaderboard';
import { useAuthStore } from '../stores/authStore';
import { Button, DifficultyBadge, Spinner, Modal } from '../components/ui';
import { formatDate } from '../utils/format';
import type { Hint } from '../types';

export default function IssuePage() {
  const { owner, name, id } = useParams<{ owner: string; name: string; id: string }>();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const qc = useQueryClient();

  const [hints, setHints] = useState<(Hint | null)[]>([null, null, null]);
  const [hintLoading, setHintLoading] = useState<Record<number, boolean>>({});
  const [prUrl, setPrUrl] = useState('');
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [isWarningModalOpen, setIsWarningModalOpen] = useState(false);
  const [resolveResult, setResolveResult] = useState<{
    points_earned: number;
    already_resolved: boolean;
  } | null>(null);

  const { data: issue, isLoading } = useQuery({
    queryKey: ['issue', owner, name, id],
    queryFn: async () => {
      const result = await getRepoIssues(owner!, name!, { limit: 100 });
      return result.issues.find((i) => i.id === id) ?? null;
    },
    enabled: !!owner && !!name && !!id,
  });

  useEffect(() => {
    document.title = issue
      ? `${issue.title} — DevQuest`
      : 'Issue — DevQuest';
  }, [issue]);

  const resolveMutation = useMutation({
    mutationFn: () => resolveIssue(id!, prUrl),
    onSuccess: (data) => {
      setResolveError(null);
      setResolveResult({ points_earned: data.points_earned, already_resolved: data.already_resolved });
      void qc.invalidateQueries({ queryKey: ['leaderboard'] });
    },
    onError: (err: unknown) => {
      const msg = axios.isAxiosError(err)
        ? (err.response?.data?.error as string | undefined) ?? err.message ?? 'Failed to resolve issue'
        : 'Failed to resolve issue';
      setResolveError(msg);
      if (msg.includes('Verification failed')) {
        setIsWarningModalOpen(true);
      }
    },
  });

  async function handleGetHint(level: 1 | 2 | 3) {
    setHintLoading((prev) => ({ ...prev, [level]: true }));
    try {
      const hint = await getHint(id!, level);
      setHints((prev) => {
        const next = [...prev];
        next[level - 1] = hint;
        return next;
      });
    } finally {
      setHintLoading((prev) => ({ ...prev, [level]: false }));
    }
  }

  if (isLoading) {
    return <div className="flex justify-center py-24"><Spinner size="lg" /></div>;
  }

  if (!issue) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-24 text-center text-gray-500 text-sm font-body">
        Issue not found.
      </div>
    );
  }

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      {/* Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* LEFT COLUMN: Header & Description */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          
          {/* Tile: Header */}
          <div className="bg-white border-[3px] border-black rounded-[16px] neo-shadow p-6">
            <nav className="text-xs font-bold text-gray-400 flex items-center gap-1 mb-4 flex-wrap">
              <Link to="/" className="hover:text-black transition-colors uppercase tracking-wider">Repos</Link>
              <ChevronRight className="h-3 w-3" />
              <Link to={`/repos/${owner}/${name}`} className="hover:text-black transition-colors truncate max-w-[150px]">
                {owner}/{name}
              </Link>
              <ChevronRight className="h-3 w-3" />
              <span className="text-black font-black uppercase tracking-wider">Issue Detail</span>
            </nav>

            <div className="flex flex-col gap-4">
              <h1 className="text-2xl sm:text-3xl font-black text-black font-display leading-tight">
                {issue.title}
              </h1>
              <div className="flex flex-wrap items-center gap-3">
                {issue.difficulty_label && (
                  <DifficultyBadge label={issue.difficulty_label} showPoints />
                )}
                <div className="h-2 w-2 rounded-full bg-black/10" />
                <span className="text-xs font-bold text-gray-500 font-body">
                  #{issue.external_id}
                </span>
                <span className="text-xs font-bold text-gray-500 font-body">
                  Opened {formatDate(issue.created_at)}
                </span>
              </div>
            </div>
          </div>

          {/* Tile: Description */}
          <div className="bg-white border-[3px] border-black rounded-[16px] neo-shadow p-6 flex-1 min-h-[400px]">
            <div className="flex items-center gap-2 mb-6 pb-4 border-b-2 border-black/5">
              <div className="h-8 w-1 bg-brand rounded-full" />
              <h2 className="text-lg font-black text-black font-display uppercase tracking-tight">Description</h2>
            </div>
            
            {issue.body ? (
              <div className="prose prose-sm max-w-none text-gray-700 leading-relaxed">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{issue.body}</ReactMarkdown>
              </div>
            ) : (
              <p className="text-sm text-gray-400 italic font-body">No description provided for this issue.</p>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Actions, Stats, Hints */}
        <div className="lg:col-span-4 flex flex-col gap-6">
          
          {/* Tile: Resolve (PR Submit) */}
          <div className="bg-brand border-[3px] border-black rounded-[16px] neo-shadow-lg p-6">
            <h2 className="text-lg font-black text-black font-display mb-4 uppercase tracking-tight flex items-center gap-2">
              <CheckCircle className="h-5 w-5" />
              Mark as Resolved
            </h2>
            
            {!isAuthenticated ? (
              <div className="bg-white/90 border-2 border-black rounded-[12px] p-4 text-center">
                <p className="text-xs font-bold text-black mb-3">Sign in to claim points</p>
                <Link to="/login">
                  <Button variant="white" size="sm" className="w-full">Sign In</Button>
                </Link>
              </div>
            ) : resolveResult ? (
              <div className="bg-white border-2 border-black rounded-[12px] p-4">
                {resolveResult.already_resolved ? (
                  <div className="flex flex-col items-center gap-2 text-center py-2">
                    <AlertCircle className="h-8 w-8 text-gray-400" />
                    <p className="text-sm font-black text-gray-500">Already Resolved</p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 text-center py-2 text-green-600">
                    <CheckCircle className="h-8 w-8" />
                    <p className="text-lg font-black">+{resolveResult.points_earned} PTS</p>
                    <p className="text-xs font-bold uppercase tracking-widest text-black/60">Points Earned!</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <p className="text-xs font-bold text-black/80 font-body leading-snug">
                  Paste your Pull Request link below to verify your contribution and claim rewards.
                </p>
                <input
                  type="text"
                  value={prUrl}
                  onChange={(e) => setPrUrl(e.target.value)}
                  placeholder="github.com/.../pull/123"
                  className="w-full bg-white border-2 border-black rounded-[12px] px-3 py-2.5 text-sm font-bold placeholder:font-normal placeholder:text-gray-400 focus:outline-none focus:ring-4 focus:ring-brand-dark transition-all"
                />
                <Button
                  variant="white"
                  className="w-full py-3 neo-shadow-sm active:shadow-none"
                  disabled={!prUrl.trim()}
                  loading={resolveMutation.isPending}
                  onClick={() => { setResolveError(null); resolveMutation.mutate(); }}
                >
                  Claim Rewards
                </Button>
                {resolveError && (
                  <div className="mt-1 px-3 py-2 bg-red-50 border-2 border-black rounded-[12px] text-[10px] font-black text-red-600 flex items-center gap-2">
                    <AlertCircle className="h-3 w-3" />
                    {resolveError}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Tile: GitHub Link & Author */}
          <div className="bg-white border-[3px] border-black rounded-[16px] neo-shadow p-6">
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                {issue.author_avatar_url ? (
                  <img src={issue.author_avatar_url} alt="" className="h-10 w-10 rounded-full border-2 border-black shadow-sm" />
                ) : (
                  <div className="h-10 w-10 rounded-full bg-surface border-2 border-black flex items-center justify-center font-black">
                    {issue.author_username?.charAt(0).toUpperCase()}
                  </div>
                )}
                <div>
                  <p className="text-xs font-bold text-gray-500 uppercase tracking-tighter">Reporter</p>
                  <p className="text-sm font-black text-black">@{issue.author_username}</p>
                </div>
              </div>
              
              <div className="h-[2px] bg-black/5" />

              <a
                href={issue.github_url ?? undefined}
                target="_blank" 
                rel="noreferrer" 
                className="group flex items-center justify-between p-3 bg-surface border-2 border-black rounded-[12px] hover:bg-black hover:text-white transition-all neo-shadow-sm active:shadow-none"
              >
                <span className="text-xs font-black uppercase tracking-widest">Source Code</span>
                <ChevronRight className="h-4 w-4 group-hover:translate-x-1 transition-transform" />
              </a>
            </div>
          </div>

          {/* Tile: Hints */}
          {isAuthenticated && (
            <div className="bg-[#F8F8F8] border-[3px] border-black rounded-[16px] neo-shadow p-6 flex-1">
              <h2 className="text-lg font-black text-black font-display mb-6 uppercase tracking-tight flex items-center gap-2">
                <Lightbulb className="h-5 w-5 text-warning" />
                Hints Hub
              </h2>
              <div className="flex flex-col gap-4">
                {([1, 2, 3] as const).map((level) => {
                  const hint = hints[level - 1];
                  const locked = level > 1 && !hints[level - 2];
                  return (
                    <div key={level} className={`bg-white border-2 border-black rounded-[16px] p-4 transition-all ${locked ? 'opacity-50 grayscale' : 'neo-shadow-sm hover:translate-y-[-2px]'}`}>
                      <div className="flex items-center justify-between mb-3">
                        <span className="text-[10px] font-black uppercase tracking-[0.2em] px-2 py-0.5 bg-surface border border-black rounded-full">Level {level}</span>
                        {!hint && !locked && (
                          <Button
                            variant="primary"
                            size="sm"
                            className="h-7 px-3 text-[10px]"
                            loading={!!hintLoading[level]}
                            onClick={() => void handleGetHint(level)}
                          >
                            Unlock
                          </Button>
                        )}
                      </div>
                      {hint ? (
                        <p className="text-xs text-black leading-relaxed font-body font-bold">{hint.text}</p>
                      ) : (
                        <p className="text-[10px] text-gray-400 font-bold uppercase tracking-tight">
                          {locked ? `Unlock hint ${level - 1} first` : 'Hint hidden...'}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Verification Error Modal */}
      {(() => {
        const err = resolveError ?? '';
        let icon = <AlertCircle className="h-10 w-10 text-red-600" />;
        let iconBg = 'bg-red-100';
        let title = 'Verification Failed';
        let tip = '';

        if (err.includes('raised by')) {
          icon = <ShieldAlert className="h-10 w-10 text-red-600" />;
          iconBg = 'bg-red-100';
          title = 'Wrong GitHub Account';
          tip = 'You can only claim points for PRs authored by your own GitHub account. Log in with the correct account and try again.';
        } else if (err.includes('not been merged')) {
          icon = <GitMerge className="h-10 w-10 text-orange-500" />;
          iconBg = 'bg-orange-100';
          title = 'PR Not Merged Yet';
          tip = 'The PR must be merged by the repo maintainer before you can claim points. Come back once it is merged.';
        } else if (err.includes('issue belongs to')) {
          icon = <GitPullRequest className="h-10 w-10 text-orange-500" />;
          iconBg = 'bg-orange-100';
          title = 'Wrong Repository';
          tip = 'The PR must be in the same repository as the issue. Make sure you are submitting a PR from the correct repo.';
        } else if (err.includes('closing keyword')) {
          icon = <FileWarning className="h-10 w-10 text-yellow-600" />;
          iconBg = 'bg-yellow-100';
          title = 'Missing Closing Keyword';
          tip = `Add a line like "closes #${issue?.external_id}" or "fixes #${issue?.external_id}" to your PR description, then resubmit.`;
        }

        return (
          <Modal
            isOpen={isWarningModalOpen}
            onClose={() => setIsWarningModalOpen(false)}
            title={title}
          >
            <div className="flex flex-col gap-5 pt-2">
              <div className={`h-16 w-16 ${iconBg} border-2 border-black rounded-full flex items-center justify-center self-center neo-shadow-sm`}>
                {icon}
              </div>
              <div className="text-center">
                <p className="font-black text-black text-lg mb-2">{title}</p>
                <p className="text-sm text-gray-600 leading-relaxed font-body">{err.replace('Verification failed: ', '')}</p>
                {tip && (
                  <div className="mt-5 p-4 bg-yellow-50 border-2 border-black rounded-[12px] text-xs font-bold text-yellow-900 font-body leading-relaxed text-left">
                    {tip}
                  </div>
                )}
              </div>
              <Button
                variant="primary"
                className="w-full mt-2 py-3"
                onClick={() => setIsWarningModalOpen(false)}
              >
                Got it
              </Button>
            </div>
          </Modal>
        );
      })()}
    </main>
  );
}
