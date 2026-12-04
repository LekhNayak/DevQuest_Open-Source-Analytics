import { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  Star, GitFork, ExternalLink, Shield, ChevronRight, Users, Github, Eye, EyeOff, Loader2, AlertTriangle,
  ChevronLeft, ChevronRight as ChevronRightIcon, Trophy,
} from 'lucide-react';
import {
  getRepoDetail, getRepoStats, getContributors, watchRepo, unwatchRepo, refreshRepo,
} from '../api/repos';
import { listIssues } from '../api/issues';
import { getApiErrorMessage, getApiErrorStatus } from '../api/client';
import { useAuthStore } from '../stores/authStore';
import { toast } from '../lib/toast';
import { formatRelative } from '../utils/format';
import {
  IssueRow, Button, EmptyState, ErrorState, LanguageBar, Avatar,
  SkeletonRepoBanner, SkeletonIssueRow,
} from '../components/ui';
import { LANGUAGE_COLORS } from '../components/ui/LanguageBar';
import RepoCommunity from '../components/stats/RepoCommunity';
import type { IssueSort, RepoDetail } from '../types';

type Tab = 'github' | 'contributors' | 'community';

const ISSUES_PER_PAGE = 15;
const ISSUE_SORTS: { value: IssueSort; label: string }[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'newest',      label: 'Newest' },
  { value: 'easiest',     label: 'Easiest' },
  { value: 'discussed',   label: 'Most discussed' },
];
// Detail polling while the repo is still syncing: back off 3s, 4.8s, 7.7s ... capped, then give up.
const POLL_BASE_MS = 3000;
const POLL_FACTOR = 1.6;
const POLL_MAX_MS = 30_000;
const MAX_POLL_TRIES = 10;

const chip = 'flex items-center gap-1.5 px-3 py-1.5 border-2 border-black rounded-full neo-shadow-sm';

export default function RepoPage() {
  const { owner, name } = useParams<{ owner: string; name: string }>();
  if (!owner || !name) return null;
  // Keyed so tab, page, poll and optimistic-update state all reset when the route params change.
  return <RepoPageContent key={`${owner}/${name}`} owner={owner} name={name} />;
}

function RepoPageContent({ owner, name }: { owner: string; name: string }) {
  const qc = useQueryClient();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const [tab, setTab] = useState<Tab>('github');
  const [githubPage, setGithubPage] = useState(1);
  const [githubSort, setGithubSort] = useState<IssueSort>('recommended');
  const pollBaseRef = useRef(0);

  const repoKey = ['repo', owner, name] as const;

  const {
    data: repo,
    isLoading: repoLoading,
    isError: repoIsError,
    error: repoError,
    refetch: refetchRepo,
    isFetching: repoFetching,
  } = useQuery({
    queryKey: repoKey,
    queryFn: () => getRepoDetail(owner, name),
    retry: (failureCount, err) => getApiErrorStatus(err) !== 404 && failureCount < 1,
    // While the repo is still syncing, poll with a growing delay and stop after a few tries.
    refetchInterval: (query) => {
      if (query.state.status === 'error') return false;
      const syncState = query.state.data?.sync_state;
      if (!syncState || syncState === 'ready') return false;
      const tries = query.state.dataUpdateCount - pollBaseRef.current;
      if (tries >= MAX_POLL_TRIES) return false;
      return Math.min(POLL_BASE_MS * POLL_FACTOR ** Math.max(0, tries - 1), POLL_MAX_MS);
    },
  });

  useEffect(() => {
    document.title = repo
      ? `${repo.full_name} — DevQuest`
      : 'Repository — DevQuest';
  }, [repo]);

  // Once the background sync finishes, pull in the freshly synced issues.
  const syncState = repo?.sync_state;
  const prevSyncState = useRef(syncState);
  useEffect(() => {
    if (prevSyncState.current && prevSyncState.current !== 'ready' && syncState === 'ready') {
      void qc.invalidateQueries({ queryKey: ['repo', owner, name, 'issues'] });
    }
    prevSyncState.current = syncState;
  }, [syncState, qc, owner, name]);

  const {
    data: githubIssuesData,
    isLoading: githubIssuesLoading,
    isError: githubIssuesError,
    error: githubIssuesErr,
    refetch: refetchIssues,
    isFetching: githubIssuesFetching,
    isPlaceholderData: githubIssuesStale,
  } = useQuery({
    queryKey: [...repoKey, 'issues', 'catalog', githubSort, githubPage],
    queryFn: () => listIssues({
      repo: `${owner}/${name}`,
      sort: githubSort,
      page: githubPage,
      limit: ISSUES_PER_PAGE,
    }),
    enabled: tab === 'github',
    placeholderData: keepPreviousData,
  });

  // Community stats (members' PRs and points in this repo, issue counts); cached 60s server-side.
  const {
    data: communityStats,
    isLoading: communityLoading,
    isError: communityIsError,
    error: communityError,
    refetch: refetchCommunity,
    isFetching: communityFetching,
  } = useQuery({
    queryKey: [...repoKey, 'stats'],
    queryFn: () => getRepoStats(owner, name),
    enabled: !!repo,
  });

  // Contributors are embedded in the detail response; only fall back to the dedicated call
  // when the field is missing entirely.
  const embeddedContributors = Array.isArray(repo?.contributors) ? repo.contributors : undefined;
  const { data: fetchedContributors, isLoading: fetchedContributorsLoading } = useQuery({
    queryKey: ['contributors', owner, name],
    queryFn: () => getContributors(owner, name),
    enabled: !!repo && !embeddedContributors && tab === 'contributors',
  });
  const contributors = embeddedContributors ?? fetchedContributors;
  const contributorsLoading = !embeddedContributors && fetchedContributorsLoading;

  // Optimistic watch/unwatch toggle.
  const watchMutation = useMutation({
    mutationFn: async (next: boolean) => {
      if (next) {
        await watchRepo(owner, name);
      } else {
        if (!repo?.id) throw new Error('Repository id is not available');
        await unwatchRepo(repo.id);
      }
    },
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey: repoKey, exact: true });
      const previous = qc.getQueryData<RepoDetail>(repoKey);
      qc.setQueryData<RepoDetail>(repoKey, (old) => (old ? { ...old, watched: next } : old));
      return { previous };
    },
    onError: (err, _next, ctx) => {
      if (ctx?.previous) qc.setQueryData(repoKey, ctx.previous);
      toast.error(getApiErrorMessage(err, 'Could not update your watch list. Please try again.'));
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['repos', 'watched'] });
      void qc.invalidateQueries({ queryKey: repoKey, exact: true });
    },
  });

  // Ask the worker to re-sync (offered when the last sync errored), then poll again.
  const refreshMutation = useMutation({
    mutationFn: () => refreshRepo(owner, name),
    onSuccess: () => {
      pollBaseRef.current = qc.getQueryState(repoKey)?.dataUpdateCount ?? 0;
      void qc.invalidateQueries({ queryKey: repoKey, exact: true });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not queue a sync. Please try again.')),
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

  if (repoIsError && getApiErrorStatus(repoError) !== 404) {
    return (
      <ErrorState
        title="Could not load this repository"
        error={repoError}
        onRetry={() => void refetchRepo()}
        retrying={repoFetching}
        className="py-24"
      />
    );
  }

  if (!repo) {
    return (
      <EmptyState
        icon={<Shield className="h-6 w-6" />}
        title="Repository not found"
        description="Check the owner and repository name, or try searching for it from the home page."
        className="py-24"
      />
    );
  }

  const githubIssues = githubIssuesData?.issues ?? [];
  const githubPagination = githubIssuesData?.pagination;
  const githubTotalPages = githubPagination
    ? (githubPagination.totalPages ?? Math.ceil(githubPagination.total / (githubPagination.limit || ISSUES_PER_PAGE)))
    : 1;
  // Headline count: GitHub's own open-issue count (what GitHub shows), else the imported count.
  const headlineIssueCount: number | undefined = repo.github_open_issues ?? repo.open_issues ?? githubPagination?.total;
  // Sync status for the issue list: imported vs. GitHub's total, and whether the last sync failed.
  const githubOpenIssues = repo.github_open_issues ?? null;
  const importedIssues = repo.open_issues ?? githubPagination?.total;
  const importing = githubOpenIssues !== null && repo.issues_backfill_complete === false;
  const lastErrorAt = repo.issues_last_error_at ?? null;
  const syncFailing = !!lastErrorAt && (!repo.issues_synced_at
    || new Date(lastErrorAt).getTime() > new Date(repo.issues_synced_at).getTime());
  const isSyncing = repo.sync_state === 'pending' || repo.sync_state === 'syncing';
  const syncErrored = repo.sync_state === 'error';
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
            {isAuthenticated ? (
              <Button
                variant={repo.watched ? 'white' : 'primary'}
                size="sm"
                loading={watchMutation.isPending}
                onClick={() => watchMutation.mutate(!repo.watched)}
                aria-pressed={repo.watched}
              >
                {!watchMutation.isPending && (repo.watched ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />)}
                {repo.watched ? 'Unwatch' : 'Watch'}
              </Button>
            ) : (
              <Link to="/login">
                <Button variant="primary" size="sm">
                  <Eye className="h-3.5 w-3.5" />
                  Watch
                </Button>
              </Link>
            )}
            <a href={repo.github_url} target="_blank" rel="noreferrer">
              <Button variant="white" size="sm">
                <ExternalLink className="h-3.5 w-3.5" />
                GitHub
              </Button>
            </a>
          </div>
        </div>

        {/* Meta */}
        <div className="flex items-center gap-3 mt-4 text-sm font-bold text-black flex-wrap">
          {langColor && (
            <span className={`${chip} bg-white`}>
              <span className="h-3 w-3 rounded-full border border-black" style={{ backgroundColor: langColor }} />
              {repo.language}
            </span>
          )}
          <span className={`${chip} bg-white`}>
            <Star className="h-4 w-4" /> {repo.stars.toLocaleString()}
          </span>
          <span className={`${chip} bg-white`}>
            <GitFork className="h-4 w-4" /> {repo.forks.toLocaleString()}
          </span>
          {headlineIssueCount !== undefined && (
            <span className={`${chip} bg-brand text-black`}>
              {headlineIssueCount.toLocaleString()} open {headlineIssueCount === 1 ? 'issue' : 'issues'}
            </span>
          )}
          {isSyncing && (
            <span className={`${chip} bg-yellow-100`} role="status">
              <Loader2 className="h-4 w-4 animate-spin" /> Syncing data from GitHub…
            </span>
          )}
          {syncErrored && (
            <span className={`${chip} bg-red-100 text-red-700`} role="status">
              <AlertTriangle className="h-4 w-4" /> Sync error
              {isAuthenticated && (
                <button
                  type="button"
                  onClick={() => refreshMutation.mutate()}
                  disabled={refreshMutation.isPending}
                  className="ml-1 underline text-black hover:text-brand-dark disabled:opacity-50"
                >
                  Retry
                </button>
              )}
            </span>
          )}
        </div>

        {/* Language bar */}
        {languages.length > 0 && (
          <div className="mt-4 pt-4 border-t-2 border-black">
            <LanguageBar languages={languages} />
          </div>
        )}
      </div>



      {/* Tabs */}
      <div className="flex gap-0 border-b-2 border-black mb-0 overflow-x-auto" role="tablist">
        {([
          { key: 'github', icon: <Github className="h-4 w-4" />, label: 'GitHub Issues', count: headlineIssueCount },
          { key: 'contributors', icon: <Users className="h-4 w-4" />, label: 'Contributors', count: contributors?.length },
          { key: 'community', icon: <Trophy className="h-4 w-4" />, label: 'Community', count: communityStats?.community.members },
        ] as const).map(({ key, icon, label, count }) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            role="tab"
            aria-selected={tab === key}
            className={`flex items-center gap-2 px-3 sm:px-5 py-3 text-sm whitespace-nowrap border-b-4 -mb-px transition-colors ${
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
        <div className="bg-white border-[3px] border-black rounded-b-neo rounded-tr-neo overflow-hidden">
          {syncFailing && (
            <div role="alert" className="flex items-start gap-2 px-4 py-2.5 border-b-2 border-black bg-amber-100 text-xs font-bold text-black">
              <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-px" aria-hidden />
              <span className="break-words">Issue sync is failing: {repo.issues_last_error ?? 'unknown error'}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-3 flex-wrap px-4 py-3 border-b-2 border-black bg-surface">
            <p className="text-xs font-bold text-gray-500">
              {importing
                ? `Importing… ${importedIssues} of ${githubOpenIssues}`
                : githubOpenIssues !== null
                  ? `Showing ${importedIssues} of ${githubOpenIssues} open issues`
                  : `${importedIssues} open issues imported`}
              {repo.issues_synced_at && ` · Synced ${formatRelative(repo.issues_synced_at)}`}
            </p>
            <label className="flex items-center gap-2 text-xs font-bold text-gray-500">
              Sort
              <select
                value={githubSort}
                onChange={(e) => {
                  setGithubSort(e.target.value as IssueSort);
                  setGithubPage(1);
                }}
                className="bg-white border-2 border-black rounded-[12px] neo-shadow-sm px-3 py-1.5 text-xs font-bold text-black focus:outline-none focus:ring-2 focus:ring-brand"
              >
                {ISSUE_SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          </div>
          {githubIssuesLoading ? (
            <div>
              {Array.from({ length: 5 }).map((_, i) => <SkeletonIssueRow key={i} />)}
            </div>
          ) : githubIssuesError && !githubIssuesData ? (
            <ErrorState
              title="Could not load issues"
              error={githubIssuesErr}
              onRetry={() => void refetchIssues()}
              retrying={githubIssuesFetching}
              className="py-12"
            />
          ) : githubIssues.length === 0 ? (
            <EmptyState
              icon={<Github className="h-5 w-5" />}
              title={isSyncing ? 'Syncing issues from GitHub…' : 'No open issues found'}
              description={
                isSyncing
                  ? 'Issues will appear here automatically once the first sync finishes.'
                  : 'There are no open issues synced for this repo right now.'
              }
            />
          ) : (
            <>
              <div className={githubIssuesStale ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
                {githubIssues.map((issue) => (
                  <IssueRow key={issue.id} issue={issue} repoOwner={owner} repoName={name} beginner={issue.is_beginner} />
                ))}
              </div>
              {githubPagination && githubTotalPages > 1 && (
                <div className="flex items-center justify-between px-4 py-3 border-t-2 border-black bg-surface">
                  <span className="text-xs font-bold text-gray-500">
                    Page {githubPagination.page} of {githubTotalPages} — {githubPagination.total} issues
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
                      disabled={githubPage >= githubTotalPages}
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

      {/* Community panel */}
      {tab === 'community' && (
        <RepoCommunity
          stats={communityStats}
          isLoading={communityLoading}
          isError={communityIsError && !communityStats}
          error={communityError}
          onRetry={() => void refetchCommunity()}
          retrying={communityFetching}
        />
      )}

      {/* Contributors panel */}
      {tab === 'contributors' && (
        <div className="bg-white border-[3px] border-black rounded-b-neo p-5">
          {contributorsLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="flex flex-col items-center gap-2 p-4 border-2 border-black rounded-[12px] animate-pulse">
                  <div className="h-16 w-16 rounded-full bg-gray-200 border-2 border-black" />
                  <div className="h-3 w-20 bg-gray-200 rounded" />
                  <div className="h-3 w-14 bg-gray-100 rounded" />
                </div>
              ))}
            </div>
          ) : !contributors || contributors.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title={isSyncing ? 'Syncing contributors…' : 'No contributors synced yet'}
              description="Contributors will appear here once the repo finishes syncing."
            />
          ) : (
            <>
              <p className="text-xs font-bold text-gray-500 mb-4">{contributors.length} contributor{contributors.length !== 1 ? 's' : ''} — sorted by commits</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                {contributors.map((c, idx) => (
                  <a
                    key={c.github_username}
                    href={`https://github.com/${c.github_username}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-col items-center gap-2 p-4 border-2 border-black rounded-[12px] neo-shadow-sm bg-white hover:bg-surface hover:-translate-y-0.5 hover:neo-shadow transition-all"
                  >
                    <div className="relative">
                      <Avatar src={c.github_avatar_url} username={c.github_username} size="lg" />
                      {idx < 3 && (
                        <span className={`absolute -top-1.5 -right-1.5 h-5 w-5 flex items-center justify-center rounded-full border-2 border-black text-[10px] font-black ${
                          idx === 0 ? 'bg-yellow-300' : idx === 1 ? 'bg-gray-200' : 'bg-orange-200'
                        }`}>
                          {idx + 1}
                        </span>
                      )}
                    </div>
                    <span className="text-sm font-black text-black text-center truncate w-full">{c.github_username}</span>
                    <span className="text-xs font-bold text-gray-500">{c.contributions.toLocaleString()} commits</span>
                  </a>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </main>
  );
}
