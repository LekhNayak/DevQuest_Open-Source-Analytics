import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Star, GitFork, ExternalLink, Shield, ChevronRight, Users, Github, ChevronLeft, ChevronRight as ChevronRightIcon } from 'lucide-react';
import { getRepo, getRepoIssues, getContributors } from '../api/repos';
import {
  IssueRow, Button, EmptyState, LanguageBar, Avatar,
  SkeletonRepoBanner, SkeletonIssueRow,
} from '../components/ui';
import { LANGUAGE_COLORS } from '../components/ui/LanguageBar';

type Tab = 'github' | 'contributors';

export default function RepoPage() {
  const { owner, name } = useParams<{ owner: string; name: string }>();
  const [tab, setTab] = useState<Tab>('github');
  const [githubPage, setGithubPage] = useState(1);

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

  const { data: contributors, isLoading: contributorsLoading } = useQuery({
    queryKey: ['contributors', owner, name],
    queryFn: () => getContributors(owner!, name!),
    enabled: !!owner && !!name && tab === 'contributors',
    // Poll every 4s while empty — stops as soon as the background sync populates data
    refetchInterval: (query) => (!query.state.data || query.state.data.length === 0 ? 4000 : false),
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



      {/* Tabs */}
      <div className="flex gap-0 border-b-2 border-black mb-0">
        {([
          { key: 'github', icon: <Github className="h-4 w-4" />, label: 'GitHub Issues', count: githubPagination?.total },
          { key: 'contributors', icon: <Users className="h-4 w-4" />, label: 'Contributors', count: contributors?.length },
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
        <div className="bg-white border-[3px] border-black rounded-b-neo rounded-tr-neo overflow-hidden">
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
              title="No contributors synced yet"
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
