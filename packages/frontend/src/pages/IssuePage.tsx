import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ChevronRight, Lightbulb, CheckCircle, AlertCircle } from 'lucide-react';
import { getRepoIssues } from '../api/repos';
import { getHint } from '../api/hints';
import { resolveIssue } from '../api/leaderboard';
import { useAuthStore } from '../stores/authStore';
import { Badge, Button, DifficultyBadge, Spinner, Modal } from '../components/ui';
import { formatDate } from '../utils/format';
import type { Hint } from '../types';

const POINTS: Record<string, number> = { easy: 10, medium: 25, hard: 50, expert: 100 };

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
    onError: (err: any) => {
      const msg = err.response?.data?.error || err.message || 'Failed to resolve issue';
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
    <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6">
      {/* Breadcrumb */}
      <nav className="text-sm font-bold text-gray-500 flex items-center gap-1 mb-5 flex-wrap">
        <Link to="/" className="hover:text-black transition-colors">Repositories</Link>
        <ChevronRight className="h-4 w-4" />
        <Link to={`/repos/${owner}/${name}`} className="hover:text-black transition-colors">
          {owner}/{name}
        </Link>
        <ChevronRight className="h-4 w-4" />
        <span className="text-black truncate max-w-xs">Issue</span>
      </nav>

      {/* Issue header */}
      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-5 mb-4">
        <div className="flex flex-wrap items-start gap-3 mb-3">
          <h1 className="text-xl font-black text-black font-display flex-1">{issue.title}</h1>
          <div className="flex items-center gap-2">
            {issue.difficulty_label && (
              <DifficultyBadge label={issue.difficulty_label} showPoints />
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs text-gray-500 flex-wrap mb-4 font-body">
          {issue.source === 'github' && (
            <Badge
              label="GitHub"
              color="#8b949e"
            />
          )}
          <span>Opened {formatDate(issue.created_at)}</span>
          {issue.author_username && (
            <span>by <span className="font-bold text-black">{issue.author_username}</span></span>
          )}

          {issue.github_url && (
            <a href={issue.github_url} target="_blank" rel="noreferrer" className="text-brand font-bold hover:underline">
              View on GitHub →
            </a>
          )}
        </div>

        {issue.body ? (
          <div className="prose prose-sm max-w-none text-gray-600 leading-relaxed">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{issue.body}</ReactMarkdown>
          </div>
        ) : (
          <p className="text-sm text-gray-500 italic font-body">No description provided.</p>
        )}
      </div>

      {/* Resolve */}
      {isAuthenticated && (
        <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-4 mb-4">
          <div className="flex flex-col gap-4">
            <div>
              <p className="text-sm font-black text-black font-display">Mark as resolved</p>
              <p className="text-xs text-gray-500 mt-0.5 font-body">
                Claim points once you&apos;ve submitted a PR for this issue.
              </p>
            </div>

            {resolveResult ? (
              <div className="flex items-center gap-2 text-sm pt-2">
                {resolveResult.already_resolved ? (
                  <span className="flex items-center gap-1.5 font-bold text-gray-500">
                    <AlertCircle className="h-4 w-4" />
                    Already resolved
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 font-black text-black">
                    <CheckCircle className="h-4 w-4" />
                    +{resolveResult.points_earned} pts earned!
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex-1 min-w-[240px]">
                  <input
                    type="text"
                    value={prUrl}
                    onChange={(e) => setPrUrl(e.target.value)}
                    placeholder="Link to your PR (e.g. github.com/owner/repo/pull/123)"
                    className="w-full bg-surface border-2 border-black rounded-[12px] px-3 py-2 text-sm font-bold placeholder:font-normal placeholder:text-gray-400 focus:outline-none focus:ring-4 focus:ring-brand transition-all"
                  />
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!prUrl.trim()}
                  loading={resolveMutation.isPending}
                  onClick={() => { setResolveError(null); resolveMutation.mutate(); }}
                >
                  Resolve (+{issue.difficulty_label ? POINTS[issue.difficulty_label] ?? 0 : 0} pts)
                </Button>
              </div>
            )}
            
            {resolveError && (
              <div className="mt-2 px-3 py-2 bg-red-50 border-2 border-black rounded-[12px] text-xs font-bold text-red-600 flex items-center gap-2">
                <AlertCircle className="h-4 w-4" />
                {resolveError}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Hints */}
      {isAuthenticated && (
        <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-5">
          <h2 className="text-sm font-black text-black font-display mb-4 flex items-center gap-2">
            <Lightbulb className="h-4 w-4 text-warning" />
            Hints — unlock progressively
          </h2>
          <div className="space-y-3">
            {([1, 2, 3] as const).map((level) => {
              const hint = hints[level - 1];
              const locked = level > 1 && !hints[level - 2];
              return (
                <div key={level} className="bg-white border-2 border-black rounded-[12px] p-4 border-l-4 border-l-brand neo-shadow-sm">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-black text-black font-display">Hint {level}</span>
                    {!hint && !locked && (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={!!hintLoading[level]}
                        onClick={() => void handleGetHint(level)}
                      >
                        Reveal
                      </Button>
                    )}
                    {locked && (
                      <span className="text-xs font-bold text-gray-400">
                        Unlock hint {level - 1} first
                      </span>
                    )}
                  </div>
                  {hint ? (
                    <p className="text-sm text-black leading-relaxed font-body">{hint.text}</p>
                  ) : !locked ? (
                    <p className="text-xs text-gray-400 italic font-body">Click reveal to see this hint.</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!isAuthenticated && (
        <div className="text-center py-8 text-sm text-gray-500 font-body">
          <Link to="/login" className="text-brand font-bold hover:underline">Sign in</Link> to resolve issues and get hints.
        </div>
      )}

      {/* Warning Modal */}
      <Modal
        isOpen={isWarningModalOpen}
        onClose={() => setIsWarningModalOpen(false)}
        title="Security Warning"
      >
        <div className="flex flex-col gap-5 pt-2">
          <div className="h-16 w-16 bg-red-100 border-2 border-black rounded-full flex items-center justify-center self-center neo-shadow-sm">
            <AlertCircle className="h-10 w-10 text-red-600" />
          </div>
          <div className="text-center">
            <p className="font-black text-black text-lg mb-2">Unauthorized Claim Attempt</p>
            <p className="text-sm text-gray-600 leading-relaxed font-body">
              {resolveError}
            </p>
            <div className="mt-5 p-4 bg-yellow-50 border-2 border-black rounded-[12px] text-xs font-bold text-yellow-900 font-body leading-relaxed">
              Warning: Attempting to claim points for work that isn&apos;t yours is a violation of our community guidelines. Please ensure you only submit PRs you have personally authored.
            </div>
          </div>
          <Button 
            variant="primary" 
            className="w-full mt-2 py-3" 
            onClick={() => setIsWarningModalOpen(false)}
          >
            I Understand
          </Button>
        </div>
      </Modal>
    </main>
  );
}
