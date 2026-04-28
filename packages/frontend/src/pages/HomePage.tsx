import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useDebounce } from '../hooks/useDebounce';
import { listRepos, searchRepos } from '../api/repos';
import { RepoCard, EmptyState, SkeletonRepoCard } from '../components/ui';
import { Search } from 'lucide-react';
import type { Repo } from '../types';

type RepoCardData = {
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  language: string | null;
  stars: number;
  forks: number;
  open_issues_count: number;
  topics: string[];
  updated_at: string;
};

function adaptSearchRepo(r: {
  id: number;
  full_name: string;
  name: string;
  owner: { login: string };
  description: string | null;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  topics: string[];
  pushed_at?: string;
  updated_at?: string;
}): RepoCardData {
  return {
    owner: r.owner.login,
    name: r.name,
    full_name: r.full_name,
    description: r.description,
    language: r.language,
    stars: r.stargazers_count,
    forks: r.forks_count,
    open_issues_count: r.open_issues_count,
    topics: r.topics ?? [],
    updated_at: r.pushed_at ?? r.updated_at ?? new Date().toISOString(),
  };
}

export default function HomePage() {
  const [searchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';
  const debouncedQ = useDebounce(q);

  useEffect(() => {
    document.title = debouncedQ
      ? `"${debouncedQ}" — DevQuest`
      : 'Explore Repositories — DevQuest';
  }, [debouncedQ]);

  const { data: listData, isLoading: listLoading } = useQuery({
    queryKey: ['repos', 'list'],
    queryFn: () => listRepos(),
    enabled: !debouncedQ,
  });

  const { data: searchData, isLoading: searchLoading } = useQuery({
    queryKey: ['repos', 'search', debouncedQ],
    queryFn: () => searchRepos(debouncedQ),
    enabled: !!debouncedQ,
  });

  const isLoading = debouncedQ ? searchLoading : listLoading;

  const repos: RepoCardData[] = debouncedQ
    ? (searchData?.items ?? []).map(adaptSearchRepo)
    : (listData?.repos ?? []).map((r: Repo) => ({
        owner: r.owner,
        name: r.name,
        full_name: r.full_name,
        description: r.description,
        language: r.language,
        stars: r.stars,
        forks: r.forks,
        open_issues_count: r.open_issues_count,
        topics: r.topics,
        updated_at: r.updated_at,
      }));

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-gh-text mb-1">
          {debouncedQ ? `Results for "${debouncedQ}"` : 'Explore Repositories'}
        </h1>
        <p className="text-sm text-gh-muted">
          {debouncedQ
            ? `${searchData?.total_count?.toLocaleString() ?? '…'} repositories found`
            : 'Open-source projects with good first issues'}
        </p>
      </div>

      {isLoading && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 9 }).map((_, i) => (
            <SkeletonRepoCard key={i} />
          ))}
        </div>
      )}

      {!isLoading && repos.length === 0 && (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title={debouncedQ ? 'No repositories found' : 'No repositories synced yet'}
          description={
            debouncedQ
              ? 'Try a different search term.'
              : 'Use the search bar to find repositories on GitHub.'
          }
        />
      )}

      {!isLoading && repos.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {repos.map((repo) => (
            <RepoCard key={`${repo.owner}/${repo.name}`} repo={repo} />
          ))}
        </div>
      )}
    </main>
  );
}
