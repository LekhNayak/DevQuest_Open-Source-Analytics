import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Star, GitFork, ExternalLink, Shield, ChevronRight, Users } from 'lucide-react';
import { getRepo, getRepoIssues, triggerScan } from '../api/repos';
import {
  IssueRow, DifficultyBadge, Button, EmptyState, LanguageBar, Avatar,
  SkeletonRepoBanner, SkeletonIssueRow,
} from '../components/ui';
import { LANGUAGE_COLORS } from '../components/ui/LanguageBar';
import type { DifficultyLabel } from '../types';

const DIFFICULTIES: DifficultyLabel[] = ['easy', 'medium', 'hard', 'expert'];

type Tab = 'issues' | 'contributors';

export default function RepoPage() {
  const { owner, name } = useParams<{ owner: string; name: string }>();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('issues');
  const [diffFilter, setDiffFilter] = useState<DifficultyLabel | ''>('');

  const repoKey = ['repo', owner, name];

  const { data: repo, isLoading: repoLoading, error: repoError } = useQuery({
    queryKey: repoKey,
    queryFn: () => getRepo(owner!, name!),
    enabled: !!owner && !!name,
  });

  useEffect(() => {
    document.title = repo
      ? `${repo.full_name} — DevQuest`
      : 'Repository — DevQuest';
  }, [repo]);

  const { data: issuesData, isLoading: issuesLoading } = useQuery({
    queryKey: ['issues', owner, name, diffFilter],
    queryFn: () => getRepoIssues(owner!, name!, { difficulty: diffFilter || undefined }),
    enabled: !!owner && !!name && tab === 'issues',
  });

  const scanMutation = useMutation({
    mutationFn: () => triggerScan(owner!, name!),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['issues', owner, name] });
      void qc.invalidateQueries({ queryKey: repoKey });
    },
  });

  if (repoLoading) {
    return (
      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6">
        <SkeletonRepoBanner />
        <div className="bg-gh-canvas border border-gh-border rounded-md overflow-hidden">
          {Array.from({ length: 6 }).map((_, i) => <SkeletonIssueRow key={i} />)}
        </div>
      </main>
    );
  }

  if (repoError || !repo) {
    return (
      <EmptyState
        icon={<Shield className="h-6 w-6" />}
        title="Repository not found"
        description="This repository may not be synced yet."
        className="py-24"
      />
    );
  }

  const issues = issuesData?.issues ?? [];
  const langColor = repo.language ? (LANGUAGE_COLORS[repo.language] ?? '#8b949e') : null;

  const languages = repo.languages?.map((l) => ({
    language: l.language,
    percentage: l.percentage,
    color: LANGUAGE_COLORS[l.language],
  })) ?? [];

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1 text-sm text-gh-muted mb-5">
        <Link to="/" className="hover:text-gh-text transition-colors">Repositories</Link>
        <ChevronRight className="h-4 w-4" />
        <span className="text-gh-text font-medium">{repo.full_name}</span>
      </nav>

      {/* Header */}
      <div className="bg-gh-canvas border border-gh-border rounded-md p-5 mb-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <Avatar src={`https://github.com/${repo.owner}.png`} username={repo.owner} size="lg" />
            <div>
              <h1 className="text-lg font-semibold text-gh-text">{repo.full_name}</h1>
              {repo.description && (
                <p className="text-sm text-gh-muted mt-0.5 max-w-xl">{repo.description}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <a href={repo.github_url} target="_blank" rel="noreferrer">
              <Button variant="secondary" size="sm">
                <ExternalLink className="h-3.5 w-3.5" />
                GitHub
              </Button>
            </a>
            <Button
              variant="secondary"
              size="sm"
              loading={scanMutation.isPending}
              onClick={() => scanMutation.mutate()}
            >
              <Shield className="h-3.5 w-3.5" />
              {repo.sonarqube_cache_valid ? 'Re-scan' : 'SonarQube Scan'}
            </Button>
          </div>
        </div>

        {/* Meta */}
        <div className="flex items-center gap-4 mt-4 text-sm text-gh-muted flex-wrap">
          {langColor && (
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: langColor }} />
              {repo.language}
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <Star className="h-4 w-4" /> {repo.stars.toLocaleString()}
          </span>
          <span className="flex items-center gap-1.5">
            <GitFork className="h-4 w-4" /> {repo.forks.toLocaleString()}
          </span>
          <span>{repo.open_issues_count} open issues</span>
        </div>

        {/* Language bar */}
        {languages.length > 0 && (
          <div className="mt-4 pt-4 border-t border-gh-border">
            <LanguageBar languages={languages} />
          </div>
        )}
      </div>

      {scanMutation.isSuccess && (
        <div className="mb-4 px-4 py-2.5 bg-[#3fb95020] border border-[#3fb95040] rounded-md text-sm text-gh-green">
          {scanMutation.data.cached
            ? 'Returned cached SonarQube results.'
            : `Scan complete — ${scanMutation.data.issues.length} issues found.`}
        </div>
      )}

      {scanMutation.isError && (
        <div className="mb-4 px-4 py-2.5 bg-[#f8514920] border border-[#f8514940] rounded-md text-sm text-[#f85149]">
          Scan failed. Please try again.
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-0 border-b border-gh-border mb-0">
        {(['issues', 'contributors'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 -mb-px transition-colors capitalize ${
              tab === t
                ? 'border-gh-orange text-gh-text'
                : 'border-transparent text-gh-muted hover:text-gh-text hover:border-gh-border'
            }`}
          >
            {t === 'contributors' && <Users className="h-4 w-4" />}
            {t}
          </button>
        ))}
      </div>

      {/* Issues panel */}
      {tab === 'issues' && (
        <div className="bg-gh-canvas border border-gh-border rounded-b-md rounded-tr-md overflow-hidden">
          {/* Filters */}
          <div className="flex items-center gap-2 px-4 py-3 border-b border-gh-border bg-gh-bg flex-wrap">
            <span className="text-xs text-gh-muted">Difficulty:</span>
            <button
              onClick={() => setDiffFilter('')}
              className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                diffFilter === ''
                  ? 'bg-gh-blue border-gh-blue text-white'
                  : 'border-gh-border text-gh-muted hover:text-gh-text'
              }`}
            >
              All
            </button>
            {DIFFICULTIES.map((d) => (
              <button
                key={d}
                onClick={() => setDiffFilter(d)}
                className={`transition-opacity ${diffFilter !== '' && diffFilter !== d ? 'opacity-50' : ''}`}
              >
                <DifficultyBadge label={d} />
              </button>
            ))}
          </div>

          {issuesLoading ? (
            <div className="divide-y divide-gh-border">
              {Array.from({ length: 5 }).map((_, i) => <SkeletonIssueRow key={i} />)}
            </div>
          ) : issues.length === 0 ? (
            <EmptyState
              icon={<Star className="h-5 w-5" />}
              title="No issues found"
              description={diffFilter ? `No ${diffFilter} issues in this repo.` : 'No open issues in this repo yet.'}
            />
          ) : (
            <div className="divide-y divide-gh-border">
              {issues.map((issue) => (
                <IssueRow key={issue.id} issue={issue} repoOwner={owner!} repoName={name!} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Contributors panel */}
      {tab === 'contributors' && (
        <div className="bg-gh-canvas border border-gh-border border-t-0 rounded-b-md">
          {(repo.contributors ?? []).length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No contributors synced"
              description="Contributors are loaded when the repo is first synced."
            />
          ) : (
            <div className="divide-y divide-gh-border">
              {repo.contributors?.map((c) => (
                <div key={c.github_username} className="flex items-center gap-3 px-4 py-3">
                  <Avatar src={c.github_avatar_url} username={c.github_username} size="md" />
                  <span className="text-sm font-medium text-gh-text flex-1">{c.github_username}</span>
                  <span className="text-xs text-gh-muted">{c.contributions} commits</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </main>
  );
}
