import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Star, GitFork, ExternalLink, Shield, ChevronRight, Users, Github, ChevronLeft, ChevronRight as ChevronRightIcon } from 'lucide-react';
import { getRepo, getRepoIssues, triggerScan } from '../api/repos';
import {
  IssueRow, DifficultyBadge, Button, EmptyState, LanguageBar, Avatar,
  SkeletonRepoBanner, SkeletonIssueRow,
} from '../components/ui';
import { LANGUAGE_COLORS } from '../components/ui/LanguageBar';
import type { DifficultyLabel } from '../types';

const DIFFICULTIES: DifficultyLabel[] = ['easy', 'medium', 'hard', 'expert'];

type Tab = 'github' | 'sonarqube' | 'contributors';

export default function RepoPage() {
  const { owner, name } = useParams<{ owner: string; name: string }>();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('github');
  const [diffFilter, setDiffFilter] = useState<DifficultyLabel | ''>('');
  const [githubPage, setGithubPage] = useState(1);
  const [sonarPage, setSonarPage] = useState(1);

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

  const { data: githubIssuesData, isLoading: githubIssuesLoading } = useQuery({
    queryKey: ['issues', owner, name, 'github', githubPage],
    queryFn: () => getRepoIssues(owner!, name!, { source: 'github', page: githubPage, limit: 15 }),
    enabled: !!owner && !!name && tab === 'github',
  });

  const { data: sonarIssuesData, isLoading: sonarIssuesLoading } = useQuery({
    queryKey: ['issues', owner, name, 'sonarqube', sonarPage, diffFilter],
    queryFn: () => getRepoIssues(owner!, name!, { source: 'sonarqube', difficulty: diffFilter || undefined, page: sonarPage, limit: 15 }),
    enabled: !!owner && !!name && tab === 'sonarqube',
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
        <div className="bg-white border-[3px] border-black rounded-[12px] overflow-hidden">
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

  const githubIssues = githubIssuesData?.issues ?? [];
  const githubPagination = githubIssuesData?.pagination;
  const sonarIssues = sonarIssuesData?.issues ?? [];
  const sonarPagination = sonarIssuesData?.pagination;
  const langColor = repo.language ? (LANGUAGE_COLORS[repo.language] ?? '#000000') : null;

  const languages = repo.languages?.map((l) => ({
    language: l.language,
    percentage: l.percentage,
    color: LANGUAGE_COLORS[l.language],
  })) ?? [];

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1 text-sm font-bold text-gray-500 mb-5">
        <Link to="/" className="hover:text-black transition-colors">Repositories</Link>
        <ChevronRight className="h-4 w-4" />
        <span className="text-black font-bold">{repo.full_name}</span>
      </nav>

      {/* Header */}
      <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-5 mb-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <Avatar src={`https://github.com/${repo.owner}.png`} username={repo.owner} size="lg" />
            <div>
              <h1 className="text-lg font-black text-black font-display">{repo.full_name}</h1>
              {repo.description && (
                <p className="text-sm text-gray-500 mt-0.5 max-w-xl font-body">{repo.description}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <a href={repo.github_url} target="_blank" rel="noreferrer">
              <Button variant="white" size="sm">
                <ExternalLink className="h-3.5 w-3.5" />
                GitHub
              </Button>
            </a>
            <Button
              variant="white"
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
        <div className="flex items-center gap-3 mt-4 text-sm font-bold text-black flex-wrap">
          {langColor && (
            <span className="flex items-center gap-1.5 px-3 py-1.5 border-2 border-black rounded-full neo-shadow-sm bg-white">
              <span className="h-3 w-3 rounded-full border border-black" style={{ backgroundColor: langColor }} />
              {repo.language}
            </span>
          )}
          <span className="flex items-center gap-1.5 px-3 py-1.5 border-2 border-black rounded-full neo-shadow-sm bg-white">
            <Star className="h-4 w-4" /> {repo.stars.toLocaleString()}
          </span>
          <span className="flex items-center gap-1.5 px-3 py-1.5 border-2 border-black rounded-full neo-shadow-sm bg-white">
            <GitFork className="h-4 w-4" /> {repo.forks.toLocaleString()}
          </span>
          <span className="flex items-center gap-1.5 px-3 py-1.5 border-2 border-black rounded-full neo-shadow-sm bg-brand text-black">
            {repo.open_issues_count} open issues
          </span>
        </div>

        {/* Language bar */}
        {languages.length > 0 && (
          <div className="mt-4 pt-4 border-t-2 border-black">
            <LanguageBar languages={languages} />
          </div>
        )}
      </div>

      {scanMutation.isSuccess && (
        <div className="mb-4 px-4 py-3 bg-white border-2 border-black rounded-[12px] neo-shadow-sm text-sm font-bold text-black">
          {scanMutation.data.cached
            ? 'Returned cached SonarQube results.'
            : `Scan complete — ${scanMutation.data.issues.length} issues found.`}
        </div>
      )}

      {scanMutation.isError && (
        <div className="mb-4 px-4 py-3 bg-white border-2 border-black rounded-[12px] neo-shadow-sm text-sm font-bold text-black">
          Scan failed. Please try again.
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-0 border-b-2 border-black mb-0">
        {([
          { key: 'github', icon: <Github className="h-4 w-4" />, label: 'GitHub Issues', count: githubPagination?.total },
          { key: 'sonarqube', icon: <Shield className="h-4 w-4" />, label: 'SonarQube', count: undefined },
          { key: 'contributors', icon: <Users className="h-4 w-4" />, label: 'Contributors', count: undefined },
        ] as const).map(({ key, icon, label, count }) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            role="tab"
            aria-selected={tab === key}
            className={`flex items-center gap-2 px-5 py-3 text-sm border-b-4 -mb-px transition-colors ${
              tab === key
                ? 'border-brand text-brand font-black bg-white'
                : 'border-transparent text-gray-500 font-bold hover:text-black hover:bg-surface'
            }`}
          >
            {icon}
            {label}
            {count !== undefined && (
              <span className="ml-1 px-2 py-0.5 text-xs font-black bg-brand text-black rounded-full border border-black">
                {count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* GitHub Issues panel */}
      {tab === 'github' && (
        <div className="bg-white border-[3px] border-t-0 border-black rounded-b-neo rounded-tr-neo overflow-hidden">
          {githubIssuesLoading ? (
            <div>
              {Array.from({ length: 5 }).map((_, i) => <SkeletonIssueRow key={i} />)}
            </div>
          ) : githubIssues.length === 0 ? (
            <EmptyState
              icon={<Github className="h-5 w-5" />}
              title="No GitHub issues found"
              description="No open GitHub issues are synced for this repo yet."
            />
          ) : (
            <>
              <div>
                {githubIssues.map((issue) => (
                  <IssueRow key={issue.id} issue={issue} repoOwner={owner!} repoName={name!} />
                ))}
              </div>
              {githubPagination && githubPagination.pages > 1 && (
                <div className="flex items-center justify-between px-4 py-3 border-t-2 border-black bg-surface">
                  <span className="text-xs font-bold text-gray-500">
                    Page {githubPagination.page} of {githubPagination.pages} — {githubPagination.total} issues
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={githubPage === 1}
                      onClick={() => setGithubPage((p) => p - 1)}
                      className="bg-white border-2 border-black neo-shadow-sm p-1.5 rounded-[12px] hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      aria-label="Previous page"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      disabled={githubPage >= githubPagination.pages}
                      onClick={() => setGithubPage((p) => p + 1)}
                      className="bg-white border-2 border-black neo-shadow-sm p-1.5 rounded-[12px] hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      aria-label="Next page"
                    >
                      <ChevronRightIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* SonarQube panel */}
      {tab === 'sonarqube' && (
        <div className="bg-white border-[3px] border-t-0 border-black rounded-b-neo rounded-tr-neo overflow-hidden">
          {/* Difficulty filters */}
          <div className="flex items-center gap-2 px-4 py-3 border-b-2 border-black bg-surface flex-wrap">
            <span className="text-xs font-bold text-gray-500">Difficulty:</span>
            <button
              onClick={() => { setDiffFilter(''); setSonarPage(1); }}
              className={`px-3 py-1 text-xs rounded-full border-2 font-bold neo-shadow-sm transition-colors ${
                diffFilter === ''
                  ? 'bg-brand text-black border-black'
                  : 'bg-white text-black border-black hover:bg-surface'
              }`}
            >
              All
            </button>
            {DIFFICULTIES.map((d) => (
              <button
                key={d}
                onClick={() => { setDiffFilter(d); setSonarPage(1); }}
                className={`transition-opacity ${diffFilter !== '' && diffFilter !== d ? 'opacity-50' : ''}`}
              >
                <DifficultyBadge label={d} />
              </button>
            ))}
          </div>

          {sonarIssuesLoading ? (
            <div>
              {Array.from({ length: 5 }).map((_, i) => <SkeletonIssueRow key={i} />)}
            </div>
          ) : sonarIssues.length === 0 ? (
            <EmptyState
              icon={<Shield className="h-5 w-5" />}
              title="No SonarQube issues"
              description={diffFilter ? `No ${diffFilter} issues found.` : 'Run a SonarQube scan to find code quality issues.'}
            />
          ) : (
            <>
              <div>
                {sonarIssues.map((issue) => (
                  <IssueRow key={issue.id} issue={issue} repoOwner={owner!} repoName={name!} />
                ))}
              </div>
              {sonarPagination && sonarPagination.pages > 1 && (
                <div className="flex items-center justify-between px-4 py-3 border-t-2 border-black bg-surface">
                  <span className="text-xs font-bold text-gray-500">
                    Page {sonarPagination.page} of {sonarPagination.pages} — {sonarPagination.total} issues
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={sonarPage === 1}
                      onClick={() => setSonarPage((p) => p - 1)}
                      className="bg-white border-2 border-black neo-shadow-sm p-1.5 rounded-[12px] hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      aria-label="Previous page"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      disabled={sonarPage >= sonarPagination.pages}
                      onClick={() => setSonarPage((p) => p + 1)}
                      className="bg-white border-2 border-black neo-shadow-sm p-1.5 rounded-[12px] hover:bg-surface disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      aria-label="Next page"
                    >
                      <ChevronRightIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Contributors panel */}
      {tab === 'contributors' && (
        <div className="bg-white border-[3px] border-t-0 border-black rounded-b-neo">
          {(repo.contributors ?? []).length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No contributors synced"
              description="Contributors are loaded when the repo is first synced."
            />
          ) : (
            <div>
              {repo.contributors?.map((c) => (
                <div key={c.github_username} className="flex items-center gap-3 px-4 py-3 border-b-2 border-black last:border-b-0">
                  <Avatar src={c.github_avatar_url} username={c.github_username} size="md" />
                  <span className="text-sm font-bold text-black flex-1">{c.github_username}</span>
                  <span className="text-xs font-bold text-gray-500">{c.contributions} commits</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </main>
  );
}
