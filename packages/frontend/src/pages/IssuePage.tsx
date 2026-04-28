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
import { Badge, Button, DifficultyBadge, Spinner } from '../components/ui';
import { formatDate } from '../utils/format';
import type { Hint } from '../types';

const POINTS: Record<string, number> = { easy: 10, medium: 25, hard: 50, expert: 100 };

export default function IssuePage() {
  const { owner, name, id } = useParams<{ owner: string; name: string; id: string }>();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const qc = useQueryClient();

  const [hints, setHints] = useState<(Hint | null)[]>([null, null, null]);
  const [hintLoading, setHintLoading] = useState<Record<number, boolean>>({});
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
    mutationFn: () => resolveIssue(id!),
    onSuccess: (data) => {
      setResolveResult({ points_earned: data.points_earned, already_resolved: data.already_resolved });
      void qc.invalidateQueries({ queryKey: ['leaderboard'] });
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
      <div className="max-w-4xl mx-auto px-4 py-24 text-center text-gh-muted text-sm">
        Issue not found.
      </div>
    );
  }

  return (
    <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1 text-sm text-gh-muted mb-5 flex-wrap">
        <Link to="/" className="hover:text-gh-text transition-colors">Repositories</Link>
        <ChevronRight className="h-4 w-4" />
        <Link to={`/repos/${owner}/${name}`} className="hover:text-gh-text transition-colors">
          {owner}/{name}
        </Link>
        <ChevronRight className="h-4 w-4" />
        <span className="text-gh-text truncate max-w-xs">Issue</span>
      </nav>

      {/* Issue header */}
      <div className="bg-gh-canvas border border-gh-border rounded-md p-5 mb-4">
        <div className="flex flex-wrap items-start gap-3 mb-3">
          <h1 className="text-lg font-semibold text-gh-text flex-1">{issue.title}</h1>
          <div className="flex items-center gap-2">
            {issue.difficulty_label && (
              <DifficultyBadge label={issue.difficulty_label} showPoints />
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs text-gh-muted flex-wrap mb-4">
          <Badge
            label={issue.source === 'github' ? 'GitHub' : 'SonarQube'}
            color={issue.source === 'github' ? '#8b949e' : '#a97bff'}
          />
          <span>Opened {formatDate(issue.created_at)}</span>
          {issue.author_username && <span>by <span className="text-gh-text">{issue.author_username}</span></span>}
          {issue.sonarqube_file && (
            <code className="font-mono bg-gh-overlay px-1.5 py-0.5 rounded text-[11px]">
              {issue.sonarqube_file}:{issue.sonarqube_line}
            </code>
          )}
          {issue.github_url && (
            <a href={issue.github_url} target="_blank" rel="noreferrer" className="text-gh-blue hover:underline">
              View on GitHub →
            </a>
          )}
        </div>

        {issue.body ? (
          <div className="prose prose-sm prose-invert max-w-none text-gh-muted leading-relaxed">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{issue.body}</ReactMarkdown>
          </div>
        ) : (
          <p className="text-sm text-gh-muted italic">No description provided.</p>
        )}
      </div>

      {/* Resolve */}
      {isAuthenticated && (
        <div className="bg-gh-canvas border border-gh-border rounded-md p-4 mb-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div>
              <p className="text-sm font-medium text-gh-text">Mark as resolved</p>
              <p className="text-xs text-gh-muted mt-0.5">
                Claim points once you've submitted a PR for this issue.
              </p>
            </div>
            {resolveResult ? (
              <div className="flex items-center gap-2 text-sm">
                {resolveResult.already_resolved ? (
                  <span className="flex items-center gap-1.5 text-gh-muted">
                    <AlertCircle className="h-4 w-4" />
                    Already resolved
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-gh-green">
                    <CheckCircle className="h-4 w-4" />
                    +{resolveResult.points_earned} pts earned!
                  </span>
                )}
              </div>
            ) : (
              <Button
                variant="primary"
                size="sm"
                loading={resolveMutation.isPending}
                onClick={() => resolveMutation.mutate()}
              >
                Resolve (+{issue.difficulty_label ? POINTS[issue.difficulty_label] ?? 0 : 0} pts)
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Hints */}
      {isAuthenticated && (
        <div className="bg-gh-canvas border border-gh-border rounded-md p-5">
          <h2 className="text-sm font-semibold text-gh-text mb-4 flex items-center gap-2">
            <Lightbulb className="h-4 w-4 text-gh-yellow" />
            Hints — unlock progressively
          </h2>
          <div className="space-y-3">
            {([1, 2, 3] as const).map((level) => {
              const hint = hints[level - 1];
              const locked = level > 1 && !hints[level - 2];
              return (
                <div key={level} className="border border-gh-border rounded-md p-4 bg-gh-bg">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-medium text-gh-muted">Hint {level}</span>
                    {!hint && !locked && (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={!!hintLoading[level]}
                        onClick={() => void handleGetHint(level)}
                      >
                        Reveal
                      </Button>
                    )}
                    {locked && (
                      <span className="text-xs text-gh-muted opacity-60">
                        Unlock hint {level - 1} first
                      </span>
                    )}
                  </div>
                  {hint ? (
                    <p className="text-sm text-gh-text leading-relaxed">{hint.text}</p>
                  ) : !locked ? (
                    <p className="text-xs text-gh-muted italic">Click reveal to see this hint.</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!isAuthenticated && (
        <div className="text-center py-8 text-sm text-gh-muted">
          <Link to="/login" className="text-gh-blue hover:underline">Sign in</Link> to resolve issues and get hints.
        </div>
      )}
    </main>
  );
}
