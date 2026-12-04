import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ChevronRight, Lightbulb, CheckCircle, AlertCircle, GitPullRequest, RefreshCw, Trophy } from 'lucide-react';
import { getIssue } from '../api/issues';
import { getHint } from '../api/hints';
import { triggerMySync } from '../api/users';
import type { TriggerSyncResponse } from '../api/users';
import { getApiErrorCode, getApiErrorMessage, getApiErrorStatus } from '../api/client';
import { useAuthStore } from '../stores/authStore';
import { Button, DifficultyBadge, EmptyState, ErrorState, Spinner } from '../components/ui';
import { formatDate } from '../utils/format';
import type { Hint } from '../types';

function minutesUntil(iso: string): number {
  return Math.max(1, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000));
}

interface HowToGetPointsProps {
  repoFullName: string;
  issueNumber: string;
  isAuthenticated: boolean;
  isClosed: boolean;
}

/** Explains the automatic PR detection and lets a signed-in user trigger their own sync. */
function HowToGetPoints({ repoFullName, issueNumber, isAuthenticated, isClosed }: HowToGetPointsProps) {
  const [result, setResult] = useState<TriggerSyncResponse | null>(null);

  const syncMutation = useMutation({
    mutationFn: triggerMySync,
    onMutate: () => setResult(null),
    onSuccess: (data) => setResult(data),
  });

  const notConnected =
    syncMutation.isError &&
    getApiErrorStatus(syncMutation.error) === 400 &&
    getApiErrorCode(syncMutation.error) === 'github_not_connected';

  return (
    <div className="bg-brand border-[3px] border-black rounded-[16px] neo-shadow-lg p-6">
      <h2 className="text-lg font-black text-black font-display mb-4 uppercase tracking-tight flex items-center gap-2">
        <GitPullRequest className="h-5 w-5" />
        How to get points
      </h2>

      <p className="text-xs font-bold text-black/80 font-body leading-snug mb-4">
        Open a PR on <span className="font-black">{repoFullName}</span> whose description says{' '}
        <code className="px-1.5 py-0.5 bg-white border border-black rounded text-[11px] font-black">Closes #{issueNumber}</code>.
        When it&apos;s merged we detect it automatically (usually within ~20 minutes).
      </p>

      {isClosed && (
        <p className="text-[11px] font-bold text-black/70 font-body mb-4">
          This issue is already closed on GitHub.
        </p>
      )}

      {!isAuthenticated ? (
        <div className="bg-white/90 border-2 border-black rounded-[12px] p-4 text-center">
          <p className="text-xs font-bold text-black mb-3">Sign in and connect GitHub so we can credit your merged PRs</p>
          <Link to="/login">
            <Button variant="white" size="sm" className="w-full">Sign In</Button>
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Button
            variant="white"
            className="w-full py-3 neo-shadow-sm active:shadow-none"
            loading={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
          >
            {!syncMutation.isPending && <RefreshCw className="h-4 w-4" />}
            Sync now
          </Button>

          {result?.queued && (
            <div className="px-3 py-2 bg-white border-2 border-black rounded-[12px] text-[11px] font-black text-green-700 flex items-center gap-2">
              <CheckCircle className="h-3.5 w-3.5 flex-shrink-0" />
              Sync queued. Your merged PRs will be checked shortly.
            </div>
          )}

          {result && !result.queued && (
            <div className="px-3 py-2 bg-white border-2 border-black rounded-[12px] text-[11px] font-black text-black/70 flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 flex-shrink-0" />
              {result.nextAllowedAt
                ? `Synced recently. You can sync again in ~${minutesUntil(result.nextAllowedAt)} min.`
                : 'A sync is already in progress.'}
            </div>
          )}

          {notConnected && (
            <div className="px-3 py-2 bg-white border-2 border-black rounded-[12px] text-[11px] font-black text-black flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 flex-shrink-0 text-red-600" />
              <span>
                Connect your GitHub account to earn points.{' '}
                <Link to="/dashboard" className="underline hover:text-brand-dark">Connect on your dashboard</Link>
              </span>
            </div>
          )}

          {syncMutation.isError && !notConnected && (
            <div className="px-3 py-2 bg-red-50 border-2 border-black rounded-[12px] text-[11px] font-black text-red-600 flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 flex-shrink-0" />
              {getApiErrorMessage(syncMutation.error, 'Could not start a sync. Please try again.')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function IssuePage() {
  const { owner, name, id } = useParams<{ owner: string; name: string; id: string }>();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const [hints, setHints] = useState<(Hint | null)[]>([null, null, null]);
  const [hintLoading, setHintLoading] = useState<Record<number, boolean>>({});

  const {
    data: issue,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['issue', id],
    queryFn: () => getIssue(id!),
    enabled: !!id,
    // A missing issue will not appear on retry.
    retry: (failureCount, err) => {
      const status = getApiErrorStatus(err);
      return status !== 400 && status !== 404 && failureCount < 1;
    },
  });

  useEffect(() => {
    document.title = issue
      ? `${issue.title} — DevQuest`
      : 'Issue — DevQuest';
  }, [issue]);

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

  if (isError || !issue) {
    const status = getApiErrorStatus(error);
    if (isError && status !== 400 && status !== 404) {
      return (
        <ErrorState
          title="Could not load this issue"
          error={error}
          onRetry={() => void refetch()}
          retrying={isFetching}
          className="py-24"
        />
      );
    }
    return (
      <EmptyState
        icon={<AlertCircle className="h-6 w-6" />}
        title="Issue not found"
        description="This issue may have been removed or the link is wrong."
        action={owner && name ? <Link to={`/repos/${owner}/${name}`}><Button variant="white" size="sm">Back to repository</Button></Link> : undefined}
        className="py-24"
      />
    );
  }

  const repoOwner = issue.repo_owner || owner || '';
  const repoName = issue.repo_name || name || '';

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
              <Link to={`/repos/${repoOwner}/${repoName}`} className="hover:text-black transition-colors truncate max-w-[150px]">
                {repoOwner}/{repoName}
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
          
          {/* Tile: Solved by */}
          {issue.solvedBy && (
            <div className="bg-white border-[3px] border-black rounded-[16px] neo-shadow p-6">
              <h2 className="text-lg font-black text-black font-display mb-4 uppercase tracking-tight flex items-center gap-2">
                <Trophy className="h-5 w-5 text-warning" />
                Solved
              </h2>
              <div className="flex items-center gap-3">
                {issue.solvedBy.avatarUrl ? (
                  <img src={issue.solvedBy.avatarUrl} alt="" className="h-10 w-10 rounded-full border-2 border-black shadow-sm" />
                ) : (
                  <div className="h-10 w-10 rounded-full bg-surface border-2 border-black flex items-center justify-center font-black">
                    {issue.solvedBy.username.charAt(0).toUpperCase()}
                  </div>
                )}
                <p className="text-sm font-black text-black">
                  Solved by{' '}
                  <Link to={`/profile/${issue.solvedBy.username}`} className="underline hover:text-brand-dark">
                    @{issue.solvedBy.username}
                  </Link>{' '}
                  <span className="text-green-600">(+{issue.solvedBy.points})</span>
                </p>
              </div>
              {issue.solvedBy.prUrl && (
                <a
                  href={issue.solvedBy.prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-block text-xs font-bold text-gray-500 hover:text-black underline"
                >
                  View merged pull request
                </a>
              )}
            </div>
          )}

          {/* Tile: How to get points */}
          <HowToGetPoints
            repoFullName={`${repoOwner}/${repoName}`}
            issueNumber={issue.external_id}
            isAuthenticated={isAuthenticated}
            isClosed={issue.state === 'closed'}
          />

          {/* Tile: GitHub Link & Author */}
          <div className="bg-white border-[3px] border-black rounded-[16px] neo-shadow p-6">
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                {issue.author_avatar_url ? (
                  <img src={issue.author_avatar_url} alt="" className="h-10 w-10 rounded-full border-2 border-black shadow-sm" />
                ) : (
                  <div className="h-10 w-10 rounded-full bg-surface border-2 border-black flex items-center justify-center font-black">
                    {issue.author_username?.charAt(0).toUpperCase() ?? '?'}
                  </div>
                )}
                <div>
                  <p className="text-xs font-bold text-gray-500 uppercase tracking-tighter">Reporter</p>
                  <p className="text-sm font-black text-black">{issue.author_username ? `@${issue.author_username}` : 'Unknown'}</p>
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
    </main>
  );
}
